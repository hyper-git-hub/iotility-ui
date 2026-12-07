import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { VerticalCard } from '../../shared/vertical-card/vertical-card';
import { VERTICALS, Vertical } from '../../shared/verticals/vertical.model';

/**
 * Twinscape's chooser: the three digital-twin verticals with their availability, capability list
 * and headline numbers. Opening a vertical is the container's job; the card only reports intent.
 */
@Component({
  selector: 'app-home-page',
  imports: [VerticalCard],
  templateUrl: './home-page.html',
  styleUrl: './home-page.css',
})
export class HomePage {
  protected readonly verticals = VERTICALS;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected openVertical(vertical: Vertical): void {
    void this.router.navigate(['../vertical', vertical.id], { relativeTo: this.route });
  }
}
