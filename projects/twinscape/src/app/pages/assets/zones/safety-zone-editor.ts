import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { AssetStore } from '../workspace/at-store';
import { NotifyChannel, SafetyRule, SafetyZone } from '../workspace/at.model';
import { NOTIFY_CHANNEL, NOTIFY_RECIPIENTS } from '../workspace/at.format';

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
  protected readonly recipients = signal<ReadonlySet<string>>(new Set());
  protected readonly channels = signal<ReadonlySet<string>>(new Set());

  protected readonly recipientList = computed(() => NOTIFY_RECIPIENTS[this.store.kind()]);
  protected readonly channelList = Object.entries(NOTIFY_CHANNEL) as [NotifyChannel, string][];

  protected readonly categoryList = computed(() => Object.entries(this.store.categories()));
  protected readonly errors = computed(() => ({
    name: this.name().trim() ? '' : 'Give the rule a name people will recognise in alerts.',
    zones: this.zoneIds().size ? '' : 'Pick at least one zone.',
    // Half a choice would notify nobody: both or neither.
    notify: !this.recipients().size === !this.channels().size ? '' : this.recipients().size ? 'Pick how to notify them.' : 'Pick who to notify.',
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
        this.recipients.set(new Set(rule?.notify?.recipients ?? []));
        this.channels.set(new Set(rule?.notify?.channels ?? []));
      });
    });
  }

  protected error(key: 'name' | 'zones' | 'notify'): string {
    return this.submitted() ? this.errors()[key] : '';
  }

  protected toggle(target: 'zones' | 'categories' | 'recipients' | 'channels', id: string): void {
    const state = { zones: this.zoneIds, categories: this.categories, recipients: this.recipients, channels: this.channels }[target];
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
      notify: this.recipients().size ? { recipients: [...this.recipients()], channels: [...this.channels()] as NotifyChannel[] } : undefined,
    });
    this.toast.success(existing ? 'Rule updated' : 'Rule created', this.name().trim());
    this.closed.emit();
  }
}
