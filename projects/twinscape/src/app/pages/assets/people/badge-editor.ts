import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { AssetStore } from '../workspace/at-store';
import { Person } from '../workspace/at.model';

/** Issue a passive RFID badge to a staff member, so the doorway readers can follow them. */
@Component({
  selector: 'at-badge-editor',
  imports: [Modal],
  templateUrl: './badge-editor.html',
  styleUrls: ['../workspace/asset-dialog.css', '../zones/safety-zone-editor.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BadgeEditor {
  protected readonly store = inject(AssetStore);
  readonly open = input(false);
  readonly closed = output<void>();
  readonly issued = output<Person>();

  protected readonly name = signal('');
  protected readonly detail = signal('');
  protected readonly tagId = signal('');
  /** Kept in pick order: the first zone ticked is where the person starts. */
  protected readonly zoneIds = signal<readonly string[]>([]);
  protected readonly tried = signal(false);

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Enter the staff member’s full name.' : ''));
  protected readonly detailError = computed(() => (this.tried() && !this.detail().trim() ? 'Enter their job title, e.g. “Forklift operator”.' : ''));
  protected readonly tagError = computed(() => {
    if (!this.tried()) return '';
    const tag = this.tagId().trim();
    if (!tag) return 'Enter the ID printed on the badge.';
    return this.store.isTagInUse(tag) ? 'This tag is already issued. Use another badge.' : '';
  });
  protected readonly zonesError = computed(() => (this.tried() && !this.zoneIds().length ? 'Pick at least one zone they work in.' : ''));
  protected readonly invalid = computed(() => !!(this.nameError() || this.detailError() || this.tagError() || this.zonesError()));

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  protected toggle(zoneId: string): void {
    this.zoneIds.update((ids) => (ids.includes(zoneId) ? ids.filter((id) => id !== zoneId) : [...ids, zoneId]));
  }

  protected save(): void {
    this.tried.set(true);
    if (this.invalid()) return;
    this.issued.emit(this.store.issueBadge({ name: this.name().trim(), detail: this.detail().trim(), tagId: this.tagId().trim(), zoneIds: this.zoneIds() }));
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  private reset(): void {
    this.name.set('');
    this.detail.set('');
    this.tagId.set('');
    this.zoneIds.set([]);
    this.tried.set(false);
  }
}
