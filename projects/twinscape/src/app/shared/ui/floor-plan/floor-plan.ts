import { Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { MapLayer, RoomKind, RoomShape } from '../../../pages/buildings/workspace/sb.model';

/** One room as the plan draws it; the page decides colour and copy for the active layer. */
export interface PlanRoom {
  readonly id: string;
  readonly name: string;
  readonly kind: RoomKind;
  readonly shape: RoomShape;
  /** Fill for the active layer. */
  readonly fill: string;
  /** 0–1 strength of the fill (occupancy share, light level…). */
  readonly intensity: number;
  /** Second label line, e.g. "6 / 8" or "640 ppm". */
  readonly value: string;
  readonly unavailable: boolean;
  readonly stale: boolean;
  readonly alert: boolean;
  /** Lighting layer: is the room lit, and how many fixtures to draw. */
  readonly lit: boolean;
  readonly fixtures: number;
  readonly tooltip: readonly string[];
}

const NORTH_ROW_BOTTOM = 246;

/**
 * Architectural floor plan in SVG (1000 × 560 units): rooms tinted by the active layer, doors to the
 * corridor, light fixtures that glow when lit, hatching where a count is unavailable. Rooms are
 * buttons — click, Enter or Space selects — and hovering shows the latest readings.
 */
@Component({
  selector: 'ts-floor-plan',
  templateUrl: './floor-plan.html',
  styleUrl: './floor-plan.css',
})
export class TsFloorPlan {
  readonly rooms = input.required<readonly PlanRoom[]>();
  readonly layer = input<MapLayer>('occupancy');
  readonly selectedId = input<string | null>(null);
  /** Changes when the floor changes so the plan can play its swap. */
  readonly planKey = input('');
  readonly compact = input(false);
  readonly interactive = input(true);
  readonly selected = output<string>();

  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  protected readonly hover = signal<{ room: PlanRoom; x: number; y: number } | null>(null);
  protected readonly keys = computed(() => [this.planKey()]);

  protected doorX(shape: RoomShape): number {
    return shape.x + Math.min(shape.w / 2, 46);
  }
  protected doorY(shape: RoomShape): number {
    return shape.y + shape.h <= NORTH_ROW_BOTTOM + 1 ? shape.y + shape.h : shape.y;
  }
  protected hasDoor(room: PlanRoom): boolean {
    return room.kind !== 'corridor';
  }
  /**
   * SVG text doesn't wrap or clip, so long names are shortened to the room's width (an average
   * glyph is ~0.56em). The full name stays in the tooltip and the accessible label.
   */
  protected fitName(room: PlanRoom): string {
    const glyph = (this.compact() ? 15 : 13) * 0.56;
    const max = Math.max(3, Math.floor((room.shape.w - 28) / glyph));
    const name = room.name;
    if (name.length <= max) return name;
    // Rooms often differ only at the end ("Meeting Room A" / "B", "Suite 12"): keep that letter or number.
    const last = name.slice(name.lastIndexOf(' ') + 1);
    const head = max - last.length - 2;
    if (/^(\d+[A-Z]?|[A-Z])$/.test(last) && last.length < name.length && head >= 3) return `${name.slice(0, head).trimEnd()}… ${last}`;
    return `${name.slice(0, max - 1).trimEnd()}…`;
  }
  protected labelled(room: PlanRoom): boolean {
    return room.shape.w >= (this.compact() ? 120 : 70);
  }
  protected fixtures(room: PlanRoom): { x: number; y: number }[] {
    const { x, y, w, h } = room.shape;
    const count = Math.max(1, room.fixtures);
    return Array.from({ length: count }, (_, index) => ({ x: x + (w / (count + 1)) * (index + 1), y: y + h * 0.3 }));
  }

  protected glowRadius(room: PlanRoom): number {
    return Math.min(room.shape.w, room.shape.h) * 0.62;
  }

  protected choose(room: PlanRoom): void {
    if (this.interactive() && room.kind !== 'corridor') this.selected.emit(room.id);
  }
  protected key(event: KeyboardEvent, room: PlanRoom): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.choose(room);
    }
  }
  protected move(event: PointerEvent, room: PlanRoom): void {
    const box = this.box()?.nativeElement.getBoundingClientRect();
    if (!box || this.compact()) return;
    this.hover.set({ room, x: event.clientX - box.left, y: event.clientY - box.top });
  }
}
