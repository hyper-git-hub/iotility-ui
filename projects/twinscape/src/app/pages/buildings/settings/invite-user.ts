import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TsModal } from '../../../shared/ui/modal/modal';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { Role } from '../workspace/sb.model';
import { ROLE_LABEL } from '../workspace/sb.format';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

@Component({
  selector: 'app-invite-user',
  imports: [TsModal, TsSegmented, TsIcon],
  template: `
    <ts-modal [open]="open()" size="md" labelledBy="invite-title" (closed)="closed.emit()">
      <div modal-header>
        <p class="ts-eyebrow">Users</p>
        <h2 id="invite-title" class="iu-title">Invite someone</h2>
      </div>
      <form class="iu-form" novalidate (submit)="$event.preventDefault(); send()">
        <label class="ts-field">
          <span>Full name <b>*</b></span>
          <input class="ui-control" [class.invalid]="nameError()" [value]="name()" (input)="name.set(value($event))" autocomplete="off" />
          @if (nameError()) { <small class="ts-error" role="alert">{{ nameError() }}</small> }
        </label>
        <label class="ts-field">
          <span>Work email <b>*</b></span>
          <input class="ui-control" type="email" [class.invalid]="emailError()" [value]="email()" (input)="email.set(value($event))" placeholder="name@company.com" autocomplete="off" />
          @if (emailError()) { <small class="ts-error" role="alert">{{ emailError() }}</small> }
        </label>
        <div class="ts-field">
          <span>Role</span>
          <ts-segmented label="Role" [options]="roleOptions" [value]="role()" (valueChange)="role.set($any($event))" />
          <small class="ts-hint">{{ roleHint() }}</small>
        </div>
        <fieldset class="ts-field">
          <span>Location access <b>*</b></span>
          <div class="iu-locs">
            @for (site of store.sites; track site.slug) {
              <label><input type="checkbox" class="ui-checkbox" [checked]="locations().has(site.slug)" (change)="toggle(site.slug)" />{{ site.name }}</label>
            }
          </div>
          @if (locError()) { <small class="ts-error" role="alert">{{ locError() }}</small> }
        </fieldset>
        <button type="submit" hidden></button>
      </form>
      <div modal-footer class="flex w-full justify-end gap-2">
        <button type="button" class="ts-btn ts-btn-secondary" (click)="closed.emit()">Cancel</button>
        <button type="button" class="ts-btn ts-btn-primary" (click)="send()"><ts-icon name="mail" />Send invite</button>
      </div>
    </ts-modal>
  `,
  styles: `
    @reference "../../../../styles.css";
    .iu-title { @apply mt-1 text-lg font-bold tracking-tight text-ink dark:text-white; }
    .iu-form { @apply flex flex-col gap-4; }
    .ui-control.invalid { border-color: var(--color-danger); }
    .iu-locs { @apply flex flex-col gap-2 rounded-xl border border-line p-3 dark:border-dark-line; }
    .iu-locs label { @apply flex cursor-pointer items-center gap-2.5 text-[13px] text-ink dark:text-white; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InviteUser {
  readonly open = input(false);
  readonly closed = output<void>();
  protected readonly store = inject(SmartBuildingStore);
  protected readonly roleOptions = (['viewer', 'operator', 'admin'] as Role[]).map((id) => ({ id, label: ROLE_LABEL[id] }));
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly role = signal<Role>('viewer');
  protected readonly locations = signal<ReadonlySet<string>>(new Set());
  protected readonly tried = signal(false);

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.name.set('');
        this.email.set('');
        this.role.set('viewer');
        this.locations.set(new Set([this.store.buildingSlug()]));
        this.tried.set(false);
      });
    });
  }

  protected readonly roleHint = computed(() =>
    this.role() === 'admin' ? 'Manages users, devices and shared settings.' : this.role() === 'operator' ? 'Controls permitted devices, handles alerts and edits rules.' : 'Sees assigned locations; cannot send commands.',
  );
  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Enter their name.' : ''));
  protected readonly emailError = computed(() => {
    if (!this.tried()) return '';
    const email = this.email().trim().toLowerCase();
    if (!EMAIL.test(email)) return 'Enter a valid email address.';
    if (this.store.users().some((user) => user.email.toLowerCase() === email)) return 'This person already has access.';
    return '';
  });
  protected readonly locError = computed(() => (this.tried() && this.locations().size === 0 ? 'Give access to at least one building.' : ''));

  protected toggle(slug: string): void {
    const next = new Set(this.locations());
    if (next.has(slug)) next.delete(slug);
    else next.add(slug);
    this.locations.set(next);
  }
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  protected send(): void {
    this.tried.set(true);
    if (this.nameError() || this.emailError() || this.locError()) return;
    this.store.inviteUser(this.name().trim(), this.email().trim(), this.role(), [...this.locations()]);
    this.closed.emit();
  }
}
