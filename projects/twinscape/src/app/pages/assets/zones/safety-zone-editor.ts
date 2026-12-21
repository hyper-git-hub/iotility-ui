import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { AssetStore } from '../workspace/at-store';
import { SafetyRule, SafetyZone } from '../workspace/at.model';

/**
 * Create or edit a safety rule: a set of zones, whether tags must stay in or out, and which assets
 * (by category) or people it covers. It starts evaluating as soon as it is saved and active.
 */
@Component({
  selector: 'at-safety-zone-editor',
  imports: [Modal],
  templateUrl: './safety-zone-editor.html',
  styleUrls: ['../workspace/asset-dialog.css', './safety-zone-editor.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SafetyZoneEditor {
  /** null opens an empty rule; undefined keeps it closed. */
  readonly rule = input<SafetyZone | null | undefined>(undefined);
  readonly closed = output<void>();

  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);

  protected readonly submitted = signal(false);
  protected readonly name = signal('');
  protected readonly kind = signal<SafetyRule>('keep-in');
  protected readonly appliesTo = signal<SafetyZone['appliesTo']>('assets');
  protected readonly zoneIds = signal<ReadonlySet<string>>(new Set());
  protected readonly categories = signal<ReadonlySet<string>>(new Set());
  protected readonly active = signal(true);

  protected readonly categoryList = computed(() => Object.entries(this.store.categories()));
  protected readonly errors = computed(() => ({
    name: this.name().trim() ? '' : 'Give the rule a name people will recognise in alerts.',
    zones: this.zoneIds().size ? '' : 'Pick at least one zone.',
  }));
  protected readonly invalid = computed(() => Object.values(this.errors()).some(Boolean));

  constructor() {
    effect(() => {
      const rule = this.rule();
      if (rule === undefined) return;
      untracked(() => {
        this.submitted.set(false);
        this.name.set(rule?.name ?? '');
        this.kind.set(rule?.rule ?? 'keep-in');
        this.appliesTo.set(rule?.appliesTo ?? 'assets');
        this.zoneIds.set(new Set(rule?.zoneIds ?? []));
        this.categories.set(new Set(rule?.categories ?? []));
        this.active.set(rule?.active ?? true);
      });
    });
  }

  protected error(key: 'name' | 'zones'): string {
    return this.submitted() ? this.errors()[key] : '';
  }

  protected toggle(target: 'zones' | 'categories', id: string): void {
    const state = target === 'zones' ? this.zoneIds : this.categories;
    state.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected save(): void {
    this.submitted.set(true);
    if (this.invalid() || !this.store.canManage()) return;
    const existing = this.rule();
    this.store.saveSafetyZone({
      ...(existing ? { id: existing.id } : {}),
      name: this.name().trim(),
      rule: this.kind(),
      appliesTo: this.appliesTo(),
      zoneIds: [...this.zoneIds()],
      categories: this.appliesTo() === 'assets' ? [...this.categories()] : [],
      active: this.active(),
    });
    this.toast.success(existing ? 'Rule updated' : 'Rule created', this.name().trim());
    this.closed.emit();
  }
}
