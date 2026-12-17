import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { TsIcon } from '../icon';
import { TsLightColor, lightColorName } from '../light-color/light-color';
import { Switch } from '@iotility/shared-ui';
import { TsFloorDeviceIcon } from './floor-device-icon';
import { FLOOR_DEVICE_TYPES, floorDeviceType, isFloorLight } from './floor-map.devices';
import { CHIP, FLOOR_MARGIN, SceneRoom, buildFloorScene } from './floor-map.layout';
import { FloorMapData, FloorMapDevice, FloorMapOverlay, FloorMapTone } from './floor-map.model';

const TONES: readonly { readonly id: FloorMapTone; readonly label: string }[] = [
  { id: 'midnight', label: 'Midnight' },
  { id: 'indigo', label: 'Indigo' },
  { id: 'violet', label: 'Violet' },
];

/**
 * Blueprint-style floor map. It knows nothing about the page or its store: give it any
 * `FloorMapData` and it draws the walls, doors, windows, furniture and devices. Rooms can be
 * selected, device types filtered, and switchable devices turned on and off in place.
 */
@Component({
  selector: 'ts-floor-map',
  imports: [TsFloorDeviceIcon, TsIcon, TsLightColor, Switch],
  templateUrl: './floor-map.html',
  styleUrl: './floor-map.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': 'tone()',
    '[class.fullscreen]': 'fullscreen()',
    '(document:fullscreenchange)': 'syncFullscreen()',
    '(document:keydown.escape)': 'closeDevice()',
    '(document:pointerdown)': 'dismiss($event)',
  },
})
export class TsFloorMap {
  readonly data = input.required<FloorMapData>();
  /** Live readings to tint each room with, by room id. */
  readonly overlays = input<Readonly<Record<string, FloorMapOverlay>>>({});
  readonly selectedRoomId = input<string | null>(null);
  readonly canControl = input(true);
  readonly toolbar = input(true);
  readonly tone = model<FloorMapTone>('midnight');
  readonly roomSelected = output<string>();
  readonly deviceToggled = output<{ readonly id: string; readonly on: boolean }>();
  readonly deviceColored = output<{ readonly id: string; readonly color: string }>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly tones = TONES;
  protected readonly chip = CHIP;
  protected readonly fullscreen = signal(false);
  protected readonly canFullscreen = document.fullscreenEnabled;
  protected readonly hidden = signal<ReadonlySet<string>>(new Set());
  protected readonly openDeviceId = signal<string | null>(null);
  protected readonly hoverRoom = signal<SceneRoom | null>(null);

  protected readonly scene = computed(() => buildFloorScene(this.data()));
  private readonly floorId = computed(() => this.data().id);
  protected readonly keys = computed(() => [this.floorId()]);
  protected readonly frame = computed(() => {
    const { width, height } = this.scene();
    return { x: -FLOOR_MARGIN, y: -FLOOR_MARGIN, w: width + FLOOR_MARGIN * 2, h: height + FLOOR_MARGIN * 2 };
  });

  /** One filter per device type on this floor, in registry order. */
  protected readonly filters = computed(() => {
    const counts = new Map<string, number>();
    for (const device of this.data().devices ?? []) counts.set(device.type, (counts.get(device.type) ?? 0) + 1);
    const order = Object.keys(FLOOR_DEVICE_TYPES);
    const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
    return [...counts].map(([type, count]) => ({ type, count, label: floorDeviceType(type).label })).sort((a, b) => rank(a.type) - rank(b.type));
  });

  protected readonly devices = computed(() => {
    const places = this.scene().devices;
    return (this.data().devices ?? []).flatMap((device) => {
      const place = places.get(device.id);
      return place && !this.hidden().has(device.type) ? [{ device, place }] : [];
    });
  });
  protected readonly lit = computed(() => this.devices().filter(({ device }) => isFloorLight(device.type) && device.on && device.online));
  protected readonly glowColors = computed(() => [...new Set(this.lit().flatMap(({ device }) => device.color ?? []))]);
  /** Rooms lit in colour, outlined in it like a light strip along the walls. */
  protected readonly colorRooms = computed(() =>
    this.lit().flatMap(({ device }) => {
      const room = device.color ? this.scene().rooms.find((entry) => entry.id === device.roomId) : undefined;
      return room ? [{ id: device.id, path: room.path, color: device.color }] : [];
    }),
  );

  protected readonly openDevice = computed(() => {
    const entry = this.devices().find(({ device }) => device.id === this.openDeviceId());
    if (!entry) return null;
    const frame = this.frame();
    const left = ((entry.place.x - frame.x) / frame.w) * 100;
    const top = ((entry.place.y - frame.y) / frame.h) * 100;
    return {
      device: entry.device,
      room: this.data().rooms.find((room) => room.id === entry.device.roomId) ?? null,
      left,
      top,
      align: left < 18 ? 'start' : left > 82 ? 'end' : 'middle',
      below: top < 45,
    };
  });

  protected readonly tip = computed(() => {
    const room = this.hoverRoom();
    const lines = room && this.overlays()[room.id]?.tooltip;
    if (!room || !lines?.length || this.openDeviceId()) return null;
    const frame = this.frame();
    return { name: room.name, lines, left: ((room.marker.x - frame.x) / frame.w) * 100, top: ((room.marker.y - frame.y) / frame.h) * 100 };
  });

  constructor() {
    effect(() => {
      this.floorId();
      untracked(() => {
        this.openDeviceId.set(null);
        this.hoverRoom.set(null);
      });
    });
  }

  protected value(room: SceneRoom): string {
    const value = this.overlays()[room.id]?.value ?? '';
    return value.length <= room.value.maxChars ? value : '';
  }

  protected deviceLabel(device: FloorMapDevice): string {
    return [device.name, device.online ? null : 'offline', device.alarm ? 'alarm' : null, device.on === undefined ? null : device.on ? 'on' : 'off', device.on && device.color ? lightColorName(device.color) : null, device.reading]
      .filter(Boolean)
      .join(', ');
  }

  protected toggleType(type: string): void {
    this.hidden.update((hidden) => {
      const next = new Set(hidden);
      if (!next.delete(type)) next.add(type);
      return next;
    });
  }

  protected chooseRoom(room: SceneRoom, event?: Event): void {
    event?.preventDefault();
    this.closeDevice();
    this.roomSelected.emit(room.id);
  }

  protected chooseDevice(id: string, event: Event): void {
    event.preventDefault();
    this.openDeviceId.set(this.openDeviceId() === id ? null : id);
  }

  /** Room details live on the page, so leave full screen to show them. */
  protected openRoom(id: string): void {
    this.closeDevice();
    if (this.fullscreen()) this.toggleFullscreen();
    if (id !== this.selectedRoomId()) this.roomSelected.emit(id);
  }

  protected closeDevice(): void {
    this.openDeviceId.set(null);
  }

  protected dismiss(event: Event): void {
    if (this.openDeviceId() && !(event.target as Element).closest('.device, .pop')) this.closeDevice();
  }

  protected toggleFullscreen(): void {
    void (document.fullscreenElement ? document.exitFullscreen() : this.host.nativeElement.requestFullscreen());
  }

  protected syncFullscreen(): void {
    this.fullscreen.set(document.fullscreenElement === this.host.nativeElement);
  }
}
