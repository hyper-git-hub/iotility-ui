import { ChangeDetectionStrategy, Component } from '@angular/core';
import { AtPageHeader } from '../workspace/at-page-header';
import { AtReplay } from './at-replay';

/** Playback: the replay on a page of its own, for digging into what happened (the audit trail). */
@Component({
  selector: 'at-playback-page',
  imports: [AtPageHeader, AtReplay],
  template: `
    <at-page-header title="Playback" subtitle="Replay where assets and people went, zone by zone. Pick a room, area, asset or person to isolate it on the map." [showFloor]="true" />
    <div class="min-h-full bg-canvas p-4 dark:bg-dark-canvas sm:p-6">
      <at-replay />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtPlaybackPage {}
