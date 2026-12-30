import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { Segmented, SegmentOption } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { IconName } from '../../../shared/ui/icons';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { FloorMapDevice, FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { TsMapPicker } from '../../../shared/ui/map-picker/ts-map-picker';
import { FindItem } from '../../../shared/find/find';
import { AssetStore } from '../workspace/at-store';
import { AtPrivacy } from '../workspace/at-privacy';
import { assetModel, atFloorPlan } from '../workspace/at-floor-map';
import { mapPickItems } from '../workspace/at-map-selection';
import { MapPick, MapSelection, PICK_ORDER, parsePick } from '../../../shared/map/map-selection';
import { AuditAction, PersonVisit } from '../workspace/at.model';
import { categoryMeta, isVehicle } from '../workspace/at.format';
import { clock } from '../../buildings/workspace/sb.format';
import { countUpTo, movesByAsset, pointInZone, zoneAt } from './playback';

const MIN = 60_000;
const HOUR = 60 * MIN;
type Span = '6' | '12' | '24';
/** The most time one frame of the replay moves on by. */
const LONGEST_FRAME_MS = 100;

/** Replay speed: minutes of history per second of playback. */
type Speed = '5' | '15' | '60';

/** One line of the audit trail beside the map: a zone move, or something done to an asset. */
interface TrailEvent {
  readonly id: string;
  readonly at: number;
  readonly assetId: string;
  readonly asset: string;
  readonly text: string;
  readonly icon: IconName;
  readonly move: boolean;
}

const AUDIT_ICON: Record<AuditAction, IconName> = {
  created: 'plus',
  edited: 'edit',
  disposal: 'trash',
  retired: 'trash',
  moved: 'arrow',
};

/**
 * Replay: the facility's tracking history replayed on its map, for the Playback page. Pick a window;
 * play, scrub or step through the audit trail, and every pin sits where its tag was read at that
 * moment. Positions come from recorded zone moves and doorway reads, so a pin shows the zone, not the
 * exact spot. The same picker and highlight engine as the live map isolates a room, an area, an asset
 * or a person, and the highlight follows them through the timeline without resetting it.
 */
@Component({
  selector: 'at-replay',
  imports: [TsIcon, TsFloorMap, TsMapPicker, Segmented],
  templateUrl: './at-replay.html',
  styleUrl: './at-replay.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtReplay {
  protected readonly store = inject(AssetStore);
  private readonly zone = inject(NgZone);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly spanOptions: SegmentOption<Span>[] = [
    { id: '6', label: '6 h' },
    { id: '12', label: '12 h' },
    { id: '24', label: '24 h' },
  ];
  protected readonly speedOptions: SegmentOption<Speed>[] = [
    { id: '5', label: '5 min/s' },
    { id: '15', label: '15 min/s' },
    { id: '60', label: '1 h/s' },
  ];

  protected readonly span = signal<Span>('24');
  protected readonly speed = signal<Speed>('15');
  /** The faster time runs, the quicker a move plays out, so the map keeps up with the clock. */
  protected readonly tripMs = computed(() => ({ '5': 7000, '15': 5000, '60': 3000 })[this.speed()]);
  protected readonly playing = signal(false);
  private readonly privacy = inject(AtPrivacy);
  protected readonly namesShown = this.privacy.showNames;
  protected readonly pickOrder = PICK_ORDER;

  /** The window ends now; `now` ticks every few seconds, so the window keeps up with live tracking. */
  protected readonly end = computed(() => this.store.now());
  protected readonly start = computed(() => this.end() - Number(this.span()) * HOUR);
  private readonly cursorState = signal<number | null>(null);
  /** The replayed moment, kept inside the window (it opens at the window's start). */
  protected readonly cursor = computed(() => Math.min(this.end(), Math.max(this.start(), this.cursorState() ?? this.start())));

  private readonly assets = computed(() => this.store.assets().filter((asset) => asset.lifecycle !== 'retired'));
  /** Every move in the facility, oldest first, and per asset. */
  private readonly history = computed(() => this.store.movements().slice().sort((a, b) => a.at - b.at));
  private readonly byAsset = computed(() => movesByAsset(this.history()));
  /** Moves applied so far: the map only redraws when the cursor crosses one, not on every frame. */
  private readonly applied = computed(() => countUpTo(this.history(), this.cursor()));

  /** The facility's people and their doorway reads, oldest first, so they replay too. */
  private readonly people = computed(() => this.store.people());
  private readonly visits = computed(() => {
    const ids = new Set(this.people().map((person) => person.id));
    return this.store
      .allVisits()
      .filter((visit) => ids.has(visit.personId))
      .map((visit) => ({ ...visit, at: visit.enteredAt }))
      .sort((a, b) => a.at - b.at);
  });
  private readonly visitsByPerson = computed(() => {
    const out = new Map<string, (PersonVisit & { at: number })[]>();
    for (const visit of this.visits()) out.set(visit.personId, [...(out.get(visit.personId) ?? []), visit]);
    return out;
  });
  private readonly appliedVisits = computed(() => countUpTo(this.visits(), this.cursor()));

  // ── Selection: the same engine as the live map, fed with replayed positions ──────────────────

  /** Which room a picked asset or person was in at the cursor, so the highlight follows the replay. */
  protected readonly selection = new MapSelection((pick) => this.zoneAtCursor(pick));
  protected readonly pickItems = computed(() => {
    const floor = this.store.floorId();
    return mapPickItems(this.store, this.privacy, this.store.zones().filter((zone) => zone.floorId === floor), this.assets(), this.people());
  });

  /** The audit trail for the window, narrowed to what is picked: oldest first. */
  protected readonly trail = computed<TrailEvent[]>(() => {
    const from = this.start();
    const to = this.end();
    const pick = this.selection.pick();
    const names = new Map(this.assets().map((asset) => [asset.id, asset.name]));
    const zoneName = (id: string) => this.store.zoneName(id);
    const forAsset = (id: string, zones: readonly string[]) => !pick || (pick.kind === 'asset' ? pick.id === id : pick.kind === 'person' ? false : zones.includes(pick.id));
    const moves: TrailEvent[] = this.history()
      .filter((move) => move.at >= from && move.at <= to && names.has(move.assetId) && forAsset(move.assetId, [move.fromZoneId, move.toZoneId]))
      .map((move) => ({ id: move.id, at: move.at, assetId: move.assetId, asset: names.get(move.assetId)!, text: `${zoneName(move.fromZoneId)} → ${zoneName(move.toZoneId)}`, icon: 'arrow', move: true }));
    // Moves are drawn from the tracking log; audit "moved" entries would repeat them.
    const audit: TrailEvent[] = this.store
      .auditLog()
      .filter((entry) => entry.action !== 'moved' && entry.at >= from && entry.at <= to && names.has(entry.assetId) && (!pick || (pick.kind === 'asset' && pick.id === entry.assetId)))
      .map((entry) => ({ id: entry.id, at: entry.at, assetId: entry.assetId, asset: names.get(entry.assetId)!, text: `${entry.detail} · ${entry.actor}`, icon: AUDIT_ICON[entry.action], move: false }));
    // People's doorway reads join the trail when a person, or the place they walked into, is picked.
    const people = new Map(this.people().map((person) => [person.id, this.privacy.personLabel(person)]));
    const reads: TrailEvent[] =
      pick && pick.kind !== 'asset'
        ? this.visits()
            .filter((visit) => visit.at >= from && visit.at <= to && (pick.kind === 'person' ? visit.personId === pick.id : visit.zoneId === pick.id))
            .map((visit) => ({ id: visit.id, at: visit.at, assetId: visit.personId, asset: people.get(visit.personId) ?? visit.personId, text: `Entered ${zoneName(visit.zoneId)}`, icon: 'user', move: true }))
        : [];
    return [...moves, ...audit, ...reads].sort((a, b) => a.at - b.at);
  });
  protected readonly moveCount = computed(() => this.trail().filter((event) => event.move).length);
  /** Trail events already replayed; the last of them is the current one. */
  protected readonly reached = computed(() => countUpTo(this.trail(), this.cursor()));

  /** Event markers along the scrubber, as fractions of the window. */
  protected readonly ticks = computed(() => {
    const from = this.start();
    const length = this.end() - from || 1;
    return this.trail().map((event) => ({ id: event.id, left: ((event.at - from) / length) * 100, move: event.move }));
  });
  protected readonly progress = computed(() => ((this.cursor() - this.start()) / (this.end() - this.start() || 1)) * 100);

  protected readonly time = computed(() => clock(this.cursor(), this.store.facility().timeZone));
  protected readonly ago = computed(() => {
    const minutes = Math.round((this.end() - this.cursor()) / MIN);
    if (minutes < 1) return 'Now';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${hours ? `${hours} h ` : ''}${rest ? `${rest} min ` : ''}ago`;
  });

  /** The floor itself, laid out once per floor; only the pins change as the replay runs. */
  protected readonly plan = computed(() => atFloorPlan(this.store, this.store.floor()));

  /** Every asset and person in the zone they were in at the cursor. */
  protected readonly devices = computed<FloorMapDevice[]>(() => {
    const applied = this.applied();
    const cutoff = applied ? this.history()[applied - 1].at : -Infinity;
    const floor = this.store.floor();
    const zones = this.store.zoneById();
    const moves = this.byAsset();
    const devices: FloorMapDevice[] = [];
    for (const asset of this.assets()) {
      const zone = zones.get(zoneAt(asset.zoneId, moves.get(asset.id) ?? [], cutoff));
      if (!zone || zone.floorId !== floor.id) continue;
      devices.push({
        id: asset.id,
        name: asset.name,
        type: isVehicle(asset) ? 'vehicle' : asset.critical ? 'asset-critical' : 'asset',
        icon: categoryMeta(this.store.kind(), asset.category).icon,
        ...assetModel(asset),
        roomId: zone.id,
        position: pointInZone(asset, zone),
        online: true,
        reading: zone.name,
      });
    }
    const reads = this.appliedVisits();
    const readCutoff = reads ? this.visits()[reads - 1].at : -Infinity;
    for (const person of this.people()) {
      const zone = zones.get(this.personZoneAt(person.id, person.zoneId, readCutoff));
      if (!zone || zone.floorId !== floor.id) continue;
      devices.push({
        id: person.id,
        name: this.privacy.personLabel(person),
        type: 'person',
        ...(person.role === 'staff' && this.store.kind() === 'warehouse' ? { model: 'worker' as const } : {}),
        roomId: zone.id,
        position: pointInZone(person, zone),
        online: true,
        reading: zone.name,
      });
    }
    return devices;
  });

  /**
   * The zone a person's doorway reads put them in by `cutoff` (the last read the replay has passed, so
   * this only changes when the cursor crosses a read); their current zone when they have no reads.
   */
  private personZoneAt(personId: string, current: string, cutoff: number): string {
    const visits = this.visitsByPerson().get(personId) ?? [];
    let zone = visits.length ? visits[0].zoneId : current;
    for (const visit of visits) if (visit.at <= cutoff) zone = visit.zoneId;
    return zone;
  }

  private zoneAtCursor(pick: MapPick): string | null {
    return this.devices().find((device) => device.id === pick.id)?.roomId ?? null;
  }

  /** Where a picked asset or person was at the cursor, across floors (`devices` only holds the floor on show). */
  private floorAtCursor(pick: MapPick): string | null {
    const zones = this.store.zoneById();
    if (pick.kind === 'asset') {
      const asset = this.assets().find((item) => item.id === pick.id);
      if (!asset) return null;
      const applied = this.applied();
      const cutoff = applied ? this.history()[applied - 1].at : -Infinity;
      return zones.get(zoneAt(asset.zoneId, this.byAsset().get(asset.id) ?? [], cutoff))?.floorId ?? null;
    }
    if (pick.kind === 'person') {
      const person = this.people().find((item) => item.id === pick.id);
      const reads = this.appliedVisits();
      const cutoff = reads ? this.visits()[reads - 1].at : -Infinity;
      return person ? (zones.get(this.personZoneAt(person.id, person.zoneId, cutoff))?.floorId ?? null) : null;
    }
    return zones.get(pick.id)?.floorId ?? null;
  }

  /** Zones shaded by how many of the replayed assets were in them at the cursor. */
  protected readonly overlays = computed(() => {
    const counts = new Map<string, number>();
    for (const device of this.devices()) if (device.roomId) counts.set(device.roomId, (counts.get(device.roomId) ?? 0) + 1);
    const most = Math.max(1, ...counts.values());
    const out: Record<string, FloorMapOverlay> = {};
    for (const room of this.plan().rooms) {
      const count = counts.get(room.id) ?? 0;
      out[room.id] = { fill: 'var(--ink)', strength: 0.015 + (count / most) * 0.1, value: `${count} ${count === 1 ? 'asset' : 'assets'}` };
    }
    return out;
  });

  private frame = 0;

  constructor() {
    // A new window starts the replay over, paused at its start.
    effect(() => {
      this.span();
      untracked(() => this.reset());
    });
    // Follow what is picked to whichever floor it was on at the cursor (the replay keeps running).
    effect(() => {
      const pick = this.selection.pick();
      this.applied();
      this.appliedVisits();
      if (!pick) return;
      untracked(() => {
        const floorId = this.floorAtCursor(pick);
        if (floorId && floorId !== this.store.floorId()) {
          this.store.setFloor(floorId);
          this.selection.refocus();
        }
      });
    });
    // Keep the current trail event in view while it plays.
    effect(() => {
      this.reached();
      requestAnimationFrame(() => {
        const list = this.host.querySelector<HTMLElement>('.pb-trail');
        const current = list?.querySelector<HTMLElement>('[data-current]');
        if (!list || !current) return;
        const top = current.offsetTop - list.offsetTop;
        if (top < list.scrollTop || top + current.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = top - list.clientHeight / 2 + current.offsetHeight / 2;
        }
      });
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
  }

  protected toggle(): void {
    if (this.playing()) this.pause();
    else this.play();
  }

  protected play(): void {
    if (this.cursor() >= this.end()) this.cursorState.set(this.start());
    this.playing.set(true);
    let last = performance.now();
    // Outside Angular: one cursor write per frame; the signals schedule the redraw.
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        if (!this.playing()) return;
        // After a stall (a busy or hidden tab) the replay picks up where it was, rather than skipping an hour of moves.
        const next = this.cursor() + (Math.min(now - last, LONGEST_FRAME_MS) / 1000) * Number(this.speed()) * MIN;
        last = now;
        if (next >= this.end()) {
          this.cursorState.set(this.end());
          this.playing.set(false);
          return;
        }
        this.cursorState.set(next);
        this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    });
  }

  protected pause(): void {
    this.playing.set(false);
    cancelAnimationFrame(this.frame);
  }

  protected reset(): void {
    this.pause();
    this.cursorState.set(null);
  }

  protected seek(at: number): void {
    this.cursorState.set(at);
  }

  /** Jump to an event in the trail, paused there. */
  protected jumpTo(event: TrailEvent): void {
    this.pause();
    this.cursorState.set(event.at);
  }

  /** Step to the previous or next event. */
  protected step(direction: -1 | 1): void {
    this.pause();
    const trail = this.trail();
    const reached = this.reached();
    const target = direction > 0 ? trail[reached] : trail[reached - 2];
    this.cursorState.set(target ? target.at : direction > 0 ? this.end() : this.start());
  }

  /** A pin's "Follow": isolate that asset or person on the map, without touching the timeline. */
  protected follow(id: string): void {
    const kind = this.assets().some((asset) => asset.id === id) ? 'asset' : this.people().some((person) => person.id === id) ? 'person' : null;
    if (kind) this.selection.select({ kind, id });
  }

  protected pickItem(item: FindItem | null): void {
    this.selection.select(item ? parsePick(item.id) : null);
  }

  protected eventTime(at: number): string {
    return clock(at, this.store.facility().timeZone);
  }
}
