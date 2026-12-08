import { CameraScene } from '../../../pages/buildings/workspace/sb.cameras';
import { seeded } from '../../../pages/buildings/workspace/sb.seed';

/**
 * Draws a demo CCTV picture for a camera: a scene in real perspective (the camera sits near the
 * ceiling looking down), people and vehicles moving through it, sensor noise and a vignette. Motion
 * is a pure function of time, so playback at an earlier time shows a consistent picture. When the
 * real NVR stream lands, the feed component swaps this canvas for a <video> and nothing else changes.
 */

export interface FeedSpec {
  readonly seed: string;
  readonly scene: CameraScene;
  readonly people: number;
  /** Analytics cameras draw their detection boxes. */
  readonly analytics: boolean;
  /** IR night picture: grayscale, brighter centre. */
  readonly night: boolean;
}

export interface FeedView {
  readonly zoom: number;
  /** Pan offsets in -1…1 of the zoomed overflow. */
  readonly x: number;
  readonly y: number;
}

type Point = readonly [number, number];
type Rng = () => number;

interface Projector {
  readonly w: number;
  readonly h: number;
  readonly vx: number;
  readonly vy: number;
  readonly f: number;
}

interface Space {
  /** Half width (world units; 1 unit ≈ 3 m, the camera's mounting height). */
  readonly r: number;
  readonly depth: number;
  readonly ceiling: number;
  readonly floor: string;
  readonly wall: string;
  readonly back: string;
  readonly top: string;
}

interface Agent {
  readonly kind: 'person' | 'car';
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly period: number;
  readonly phase: number;
  readonly idle: boolean;
  readonly tone: string;
  readonly scale: number;
}

interface Walkway {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

const CAM = 1;
/** Most people a scene draws; analytics rooms rarely count more on one camera. */
const MAX_AGENTS = 40;
const NEAR = 0.45;
const TONES = ['#2b2f36', '#3c3a35', '#4a4f57', '#5b4b3f', '#23303f', '#6b6f75', '#8f949a', '#3d4a45', '#5a3f3f'];
const CAR_TONES = ['#c9ccd0', '#2c2f33', '#7c8187', '#e6e7e8', '#3c4656', '#6b2f2f'];

const SPACES: Partial<Record<CameraScene, Space>> = {
  lobby: { r: 2.3, depth: 7, ceiling: 1.45, floor: '#8d8a84', wall: '#77736e', back: '#aab2b7', top: '#9b9893' },
  corridor: { r: 0.75, depth: 12, ceiling: 1.08, floor: '#6e6a64', wall: '#8a8782', back: '#7d7a75', top: '#a29f9a' },
  lift: { r: 1.15, depth: 3.4, ceiling: 1.08, floor: '#5f5d5a', wall: '#7f7b75', back: '#8b8882', top: '#97948f' },
  office: { r: 2.5, depth: 8, ceiling: 1.1, floor: '#5b5e63', wall: '#8f8d89', back: '#9fa6ab', top: '#a8a6a2' },
  server: { r: 1.25, depth: 7, ceiling: 1.08, floor: '#7d8186', wall: '#6c7075', back: '#62666b', top: '#8c9095' },
  stairs: { r: 0.85, depth: 4.6, ceiling: 1.6, floor: '#7a7670', wall: '#8e8b86', back: '#837f79', top: '#9a978f' },
  loading: { r: 2.7, depth: 7, ceiling: 1.5, floor: '#6d6c68', wall: '#5f625f', back: '#595c59', top: '#4c4f4e' },
  parking: { r: 2.9, depth: 10, ceiling: 1.05, floor: '#4f514f', wall: '#5c5e5c', back: '#535553', top: '#3e403f' },
};

const WALKWAYS: Record<CameraScene, readonly Walkway[]> = {
  lobby: [{ x0: -1.4, x1: 1.9, z0: 1.4, z1: 6.2 }],
  corridor: [{ x0: -0.45, x1: 0.45, z0: 1.3, z1: 11 }],
  lift: [{ x0: -0.8, x1: 0.8, z0: 1.3, z1: 2.8 }],
  office: [
    { x0: -0.28, x1: 0.28, z0: 1.3, z1: 7.4 },
    { x0: -2.1, x1: 2.1, z0: 7.1, z1: 7.5 },
  ],
  server: [{ x0: -0.35, x1: 0.35, z0: 1.4, z1: 6.4 }],
  stairs: [{ x0: -0.45, x1: 0.45, z0: 1.3, z1: 1.9 }],
  loading: [{ x0: -2, x1: 2, z0: 1.4, z1: 5.6 }],
  parking: [{ x0: -0.9, x1: 0.9, z0: 1.4, z1: 9 }],
  exterior: [{ x0: -3.2, x1: 3.2, z0: 1.5, z1: 2.6 }],
  roof: [{ x0: -1.2, x1: 1.2, z0: 2.2, z1: 4.5 }],
};

let noiseTile: HTMLCanvasElement | null = null;

export class FeedPainter {
  private background: HTMLCanvasElement | null = null;
  private backgroundKey = '';
  private overlay: HTMLCanvasElement | null = null;
  private overlayKey = '';
  private pool: Agent[] = [];
  private poolKey = '';
  private leds: Point[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** Paints one frame. `t` is the displayed time in seconds. */
  paint(spec: FeedSpec, t: number, view: FeedView = { zoom: 1, x: 0, y: 0 }): void {
    const { width: w, height: h } = this.canvas;
    const ctx = this.canvas.getContext('2d');
    if (!ctx || !w || !h) return;
    const p = this.projector(spec, w, h);
    const background = this.backgroundFor(spec, p);
    const agents = this.agentsFor(spec);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (view.zoom > 1) {
      const spareX = (w * (view.zoom - 1)) / 2;
      const spareY = (h * (view.zoom - 1)) / 2;
      ctx.translate(-spareX - view.x * spareX, -spareY - view.y * spareY);
      ctx.scale(view.zoom, view.zoom);
    }
    ctx.drawImage(background, 0, 0);
    if (spec.scene === 'server') this.blink(ctx, t);

    const placed = agents
      .slice(0, Math.min(spec.people, MAX_AGENTS))
      .map((agent) => ({ agent, ...this.where(agent, t) }))
      .sort((a, b) => b.z - a.z);
    for (const item of placed) {
      if (item.agent.kind === 'car') this.car(ctx, p, item.x, item.z, item.agent, item.heading);
      else this.person(ctx, p, item.x, item.z, item.agent, item.step, spec);
    }
    if (spec.night) this.grade(ctx, w, h);
    ctx.restore();

    this.grain(ctx, w, h, t, spec.night);
    ctx.drawImage(this.overlayFor(w, h), 0, 0);
  }

  // ── Geometry ───────────────────────────────────────────────────────────────────────────────────
  private projector(spec: FeedSpec, w: number, h: number): Projector {
    const rand = seeded(`${spec.seed}:lens`);
    const exterior = spec.scene === 'exterior' || spec.scene === 'roof';
    const vy = h * (exterior ? 0.42 : 0.3 + rand() * 0.05);
    return { w, h, vx: w * (0.5 + (rand() - 0.5) * 0.22), vy, f: (h * 0.98 - vy) / CAM };
  }

  private at(p: Projector, x: number, y: number, z: number): Point {
    const depth = Math.max(z, 0.05);
    return [p.vx + (p.f * x) / depth, p.vy + (p.f * (CAM - y)) / depth];
  }

  private quad(ctx: CanvasRenderingContext2D, points: readonly Point[], fill: string | CanvasGradient, stroke?: string): void {
    ctx.beginPath();
    points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private line(ctx: CanvasRenderingContext2D, a: Point, b: Point, stroke: string, width = 1): void {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  /** An axis-aligned box: the faces the camera can see, shaded from one light. */
  private box(ctx: CanvasRenderingContext2D, p: Projector, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: string): void {
    const a = (x: number, y: number, z: number) => this.at(p, x, y, z);
    if (x0 > 0) this.quad(ctx, [a(x0, y0, z0), a(x0, y0, z1), a(x0, y1, z1), a(x0, y1, z0)], shade(color, -0.22));
    if (x1 < 0) this.quad(ctx, [a(x1, y0, z0), a(x1, y0, z1), a(x1, y1, z1), a(x1, y1, z0)], shade(color, -0.22));
    if (y1 < CAM) this.quad(ctx, [a(x0, y1, z0), a(x1, y1, z0), a(x1, y1, z1), a(x0, y1, z1)], shade(color, 0.14));
    this.quad(ctx, [a(x0, y0, z0), a(x1, y0, z0), a(x1, y1, z0), a(x0, y1, z0)], color);
  }

  // ── Static scene ───────────────────────────────────────────────────────────────────────────────
  private backgroundFor(spec: FeedSpec, p: Projector): HTMLCanvasElement {
    const key = `${spec.seed}:${spec.scene}:${spec.night}:${p.w}x${p.h}`;
    if (this.background && this.backgroundKey === key) return this.background;
    const canvas = this.background ?? document.createElement('canvas');
    canvas.width = p.w;
    canvas.height = p.h;
    const ctx = canvas.getContext('2d')!;
    const rand = seeded(`${spec.seed}:scene`);
    this.leds = [];
    if (spec.scene === 'exterior') this.exterior(ctx, p, rand, spec.night);
    else if (spec.scene === 'roof') this.roof(ctx, p, rand, spec.night);
    else this.interior(ctx, p, spec.scene, rand, spec.night);
    this.background = canvas;
    this.backgroundKey = key;
    return canvas;
  }

  private interior(ctx: CanvasRenderingContext2D, p: Projector, scene: CameraScene, rand: Rng, night: boolean): void {
    const s = SPACES[scene]!;
    const a = (x: number, y: number, z: number) => this.at(p, x, y, z);
    const { r, depth: d, ceiling: c } = s;
    ctx.fillStyle = s.wall;
    ctx.fillRect(0, 0, p.w, p.h);
    this.quad(ctx, [a(-r, c, NEAR), a(r, c, NEAR), a(r, c, d), a(-r, c, d)], s.top);
    this.quad(ctx, [a(-r, 0, NEAR), a(r, 0, NEAR), a(r, 0, d), a(-r, 0, d)], s.floor);
    this.quad(ctx, [a(-r, 0, NEAR), a(-r, 0, d), a(-r, c, d), a(-r, c, NEAR)], shade(s.wall, -0.08));
    this.quad(ctx, [a(r, 0, NEAR), a(r, 0, d), a(r, c, d), a(r, c, NEAR)], shade(s.wall, 0.04));
    this.quad(ctx, [a(-r, 0, d), a(r, 0, d), a(r, c, d), a(-r, c, d)], s.back);

    // Floor joints, skirting and corner lines give the room its depth.
    const tile = scene === 'parking' || scene === 'loading' ? 0 : scene === 'office' ? 0 : scene === 'server' ? 0.2 : 0.45;
    if (tile) {
      for (let x = -r + tile; x < r; x += tile) this.line(ctx, a(x, 0, NEAR), a(x, 0, d), shade(s.floor, -0.1), 0.6);
      for (let z = 1; z < d; z += tile * 1.2) this.line(ctx, a(-r, 0, z), a(r, 0, z), shade(s.floor, -0.1), 0.6);
    }
    for (const x of [-r, r]) {
      this.line(ctx, a(x, 0, NEAR), a(x, 0, d), shade(s.wall, -0.3), 1.2);
      this.line(ctx, a(x, c, NEAR), a(x, c, d), shade(s.top, -0.18), 1);
    }

    // Ceiling lights, then the pools they cast.
    if (scene !== 'stairs') {
      const step = scene === 'corridor' ? 1.6 : scene === 'parking' ? 2.2 : 1.4;
      const xs = scene === 'corridor' || scene === 'lift' || scene === 'server' ? [0] : scene === 'parking' ? [-1.6, 1.6] : [-r * 0.5, r * 0.5];
      for (let z = 1.4; z < d - 0.3; z += step) {
        for (const x of xs) {
          const half = scene === 'parking' ? 0.5 : 0.22;
          this.quad(ctx, [a(x - half, c - 0.002, z), a(x + half, c - 0.002, z), a(x + half, c - 0.002, z + 0.18), a(x - half, c - 0.002, z + 0.18)], night ? '#e8e6df' : '#f2f1ec');
        }
      }
    }
    const pool = ctx.createRadialGradient(p.vx, p.h * 0.78, 0, p.vx, p.h * 0.78, p.w * 0.6);
    pool.addColorStop(0, 'rgba(255,255,255,0.16)');
    pool.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, p.w, p.h);

    switch (scene) {
      case 'lobby': {
        const panes = 6;
        for (let i = 0; i < panes; i++) {
          const x0 = -r + (2 * r * i) / panes + 0.04;
          const x1 = -r + (2 * r * (i + 1)) / panes - 0.04;
          const glass = ctx.createLinearGradient(0, a(0, c, d)[1], 0, a(0, 0, d)[1]);
          glass.addColorStop(0, night ? '#2a2f36' : '#d5dbdf');
          glass.addColorStop(1, night ? '#3a4048' : '#bcc4c9');
          this.quad(ctx, [a(x0, 0.02, d), a(x1, 0.02, d), a(x1, c - 0.08, d), a(x0, c - 0.08, d)], glass);
        }
        this.quad(ctx, [a(-0.35, 0, d - 0.01), a(0.35, 0, d - 0.01), a(0.35, 0.72, d - 0.01), a(-0.35, 0.72, d - 0.01)], night ? '#1d2126' : '#6f777d');
        this.box(ctx, p, -r + 0.25, -r + 1.35, 0, 0.38, 3.2, 4.1, '#5d5248');
        this.box(ctx, p, -r + 0.25, -r + 1.35, 0.38, 0.41, 3.15, 4.15, '#cfc8bd');
        for (const [x, z] of [[r - 0.35, d - 0.6], [-r + 0.4, d - 0.6]] as const) {
          this.box(ctx, p, x - 0.12, x + 0.12, 0, 0.16, z, z + 0.24, '#4a4540');
          const [px, py] = a(x, 0.42, z + 0.1);
          ctx.fillStyle = '#3d4a3f';
          ctx.beginPath();
          ctx.ellipse(px, py, (p.f * 0.2) / z, (p.f * 0.28) / z, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'corridor': {
        for (let z = 1.8; z < d - 1; z += 2.2 + rand() * 0.8) {
          for (const side of [-1, 1]) {
            const x = side * r;
            this.quad(ctx, [a(x, 0, z), a(x, 0, z + 0.32), a(x, 0.7, z + 0.32), a(x, 0.7, z)], side < 0 ? '#6b5f52' : '#75695b', '#4b443d');
          }
        }
        this.quad(ctx, [a(-0.22, 0, d - 0.01), a(0.22, 0, d - 0.01), a(0.22, 0.7, d - 0.01), a(-0.22, 0.7, d - 0.01)], '#5f625e', '#3f423f');
        this.quad(ctx, [a(-0.1, 0.78, d - 0.01), a(0.1, 0.78, d - 0.01), a(0.1, 0.86, d - 0.01), a(-0.1, 0.86, d - 0.01)], '#7fa68c');
        break;
      }
      case 'lift': {
        for (const x of [-0.6, 0.6]) {
          const metal = ctx.createLinearGradient(a(x - 0.32, 0, d)[0], 0, a(x + 0.32, 0, d)[0], 0);
          metal.addColorStop(0, '#8d949b');
          metal.addColorStop(0.5, '#b7bdc2');
          metal.addColorStop(1, '#868d94');
          this.quad(ctx, [a(x - 0.34, 0, d - 0.01), a(x + 0.34, 0, d - 0.01), a(x + 0.34, 0.74, d - 0.01), a(x - 0.34, 0.74, d - 0.01)], '#4d5156');
          this.quad(ctx, [a(x - 0.3, 0, d - 0.02), a(x + 0.3, 0, d - 0.02), a(x + 0.3, 0.7, d - 0.02), a(x - 0.3, 0.7, d - 0.02)], metal);
          this.line(ctx, a(x, 0, d - 0.02), a(x, 0.7, d - 0.02), '#5b6167', 1);
          this.quad(ctx, [a(x - 0.12, 0.8, d - 0.02), a(x + 0.12, 0.8, d - 0.02), a(x + 0.12, 0.86, d - 0.02), a(x - 0.12, 0.86, d - 0.02)], '#1f2226');
        }
        this.quad(ctx, [a(-0.06, 0.32, d - 0.02), a(0.06, 0.32, d - 0.02), a(0.06, 0.46, d - 0.02), a(-0.06, 0.46, d - 0.02)], '#3a3e43');
        break;
      }
      case 'office': {
        const glassTop = a(0, c - 0.06, d)[1];
        const glass = ctx.createLinearGradient(0, glassTop, 0, a(0, 0.25, d)[1]);
        glass.addColorStop(0, night ? '#1f242b' : '#e3e8eb');
        glass.addColorStop(1, night ? '#2b3138' : '#c7cfd4');
        this.quad(ctx, [a(-r, 0.25, d - 0.01), a(r, 0.25, d - 0.01), a(r, c - 0.06, d - 0.01), a(-r, c - 0.06, d - 0.01)], glass);
        for (let x = -r; x <= r; x += 0.7) this.line(ctx, a(x, 0.25, d - 0.01), a(x, c - 0.06, d - 0.01), '#6d7277', 1);
        for (let z = d - 1.4; z > 1.6; z -= 1.35) {
          for (const [x0, x1] of [[-r + 0.25, -0.38], [0.38, r - 0.25]] as const) {
            this.box(ctx, p, x0, x1, 0, 0.24, z, z + 0.55, '#6e6559');
            this.box(ctx, p, x0, x1, 0.24, 0.255, z - 0.02, z + 0.57, '#c9c2b6');
            for (let x = x0 + 0.25; x < x1 - 0.1; x += 0.5) this.box(ctx, p, x - 0.09, x + 0.09, 0.255, 0.36, z + 0.25, z + 0.27, '#1d1f22');
          }
        }
        break;
      }
      case 'server': {
        for (let z = 1.6; z < d - 0.4; z += 0.68) {
          for (const side of [-1, 1]) {
            const x = side * (r - 0.42);
            const face = [a(x, 0, z), a(x, 0, z + 0.6), a(x, 0.78, z + 0.6), a(x, 0.78, z)];
            this.box(ctx, p, side < 0 ? -r : x, side < 0 ? x : r, 0, 0.78, z, z + 0.6, '#2a2e33');
            this.quad(ctx, face, '#24282d', '#15181b');
            for (let i = 0; i < 6; i++) {
              const y = 0.12 + i * 0.1;
              const point = a(x, y, z + 0.08 + rand() * 0.44);
              this.leds.push(point);
            }
          }
        }
        break;
      }
      case 'stairs': {
        for (let i = 0; i < 16; i++) {
          const z = 1.9 + i * 0.16;
          const y = -0.05 - i * 0.07;
          this.quad(ctx, [a(-r, y, z), a(r, y, z), a(r, y, z + 0.16), a(-r, y, z + 0.16)], i % 2 ? '#7a7670' : '#86827b');
          this.line(ctx, a(-r, y, z), a(r, y, z), '#c9b84c', 1.4);
        }
        this.line(ctx, a(r - 0.06, 0.32, 1), a(r - 0.06, -0.8, 4.4), '#3d3f41', 2);
        this.quad(ctx, [a(-0.25, 0, d - 0.01), a(0.25, 0, d - 0.01), a(0.25, 0.72, d - 0.01), a(-0.25, 0.72, d - 0.01)], '#7e3b35', '#4a2420');
        break;
      }
      case 'loading': {
        for (const [x, open] of [[-1.2, false], [1.2, true]] as const) {
          this.quad(ctx, [a(x - 0.8, 0, d - 0.01), a(x + 0.8, 0, d - 0.01), a(x + 0.8, 1.1, d - 0.01), a(x - 0.8, 1.1, d - 0.01)], open ? (night ? '#14171a' : '#d9dcd8') : '#8c8f8b');
          if (!open) for (let y = 0.06; y < 1.1; y += 0.06) this.line(ctx, a(x - 0.8, y, d - 0.01), a(x + 0.8, y, d - 0.01), '#6f726e', 0.8);
        }
        const edge = d - 0.7;
        for (let x = -r; x < r; x += 0.3) this.quad(ctx, [a(x, 0, edge), a(x + 0.15, 0, edge), a(x + 0.15, 0, edge + 0.1), a(x, 0, edge + 0.1)], '#b9a23a');
        this.box(ctx, p, -r + 0.2, -r + 0.9, 0, 0.12, 2.6, 3.3, '#7a6447');
        this.box(ctx, p, -r + 0.25, -r + 0.85, 0.12, 0.42, 2.65, 3.25, '#a08b6b');
        this.box(ctx, p, r - 0.9, r - 0.2, 0, 0.3, 4.2, 4.9, '#8d7a5b');
        break;
      }
      case 'parking': {
        for (const side of [-1, 1]) {
          for (let z = 1.4; z < d - 0.6; z += 1) {
            const x = side * (r - 1.05);
            this.line(ctx, a(x, 0.001, z), a(side * r, 0.001, z), '#bdbcb3', 1);
            if (rand() < 0.72) {
              const color = CAR_TONES[Math.floor(rand() * CAR_TONES.length)];
              const xi = side < 0 ? -r + 0.15 : x + 0.2;
              const xo = side < 0 ? x - 0.2 : r - 0.15;
              this.box(ctx, p, xi, xo, 0.03, 0.2, z + 0.2, z + 0.8, color);
              this.box(ctx, p, xi + (side < 0 ? 0.25 : 0.08), xo - (side < 0 ? 0.08 : 0.25), 0.2, 0.36, z + 0.28, z + 0.72, '#26292d');
            }
          }
          for (let z = 2.3; z < d; z += 2.5) this.box(ctx, p, side * 1.2 - 0.09, side * 1.2 + 0.09, 0, 1.05, z, z + 0.18, '#7b7d79');
        }
        for (let z = 1.2; z < d; z += 0.9) this.line(ctx, a(0, 0.001, z), a(0, 0.001, z + 0.45), '#c8b74a', 1.4);
        break;
      }
    }
  }

  private exterior(ctx: CanvasRenderingContext2D, p: Projector, rand: Rng, night: boolean): void {
    const a = (x: number, y: number, z: number) => this.at(p, x, y, z);
    const sky = ctx.createLinearGradient(0, 0, 0, p.vy);
    sky.addColorStop(0, night ? '#0d1117' : '#b9c4cc');
    sky.addColorStop(1, night ? '#1b222b' : '#dfe4e6');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, p.w, p.h);
    // Building across the road, with its window grid lit at night.
    const far = 7.2;
    const facade = night ? '#22272e' : '#8a8f93';
    this.quad(ctx, [a(-9, 0, far), a(9, 0, far), a(9, 5, far), a(-9, 5, far)], facade);
    for (let x = -9; x < 9; x += 0.42) {
      for (let y = 0.3; y < 5; y += 0.34) {
        const lit = night ? rand() < 0.35 : rand() < 0.15;
        this.quad(ctx, [a(x + 0.05, y, far), a(x + 0.34, y, far), a(x + 0.34, y + 0.24, far), a(x + 0.05, y + 0.24, far)], lit ? (night ? '#c9b77a' : '#c4ccd1') : night ? '#161a1f' : '#6c7377');
      }
    }
    this.quad(ctx, [a(-12, 0, 6), a(12, 0, 6), a(12, 0, far), a(-12, 0, far)], night ? '#2c3036' : '#9b9c98');
    this.quad(ctx, [a(-12, 0, 3.1), a(12, 0, 3.1), a(12, 0, 6), a(-12, 0, 6)], night ? '#1e2125' : '#5d6063');
    for (let x = -12; x < 12; x += 1.1) this.quad(ctx, [a(x, 0.001, 4.5), a(x + 0.5, 0.001, 4.5), a(x + 0.5, 0.001, 4.58), a(x, 0.001, 4.58)], '#d8d6cc');
    this.quad(ctx, [a(-12, 0, NEAR), a(12, 0, NEAR), a(12, 0, 3.1), a(-12, 0, 3.1)], night ? '#33363a' : '#a7a49d');
    for (let x = -12; x < 12; x += 0.6) this.line(ctx, a(x, 0, NEAR), a(x, 0, 3.1), night ? '#2a2d31' : '#96938c', 0.6);
    this.line(ctx, a(-12, 0, 3.1), a(12, 0, 3.1), night ? '#4a4d51' : '#cbc8c0', 2);
    for (let x = -6; x <= 6; x += 3) {
      this.box(ctx, p, x - 0.03, x + 0.03, 0, 1.6, 3.2, 3.26, '#3d4044');
      if (night) {
        const [lx, ly] = a(x, 1.55, 3.2);
        const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, p.f * 0.5);
        glow.addColorStop(0, 'rgba(255,240,200,0.55)');
        glow.addColorStop(1, 'rgba(255,240,200,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, p.w, p.h);
      }
    }
    for (const x of [-4.5, 1.5, 4.5]) {
      this.box(ctx, p, x - 0.05, x + 0.05, 0, 0.5, 2.9, 3, '#4a3f35');
      const [tx, ty] = a(x, 0.75, 2.95);
      ctx.fillStyle = night ? '#1b2320' : '#56625a';
      ctx.beginPath();
      ctx.arc(tx, ty, (p.f * 0.32) / 2.95, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private roof(ctx: CanvasRenderingContext2D, p: Projector, rand: Rng, night: boolean): void {
    const a = (x: number, y: number, z: number) => this.at(p, x, y, z);
    const sky = ctx.createLinearGradient(0, 0, 0, p.vy);
    sky.addColorStop(0, night ? '#0b0f15' : '#aebcc6');
    sky.addColorStop(1, night ? '#1a212b' : '#e2e5e3');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, p.w, p.h);
    // Skyline beyond the parapet.
    let x = 0;
    while (x < p.w) {
      const width = p.w * (0.03 + rand() * 0.06);
      const height = p.h * (0.05 + rand() * 0.22);
      ctx.fillStyle = night ? '#141920' : '#9aa3aa';
      ctx.fillRect(x, p.vy - height, width, height + 2);
      if (night) {
        ctx.fillStyle = 'rgba(214,196,138,0.5)';
        for (let i = 0; i < 6; i++) ctx.fillRect(x + rand() * width, p.vy - rand() * height, 1.5, 1.5);
      }
      x += width + p.w * 0.004;
    }
    const d = 6.4;
    this.quad(ctx, [a(-3, 0, NEAR), a(3, 0, NEAR), a(3, 0, d), a(-3, 0, d)], night ? '#2a2d31' : '#7f817e');
    this.quad(ctx, [a(-3, 0, d), a(3, 0, d), a(3, 0.32, d), a(-3, 0.32, d)], night ? '#33363a' : '#9a9b96');
    for (const side of [-1, 1]) this.quad(ctx, [a(side * 3, 0, NEAR), a(side * 3, 0, d), a(side * 3, 0.32, d), a(side * 3, 0.32, NEAR)], night ? '#2f3236' : '#8e8f8a');
    this.box(ctx, p, -2.6, -1.4, 0, 0.55, 3.4, 5.2, '#8c9196');
    this.box(ctx, p, 1.4, 2.5, 0, 0.42, 4, 5.6, '#7d8287');
    this.box(ctx, p, -1.3, 1.3, 0.25, 0.33, 5.4, 5.48, '#6e7277');
  }

  private blink(ctx: CanvasRenderingContext2D, t: number): void {
    const tick = Math.floor(t * 2);
    this.leds.forEach(([x, y], index) => {
      const on = ((index * 2654435761 + tick * (index % 7 ? 1 : 3)) >>> 0) % 5 !== 0;
      ctx.fillStyle = on ? (index % 9 === 0 ? '#e0a64a' : '#8fe3a6') : '#2f3a33';
      ctx.fillRect(x - 1, y - 1, 2, 2);
    });
  }

  // ── Moving things ──────────────────────────────────────────────────────────────────────────────
  private agentsFor(spec: FeedSpec): Agent[] {
    const key = `${spec.seed}:${spec.scene}`;
    if (this.poolKey === key) return this.pool;
    const rand = seeded(`${spec.seed}:agents`);
    const ways = WALKWAYS[spec.scene];
    const point = (): [number, number] => {
      const way = ways[Math.floor(rand() * ways.length)];
      return [way.x0 + rand() * (way.x1 - way.x0), way.z0 + rand() * (way.z1 - way.z0)];
    };
    // Office desks: people working stand (or sit) just in front of a desk row.
    const seat = (): [number, number] => {
      const rows = [6.6, 5.25, 3.9, 2.55];
      const side = rand() < 0.5 ? -1 : 1;
      return [side * (0.65 + rand() * 1.4), rows[Math.floor(rand() * rows.length)] - 0.1];
    };
    const pool: Agent[] = [];
    for (let i = 0; i < MAX_AGENTS; i++) {
      const roadCar = spec.scene === 'exterior' && i % 3 === 2;
      const idle = !roadCar && (spec.scene === 'office' ? rand() < 0.65 : rand() < 0.25);
      const from: [number, number] = roadCar ? [-9, 3.7 + (i % 2) * 1.3] : idle && spec.scene === 'office' ? seat() : point();
      const to: [number, number] = roadCar ? [9, from[1]] : point();
      const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
      pool.push({
        kind: roadCar ? 'car' : 'person',
        from,
        to,
        period: roadCar ? 7 + rand() * 6 : Math.max(4, distance / (0.32 + rand() * 0.16)),
        phase: rand(),
        idle,
        tone: roadCar ? CAR_TONES[Math.floor(rand() * CAR_TONES.length)] : TONES[Math.floor(rand() * TONES.length)],
        scale: 0.92 + rand() * 0.16,
      });
    }
    this.pool = pool;
    this.poolKey = key;
    return pool;
  }

  /** Where an agent is at time t: walks there, pauses, walks back. */
  private where(agent: Agent, t: number): { x: number; z: number; step: number; heading: number } {
    if (agent.idle) {
      const sway = Math.sin(t * 0.7 + agent.phase * 10) * 0.02;
      return { x: agent.from[0] + sway, z: agent.from[1], step: 0, heading: 0 };
    }
    const cycle = (t / agent.period + agent.phase) % 1;
    if (agent.kind === 'car') {
      const progress = cycle;
      const dir = agent.from[1] > 4 ? -1 : 1;
      const x = dir > 0 ? agent.from[0] + (agent.to[0] - agent.from[0]) * progress : agent.to[0] - (agent.to[0] - agent.from[0]) * progress;
      return { x, z: agent.from[1], step: 0, heading: dir };
    }
    // 0–0.42 out, 0.42–0.5 pause, 0.5–0.92 back, 0.92–1 pause.
    const leg = cycle < 0.5 ? Math.min(1, cycle / 0.42) : 1 - Math.min(1, (cycle - 0.5) / 0.42);
    const eased = leg * leg * (3 - 2 * leg);
    const moving = (cycle < 0.42 || (cycle > 0.5 && cycle < 0.92)) ? 1 : 0;
    const x = agent.from[0] + (agent.to[0] - agent.from[0]) * eased;
    const z = agent.from[1] + (agent.to[1] - agent.from[1]) * eased;
    return { x, z, step: moving * Math.sin(t * 7.5 + agent.phase * 20), heading: 0 };
  }

  private person(ctx: CanvasRenderingContext2D, p: Projector, x: number, z: number, agent: Agent, step: number, spec: FeedSpec): void {
    const [fx, fy] = this.at(p, x, 0, z);
    const s = (p.f / z) * agent.scale;
    const height = 0.58 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 0.11 * s, 0.03 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    const legTop = fy - height * 0.47;
    const legW = Math.max(1, 0.045 * s);
    ctx.fillStyle = shade(agent.tone, -0.25);
    ctx.fillRect(fx - 0.05 * s + step * 0.03 * s, legTop, legW, fy - legTop);
    ctx.fillRect(fx + 0.01 * s - step * 0.03 * s, legTop, legW, fy - legTop);
    ctx.fillStyle = agent.tone;
    roundRect(ctx, fx - 0.085 * s, fy - height * 0.86, 0.17 * s, height * 0.42, 0.04 * s);
    ctx.fill();
    ctx.fillStyle = '#b39a86';
    ctx.beginPath();
    ctx.arc(fx, fy - height * 0.93, 0.05 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a2420';
    ctx.beginPath();
    ctx.arc(fx, fy - height * 0.95, 0.05 * s, Math.PI, Math.PI * 2);
    ctx.fill();
    if (spec.analytics) {
      ctx.strokeStyle = 'rgba(74,222,128,0.9)';
      ctx.lineWidth = 1;
      const top = fy - height * 1.03;
      ctx.strokeRect(Math.round(fx - 0.12 * s) + 0.5, Math.round(top) + 0.5, Math.round(0.24 * s), Math.round(fy - top));
    }
  }

  private car(ctx: CanvasRenderingContext2D, p: Projector, x: number, z: number, agent: Agent, heading: number): void {
    const length = 1.5;
    const x0 = x - length / 2;
    const x1 = x + length / 2;
    this.box(ctx, p, x0, x1, 0.03, 0.18, z, z + 0.6, agent.tone);
    this.box(ctx, p, x0 + (heading > 0 ? 0.35 : 0.25), x1 - (heading > 0 ? 0.25 : 0.35), 0.18, 0.32, z + 0.06, z + 0.54, '#25282c');
  }

  // ── Camera character ───────────────────────────────────────────────────────────────────────────
  /** Night IR: drop the colour, lift the mids slightly. */
  private grade(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = 'rgba(40,46,52,0.35)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  private grain(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, night: boolean): void {
    const tile = noise();
    const pattern = ctx.createPattern(tile, 'repeat');
    if (!pattern) return;
    const frame = Math.floor(t * 12);
    ctx.save();
    ctx.globalAlpha = night ? 0.2 : 0.09;
    ctx.translate(-((frame * 37) % 128), -((frame * 61) % 128));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w + 128, h + 128);
    ctx.restore();
  }

  private overlayFor(w: number, h: number): HTMLCanvasElement {
    const key = `${w}x${h}`;
    if (this.overlay && this.overlayKey === key) return this.overlay;
    const canvas = this.overlay ?? document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    this.overlay = canvas;
    this.overlayKey = key;
    return canvas;
  }
}

/** A still frame of sensor noise for a camera with no signal. */
export function paintNoSignal(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#0d0f12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const pattern = ctx.createPattern(noise(), 'repeat');
  if (!pattern) return;
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
}

function noise(): HTMLCanvasElement {
  if (noiseTile) return noiseTile;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(128, 128);
  const rand = seeded('grain');
  for (let i = 0; i < image.data.length; i += 4) {
    const value = Math.floor(rand() * 255);
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  noiseTile = canvas;
  return canvas;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

/** Lightens (amount > 0) or darkens a hex colour. */
function shade(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  };
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}
