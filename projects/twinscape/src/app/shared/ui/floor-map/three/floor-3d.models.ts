import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Built by `npm run models:twinscape` from `projects/twinscape/3d-icons`; served by every app that shows the map. */
const ASSETS = 'assets/twinscape/models/';

const PROPS = ['forklift', 'container', 'pallet', 'shelves', 'desk', 'plants', 'printer', 'wall', 'doorframe', 'doorleaf'] as const;
export type Floor3dProp = (typeof PROPS)[number];

/** One still model: a single mesh in metres, on the ground, centred, its front towards +z. */
export interface Floor3dPart {
  readonly geometry: THREE.BufferGeometry;
  readonly size: THREE.Vector3;
  /** Its surface, new each time so its owner can dispose of it. */
  material(): THREE.MeshStandardMaterial;
}

export interface Floor3dKit {
  readonly props: Readonly<Record<Floor3dProp, Floor3dPart>>;
  readonly worker: { readonly scene: THREE.Object3D; readonly idle: THREE.AnimationClip; readonly walk: THREE.AnimationClip };
}

let loading: Promise<Floor3dKit> | null = null;

/** The map's models, fetched once and shared by every 3D view; a failed fetch is tried again next time. */
export function loadFloor3dKit(): Promise<Floor3dKit> {
  loading ??= fetchKit().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

async function fetchKit(): Promise<Floor3dKit> {
  const loader = new GLTFLoader();
  const [props, worker] = await Promise.all([loader.loadAsync(`${ASSETS}props.glb`), loader.loadAsync(`${ASSETS}worker.glb`)]);
  const part = (name: Floor3dProp): Floor3dPart => {
    const mesh = props.scene.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
    if (!mesh?.isMesh) throw new Error(`The 3D map has no "${name}" model.`);
    mesh.geometry.computeBoundingBox();
    return { geometry: mesh.geometry, size: mesh.geometry.boundingBox!.getSize(new THREE.Vector3()), material: () => mesh.material.clone() };
  };
  const clip = (name: string) => {
    const found = THREE.AnimationClip.findByName(worker.animations, name);
    if (!found) throw new Error(`The 3D map's worker has no "${name}" clip.`);
    return found;
  };
  return {
    props: Object.fromEntries(PROPS.map((name) => [name, part(name)])) as Record<Floor3dProp, Floor3dPart>,
    worker: { scene: worker.scene, idle: clip('idle'), walk: clip('walk') },
  };
}
