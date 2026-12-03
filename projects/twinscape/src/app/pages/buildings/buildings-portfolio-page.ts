import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BUILDINGS, Building, portfolioStats, portfolioTotals } from './buildings.data';
import { StatTileComponent } from './components/stat-tile/stat-tile';
import { BuildingCard } from './components/building-card/building-card';

/**
 * The Buildings Portfolio: breadcrumb header, the four derived stat cards, the building
 * grid and the add-building affordances. Data is the mock's until the buildings API lands.
 */
@Component({
  selector: 'app-buildings-portfolio-page',
  imports: [StatTileComponent, BuildingCard],
  templateUrl: './buildings-portfolio-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingsPortfolioPage {
  protected readonly buildings = BUILDINGS;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly totals = computed(() => portfolioTotals(this.buildings));
  protected readonly subtitle = computed(() => {
    const totals = this.totals();
    return `${totals.buildings} buildings · ${totals.units} units · ${totals.occupied} occupied`;
  });
  protected readonly stats = computed(() => portfolioStats(this.totals()));

  protected open(building: Building): void {
    void this.router.navigate([building.slug], { relativeTo: this.route });
  }

  /** Breadcrumb home: follows the live prefix (federated `/twinscape/home` vs `/home`). */
  protected goHome(): void {
    void this.router.navigateByUrl(this.router.url.startsWith('/twinscape') ? '/twinscape/home' : '/home');
  }

  /** Create flow lands with the buildings API; kept as an intent hook for now. */
  protected addBuilding(): void {
    /* no backend yet */
  }
}
