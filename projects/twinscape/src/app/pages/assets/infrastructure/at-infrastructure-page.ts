import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Modal, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ReaderEditor } from './reader-editor';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetDrawer } from '../workspace/asset-drawer';
import { Asset, Reader } from '../workspace/at.model';
import { CONNECTIVITY, TECH, TECHS, ago, grouped, stamp } from '../workspace/at.format';

/**
 * Infrastructure: the BLE gateways and RFID gates that locate tags, and the tags themselves. Offline
 * readers and zones with no coverage explain offline assets; tags not reporting are listed beside the
 * state of the reader in their zone, so it is clear whether the tag or the reader needs a look.
 */
@Component({
  selector: 'app-at-infrastructure-page',
  imports: [Modal, TsIcon, AtPageHeader, AssetDrawer, ReaderEditor],
  templateUrl: './at-infrastructure-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtInfrastructurePage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly tech = TECH;
  protected readonly connectivity = CONNECTIVITY;
  protected readonly ago = ago;
  protected readonly grouped = grouped;

  protected readonly highlight = signal<string | null>(null);
  protected readonly openId = signal<string | null>(null);
  private readonly toast = inject(Toaster);
  /** undefined = form closed, null = adding a new reader. */
  protected readonly editingReader = signal<Reader | null | undefined>(undefined);
  protected readonly removingReader = signal<Reader | null>(null);

  constructor() {
    effect(() => {
      const id = this.query().get('reader');
      untracked(() => this.highlight.set(id));
    });
  }

  protected readonly readers = computed(() =>
    this.store
      .readers()
      .slice()
      .sort((a, b) => Number(this.store.readerStatus(b) === 'offline') - Number(this.store.readerStatus(a) === 'offline') || a.name.localeCompare(b.name)),
  );

  private readonly coveredZones = computed(() => new Set(this.store.readers().filter((reader) => this.store.readerStatus(reader) === 'online').map((reader) => reader.zoneId)));

  protected readonly gaps = computed(() => this.store.zones().filter((zone) => zone.kind !== 'corridor' && !this.coveredZones().has(zone.id)));

  /** Tags that stopped reporting, longest silent first, with whether their zone still has a working reader. */
  protected readonly silentTags = computed(() =>
    this.store
      .activeAssets()
      .filter((asset) => this.store.connectivity(asset) === 'offline')
      .sort((a, b) => a.lastSeenAt - b.lastSeenAt)
      .map((asset) => ({ asset, covered: this.coveredZones().has(asset.zoneId) })),
  );

  protected readonly figures = computed(() => {
    const summary = this.store.summary();
    return { readers: summary.readers, readersOffline: summary.readersOffline, tags: summary.total, tagsOffline: summary.offline };
  });

  protected readonly techMix = computed(() => TECHS.map((key) => ({ key, ...TECH[key], count: this.store.activeAssets().filter((asset) => asset.tech === key).length, readers: this.store.readers().filter((reader) => reader.tech === key).length })));

  protected stampOf(at: number): string {
    return stamp(at, this.store.facility().timeZone);
  }

  protected onReaderSaved(reader: Reader): void {
    this.toast.success(this.editingReader() ? 'Reader saved' : 'Reader added', reader.name);
    this.editingReader.set(undefined);
    this.highlight.set(reader.id);
  }

  protected removeReader(): void {
    const reader = this.removingReader();
    if (!reader) return;
    this.store.removeReader(reader.id);
    this.removingReader.set(null);
    this.toast.success('Reader removed', reader.name);
  }
}
