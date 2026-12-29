import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, Inject, input, output } from '@angular/core';
import { Dropdown, DropdownOption } from '../dropdown/dropdown';
import { Tooltip } from '../tooltip/tooltip';
import { prefersDarkTheme, switchTheme } from '../theme/theme';

@Component({
  selector: 'shared-user-menu',
  imports: [Dropdown, Tooltip],
  templateUrl: './user-menu.html',
  styleUrl: './user-menu.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserMenu {
  readonly userName = input('Haris Khan');
  readonly userInitials = input('HK');
  readonly userRole = input('');
  readonly profileAction = output<DropdownOption>();
  protected readonly profileOptions: DropdownOption[] = [
    { id: 'profile', label: 'Profile', description: 'View your account', icon: 'user' },
    { id: 'logout', label: 'Logout', description: 'Return to login', icon: 'logout' },
  ];
  protected isDark = false;
  constructor(@Inject(DOCUMENT) private readonly document: Document) {
    // index.html already applied the theme before first paint; this only reads it back.
    this.isDark = prefersDarkTheme();
  }
  /** The new theme wipes out from the toggle itself. */
  protected toggleTheme(event?: MouseEvent): void {
    this.isDark = !this.isDark;
    const button = event?.currentTarget as HTMLElement | null;
    const box = button?.getBoundingClientRect();
    switchTheme(this.isDark, box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : undefined, this.document.documentElement);
  }
  protected selectProfileOption(option: DropdownOption): void {
    this.profileAction.emit(option);
  }
}