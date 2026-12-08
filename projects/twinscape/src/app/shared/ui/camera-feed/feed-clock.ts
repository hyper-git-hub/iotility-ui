import { Injectable, NgZone, inject } from '@angular/core';

export interface FeedFrame {
  /** Only feeds on screen are painted. */
  readonly visible: boolean;
  frame(now: number): void;
}

/** CCTV runs at a modest frame rate; it also keeps a 16-camera wall cheap. */
const FPS = 12;

/**
 * One animation loop for every camera feed on the page, outside Angular so painting never runs
 * change detection. It stops by itself when no feed is registered, and the browser pauses it in a
 * background tab.
 */
@Injectable({ providedIn: 'root' })
export class FeedClock {
  private readonly zone = inject(NgZone);
  private readonly feeds = new Set<FeedFrame>();
  private handle = 0;
  private last = 0;

  register(feed: FeedFrame): void {
    this.feeds.add(feed);
    if (!this.handle) this.zone.runOutsideAngular(() => (this.handle = requestAnimationFrame(this.loop)));
  }

  unregister(feed: FeedFrame): void {
    this.feeds.delete(feed);
    if (!this.feeds.size && this.handle) {
      cancelAnimationFrame(this.handle);
      this.handle = 0;
    }
  }

  private readonly loop = (time: number): void => {
    this.handle = requestAnimationFrame(this.loop);
    if (time - this.last < 1000 / FPS - 2) return;
    this.last = time;
    const now = Date.now();
    for (const feed of this.feeds) if (feed.visible) feed.frame(now);
  };
}
