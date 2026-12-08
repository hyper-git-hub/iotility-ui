import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, NgZone, OnDestroy, computed, effect, inject, input, untracked, viewChild } from '@angular/core';
import { Camera } from '../../../pages/buildings/workspace/sb.cameras';
import { localHour } from '../../../pages/buildings/workspace/sb.seed';
import { FeedClock, FeedFrame } from './feed-clock';
import { FeedPainter, paintNoSignal } from './feed-painter';

/**
 * A camera's picture with the on-screen display burnt in (camera ID and the building's local time),
 * as an NVR shows it. Live by default; `offset` (ms, negative) plays back an earlier moment. While
 * there is no signal it shows a still frame and when the last picture arrived.
 */
@Component({
  selector: 'ts-camera-feed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ts-feed', '[class.lost]': 'lost()' },
  template: `
    <canvas #canvas aria-hidden="true"></canvas>
    <span class="osd osd-id">{{ camera().id }}</span>
    <span #stamp class="osd osd-time"></span>
    @if (lost()) {
      <div class="lost-note">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 2l20 20M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" /></svg>
        <strong>No signal</strong>
        @if (lostNote()) {
          <small>{{ lostNote() }}</small>
        }
      </div>
    }
  `,
  styleUrl: './camera-feed.css',
})
export class TsCameraFeed implements AfterViewInit, OnDestroy, FeedFrame {
  readonly camera = input.required<Camera>();
  readonly timeZone = input.required<string>();
  /** People the scene shows. */
  readonly people = input(0);
  /** Playback: milliseconds before now (≤ 0). */
  readonly offset = input(0);
  readonly zoom = input(1);
  readonly panX = input(0);
  readonly panY = input(0);
  /** Upper bound for the drawing buffer's width (tiles stay cheap, the viewer stays sharp). */
  readonly maxWidth = input(960);
  readonly lostNote = input('');

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stamp = viewChild.required<ElementRef<HTMLElement>>('stamp');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly clock = inject(FeedClock);
  private readonly zone = inject(NgZone);
  private painter?: FeedPainter;
  private resize?: ResizeObserver;
  private intersect?: IntersectionObserver;
  private readonly still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  private readonly frozenAt = Date.now();
  private lastStamp = '';
  private format?: Intl.DateTimeFormat;
  visible = false;

  /** No picture at the displayed moment: the camera is down and we are past its last frame. */
  protected readonly lost = computed(() => {
    const camera = this.camera();
    return camera.status === 'offline' && (this.offset() === 0 || Date.now() + this.offset() >= camera.lastFrameAt);
  });

  constructor() {
    effect(() => {
      // Repaint immediately when what the feed shows changes (also covers reduced motion and playback jumps).
      this.camera();
      this.people();
      this.offset();
      this.zoom();
      this.panX();
      this.panY();
      this.lost();
      untracked(() => this.frame(Date.now(), true));
    });
  }

  ngAfterViewInit(): void {
    this.painter = new FeedPainter(this.canvas().nativeElement);
    this.zone.runOutsideAngular(() => {
      this.resize = new ResizeObserver(() => this.fit());
      this.resize.observe(this.host.nativeElement);
      this.intersect = new IntersectionObserver((entries) => {
        this.visible = entries.some((entry) => entry.isIntersecting);
        if (this.visible) this.frame(Date.now(), true);
      });
      this.intersect.observe(this.host.nativeElement);
    });
    this.fit();
    this.clock.register(this);
  }

  ngOnDestroy(): void {
    this.clock.unregister(this);
    this.resize?.disconnect();
    this.intersect?.disconnect();
  }

  frame(now: number, force = false): void {
    if (!this.painter) return;
    const shown = now + this.offset();
    this.writeStamp(shown);
    if (this.still && !force) return;
    const canvas = this.canvas().nativeElement;
    if (this.lost()) {
      if (force) paintNoSignal(canvas);
      return;
    }
    const camera = this.camera();
    const t = (this.still ? this.frozenAt + this.offset() : shown) / 1000;
    const hour = localHour(this.timeZone(), shown);
    this.painter.paint(
      { seed: camera.id, scene: camera.scene, people: this.people(), analytics: camera.kind === 'analytics', night: hour < 6 || hour >= 19 },
      t,
      { zoom: this.zoom(), x: this.panX(), y: this.panY() },
    );
  }

  /** The current picture with its on-screen display, as a PNG data URL. */
  snapshot(): string | null {
    const source = this.canvas().nativeElement;
    if (!source.width) return null;
    const copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    const ctx = copy.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0);
    const size = Math.max(11, Math.round(copy.width / 60));
    ctx.font = `600 ${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 3;
    ctx.textBaseline = 'top';
    ctx.fillText(this.camera().id, size, size);
    ctx.textAlign = 'right';
    ctx.fillText(this.lastStamp, copy.width - size, size);
    return copy.toDataURL('image/png');
  }

  private fit(): void {
    const canvas = this.canvas().nativeElement;
    const box = this.host.nativeElement.getBoundingClientRect();
    if (!box.width) return;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    const width = Math.round(Math.min(box.width * ratio, this.maxWidth()));
    const height = Math.round((width * box.height) / box.width);
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    this.frame(Date.now(), true);
  }

  private writeStamp(at: number): void {
    this.format ??= new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone(),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const text = this.format.format(at).replace(',', '');
    if (text === this.lastStamp) return;
    this.lastStamp = text;
    this.stamp().nativeElement.textContent = text;
  }
}
