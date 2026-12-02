import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { UnderDevelopment } from '../../shared/under-development/under-development';
import { Vertical, canOpenVertical, verticalById } from '../../shared/verticals/vertical.model';

/**
 * The workspace a live vertical opens into. Until those screens are built it reuses the platform
 * placeholder, and an unknown or still-unavailable vertical falls back to the same page rather
 * than looking like an accessible workspace.
 */
@Component({
  selector: 'app-vertical-page',
  imports: [UnderDevelopment],
  templateUrl: './vertical-page.html',
  styleUrl: './vertical-page.css',
})
export class VerticalPage {
  protected readonly logo = 'assets/twinscape.svg';
  protected readonly unavailable = 'This vertical is not available yet. Check back soon.';

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly id = toSignal(this.route.paramMap.pipe(map((params) => params.get('id'))), {
    initialValue: '',
  });

  protected readonly workspace = computed<Vertical | undefined>(() => {
    const vertical = verticalById(this.id());
    return vertical && canOpenVertical(vertical) ? vertical : undefined;
  });

  protected readonly fallbackName = computed(() => verticalById(this.id())?.name ?? 'Twinscape');

  /**
   * The card's action is labelled "Back to IoTility", so it leaves the remote for the host home
   * (`/home` is Twinscape's own home when the app runs standalone).
   */
  protected back(): void {
    void this.router.navigateByUrl('/home');
  }
}
