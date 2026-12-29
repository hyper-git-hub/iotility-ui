import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { Asset, DisposalMethod } from './at.model';
import { AssetStore } from './at-store';
import { DISPOSAL_METHOD } from './at.format';
import { TsSelect } from '../../../shared/ui/select/select';

/** Lifecycle actions on one asset. Disposal is the only one left: assets aren't checked out to people. */
export type AssetAction = { readonly kind: 'dispose'; readonly asset: Asset };

/**
 * The disposal request for an asset. The form validates before it calls the store, and the store
 * writes the audit entry, so any page can offer the action with the same rules.
 */
@Component({
  selector: 'at-asset-dialog',
  imports: [Modal, TsSelect],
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
  protected readonly submitted = signal(false);
  protected readonly note = signal('');
  protected readonly method = signal<DisposalMethod>('recycle');

  protected readonly errors = computed(() => {
    const errors: Record<string, string> = {};
    if (this.view() && this.note().trim().length < 10) errors['note'] = 'Give the reason in a sentence (at least 10 characters).';
    return errors;
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);

  constructor() {
    effect(() => {
      const action = this.action();
      untracked(() => {
        if (!action) return;
        this.view.set(action);
        this.submitted.set(false);
        this.note.set('');
        this.method.set('recycle');
      });
    });
  }

  protected setMethod(id: string): void {
    const pick = this.methods.find((option) => option.id === id);
    if (pick) this.method.set(pick.id);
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
    this.store.requestDisposal(action.asset.id, this.note().trim(), this.method());
    this.toast.success('Disposal requested', 'An administrator other than you must approve it');
    this.closed.emit();
  }
}
