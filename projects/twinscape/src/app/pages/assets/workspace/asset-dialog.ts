import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Toaster, DateTimePicker } from '@iotility/shared-ui';
import { Asset, DisposalMethod } from './at.model';
import { AssetStore } from './at-store';
import { DAY, DISPOSAL_METHOD } from './at.format';
import { TsSelect } from '../../../shared/ui/select/select';

export type AssetAction =
  | { readonly kind: 'checkout'; readonly asset: Asset }
  | { readonly kind: 'checkin'; readonly asset: Asset }
  | { readonly kind: 'extend'; readonly asset: Asset }
  | { readonly kind: 'dispose'; readonly asset: Asset };

const TITLE: Readonly<Record<AssetAction['kind'], string>> = {
  checkout: 'Check out',
  checkin: 'Check in',
  extend: 'Change return date',
  dispose: 'Request disposal',
};

/** `yyyy-mm-ddThh:mm` in local time, the format datetime-local inputs read and write. */
function localInput(at: number): string {
  const date = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

/**
 * One dialog for every lifecycle action on an asset. Each form validates before it calls the store,
 * and the store writes the audit entry, so any page can offer the same actions with the same rules.
 */
@Component({
  selector: 'at-asset-dialog',
  imports: [Modal, DateTimePicker, TsSelect],
  templateUrl: './asset-dialog.html',
  styleUrl: './asset-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssetDialog {
  readonly action = input<AssetAction | null>(null);
  readonly closed = output<void>();

  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  protected readonly methods = (Object.entries(DISPOSAL_METHOD) as [DisposalMethod, string][]).map(([id, label]) => ({ id, label }));

  /** Kept while the dialog closes so its content doesn't vanish mid-animation. */
  protected readonly view = signal<AssetAction | null>(null);
  protected readonly title = computed(() => (this.view() ? TITLE[this.view()!.kind] : ''));
  protected readonly submitted = signal(false);

  protected readonly holder = signal('');
  protected readonly holderRole = signal('');
  protected readonly department = signal('');
  protected readonly due = signal('');
  protected readonly note = signal('');
  protected readonly method = signal<DisposalMethod>('recycle');
  protected setMethod(id: string): void {
    const pick = this.methods.find((option) => option.id === id);
    if (pick) this.method.set(pick.id);
  }

  protected readonly errors = computed(() => {
    const action = this.view();
    const errors: Record<string, string> = {};
    if (!action) return errors;
    const due = Date.parse(this.due());
    if (action.kind === 'checkout') {
      if (!this.holder().trim()) errors['holder'] = 'Enter who is taking it.';
      if (!this.department().trim()) errors['department'] = 'Enter their department.';
    }
    if (action.kind === 'checkout' || action.kind === 'extend') {
      if (Number.isNaN(due)) errors['due'] = 'Choose a return date.';
      else if (due <= Date.now()) errors['due'] = 'Choose a return date in the future.';
    }
    if (action.kind === 'dispose' && this.note().trim().length < 10) errors['note'] = 'Give the reason in a sentence (at least 10 characters).';
    return errors;
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);

  constructor() {
    effect(() => {
      const action = this.action();
      untracked(() => {
        if (!action) return;
        this.view.set(action);
        this.reset(action);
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
    const action = this.view();
    if (!action || this.invalid() || !this.store.canManage()) return;
    const asset = action.asset;
    switch (action.kind) {
      case 'checkout':
        this.store.checkOut(asset.id, { holder: this.holder().trim(), holderRole: this.holderRole().trim() || 'Staff', department: this.department().trim(), dueAt: Date.parse(this.due()), note: this.note().trim() || undefined });
        this.toast.success('Checked out', `${asset.name} → ${this.holder().trim()}`);
        break;
      case 'checkin':
        this.store.checkIn(asset.id);
        this.toast.success('Checked in', `${asset.name} is available`);
        break;
      case 'extend':
        this.store.extendDue(asset.id, Date.parse(this.due()));
        this.toast.success('Return date changed', asset.name);
        break;
      case 'dispose':
        this.store.requestDisposal(asset.id, this.note().trim(), this.method());
        this.toast.success('Disposal requested', 'An administrator other than you must approve it');
        break;
    }
    this.closed.emit();
  }

  private reset(action: AssetAction): void {
    this.submitted.set(false);
    this.holder.set('');
    this.holderRole.set('');
    this.department.set(action.asset.owner);
    this.note.set('');
    this.method.set('recycle');
    const due = action.kind === 'extend' && action.asset.custody ? Math.max(action.asset.custody.dueAt, Date.now()) + DAY : Date.now() + DAY;
    this.due.set(localInput(due));
  }
}
