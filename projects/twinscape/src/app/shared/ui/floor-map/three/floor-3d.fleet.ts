import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { FloorMapModel } from '../floor-map.model';
import { Floor3dKit } from './floor-3d.models';

/** Radius of each model's footprint in metres: its selection ring, and the room it keeps from shelves. */
export const MODEL_REACH: Readonly<Record<FloorMapModel, number>> = { forklift: 1.45, container: 1.8, pallet: 0.95, worker: 0.62 };

/** Metres a second the walk clip covers at its own pace: played faster or slower, feet don't slide. */
const WALK_PACE = 1.37;

/** One tracked thing standing on the floor this frame, in sheet units. */
export interface FleetBody {
  readonly id: string;
  readonly model: FloorMapModel;
  readonly x: number;
  readonly y: number;
  readonly lift: number;
  /** Which way its front points, about the upright axis; 0 is towards the viewer. */
  readonly heading: number;
  /** Sheet units per metre of model. */
  readonly scale: number;
  readonly tint: THREE.Color;
  /** 0 standing, 1 walking (people only). */
  readonly stride: number;
  /** Metres a second over the floor, for the pace of the steps. */
  readonly speed: number;
}

/** Draw order: the floor's walls, then silhouettes, then the models themselves; chips come later still. */
const ORDER = { silhouette: 6, model: 7 };

/**
 * What a model looks like where a wall or a shelf hides it: a soft flat shadow of itself, so nothing
 * tracked is ever out of sight. The stencil paints each pixel once, however many faces overlap there.
 */
function silhouette(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: '#475569', transparent: true, opacity: 0.34, depthWrite: false, depthFunc: THREE.GreaterDepth, toneMapped: false,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
}

/** Solid, but drawn with the see-through things, so a silhouette can go between the walls and the model. */
function lateSolid(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  material.transparent = true;
  return material;
}

interface Stock {
  readonly mesh: THREE.InstancedMesh;
  readonly shade: THREE.InstancedMesh;
}

interface Walker {
  readonly root: THREE.Group;
  readonly material: THREE.MeshStandardMaterial;
  readonly mesh: THREE.SkinnedMesh;
  readonly mixer: THREE.AnimationMixer;
  readonly idle: THREE.AnimationAction;
  readonly walk: THREE.AnimationAction;
}

/**
 * The tracked things that have a 3D model. Forklifts, containers and pallets are instanced, so each
 * kind is one draw call however many there are; people are skinned, each with its own pose.
 */
export class Floor3dFleet {
  readonly group = new THREE.Group();
  private readonly stock = new Map<Exclude<FloorMapModel, 'worker'>, Stock>();
  private readonly walkers = new Map<string, Walker>();
  private readonly dummy = new THREE.Object3D();
  private readonly hidden = silhouette();

  constructor(private readonly kit: Floor3dKit) {}

  get people(): number {
    return this.walkers.size;
  }

  draw(bodies: readonly FleetBody[]): void {
    for (const model of ['forklift', 'container', 'pallet'] as const) this.drawStock(model, bodies.filter((body) => body.model === model));
    const people = bodies.filter((body) => body.model === 'worker');
    const here = new Set(people.map((body) => body.id));
    for (const [id, walker] of this.walkers) {
      if (here.has(id)) continue;
      this.release(walker);
      this.walkers.delete(id);
    }
    for (const body of people) {
      let walker = this.walkers.get(body.id);
      if (!walker) this.walkers.set(body.id, (walker = this.hire(this.walkers.size)));
      walker.root.position.set(body.x, body.lift, body.y);
      walker.root.rotation.y = body.heading;
      walker.root.scale.setScalar(Math.max(1e-4, body.scale));
      walker.material.color.copy(body.tint);
      walker.walk.timeScale = THREE.MathUtils.clamp(body.speed / WALK_PACE, 0.5, 2.4);
      walker.walk.setEffectiveWeight(body.stride);
      walker.idle.setEffectiveWeight(1 - body.stride);
    }
  }

  /** Moves people's poses on by `seconds`. */
  animate(seconds: number): void {
    for (const walker of this.walkers.values()) walker.mixer.update(seconds);
  }

  dispose(): void {
    for (const stock of this.stock.values()) this.scrap(stock);
    for (const walker of this.walkers.values()) this.release(walker);
    this.stock.clear();
    this.walkers.clear();
    this.hidden.dispose();
  }

  private drawStock(model: Exclude<FloorMapModel, 'worker'>, bodies: readonly FleetBody[]): void {
    let stock = this.stock.get(model);
    if (!bodies.length && !stock) return;
    if (!stock || stock.mesh.instanceMatrix.count < bodies.length) {
      if (stock) this.scrap(stock);
      const part = this.kit.props[model];
      const room = Math.ceil(bodies.length * 1.5);
      stock = { mesh: new THREE.InstancedMesh(part.geometry, lateSolid(part.material()), room), shade: new THREE.InstancedMesh(part.geometry, this.hidden, room) };
      stock.mesh.castShadow = stock.mesh.receiveShadow = true;
      stock.mesh.renderOrder = ORDER.model;
      stock.shade.renderOrder = ORDER.silhouette;
      stock.shade.instanceMatrix = stock.mesh.instanceMatrix;
      // Instances move every frame, so a stored bounding sphere would be out of date.
      stock.mesh.frustumCulled = stock.shade.frustumCulled = false;
      this.stock.set(model, stock);
      this.group.add(stock.mesh, stock.shade);
    }
    const { mesh, shade } = stock;
    bodies.forEach((body, index) => {
      this.dummy.position.set(body.x, body.lift, body.y);
      this.dummy.rotation.y = body.heading;
      this.dummy.scale.setScalar(Math.max(1e-4, body.scale));
      this.dummy.updateMatrix();
      mesh.setMatrixAt(index, this.dummy.matrix);
      mesh.setColorAt(index, body.tint);
    });
    mesh.count = shade.count = bodies.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private hire(index: number): Walker {
    const root = new THREE.Group();
    const body = clone(this.kit.worker.scene);
    const mesh = body.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
    const material = lateSolid((mesh.material as THREE.MeshStandardMaterial).clone());
    mesh.material = material;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = ORDER.model;
    const shade = new THREE.SkinnedMesh(mesh.geometry, this.hidden);
    shade.position.copy(mesh.position);
    shade.quaternion.copy(mesh.quaternion);
    shade.scale.copy(mesh.scale);
    shade.frustumCulled = false;
    shade.renderOrder = ORDER.silhouette;
    mesh.parent!.add(shade);
    shade.bind(mesh.skeleton, mesh.bindMatrix);
    root.add(body);
    this.group.add(root);
    const mixer = new THREE.AnimationMixer(body);
    const [idle, walk] = [mixer.clipAction(this.kit.worker.idle), mixer.clipAction(this.kit.worker.walk)];
    idle.play();
    walk.play();
    walk.setEffectiveWeight(0);
    // Out of step with each other, or a team breathes as one.
    mixer.update(index * 0.37);
    return { root, material, mesh, mixer, idle, walk };
  }

  private release(walker: Walker): void {
    walker.mixer.stopAllAction();
    walker.mesh.skeleton.dispose();
    walker.material.dispose();
    this.group.remove(walker.root);
  }

  private scrap({ mesh, shade }: Stock): void {
    this.group.remove(mesh, shade);
    (mesh.material as THREE.Material).dispose();
    // The geometry is the kit's, shared with other views; only this mesh's own buffers go.
    mesh.dispose();
    shade.dispose();
  }
}
