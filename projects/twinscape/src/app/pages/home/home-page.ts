import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { StatusBadge } from '@iotility/shared-ui';
import { confirmReturnToHost } from '../../shared/host/return-to-host';
import { TsIcon } from '../../shared/ui/icon';
import { VerticalCard, verticalIcon } from '../../shared/vertical-card/vertical-card';
import { VERTICALS, Vertical, canOpenVertical } from '../../shared/verticals/vertical.model';
import { urlPrefix } from '../../shared/workspace/workspace-scope';
import { AssetsPulse } from './assets-pulse';
import { BuildingsPulse } from './buildings-pulse';
import { PulseFigures } from './pulse-figures';

/**
 * Twinscape's chooser. The live verticals are cards with their live figures and one way in; the
 * rest sit below as the roadmap. Each card's figures load after first paint (@defer), because
 * they bring the vertical's store with them.
 */
@Component({
  selector: 'app-home-page',
  imports: [VerticalCard, TsIcon, StatusBadge, PulseFigures, BuildingsPulse, AssetsPulse],
  templateUrl: './home-page.html',
  styleUrl: './home-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  protected readonly live = VERTICALS.filter(canOpenVertical);
  protected readonly upcoming = VERTICALS.filter((vertical) => !canOpenVertical(vertical));
  protected readonly icon = verticalIcon;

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
