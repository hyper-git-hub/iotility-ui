import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FittingKind, FloorMapAreaKind, FloorMapLevelTone, FloorPoint } from '../floor-map.model';
import { Floor3dBuilding, Floor3dFloor, Floor3dModel, Floor3dSite } from './floor-3d.model';
import { Floor3dKit, Floor3dProp } from './floor-3d.models';
import { gridTexture } from './floor-3d.pins';

/** Scene colours, read from the map's CSS tokens so 3D follows the theme like the 2D sheet. */
export interface Floor3dPalette {
  readonly paper: string;
  readonly floor: string;
  readonly ink: string;
  readonly wall: string;
  readonly brand: string;
  readonly danger: string;
  readonly warning: string;
}

/**
 * Plan to world: x stays x, the plan's y (pointing down the sheet) becomes z (towards the viewer),
 * and height is y. A plan shape is drawn with its y flipped, then laid flat, which lands it the
 * right way round.
 */
export function shapeOf(points: readonly FloorPoint[]): THREE.Shape {
  const shape = new THREE.Shape();
  points.forEach((point, index) => (index ? shape.lineTo(point.x, -point.y) : shape.moveTo(point.x, -point.y)));
  shape.closePath();
  return shape;
}

/** A flat plan shape at height `y`, facing up. */
function flatShape(points: readonly FloorPoint[], y: number): THREE.BufferGeometry {
  const geometry = new THREE.ShapeGeometry(shapeOf(points));
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  return geometry;
}

/** A plan shape given thickness, from `bottom` up `height`. */
function slabShape(points: readonly FloorPoint[], bottom: number, height: number): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shapeOf(points), { depth: height, bevelEnabled: false, curveSegments: 4 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bottom, 0);
  return geometry;
}

/** Box faces in BoxGeometry order: +x, −x, +y (top), −y, +z, −z; four vertices each. */
function paintBox(geometry: THREE.BufferGeometry, side: THREE.Color, top: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex++) {
    const face = Math.floor(vertex / 4);
    const color = face === 2 ? top : side;
    colors.set([color.r, color.g, color.b], vertex * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** A box standing on the plan line a→b, `bottom` to `top` high, `thick` across, centred on the line. */
function wallPiece(a: FloorPoint, b: FloorPoint, bottom: number, top: number, thick: number, extend: number): THREE.BoxGeometry {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const box = new THREE.BoxGeometry(length + extend * 2, top - bottom, thick);
  box.rotateY(-Math.atan2(dy, dx));
  box.translate((a.x + b.x) / 2, (bottom + top) / 2, (a.y + b.y) / 2);
  return box;
}

/** Parts of a wall line left standing once doors and windows are cut out, as fractions 0–1 along it. */
interface Cut {
  readonly from: number;
  readonly to: number;
  readonly kind: Floor3dFloor['openings'][number]['kind'];
}

function cutsOn(a: FloorPoint, b: FloorPoint, openings: Floor3dFloor['openings'], tolerance: number): Cut[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const along = (point: FloorPoint) => ((point.x - a.x) * dx + (point.y - a.y) * dy) / (length * length);
  const off = (point: FloorPoint) => Math.abs((point.x - a.x) * dy - (point.y - a.y) * dx) / length;
  return openings
    .filter((opening) => off(opening.from) < tolerance && off(opening.to) < tolerance)
    .map((opening) => {
      const [from, to] = [along(opening.from), along(opening.to)].sort((x, y) => x - y);
      return { from: Math.max(0, from), to: Math.min(1, to), kind: opening.kind };
    })
    .filter((cut) => cut.to - cut.from > 0.002)
    .sort((x, y) => x.from - y.from);
}

const lerp = (a: FloorPoint, b: FloorPoint, t: number): FloorPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** How tall each kind of furniture stands, as a share of the wall height. Rugs lie flat. */
const FIT_HEIGHT: Readonly<Record<FittingKind, number>> = {
  desk: 0.3, table: 0.3, sofa: 0.17, 'corner-sofa': 0.17, 'side-table': 0.2, rug: 0.006, counter: 0.36, stools: 0.2,
  hob: 0.37, sink: 0.37, toilet: 0.16, bath: 0.2, bed: 0.2, rack: 0.82, cabinet: 0.82, plants: 0.4, printer: 0.2, washer: 0.34, car: 0.5, stairs: 0.12, lift: 0.94,
};

/**
 * Where a wall piece goes as the wall model, which is one unit wide and tall. Always laid the same way
 * round: the model's two sides differ in tone, and rooms on either side of a wall both draw it.
 */
function panelAt(a: FloorPoint, b: FloorPoint, bottom: number, top: number, thick: number, extend: number): THREE.Matrix4 {
  const length = Math.hypot(b.x - a.x, b.y - a.y) + extend * 2;
  const way = b.x - a.x < -0.01 || (Math.abs(b.x - a.x) <= 0.01 && b.y < a.y) ? -1 : 1;
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2((b.y - a.y) * way, (b.x - a.x) * way));
  return new THREE.Matrix4().compose(new THREE.Vector3((a.x + b.x) / 2, bottom, (a.y + b.y) / 2), turn, new THREE.Vector3(length, top - bottom, thick / 0.1));
}

/** Every copy of one model in a single draw. */
function instanced(kit: Floor3dKit, prop: Floor3dProp, spots: readonly THREE.Matrix4[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(kit.props[prop].geometry, kit.props[prop].material(), spots.length);
  spots.forEach((spot, index) => mesh.setMatrixAt(index, spot));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Frames and leaves for every door: one leaf, or two meeting in the middle, standing open into their room. */
function hangDoors(floor: Floor3dFloor, kit: Floor3dKit, tall: number, thick: number): { frames: THREE.Matrix4[]; leaves: THREE.Matrix4[] } {
  const [frames, leaves]: [THREE.Matrix4[], THREE.Matrix4[]] = [[], []];
  const up = new THREE.Vector3(0, 1, 0);
  const deep = (thick * 1.3) / kit.props.doorframe.size.z;
  for (const { kind, from, to, into } of floor.openings) {
    if (kind !== 'door' && kind !== 'double-door') continue;
    const middle = lerp(from, to, 0.5);
    // Each leaf hangs at `hinge` and closes towards `latch`.
    const pairs = kind === 'door' ? [[to, from]] : [[from, middle], [to, middle]];
    for (const [hinge, latch] of pairs) {
      const [dx, dy] = [latch.x - hinge.x, latch.y - hinge.y];
      const wide = Math.hypot(dx, dy);
      // The model's leaf runs from its hinge towards −x.
      const closed = Math.PI - Math.atan2(dy, dx);
      frames.push(new THREE.Matrix4().compose(new THREE.Vector3((hinge.x + latch.x) / 2, 0.6, (hinge.y + latch.y) / 2), new THREE.Quaternion().setFromAxisAngle(up, closed), new THREE.Vector3(wide, tall, deep)));
      // Turning by +angle carries the leaf's end one way or the other; pick the way into the room.
      const side = into ? Math.sign(dy * into.x - dx * into.y) || 1 : 1;
      leaves.push(new THREE.Matrix4().compose(new THREE.Vector3(hinge.x, 0.6, hinge.y), new THREE.Quaternion().setFromAxisAngle(up, closed + side * DOOR_OPEN), new THREE.Vector3(wide, tall, deep * 0.6)));
    }
  }
  return { frames, leaves };
}

/** Loading bays: a slatted shutter in each, between yellow guard posts. */
function dockShutters(floor: Floor3dFloor, tall: number, thick: number, palette: Floor3dPalette): THREE.Mesh | null {
  const docks = floor.openings.filter((opening) => opening.kind === 'dock');
  if (!docks.length) return null;
  const parts: THREE.BufferGeometry[] = [];
  const [pale, dark, post] = [new THREE.Color('#d5dde8'), new THREE.Color('#b9c4d3'), new THREE.Color(palette.warning).lerp(new THREE.Color('#ffffff'), 0.15)];
  const slats = 9;
  for (const { from, to } of docks) {
    for (let slat = 0; slat < slats; slat++) {
      const tone = slat % 2 ? dark : pale;
      parts.push(paintBox(wallPiece(from, to, (tall * slat) / slats, (tall * (slat + 1)) / slats, thick * (slat % 2 ? 0.35 : 0.5), 0), tone, tone));
    }
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    for (const at of [0, 1]) {
      const share = (thick * 0.7) / length;
      parts.push(paintBox(wallPiece(lerp(from, to, at ? 1 - share : 0), lerp(from, to, at ? 1 : share), 0, tall, thick * 1.5, 0), post, post));
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }));
  mesh.castShadow = true;
  parts.forEach((part) => part.dispose());
  return mesh;
}

/** Yellow lines down both sides of a traffic aisle, as painted on a warehouse floor. */
function laneLines(outline: readonly FloorPoint[], metre: number): THREE.Mesh {
  const [xs, ys] = [outline.map((point) => point.x), outline.map((point) => point.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [inset, wide] = [metre * 0.9, metre * 0.22];
  const strip = (x: number, y: number, w: number, h: number) => flatShape([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], 1);
  const strips = right - left > bottom - top
    ? [strip(left + inset, top + inset, right - left - inset * 2, wide), strip(left + inset, bottom - inset - wide, right - left - inset * 2, wide)]
    : [strip(left + inset, top + inset, wide, bottom - top - inset * 2), strip(right - inset - wide, top + inset, wide, bottom - top - inset * 2)];
  const mesh = new THREE.Mesh(mergeGeometries(strips), new THREE.MeshBasicMaterial({ color: '#e9b949', transparent: true, opacity: 0.75, depthWrite: false }));
  mesh.renderOrder = 1;
  strips.forEach((item) => item.dispose());
  return mesh;
}

/** Pieces of furniture as soft grey blocks, merged into one mesh. */
function furnitureBlocks(pieces: Floor3dFloor['furniture'], wallHeight: number, palette: Floor3dPalette): THREE.Mesh | null {
  if (!pieces.length) return null;
  const blocks = pieces.map((piece) => {
    const tall = wallHeight * (FIT_HEIGHT[piece.kind] ?? 0.2);
    const inset = Math.min(piece.w, piece.h) * 0.06;
    const box = new THREE.BoxGeometry(Math.max(1, piece.w - inset * 2), tall, Math.max(1, piece.h - inset * 2));
    box.translate(piece.x + piece.w / 2, tall / 2 + 0.6, piece.y + piece.h / 2);
    return box;
  });
  const furniture = new THREE.Mesh(mergeGeometries(blocks), new THREE.MeshStandardMaterial({ color: new THREE.Color(palette.wall).lerp(new THREE.Color(palette.ink), 0.1), roughness: 0.85 }));
  furniture.castShadow = true;
  furniture.receiveShadow = true;
  blocks.forEach((piece) => piece.dispose());
  return furniture;
}

/** Furniture with a model of its own (`furnishFloor`); the rest stays a plain block. */
const FIT_MODEL: Partial<Record<FittingKind, Floor3dProp>> = { rack: 'shelves', desk: 'desk', plants: 'plants', printer: 'printer' };

/** Shelves stop at this share of the wall: low enough to see what stands in the aisles behind them. */
const SHELF_SHARE = 0.62;

/** Where each modelled piece stands: racking as a run of shelf bays, anything else one piece fitted to its spot. */
function standPieces(floor: Floor3dFloor, kit: Floor3dKit, tallest: number): Map<Floor3dProp, THREE.Matrix4[]> {
  const spots = new Map<Floor3dProp, THREE.Matrix4[]>();
  const up = new THREE.Vector3(0, 1, 0);
  for (const piece of floor.furniture) {
    const prop = FIT_MODEL[piece.kind];
    if (!prop) continue;
    const { size } = kit.props[prop];
    // Models are wider than deep; a piece that runs down the sheet is turned to match.
    const turned = piece.h > piece.w && size.x > size.z;
    const [long, deep] = turned ? [piece.h, piece.w] : [piece.w, piece.h];
    const turn = new THREE.Quaternion().setFromAxisAngle(up, turned ? Math.PI / 2 : 0);
    const bays = prop === 'shelves' ? Math.max(1, Math.round((long * size.z) / (deep * size.x))) : 1;
    const fit = Math.min(long / size.x, deep / size.z);
    const scale = prop === 'shelves' ? new THREE.Vector3(long / bays / size.x, Math.min(deep / size.z, tallest / size.y), deep / size.z) : new THREE.Vector3(fit, Math.min(fit, tallest / size.y), fit);
    const list = spots.get(prop) ?? [];
    for (let bay = 0; bay < bays; bay++) {
      const offset = ((bay + 0.5) / bays - 0.5) * long;
      const at = new THREE.Vector3(piece.x + piece.w / 2 + (turned ? 0 : offset), 0.6, piece.y + piece.h / 2 + (turned ? offset : 0));
      list.push(new THREE.Matrix4().compose(at, turn, scale));
    }
    spots.set(prop, list);
  }
  return spots;
}

/**
 * Shelving, desks, plants and printers as models, one instanced mesh for each. With no kit (its
 * files didn't load) they are blocks like the other furniture. Kept apart from `buildFloor` because
 * the models arrive a moment after the floor is up.
 */
export function furnishFloor(floor: Floor3dFloor, model: Floor3dModel, palette: Floor3dPalette, kit: Floor3dKit | null): THREE.Group {
  const group = new THREE.Group();
  group.name = 'furniture';
  if (!kit) {
    const blocks = furnitureBlocks(floor.furniture.filter((piece) => FIT_MODEL[piece.kind]), model.wallHeight, palette);
    if (blocks) group.add(blocks);
    return group;
  }
  for (const [prop, spots] of standPieces(floor, kit, model.wallHeight * SHELF_SHARE)) {
    group.add(instanced(kit, prop, spots));
  }
  return group;
}

export interface BuiltFloor {
  readonly group: THREE.Group;
  /** Each room's floor, for picking and live tints. */
  readonly rooms: ReadonlyMap<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>;
  /** Hatching over keep-out rooms. */
  readonly hatches: ReadonlyMap<string, THREE.Mesh>;
  /** Swaps the plain walls for the wall model and hangs the doors, once the models are here. */
  dress(kit: Floor3dKit): void;
}

/** How far a door stands open, as on the plan. */
const DOOR_OPEN = Math.PI / 3;
/** Doors and shutters reach this share of the wall; the lintel closes the rest. */
const DOOR_SHARE = 0.8;

/**
 * The open floor as an architect's model: a slab, white room floors, walls with doors and windows
 * cut out (glass in the windows, lintels over the doors), dark wall tops like a plan's cut line, and
 * the furniture as simple blocks. Everything that doesn't change is merged into a few meshes.
 */
export function buildFloor(floor: Floor3dFloor, model: Floor3dModel, palette: Floor3dPalette, hatch: THREE.Texture): BuiltFloor {
  const group = new THREE.Group();
  group.name = 'floor';
  const height = model.wallHeight;
  // Walls keep a believable thickness on a big floor, where the drawn line would be a metre wide.
  const thick = Math.min(model.wall, model.metre * 0.6);
  const slabHeight = Math.max(2, model.storey * 0.06);

  // Slab, a touch bigger than the rooms so its edge reads like a model's base.
  const slab = new THREE.Mesh(slabShape(floor.slab, -slabHeight, slabHeight), new THREE.MeshStandardMaterial({ color: palette.paper, roughness: 0.95 }));
  slab.receiveShadow = true;
  group.add(slab);
  // Drafting grid on the slab: one cell per ~2.5% of the floor, seen between and around the rooms.
  const grid = gridTexture(palette.ink).clone();
  grid.needsUpdate = true;
  const xs = floor.slab.map((point) => point.x);
  const cell = Math.max(...xs) - Math.min(...xs) > 0 ? (Math.max(...xs) - Math.min(...xs)) / 40 : 25;
  grid.repeat.set(1 / cell, 1 / cell);
  const sheet = new THREE.Mesh(flatShape(floor.slab, 0.08), new THREE.MeshBasicMaterial({ map: grid, transparent: true, depthWrite: false }));
  sheet.renderOrder = 1;
  group.add(sheet);

  const rooms = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>();
  const hatches = new Map<string, THREE.Mesh>();
  for (const room of floor.rooms) {
    const mesh = new THREE.Mesh(flatShape(room.outline, 0.6), new THREE.MeshStandardMaterial({ color: palette.floor, roughness: 0.9 }));
    mesh.receiveShadow = true;
    mesh.userData = { roomId: room.id };
    rooms.set(room.id, mesh);
    group.add(mesh);
    const lines = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(room.outline.map((point) => new THREE.Vector3(point.x, 0.9, point.y))),
      new THREE.LineBasicMaterial({ color: palette.ink, transparent: true, opacity: 0.14 }),
    );
    group.add(lines);
    if (room.lane) group.add(laneLines(room.outline, model.metre));
    if (room.restricted) {
      const geometry = flatShape(room.outline, 1.1);
      const over = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: hatch, transparent: true, opacity: 0.9, depthWrite: false }));
      over.renderOrder = 1;
      hatches.set(room.id, over);
      group.add(over);
    }
  }

  // Walls: every room edge, once (rooms that share a wall share the line), less its openings.
  const side = new THREE.Color(palette.wall);
  const top = new THREE.Color(palette.ink).lerp(new THREE.Color(palette.wall), 0.35);
  const pieces: THREE.BufferGeometry[] = [];
  const caps: THREE.BufferGeometry[] = [];
  const panels: THREE.Matrix4[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const seen = new Set<string>();
  const key = (a: FloorPoint, b: FloorPoint) => [a, b].map((point) => `${Math.round(point.x)}:${Math.round(point.y)}`).sort().join('|');
  for (const room of floor.rooms) {
    room.outline.forEach((a, index) => {
      const b = room.outline[(index + 1) % room.outline.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5 || seen.has(key(a, b))) return;
      seen.add(key(a, b));
      let at = 0;
      const stand = (from: number, to: number, bottom: number, height2: number, ends: boolean) => {
        if (to - from <= 0.0005) return;
        const [start, end, extend] = [lerp(a, b, from), lerp(a, b, to), ends ? thick / 2 : 0];
        pieces.push(paintBox(wallPiece(start, end, bottom, height2, thick, extend), side, side));
        panels.push(panelAt(start, end, bottom, height2, thick, extend));
        // The dark cut line along the top of a wall, as on a plan.
        if (height2 === height) caps.push(paintBox(wallPiece(start, end, height, height + thick * 0.12, thick, extend), top, top));
      };
      for (const cut of cutsOn(a, b, floor.openings, model.wall)) {
        stand(at, cut.from, 0, height, at === 0);
        if (cut.kind === 'window') {
          stand(cut.from, cut.to, 0, height * 0.32, false);
          stand(cut.from, cut.to, height * 0.8, height, false);
          glass.push(wallPiece(lerp(a, b, cut.from), lerp(a, b, cut.to), height * 0.32, height * 0.8, thick * 0.25, 0));
        } else if (cut.kind !== 'passage') {
          stand(cut.from, cut.to, height * DOOR_SHARE, height, false);
        }
        at = Math.max(at, cut.to);
      }
      stand(at, 1, 0, height, true);
    });
  }
  let walls: THREE.Mesh | null = null;
  if (pieces.length) {
    walls = new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 }));
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);
    // Outlined piece by piece: traced on the merged walls, near-equal corners leave stray diagonals.
    const outlines = pieces.map((piece) => new THREE.EdgesGeometry(piece, 30));
    const edges = new THREE.LineSegments(mergeGeometries(outlines), new THREE.LineBasicMaterial({ color: palette.ink, transparent: true, opacity: 0.22 }));
    group.add(edges);
    const tops = new THREE.Mesh(mergeGeometries(caps), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    group.add(tops);
    [...pieces, ...caps, ...outlines].forEach((piece) => piece.dispose());
  }
  if (glass.length) {
    const panes = new THREE.Mesh(
      mergeGeometries(glass),
      new THREE.MeshPhysicalMaterial({ color: '#cfe3ff', transparent: true, opacity: 0.38, roughness: 0.06, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.1, depthWrite: false }),
    );
    panes.renderOrder = 2;
    group.add(panes);
    glass.forEach((piece) => piece.dispose());
  }

  // Furniture without a model: soft grey blocks, so a room still reads as a meeting room or a kitchen.
  const blocks = furnitureBlocks(floor.furniture.filter((piece) => !FIT_MODEL[piece.kind]), height, palette);
  if (blocks) group.add(blocks);
  const shutters = dockShutters(floor, height * DOOR_SHARE, thick, palette);
  if (shutters) group.add(shutters);

  const dress = (kit: Floor3dKit) => {
    if (walls) {
      const skin = instanced(kit, 'wall', panels);
      // Many walls run almost along the sunlight, where a received shadow breaks up into hatching.
      skin.receiveShadow = false;
      group.add(skin);
      walls.visible = false;
    }
    const doors = hangDoors(floor, kit, height * DOOR_SHARE, thick);
    if (doors.frames.length) group.add(instanced(kit, 'doorframe', doors.frames), instanced(kit, 'doorleaf', doors.leaves));
  };
  return { group, rooms, hatches, dress };
}

/** Ground colours on a site: muted, so the buildings and their alerts stay the subject. */
const AREA_COLOR: Readonly<Record<FloorMapAreaKind, string>> = {
  lawn: '#dbe8d3', road: '#d3d8e0', path: '#e7e2d8', parking: '#d9dde4', sports: '#cfe2cf', plaza: '#ebe6dd', water: '#c7dcef', trees: '#d4e4cb',
};

/** A storey's colour on the facade by how the floor is doing. */
const TONE_COLOR: Readonly<Record<FloorMapLevelTone, string>> = { ok: '#f4f6fa', busy: '#fbe7b5', alert: '#f9c9c9', idle: '#dfe4ec' };

export interface BuiltSite {
  readonly group: THREE.Group;
  /** Each building's pickable body. */
  readonly buildings: ReadonlyMap<string, THREE.Object3D>;
}

/** Points on a grid inside a polygon (even-odd test), for scattering trees. */
function inside(points: readonly FloorPoint[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * A site as a model: grounds in muted tones, trees, the perimeter wall, gates, and each building
 * rising storey by storey in its floors' tones. The open building is cut away: a ghost of its
 * storeys over the floor plan, which the caller adds inside its footprint.
 */
export function buildSite(site: Floor3dSite, model: Floor3dModel, palette: Floor3dPalette): BuiltSite {
  const group = new THREE.Group();
  group.name = 'site';
  const { extent } = site;
  const ground = new THREE.Mesh(
    slabShape([{ x: extent.x, y: extent.y }, { x: extent.x + extent.w, y: extent.y }, { x: extent.x + extent.w, y: extent.y + extent.h }, { x: extent.x, y: extent.y + extent.h }], -6, 5),
    new THREE.MeshStandardMaterial({ color: palette.paper, roughness: 1 }),
  );
  ground.receiveShadow = true;
  group.add(ground);

  site.areas.forEach((area, index) => {
    const mesh = new THREE.Mesh(flatShape(area.outline, 0.15 + index * 0.02), new THREE.MeshStandardMaterial({ color: AREA_COLOR[area.kind], roughness: area.kind === 'water' ? 0.25 : 1, metalness: 0 }));
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  // Trees: a trunk and a soft canopy, instanced, on a loose grid through tree areas.
  const spacing = model.storey * 1.5;
  const spots: FloorPoint[] = [];
  for (const area of site.areas.filter((item) => item.kind === 'trees' || item.kind === 'lawn')) {
    const xs = area.outline.map((point) => point.x);
    const ys = area.outline.map((point) => point.y);
    const step = area.kind === 'trees' ? spacing : spacing * 2.4;
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
      for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
        const jitter = Math.sin(x * 12.9898 + y * 78.233) * step * 0.25;
        if (inside(area.outline, x + jitter, y - jitter)) spots.push({ x: x + jitter, y: y - jitter });
      }
    }
  }
  if (spots.length) {
    const canopy = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(model.storey * 0.55, 2), new THREE.MeshStandardMaterial({ color: '#a7c69a', roughness: 0.95 }), spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(model.storey * 0.05, model.storey * 0.07, model.storey * 0.6, 8), new THREE.MeshStandardMaterial({ color: '#a08a72', roughness: 1 }), spots.length);
    const matrix = new THREE.Matrix4();
    spots.forEach((spot, index) => {
      const scale = 0.8 + ((Math.sin(spot.x * 3.1 + spot.y) + 1) / 2) * 0.45;
      matrix.makeScale(scale, scale * 0.9, scale).setPosition(spot.x, model.storey * 0.85 * scale, spot.y);
      canopy.setMatrixAt(index, matrix);
      matrix.makeScale(1, 1, 1).setPosition(spot.x, model.storey * 0.3, spot.y);
      trunk.setMatrixAt(index, matrix);
    });
    canopy.castShadow = true;
    trunk.castShadow = true;
    group.add(canopy, trunk);
  }

  // Perimeter wall and gates.
  const side = new THREE.Color(palette.wall);
  const top = new THREE.Color(palette.ink).lerp(side, 0.45);
  const fence: THREE.BufferGeometry[] = [];
  site.boundary.forEach((a, index) => {
    const b = site.boundary[(index + 1) % site.boundary.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) fence.push(paintBox(wallPiece(a, b, 0, model.storey * 0.32, model.wall * 1.4, model.wall * 0.7), side, top));
  });
  for (const gate of site.gates) {
    for (const offset of [-1, 1]) {
      const post = new THREE.BoxGeometry(model.wall * 3, model.storey * 0.6, model.wall * 3);
      post.translate(gate.x + offset * model.storey * 0.45, model.storey * 0.3, gate.y);
      fence.push(paintBox(post, side, top));
    }
  }
  if (fence.length) {
    const wall = new THREE.Mesh(mergeGeometries(fence), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);
  }

  const buildings = new Map<string, THREE.Object3D>();
  for (const building of site.buildings) {
    const body = buildingBody(building, model, palette);
    buildings.set(building.id, body);
    group.add(body);
  }
  return { group, buildings };
}

function buildingBody(building: Floor3dBuilding, model: Floor3dModel, palette: Floor3dPalette): THREE.Group {
  const group = new THREE.Group();
  group.userData = { buildingId: building.id };
  const { x, y, w, h } = building.outline;
  const levels = building.levels.length ? building.levels : (['ok'] as const);
  const storey = model.storey;
  if (building.active) {
    // The open building: one faint glass prism over its floor, so the floor stays the subject.
    const tall = storey * levels.length;
    const box = new THREE.BoxGeometry(w, tall, h);
    box.translate(x + w / 2, tall / 2, y + h / 2);
    const shell = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: palette.brand, transparent: true, opacity: 0.025, depthWrite: false, roughness: 0.3 }));
    shell.userData = { buildingId: building.id };
    group.add(shell);
    group.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: palette.brand, transparent: true, opacity: 0.22 })));
    return group;
  }
  levels.forEach((tone, index) => {
    const box = new THREE.BoxGeometry(w, storey * 0.9, h);
    box.translate(x + w / 2, storey * index + storey * 0.45 + storey * 0.05, y + h / 2);
    const mesh = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: TONE_COLOR[tone], roughness: 0.55, metalness: 0.05 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { buildingId: building.id };
    group.add(mesh);
    group.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: palette.ink, transparent: true, opacity: 0.28 })));
  });
  // A slim plinth under the first storey, so the stack reads as one building.
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w * 1.03, storey * 0.05, h * 1.03), new THREE.MeshStandardMaterial({ color: new THREE.Color(palette.ink).lerp(new THREE.Color(palette.wall), 0.75), roughness: 0.9 }));
  plinth.position.set(x + w / 2, storey * 0.025, y + h / 2);
  plinth.receiveShadow = true;
  plinth.userData = { buildingId: building.id };
  group.add(plinth);
  return group;
}

/** Diagonal red hatching for keep-out rooms, as a repeating texture in plan units. */
export function hatchTexture(color: string, tile: number): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    context.strokeStyle = color;
    context.globalAlpha = 0.55;
    context.lineWidth = 7;
    for (let offset = -size; offset <= size * 2; offset += 22) {
      context.beginPath();
      context.moveTo(offset, size);
      context.lineTo(offset + size, 0);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / tile, 1 / tile);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Frees every geometry, material and texture under an object. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
  });
}
