import { PageHeader, TabIndicator, StatCard } from '@iotility/shared-ui';
import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { DashcamStore } from './dashcam.store';

@Component({
  selector: 'app-dashcam-page',
  imports: [PageHeader, TabIndicator, RouterLink, RouterLinkActive, RouterOutlet, StatCard],
  templateUrl: './dashcam-page.html',
  styleUrl: './dashcam-page.css',
})
export class DashcamPage {
  private readonly store = inject(DashcamStore);
  /** False until the events and the summary request have settled; stat cards show skeletons. */
  protected readonly loaded = computed(() => this.store.loaded() && this.store.summarySettled());
  /** GET /violation/summary for DashCam, else counted from the loaded events. */
  protected readonly header = this.store.header;
  protected readonly today = computed(() => {
    const day = new Date().toDateString();
    return this.store.events().filter((event) => event.time !== null && new Date(event.time).toDateString() === day)
      .length;
  });

  constructor() {
    this.store.refresh();
  }
}
