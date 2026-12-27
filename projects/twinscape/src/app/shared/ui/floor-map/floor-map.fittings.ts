import { FittingKind, FloorMapFitting, FloorRect } from './floor-map.model';

const n = (value: number) => Math.round(value * 10) / 10;

function rect(x: number, y: number, w: number, h: number, radius = 0): string {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (!r) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  const arc = (dx: number, dy: number) => `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
  return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${arc(r, r)}v${n(h - 2 * r)}${arc(-r, r)}h${n(2 * r - w)}${arc(-r, -r)}v${n(2 * r - h)}${arc(r, -r)}z`;
}

function ellipse(cx: number, cy: number, rx: number, ry = rx): string {
  return `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0z`;
}

/** Evenly spaced centres for `count` items along a length. */
function spread(length: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => (length / count) * (index + 0.5));
}

/** Line drawing of one piece of furniture, from its own top-left corner. */
const DRAW: Record<FittingKind, (w: number, h: number) => string> = {
  desk: (w, h) => rect(0, 0, w, h * 0.5, 2) + rect(w * 0.36, h * 0.1, w * 0.28, h * 0.14, 1) + rect(w / 2 - h * 0.2, h * 0.6, h * 0.4, h * 0.36, 5),
  table: (w, h) => {
    const chair = Math.min(12, h * 0.2);
    const seats = spread(w - 12, Math.max(1, Math.floor((w - 12) / 22))).map((x) => x + 6);
    const top = rect(0, chair + 3, w, h - 2 * chair - 6, 5);
    return top + seats.map((x) => rect(x - 7, 0, 14, chair, 4) + rect(x - 7, h - chair, 14, chair, 4)).join('');
  },
  sofa: (w, h) => rect(0, 0, w, h, 5) + rect(w * 0.12, h * 0.3, w * 0.76, h * 0.7, 3) + `M${n(w / 2)} ${n(h * 0.3)}V${n(h)}`,
  'corner-sofa': (w, h) => {
    const seat = Math.min(w, h) * 0.36;
    return `M5 0H${n(w - 5)}a5 5 0 0 1 5 5V${n(h - 5)}a5 5 0 0 1 -5 5H${n(w - seat)}V${n(seat)}H5a5 5 0 0 1 -5 -5V5a5 5 0 0 1 5 -5z` + `M0 ${n(seat * 0.28)}H${n(w - seat * 0.28)}V${n(h)}`;
  },
  'side-table': (w, h) => rect(0, 0, w, h, 2),
  rug: (w, h) => rect(0, 0, w, h),
  counter: (w, h) => rect(0, 0, w, h) + spread(w, Math.max(1, Math.round(w / 34))).slice(1).map((x) => `M${n(x - w / Math.max(1, Math.round(w / 34)) / 2)} 0v${n(h)}`).join(''),
  stools: (w, h) => spread(w, Math.max(1, Math.floor(w / 22))).map((x) => `M${n(x - 8)} ${n(h)}a8 ${n(Math.min(h, 9))} 0 0 1 16 0z`).join(''),
  hob: (w, h) => rect(0, 0, w, h) + [0.28, 0.72].flatMap((x) => [0.28, 0.72].map((y) => ellipse(w * x, h * y, Math.min(w, h) * 0.16))).join(''),
  sink: (w, h) => ellipse(w / 2, h / 2, w * 0.42, h * 0.36) + ellipse(w / 2, h * 0.4, 1.5),
  toilet: (w, h) => rect(w * 0.1, 0, w * 0.8, h * 0.28, 2) + ellipse(w / 2, h * 0.64, w * 0.36, h * 0.34),
  bath: (w, h) => rect(0, 0, w, h) + rect(4, 4, w - 8, h - 8, 9) + ellipse(w / 2, h - 11, 2),
  bed: (w, h) => rect(0, 0, w, h, 3) + rect(w * 0.08, h * 0.06, w * 0.38, h * 0.2, 3) + rect(w * 0.54, h * 0.06, w * 0.38, h * 0.2, 3) + `M0 ${n(h * 0.34)}H${n(w)}M${n(w * 0.7)} ${n(h * 0.34)}L${n(w)} ${n(h * 0.52)}`,
  rack: (w, h) => rect(0, 0, w, h) + Array.from({ length: Math.max(1, Math.floor(h / 6)) }, (_, i) => `M3 ${n(i * 6 + 4)}H${n(w - 3)}`).join(''),
  cabinet: (w, h) => rect(0, 0, w, h) + Array.from({ length: Math.max(1, Math.floor(h / 6)) }, (_, i) => `M3 ${n(i * 6 + 4)}H${n(w - 3)}`).join(''),
  plants: (w, h) => rect(0, 0, w, h, 2) + spread(w, Math.max(1, Math.round(w / Math.max(1, h)))).map((x) => ellipse(x, h / 2, h * 0.32)).join(''),
  printer: (w, h) => rect(0, 0, w, h, 2) + rect(w * 0.2, h * 0.12, w * 0.6, h * 0.3, 1) + `M${n(w * 0.2)} ${n(h * 0.7)}H${n(w * 0.8)}`,
  washer: (w, h) => rect(0, 0, w, h, 2) + ellipse(w / 2, h * 0.56, Math.min(w, h) * 0.3) + `M0 ${n(h * 0.18)}H${n(w)}`,
  car: (w, h) => rect(0, 0, w, h, w * 0.28) + rect(w * 0.14, h * 0.26, w * 0.72, h * 0.16, 4) + rect(w * 0.18, h * 0.74, w * 0.64, h * 0.1, 3) + `M${n(w * 0.14)} ${n(h * 0.42)}V${n(h * 0.74)}M${n(w * 0.86)} ${n(h * 0.42)}V${n(h * 0.74)}`,
  stairs: (w, h) => rect(0, 0, w, h) + Array.from({ length: Math.max(1, Math.floor(h / 8) - 1) }, (_, i) => `M0 ${n((i + 1) * 8)}H${n(w)}`).join('') + `M${n(w / 2)} ${n(h - 4)}V5l-4 5m4 -5l4 5`,
  lift: (w, h) => rect(0, 0, w, h) + `M0 0L${n(w)} ${n(h)}M${n(w)} 0L0 ${n(h)}`,
};

export function drawFitting(fitting: FloorMapFitting): string {
  return DRAW[fitting.kind]?.(fitting.w, fitting.h) ?? '';
}

/** A `w` × `h` piece centred in a box, or nothing when the box is too small for it. */
function centred(kind: FittingKind, box: FloorRect, w: number, h: number): FloorMapFitting[] {
  const fw = Math.min(w, box.w);
  const fh = Math.min(h, box.h);
  return fw < 18 || fh < 14 ? [] : [{ kind, x: box.x + (box.w - fw) / 2, y: box.y + (box.h - fh) / 2, w: fw, h: fh }];
}

/** The same piece repeated in as many columns and rows as fit. */
function grid(kind: FittingKind, box: FloorRect, w: number, h: number, gapX: number, gapY: number): FloorMapFitting[] {
  const cols = Math.floor((box.w + gapX) / (w + gapX));
  const rows = Math.floor((box.h + gapY) / (h + gapY));
  if (cols < 1 || rows < 1) return centred(kind, box, w, h);
  const left = box.x + (box.w - cols * w - (cols - 1) * gapX) / 2;
  const top = box.y + (box.h - rows * h - (rows - 1) * gapY) / 2;
  return Array.from({ length: cols * rows }, (_, i) => ({ kind, x: left + (i % cols) * (w + gapX), y: top + Math.floor(i / cols) * (h + gapY), w, h }));
}

function splitX(box: FloorRect, share: number, gap = 12): [FloorRect, FloorRect] {
  const w = (box.w - gap) * share;
  return [{ ...box, w }, { ...box, x: box.x + w + gap, w: box.w - gap - w }];
}

function splitY(box: FloorRect, share: number, gap = 10): [FloorRect, FloorRect] {
  const h = (box.h - gap) * share;
  return [{ ...box, h }, { ...box, y: box.y + h + gap, h: box.h - gap - h }];
}

function lounge(box: FloorRect): FloorMapFitting[] {
  const inner = { x: box.x + 8, y: box.y + 8, w: box.w - 16, h: box.h - 16 };
  const [table, sofa] = splitX(inner, 0.4, 16);
  // A plant stand in the corner, where the lounge is roomy enough to walk round it.
  const plants: FloorMapFitting[] = box.w > 170 && box.h > 110 ? [{ kind: 'plants', x: box.x + 10, y: box.y + 8, w: 48, h: 14 }] : [];
  return [{ kind: 'rug', ...box }, ...centred('side-table', table, 44, 56), ...centred('corner-sofa', sofa, 96, 84), ...plants];
}

function kitchen(box: FloorRect): FloorMapFitting[] {
  const depth = Math.min(28, box.h * 0.4);
  const counter: FloorRect = { x: box.x, y: box.y + box.h - depth, w: box.w, h: depth };
  const [hob, sink] = splitX(counter, 0.5, 4);
  const island: FloorRect = { ...box, h: box.h - depth - 14 };
  const pieces: FloorMapFitting[] = [{ kind: 'counter', ...counter }, ...centred('hob', hob, 28, depth), ...centred('sink', sink, 28, depth - 6)];
  if (island.h < 30) return pieces;
  const [stools, top] = splitY(island, 0.28, 3);
  return [...pieces, { kind: 'stools', ...stools }, ...centred('side-table', top, box.w, 30)];
}

/** Furniture for each kind of room, laid out in the free area the map leaves for it. */
const FURNISH: Readonly<Record<string, (box: FloorRect) => FloorMapFitting[]>> = {
  office: (box) => {
    const [desk, sofa] = splitX(box, 0.55);
    return [...centred('desk', desk, 74, 62), ...centred('sofa', sofa, 54, 34)];
  },
  meeting: (box) => centred('table', box, 110, 72),
  dining: (box) => centred('table', box, 96, 72),
  boardroom: (box) => centred('table', box, 170, 84),
  'open-plan': (box) => {
    const desks = grid('desk', box, 46, 42, 16, 12);
    // A bigger team shares a printer, in the last desk's place.
    const last = desks[desks.length - 1];
    return desks.length < 6 ? desks : [...desks.slice(0, -1), { kind: 'printer', x: last.x + 10, y: last.y + 8, w: 24, h: 26 }];
  },
  focus: (box) => grid('desk', box, 40, 38, 10, 10),
  lobby: lounge,
  living: lounge,
  pantry: kitchen,
  kitchen,
  restroom: (box) => {
    const [toilets, basins] = splitY(box, 0.58);
    return [...grid('toilet', toilets, 22, 34, 12, 10), ...grid('sink', basins, 28, 20, 8, 6)];
  },
  bathroom: (box) => {
    const [rest, bath] = splitX(box, 0.5);
    const [toilet, basin] = splitY(rest, 0.6);
    return [...centred('toilet', toilet, 24, 38), ...centred('sink', basin, 34, 22), ...centred('bath', bath, 52, 110)];
  },
  bedroom: (box) => {
    const bed = centred('bed', { ...box, x: box.x + 34, w: box.w - 68 }, 120, 140);
    const table = (x: number): FloorMapFitting => ({ kind: 'side-table', x, y: bed[0].y, w: 24, h: 24 });
    return bed.length ? [...bed, table(bed[0].x - 30), table(bed[0].x + bed[0].w + 6)] : [];
  },
  wardrobe: (box) => {
    const rail = { ...box, h: Math.min(22, box.h * 0.4) };
    return [{ kind: 'counter', ...rail }, ...(box.h > 64 ? [{ kind: 'counter' as const, ...rail, y: box.y + box.h - rail.h }] : [])];
  },
  laundry: (box) => grid('washer', { ...box, w: Math.min(box.w, 76), h: Math.min(box.h, 34) }, 32, 34, 6, 6),
  storage: (box) => grid('rack', box, 20, Math.max(18, Math.min(64, box.h)), 14, 8),
  balcony: (box) => centred('table', box, 48, 60),
  garage: (box) => {
    const length = Math.min(136, box.h);
    return grid('car', box, length * 0.5, length, 18, 12);
  },
  server: (box) => grid('cabinet', box, 20, Math.max(18, Math.min(64, box.h)), 8, 8),
  core: (box) => {
    const [stairs, lift] = splitY(box, 0.6);
    return [...centred('stairs', stairs, 46, 90), ...centred('lift', lift, 40, 40)];
  },
};

export function furnish(kind: string, box: FloorRect): FloorMapFitting[] {
  return box.w < 24 || box.h < 20 ? [] : (FURNISH[kind]?.(box) ?? []);
}
