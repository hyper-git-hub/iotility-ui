import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { Asset, TrackingTech } from './at.model';
import { AssetDraft, AssetStore } from './at-store';
import { DAY, TECH } from './at.format';

const DATE = (at: number) => new Date(at).toISOString().slice(0, 10);

/**
 * Register a new asset or edit one: identity, tag, ownership, home zone, value and service
 * interval. The tag must be unique across every facility, since one physical tag can only be on
 * one thing.
 */
@Component({
  selector: 'at-asset-editor',
  imports: [Modal],
  templateUrl: './asset-editor.html',
  styleUrl: './asset-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssetEditor {
  /** null opens an empty form; undefined keeps it closed. */
  readonly asset = input<Asset | null | undefined>(undefined);
  readonly closed = output<void>();
  readonly saved = output<string>();

  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  protected readonly techs = Object.entries(TECH) as [TrackingTech, (typeof TECH)[TrackingTech]][];
  protected readonly categoryList = computed(() => Object.entries(this.store.categories()));

  protected readonly editing = signal<Asset | null>(null);
  protected readonly submitted = signal(false);
  protected readonly name = signal('');
  protected readonly category = signal('');
  protected readonly tagId = signal('');
  protected readonly tech = signal<TrackingTech>('ble');
  protected readonly serial = signal('');
  protected readonly model = signal('');
  protected readonly maker = signal('');
  protected readonly owner = signal('');
  protected readonly clientId = signal('');
  protected readonly zoneId = signal('');
  protected readonly critical = signal(false);
  protected readonly cost = signal('');
  protected readonly purchased = signal('');
  protected readonly warranty = signal('');
  protected readonly serviceDays = signal('');

  protected readonly errors = computed(() => {
    const errors: Record<string, string> = {};
    if (!this.name().trim()) errors['name'] = 'Name is required';
    const tag = this.tagId().trim().toLowerCase();
    if (!tag) errors['tag'] = 'Tag ID is required';
    else if (this.tagTaken(tag)) errors['tag'] = 'This tag is already on another asset';
    if (!this.zoneId()) errors['zone'] = 'Pick the zone it belongs in';
    if (this.cost() && !(Number(this.cost()) >= 0)) errors['cost'] = 'Enter 0 or more';
    if (this.serviceDays() && !(Number(this.serviceDays()) >= 7)) errors['service'] = 'At least 7 days, or leave empty';
    if (Date.parse(this.warranty()) < Date.parse(this.purchased())) errors['warranty'] = 'Warranty ends before purchase';
    return errors;
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);

  constructor() {
    effect(() => {
      const asset = this.asset();
      untracked(() => {
        if (asset === undefined) return;
        this.editing.set(asset);
        this.fill(asset);
      });
    });
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected error(key: string): string {
    return this.submitted() ? (this.errors()[key] ?? '') : '';
  }

  protected save(): void {
    this.submitted.set(true);
    if (this.invalid() || !this.store.canManage()) return;
    const draft: AssetDraft = {
      name: this.name().trim(),
      category: this.category(),
      tagId: this.tagId().trim(),
      tech: this.tech(),
      serial: this.serial().trim(),
      model: this.model().trim(),
      manufacturer: this.maker().trim(),
      owner: this.clientId() ? (this.store.clientById().get(this.clientId())?.name ?? this.owner().trim()) : this.owner().trim() || this.store.facility().short,
      clientId: this.clientId() || undefined,
      homeZoneId: this.zoneId(),
      critical: this.critical(),
      cost: Number(this.cost()) || 0,
      purchasedAt: Date.parse(this.purchased()) || Date.now(),
      warrantyUntil: Date.parse(this.warranty()) || Date.now() + 365 * DAY,
      serviceEveryDays: this.serviceDays() ? Number(this.serviceDays()) : null,
    };
    const current = this.editing();
    if (current) {
      this.store.updateAsset(current.id, draft);
      this.toast.success('Asset saved', draft.name);
      this.saved.emit(current.id);
    } else {
      const created = this.store.addAsset(draft);
      this.toast.success('Asset registered', `${draft.name} · ${draft.tagId}`);
      this.saved.emit(created.id);
    }
    this.closed.emit();
  }

  private tagTaken(tag: string): boolean {
    const current = this.editing();
    return this.store.allTags().some((entry) => entry.tag === tag && entry.id !== current?.id);
  }

  private fill(asset: Asset | null): void {
    const categories = Object.keys(this.store.categories());
    this.submitted.set(false);
    this.name.set(asset?.name ?? '');
    this.category.set(asset?.category ?? categories[0]);
    this.tagId.set(asset?.tagId ?? '');
    this.tech.set(asset?.tech ?? 'ble');
    this.serial.set(asset?.serial ?? '');
    this.model.set(asset?.model ?? '');
    this.maker.set(asset?.manufacturer ?? '');
    this.owner.set(asset?.owner ?? '');
    this.clientId.set(asset?.clientId ?? '');
    this.zoneId.set(asset?.homeZoneId ?? '');
    this.critical.set(asset?.critical ?? false);
    this.cost.set(asset ? String(asset.cost) : '');
    this.purchased.set(DATE(asset?.purchasedAt ?? Date.now()));
    this.warranty.set(DATE(asset?.warrantyUntil ?? Date.now() + 2 * 365 * DAY));
    this.serviceDays.set(asset?.serviceEveryDays ? String(asset.serviceEveryDays) : '');
  }
}
