import { DOCUMENT } from '@angular/common';
import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { confirmReturnToHost } from '../../shared/host/return-to-host';
import { TsIcon } from '../../shared/ui/icon';
import { VerticalCard } from '../../shared/vertical-card/vertical-card';
import { VERTICALS, Vertical } from '../../shared/verticals/vertical.model';
import { urlPrefix } from '../../shared/workspace/workspace-scope';

/**
 * Twinscape's chooser: the three digital-twin verticals with their availability, capability list
 * and headline numbers. Opening a vertical is the container's job; the card only reports intent.
 */
@Component({
  selector: 'app-home-page',
  imports: [VerticalCard, TsIcon],
  templateUrl: './home-page.html',
  styleUrl: './home-page.css',
})
export class HomePage {
  protected readonly verticals = VERTICALS;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);

  /** Standalone Twinscape has no IoTility to return to. */
  protected readonly hosted = urlPrefix(this.router.url) !== '';

  protected openVertical(vertical: Vertical): void {
    void this.router.navigate(['../vertical', vertical.id], { relativeTo: this.route });
  }

  protected async backToHost(): Promise<void> {
    if (await confirmReturnToHost(this.document.defaultView)) await this.router.navigateByUrl('/home');
  }
}
