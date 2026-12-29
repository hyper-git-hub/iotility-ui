/**
 * Builds the 3D floor map's models from the source files in `projects/twinscape/3d-icons`.
 * Run `npm run models:twinscape` after adding or changing a source; never edit the output.
 *
 * The sources carry up to 79 meshes, 32 materials and 24 animations each. Here every model becomes
 * one mesh with its colours baked into the vertices, so the map draws all pallets (or all shelves)
 * in a single call. Models are put in metres, stood on y = 0, centred, with their width along x and
 * their front towards +z, and simplified to what can be seen at map size.
 *
 * Out: `props.glb` (the still models, one node each) and `worker.glb` (skinned; Idle and Walk only).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, '3d-icons');
const OUT = join(ROOT, 'public/assets/twinscape/models');
const QUARTER = Math.PI / 2;

/** On the map red means an alert and nothing else, so the red container becomes steel blue. */
const steelBlue = ([r, g, b]) => (r > g * 1.6 && r > b * 1.6 ? [r * 0.16, r * 0.34, r * 0.56] : [r, g, b]);

/** Furniture is background: its colours fade most of the way to a pale grey, so tracked assets stand out. */
const faded = (share) => (color) => {
  const light = 0.45 + 0.4 * (color[0] * 0.3 + color[1] * 0.6 + color[2] * 0.1);
  return color.map((part, i) => part * (1 - share) + light * [0.97, 0.98, 1][i] * share);
};

/**
 * `size`: longest side in metres when the source has no real units. `turn`: about the upright axis.
 * `solid`: detailed little parts (perforated posts) become plain bars; shelving repeats by the hundred.
 * `unit`: made one unit wide and one tall, for the map to stretch over a stretch of wall or a doorway.
 * `flat`: boxy or tiny pieces ship without normals and are shaded per face, which halves them.
 */
const PROPS = {
  forklift: { file: 'Forklift.glb' },
  container: { file: 'Shipping Container.glb', triangles: 1400, paint: steelBlue },
  shelves: { file: 'Shelves.glb', turn: QUARTER, solid: true, flat: true, paint: faded(0.72) },
  desk: { file: 'Desk.glb', turn: QUARTER, triangles: 3200, flat: true, paint: faded(0.3) },
  plants: { file: 'Plants.glb', triangles: 5000, flat: true, paint: faded(0.25) },
  printer: { file: 'Printer.glb', size: 1.15, triangles: 1000, flat: true },
  pallet: { file: 'Pallet.glb' },
  box: { file: 'Box.glb' },
  wall: { file: 'Wall.glb', turn: QUARTER, unit: true, paint: faded(0.62) },
};

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readGlb(file) {
  const data = readFileSync(join(SOURCE, file));
  const length = data.readUInt32LE(12);
  return { json: JSON.parse(data.subarray(20, 20 + length).toString('utf8')), bin: data.subarray(28 + length) };
}

/** An accessor's values as a tightly packed array. */
function read({ json, bin }, index) {
  const accessor = json.accessors[index];
  const view = json.bufferViews[accessor.bufferView];
  const Type = ARRAYS[accessor.componentType];
  const width = WIDTH[accessor.type];
  const step = view.byteStride ?? width * Type.BYTES_PER_ELEMENT;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const out = new Type(accessor.count * width);
  for (let i = 0; i < accessor.count; i++) {
    const at = start + i * step;
    const item = new Type(bin.buffer.slice(bin.byteOffset + at, bin.byteOffset + at + width * Type.BYTES_PER_ELEMENT));
    out.set(item, i * width);
  }
  return out;
}

/** The pixels of an 8-bit, non-interlaced PNG; null for any other image. */
function readPng(data) {
  if (data.readUInt32BE(0) !== 0x89504e47) return null;
  let width = 0;
  let height = 0;
  let type = 0;
  let palette = null;
  const parts = [];
  for (let at = 8; at < data.length; ) {
    const length = data.readUInt32BE(at);
    const name = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      [width, height, type] = [body.readUInt32BE(0), body.readUInt32BE(4), body[9]];
      if (body[8] !== 8 || body[12]) return null;
    } else if (name === 'PLTE') palette = body;
    else if (name === 'IDAT') parts.push(body);
    at += length + 12;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? out[y * stride + x - channels] : 0;
      const up = y ? out[(y - 1) * stride + x] : 0;
      const corner = y && x >= channels ? out[(y - 1) * stride + x - channels] : 0;
      const guess = left + up - corner;
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
      out[y * stride + x] = raw[y * (stride + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][filter];
    }
  }
  const linear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return (u, v) => {
    const x = Math.min(width - 1, Math.floor((u - Math.floor(u)) * width));
    const y = Math.min(height - 1, Math.floor((v - Math.floor(v)) * height));
    let at = y * stride + x * channels;
    let from = out;
    if (type === 3) [at, from] = [out[at] * 3, palette];
    return (type === 0 || type === 4 ? [at, at, at] : [at, at + 1, at + 2]).map((i) => linear(from[i] / 255));
  };
}

/** The colour of each vertex of a primitive (linear): its material's colour times its texture. */
function painter(glb, primitive) {
  const surface = glb.json.materials?.[primitive.material]?.pbrMetallicRoughness ?? {};
  const base = (surface.baseColorFactor ?? [1, 1, 1]).slice(0, 3);
  const slot = surface.baseColorTexture;
  const image = slot && glb.json.images[glb.json.textures[slot.index].source];
  const uv = slot && primitive.attributes[`TEXCOORD_${slot.texCoord ?? 0}`];
  if (image?.bufferView === undefined || uv === undefined) return () => base;
  const view = glb.json.bufferViews[image.bufferView];
  const sample = readPng(glb.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
  if (!sample) return () => base;
  const at = read(glb, uv);
  return (vertex) => sample(at[vertex * 2], at[vertex * 2 + 1]).map((part, i) => part * base[i]);
}

// ── Shaping ──────────────────────────────────────────────────────────────────────────────────────

/** Every mesh of a file as one list of triangles in world space. */
function flatten(file, paint = (color) => color, only = () => true) {
  const glb = readGlb(file);
  const { json } = glb;
  const shape = { position: [], normal: [], color: [], index: [], doubleSided: false };
  const visit = (index, parent) => {
    const node = json.nodes[index];
    const local = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
    const world = parent.clone().multiply(local);
    const turned = new Matrix3().getNormalMatrix(world);
    for (const primitive of node.mesh === undefined || !only(node.name) ? [] : json.meshes[node.mesh].primitives) {
      const position = read(glb, primitive.attributes.POSITION);
      const normal = read(glb, primitive.attributes.NORMAL);
      const colorOf = painter(glb, primitive);
      const first = shape.position.length / 3;
      const point = new Vector3();
      for (let i = 0; i < position.length / 3; i++) {
        shape.position.push(...point.fromArray(position, i * 3).applyMatrix4(world));
        shape.normal.push(...point.fromArray(normal, i * 3).applyMatrix3(turned).normalize());
        shape.color.push(...paint(colorOf(i)));
      }
      const index = primitive.indices === undefined ? position.keys().take(position.length / 3) : read(glb, primitive.indices);
      const corners = [...index];
      // A mirrored node turns its triangles inside out.
      if (world.determinant() < 0) for (let i = 0; i < corners.length; i += 3) [corners[i], corners[i + 1]] = [corners[i + 1], corners[i]];
      for (const corner of corners) shape.index.push(first + corner);
      shape.doubleSided ||= !!json.materials?.[primitive.material]?.doubleSided;
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, new Matrix4());
  return shape;
}

const bounds = (position) => {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  position.forEach((value, i) => {
    low[i % 3] = Math.min(low[i % 3], value);
    high[i % 3] = Math.max(high[i % 3], value);
  });
  return { low, high };
};

/** Turned to face +z, in metres, centred and standing on the ground. */
function stand(shape, { turn = 0, size, unit }) {
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  for (const list of [shape.position, shape.normal]) {
    for (let i = 0; i < list.length; i += 3) {
      const [x, z] = [list[i], list[i + 2]];
      list[i] = x * cos + z * sin;
      list[i + 2] = -x * sin + z * cos;
    }
  }
  const { low, high } = bounds(shape.position);
  const scale = size ? size / Math.max(...high.map((value, i) => value - low[i])) : 1;
  const origin = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2];
  const by = unit ? [1 / (high[0] - low[0]), 1 / (high[1] - low[1]), 1] : [scale, scale, scale];
  shape.position = shape.position.map((value, i) => (value - origin[i % 3]) * by[i % 3]);
  return shape;
}

/** Vertices that are the same in every way become one. */
function weld(shape, flat) {
  const seen = new Map();
  const out = { ...shape, flat, position: [], normal: [], color: [] };
  const at = (list, i, digits) => list.slice(i * 3, i * 3 + 3).map((value) => value.toFixed(digits)).join();
  const moved = shape.position.map(() => 0).slice(0, shape.position.length / 3).map((_, i) => {
    const key = `${at(shape.position, i, 4)}|${flat ? '' : at(shape.normal, i, 2)}|${at(shape.color, i, 3)}`;
    if (!seen.has(key)) {
      seen.set(key, seen.size);
      for (const name of ['position', 'normal', 'color']) out[name].push(...shape[name].slice(i * 3, i * 3 + 3));
    }
    return seen.get(key);
  });
  out.index = [];
  for (let i = 0; i < shape.index.length; i += 3) {
    const [a, b, c] = shape.index.slice(i, i + 3).map((corner) => moved[corner]);
    if (a !== b && b !== c && a !== c) out.index.push(a, b, c);
  }
  return out;
}

/** Fewer triangles, keeping colours and shading where they are; then the vertices nothing uses go. */
function simplify(shape, triangles = Infinity) {
  let index = Uint32Array.from(shape.index);
  if (index.length / 3 > triangles) {
    const looks = new Float32Array((shape.position.length / 3) * 6);
    for (let i = 0; i < shape.position.length / 3; i++) looks.set([...shape.normal.slice(i * 3, i * 3 + 3), ...shape.color.slice(i * 3, i * 3 + 3)], i * 6);
    [index] = MeshoptSimplifier.simplifyWithAttributes(index, Float32Array.from(shape.position), 3, looks, 6, shape.flat ? [0, 0, 0, 1, 1, 1] : [0.3, 0.3, 0.3, 1, 1, 1], null, triangles * 3, 0.03, ['Prune']);
  }
  const kept = new Map();
  const out = { ...shape, position: [], normal: [], color: [], index: [] };
  for (const corner of index) {
    if (!kept.has(corner)) {
      kept.set(corner, kept.size);
      for (const name of ['position', 'normal', 'color']) out[name].push(...shape[name].slice(corner * 3, corner * 3 + 3));
    }
    out.index.push(kept.get(corner));
  }
  return out;
}

function join3(shapes) {
  const out = { position: [], normal: [], color: [], index: [], doubleSided: false };
  for (const shape of shapes) {
    const first = out.position.length / 3;
    for (const name of ['position', 'normal', 'color']) for (const value of shape[name]) out[name].push(value);
    for (const corner of shape.index) out.index.push(first + corner);
    out.doubleSided ||= shape.doubleSided;
  }
  return out;
}

/** A plain box from `low` to `high`, in one colour. */
function bar(low, high, color) {
  const shape = { position: [], normal: [], color: [], index: [], doubleSided: false };
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [0, 1]) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const first = shape.position.length / 3;
      for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const point = [];
        point[axis] = side ? high[axis] : low[axis];
        point[u] = a ? high[u] : low[u];
        point[v] = b ? high[v] : low[v];
        shape.position.push(...point);
        shape.normal.push(...[0, 1, 2].map((k) => (k === axis ? (side ? 1 : -1) : 0)));
        shape.color.push(...color);
      }
      shape.index.push(...(side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((corner) => first + corner));
    }
  }
  return shape;
}

/** Each connected part of a model with more than a few triangles, as the bar it fills. */
function barsFor(shape) {
  const spot = (corner) => shape.position.slice(corner * 3, corner * 3 + 3).map((value) => value.toFixed(3)).join();
  const parent = new Map();
  const root = (key) => {
    while (parent.get(key) !== key) key = parent.get(key);
    return key;
  };
  for (const corner of shape.index) if (!parent.has(spot(corner))) parent.set(spot(corner), spot(corner));
  for (let i = 0; i < shape.index.length; i += 3) {
    const [a, b, c] = shape.index.slice(i, i + 3).map((corner) => root(spot(corner)));
    parent.set(b, a);
    parent.set(root(c), a);
  }
  const parts = new Map();
  for (const corner of shape.index) {
    const key = root(spot(corner));
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key).push(corner);
  }
  return join3([...parts.values()].map((corners) => {
    const { low, high } = bounds(corners.flatMap((corner) => shape.position.slice(corner * 3, corner * 3 + 3)));
    return bar(low, high, shape.color.slice(corners[0] * 3, corners[0] * 3 + 3));
  }));
}

/** Shelving in use: cartons along each level, faded like the rest of the furniture. */
function stocked(shelves) {
  const { low, high } = bounds(shelves.position);
  const carton = faded(0.5)([0.72, 0.42, 0.2]);
  const cartons = [];
  const levels = 3;
  for (let level = 0; level < levels; level++) {
    const base = low[1] + 0.27 + ((high[1] - low[1] - 0.25) / levels) * level;
    let x = low[0] + 0.14;
    for (let i = 0; x < high[0] - 0.4; i++) {
      const wide = 0.3 + ((level * 7 + i * 5) % 4) * 0.06;
      const tall = 0.26 + ((level * 5 + i * 3) % 3) * 0.07;
      // A gap here and there, so it reads as stock and not as a pattern.
      if ((level * 3 + i) % 5 !== 3) cartons.push(bar([x, base, -0.3], [x + wide, base + tall, 0.28], carton.map((part) => part * (0.92 + ((level + i) % 3) * 0.06))));
      x += wide + 0.05;
    }
  }
  return { ...join3([shelves, ...cartons]), flat: true };
}

/** The doorway and its leaf, both one unit wide and tall; the leaf's hinge is at its origin, so it can swing. */
function doorParts() {
  const paint = faded(0.18);
  const whole = bounds(flatten('Door.glb').position);
  const frame = stand(flatten('Door.glb', paint, (name) => name !== 'door'), { unit: true });
  const leaf = flatten('Door.glb', paint, (name) => name === 'door');
  const size = whole.high.map((value, i) => value - whole.low[i]);
  const own = bounds(leaf.position);
  // The handle is on the left, so it hangs from its right edge.
  const hinge = [own.high[0], whole.low[1], (own.low[2] + own.high[2]) / 2];
  leaf.position = leaf.position.map((value, i) => (value - hinge[i % 3]) / [size[0], size[1], 1][i % 3]);
  return { doorframe: weld(frame), doorleaf: weld(leaf) };
}

/** A pallet as it is tracked: loaded with cartons, two layers with a gap in the upper one. */
function loaded(pallet, box) {
  const side = 0.39;
  const deck = bounds(pallet.position).high[1];
  const scale = side / 0.25;
  const cartons = [];
  for (let layer = 0; layer < 2; layer++) {
    for (let i = 0; i < 6; i++) {
      if (layer && i > 3) continue;
      const at = [((i % 2) - 0.5) * (side + 0.012), deck + layer * side, (Math.floor(i / 2) - 1) * (side + 0.012)];
      cartons.push({ ...box, position: box.position.map((value, k) => value * scale + at[k % 3]) });
    }
  }
  return join3([pallet, ...cartons]);
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────

class Writer {
  parts = [];
  size = 0;
  json = { asset: { version: '2.0', generator: 'twinscape build-models' }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };

  add(array, type, { normalized, target, range } = {}) {
    const data = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: data.length, ...(target && { target }) });
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
    this.parts.push(padded);
    this.size += padded.length;
    const componentType = Number(Object.keys(ARRAYS).find((key) => ARRAYS[key] === array.constructor));
    this.json.accessors.push({ bufferView: this.json.bufferViews.length - 1, componentType, count: array.length / WIDTH[type], type, ...(normalized && { normalized }), ...range });
    return this.json.accessors.length - 1;
  }

  mesh(name, shape, extra = {}) {
    const count = shape.position.length / 3;
    const normal = new Int8Array(count * 4);
    const color = new Uint16Array(count * 4);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        normal[i * 4 + k] = Math.round(shape.normal[i * 3 + k] * 127);
        color[i * 4 + k] = Math.round(Math.min(1, shape.color[i * 3 + k]) * 65535);
      }
      color[i * 4 + 3] = 65535;
    }
    const { low, high } = bounds(shape.position);
    // Normals are padded to four bytes: the view says so, the accessor still reads three.
    const normalAt = shape.flat ? undefined : this.add(normal, 'VEC4', { normalized: true, target: 34962 });
    if (normalAt !== undefined) {
      this.json.accessors[normalAt].type = 'VEC3';
      this.json.bufferViews.at(-1).byteStride = 4;
    }
    const attributes = {
      POSITION: this.add(Float32Array.from(shape.position), 'VEC3', { target: 34962, range: { min: low.map(Math.fround), max: high.map(Math.fround) } }),
      ...(normalAt !== undefined && { NORMAL: normalAt }),
      COLOR_0: this.add(color, 'VEC4', { normalized: true, target: 34962 }),
      ...extra,
    };
    this.json.materials.push({ name, doubleSided: shape.doubleSided, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.8 } });
    this.json.meshes.push({ name, primitives: [{ attributes, indices: this.add(Uint16Array.from(shape.index), 'SCALAR', { target: 34963 }), material: this.json.materials.length - 1 }] });
    return this.json.meshes.length - 1;
  }

  save(file) {
    this.json.buffers = [{ byteLength: this.size }];
    const text = Buffer.from(JSON.stringify(this.json));
    const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
    const head = Buffer.alloc(20);
    head.write('glTF', 0, 'latin1');
    [2, 28 + json.length + this.size, json.length, 0x4e4f534a].forEach((value, i) => head.writeUInt32LE(value, 4 + i * 4));
    const chunk = Buffer.alloc(8);
    chunk.writeUInt32LE(this.size, 0);
    chunk.writeUInt32LE(0x004e4942, 4);
    writeFileSync(join(OUT, file), Buffer.concat([head, json, chunk, ...this.parts]));
    console.log(`${file}: ${Math.round((28 + json.length + this.size) / 1024)} kB`);
  }
}

function buildProps() {
  const shapes = Object.fromEntries(Object.entries(PROPS).map(([name, options]) => {
    const shape = stand(flatten(options.file, options.paint), options);
    return [name, simplify(weld(options.solid ? barsFor(shape) : shape, options.flat), options.triangles)];
  }));
  const { box, pallet, ...rest } = shapes;
  const writer = new Writer();
  for (const [name, shape] of Object.entries({ ...rest, shelves: weld(stocked(rest.shelves), true), pallet: loaded(pallet, box), ...doorParts() })) {
    writer.json.scenes[0].nodes.push(writer.json.nodes.push({ name, mesh: writer.mesh(name, shape) }) - 1);
    console.log(`  ${name}: ${shape.index.length / 3} triangles, ${shape.position.length / 3} vertices`);
  }
  writer.save('props.glb');
}

/** Bone weights as bytes, each vertex's four adding up to exactly 255. */
function bytes(weights) {
  const out = new Uint8Array(weights.length);
  for (let i = 0; i < weights.length; i += 4) {
    const four = weights.slice(i, i + 4);
    const sum = four.reduce((total, value) => total + value, 0) || 1;
    const whole = four.map((value) => Math.round((value / sum) * 255));
    whole[whole.indexOf(Math.max(...whole))] += 255 - whole.reduce((total, value) => total + value, 0);
    out.set(whole, i);
  }
  return out;
}

/** The worker keeps its skeleton; its four skinned meshes become one and only two clips stay. */
function buildWorker() {
  const glb = readGlb('Worker.glb');
  const { json } = glb;
  const holders = json.nodes.filter((node) => node.mesh !== undefined);
  const joints = json.skins[0].joints;
  const binds = read(glb, json.skins[0].inverseBindMatrices);
  for (const skin of json.skins) {
    if (skin.joints.join() !== joints.join() || read(glb, skin.inverseBindMatrices).some((value, i) => Math.abs(value - binds[i]) > 1e-3 * Math.max(1, Math.abs(binds[i])))) throw new Error('The worker’s meshes no longer share one skeleton pose.');
  }
  const shape = { position: [], normal: [], color: [], index: [], doubleSided: false };
  const [bones, weights] = [[], []];
  for (const holder of holders) {
    for (const primitive of json.meshes[holder.mesh].primitives) {
      const first = shape.position.length / 3;
      const colorOf = painter(glb, primitive);
      const position = read(glb, primitive.attributes.POSITION);
      const normal = read(glb, primitive.attributes.NORMAL);
      for (const value of position) shape.position.push(value);
      for (const value of normal) shape.normal.push(value);
      for (const value of read(glb, primitive.attributes.JOINTS_0)) bones.push(value);
      for (const value of read(glb, primitive.attributes.WEIGHTS_0)) weights.push(value);
      for (let i = 0; i < position.length / 3; i++) shape.color.push(...colorOf(i));
      for (const corner of read(glb, primitive.indices)) shape.index.push(first + corner);
    }
  }
  const writer = new Writer();
  const mesh = writer.mesh('worker', shape, {
    JOINTS_0: writer.add(Uint8Array.from(bones), 'VEC4', { target: 34962 }),
    WEIGHTS_0: writer.add(bytes(weights), 'VEC4', { normalized: true, target: 34962 }),
  });
  // Node numbers stay as they are, so the skin and the clips still point at the right bones.
  const [keep] = holders;
  writer.json.nodes = json.nodes.map((node) => {
    const { mesh: _mesh, skin: _skin, ...rest } = node;
    return node === keep ? { ...rest, name: 'worker', mesh, skin: 0 } : rest;
  });
  writer.json.scenes[0].nodes = json.scenes[json.scene ?? 0].nodes;
  writer.json.skins = [{ joints, skeleton: json.skins[0].skeleton, inverseBindMatrices: writer.add(binds, 'MAT4') }];
  const times = new Map();
  writer.json.animations = ['Idle_Neutral', 'Walk'].map((name) => {
    const clip = json.animations.find((item) => item.name.endsWith(`|${name}`));
    const samplers = clip.samplers.map((sampler) => {
      const input = `${name}:${sampler.input}`;
      if (!times.has(input)) {
        const { min, max } = json.accessors[sampler.input];
        times.set(input, writer.add(read(glb, sampler.input), 'SCALAR', { range: { min, max } }));
      }
      return { input: times.get(input), output: writer.add(read(glb, sampler.output), json.accessors[sampler.output].type), interpolation: sampler.interpolation ?? 'LINEAR' };
    });
    return { name: name === 'Walk' ? 'walk' : 'idle', channels: clip.channels, samplers };
  });
  console.log(`  worker: ${shape.index.length / 3} triangles, ${shape.position.length / 3} vertices`);
  writer.save('worker.glb');
}

await MeshoptSimplifier.ready;
mkdirSync(OUT, { recursive: true });
buildProps();
buildWorker();
