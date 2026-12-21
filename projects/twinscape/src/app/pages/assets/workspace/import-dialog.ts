import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TrackingTech } from './at.model';
import { AssetDraft, AssetStore, ImportResult } from './at-store';
import { DAY, TECH, downloadText, parseCsv, toCsv } from './at.format';
import { REGISTER_COLUMNS } from './at-export';

interface ParsedRow {
  readonly draft: AssetDraft;
  readonly problem: string | null;
}

/**
 * Bulk registration from a CSV. Rows are checked before anything is added and shown with the reason
 * a row would be skipped, so a bad file never half-imports silently.
 */
@Component({
  selector: 'at-import-dialog',
  imports: [Modal, TsIcon],
  templateUrl: './import-dialog.html',
  styleUrl: './asset-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportDialog {
  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);

  protected readonly fileName = signal('');
  protected readonly rows = signal<readonly ParsedRow[]>([]);
  protected readonly readError = signal('');
  protected readonly result = signal<ImportResult | null>(null);
  protected readonly valid = computed(() => this.rows().filter((row) => !row.problem));
  protected readonly invalid = computed(() => this.rows().filter((row) => row.problem));

  protected template(): void {
    const zone = this.store.zones().find((item) => item.kind !== 'corridor')?.name ?? '';
    const category = Object.keys(this.store.categories())[0] ?? '';
    const example = ['Example asset', category, 'TAG-0001', 'ble', 'SN-0001', 'Model', 'Maker', 'Department', zone, 1000, '2025-01-15', '2028-01-15', 180, 'no'];
    downloadText('asset-import-template.csv', toCsv([[...REGISTER_COLUMNS], example]));
  }

  protected async pick(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    (event.target as HTMLInputElement).value = '';
    if (!file) return;
    this.reset();
    this.fileName.set(file.name);
    try {
      const records = parseCsv(await file.text());
      if (!records.length) this.readError.set('The file has no rows under its header.');
      else if (!('name' in records[0]) || !('tag' in records[0])) this.readError.set('The header must include at least "name" and "tag". Download the template to see every column.');
      else this.rows.set(records.map((record) => this.parse(record)));
    } catch {
      this.readError.set('The file could not be read. Save it as CSV (UTF-8) and try again.');
    }
  }

  protected confirm(): void {
    const result = this.store.importAssets(this.valid().map((row) => row.draft));
    this.result.set({ added: result.added, skipped: [...this.invalid().map((row) => `${row.draft.name || 'Unnamed'}: ${row.problem}`), ...result.skipped] });
    this.rows.set([]);
    if (result.added) this.toast.success('Assets imported', `${result.added} added to ${this.store.facility().short}`);
  }

  protected close(): void {
    this.reset();
    this.fileName.set('');
    this.closed.emit();
  }

  private reset(): void {
    this.rows.set([]);
    this.readError.set('');
    this.result.set(null);
  }

  private parse(record: Record<string, string>): ParsedRow {
    const zone = this.store.zones().find((item) => item.name.toLowerCase() === (record['zone'] ?? '').toLowerCase() || item.id === record['zone']);
    const categories = this.store.categories();
    const category = Object.keys(categories).find((key) => key === record['category'] || categories[key].label.toLowerCase() === (record['category'] ?? '').toLowerCase());
    const tech = (record['tech'] ?? 'ble').toLowerCase() as TrackingTech;
    const purchased = Date.parse(record['purchased'] ?? '');
    const warranty = Date.parse(record['warranty'] ?? '');
    const cost = Number(record['cost'] || 0);
    const service = record['service_days'] ? Number(record['service_days']) : null;
    const now = Date.now();
    const draft: AssetDraft = {
      name: record['name'] ?? '',
      category: category ?? '',
      tagId: (record['tag'] ?? '').toUpperCase(),
      tech: tech in TECH ? tech : 'ble',
      serial: record['serial'] ?? '',
      model: record['model'] ?? '',
      manufacturer: record['manufacturer'] ?? '',
      owner: record['owner'] ?? '',
      homeZoneId: zone?.id ?? '',
      critical: /^(yes|true|1)$/i.test(record['critical'] ?? ''),
      cost: Number.isFinite(cost) ? cost : 0,
      purchasedAt: Number.isFinite(purchased) ? purchased : now,
      warrantyUntil: Number.isFinite(warranty) ? warranty : now + 365 * DAY,
      serviceEveryDays: service && service > 0 ? service : null,
    };
    return { draft, problem: this.problemOf(draft, record) };
  }

  private problemOf(draft: AssetDraft, record: Record<string, string>): string | null {
    if (!draft.name.trim()) return 'name is missing';
    if (!draft.tagId.trim()) return 'tag is missing';
    if (!draft.category) return `unknown category "${record['category'] ?? ''}"`;
    if (!draft.homeZoneId) return `unknown zone "${record['zone'] ?? ''}"`;
    if (record['tech'] && !(record['tech'].toLowerCase() in TECH)) return `unknown tech "${record['tech']}"`;
    if (draft.cost < 0 || !Number.isFinite(Number(record['cost'] || 0))) return 'cost must be a positive number';
    if (draft.warrantyUntil < draft.purchasedAt) return 'warranty ends before purchase';
    const tag = draft.tagId.toLowerCase();
    if (this.store.allTags().some((item) => item.tag === tag)) return `tag ${draft.tagId} is already registered`;
    return null;
  }
}
