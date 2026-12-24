// The soft joint between a swinging engine and its base plate. Lines, bellows and boot are part of the swinging model
// (node `GimbalNozzle`), and every vertex carries its share of the swing (`_sway`: 0 at the plate, 1 from the engine's
// neck down, written by nemonaut_hero.py). The mesh is drawn as a skinned one with two bones: one goes with the
// engine, the other stays with the plate. The mesh itself hangs under the gimbal pivot, so the plate's bone
// turns back what the pivot turns.
import * as T from 'three';

const at = new T.Vector3(),
  back = new T.Quaternion(),
  one = new T.Vector3(1, 1, 1),
  moved = new T.Matrix4();
/** Two bones kept without scene nodes: the first is the plate's, the second the engine's (always at rest). */
class SwingSkeleton extends T.Skeleton {
  private readonly turn = new T.Quaternion();
  /** The meshes' origin from the pivot. */
  private readonly offset = new T.Vector3();
  constructor() {
    super([new T.Bone(), new T.Bone()], [new T.Matrix4(), new T.Matrix4()]);
  }
  /** Turns the plate back against the pivot's rotation; true when that moved it. */
  swing(turn: T.Quaternion, offset: T.Vector3) {
    this.turn.copy(turn);
    this.offset.copy(offset);
  }
  /** How far (rad) the engine is swung out. */
  get angle(): number {
    return 2 * Math.acos(Math.min(1, Math.abs(this.turn.w)));
  }
  // The renderer calls this once a frame for every mesh it draws.
  update() {
    // p' = R⁻¹ (p + offset) - offset
    back.copy(this.turn).invert();
    at.copy(this.offset).applyQuaternion(back).sub(this.offset);
    moved.compose(at, back, one).toArray(this.boneMatrices, 0);
    moved.identity().toArray(this.boneMatrices, 16);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}
const atRest = new SwingSkeleton();

/** Makes the meshes of a loaded model that carry shares of the swing into skinned ones, at rest. */
export function prepareFlex(model: T.Object3D) {
  const soft: T.Mesh[] = [];
  model.traverse(o => {
    if (o instanceof T.Mesh && !(o instanceof T.SkinnedMesh) && o.geometry.hasAttribute('_sway'))
      soft.push(o);
  });
  for (const mesh of soft) {
    const geometry: T.BufferGeometry = mesh.geometry,
      sway = geometry.getAttribute('_sway'),
      bones = new Uint8Array(sway.count * 4);
    for (let i = 0; i < sway.count; i++) bones[4 * i] = 1;
    geometry.setAttribute('skinWeight', sway);
    geometry.setAttribute('skinIndex', new T.BufferAttribute(bones, 4));
    geometry.deleteAttribute('_sway');
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const skinned = new T.SkinnedMesh(geometry, mesh.material);
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    // Bounds of the resting engine, with room for a swing of six degrees.
    const {boundingSphere, boundingBox} = geometry;
    if (boundingSphere) {
      skinned.boundingSphere = boundingSphere.clone();
      skinned.boundingSphere.radius *= 1.1;
    }
    if (boundingBox) skinned.boundingBox = boundingBox.clone();
    skinned.bindMode = T.DetachedBindMode;
    skinned.bind(atRest, new T.Matrix4());
    mesh.parent?.add(skinned);
    mesh.removeFromParent();
  }
}
const swinging = new WeakMap<T.Object3D, SwingSkeleton>();
/** Gives the soft meshes under a gimbal pivot bones of their own; again when more of them have joined. */
export function fitFlex(pivot: T.Object3D) {
  let skeleton = swinging.get(pivot);
  pivot.traverse(o => {
    if (!(o instanceof T.SkinnedMesh) || o.skeleton === skeleton) return;
    if (!skeleton) swinging.set(pivot, (skeleton = new SwingSkeleton()));
    o.skeleton = skeleton;
  });
  swingFlex(pivot);
}
/**
 * How far (rad) a soft mesh is swung out; null for any other mesh. At rest it looks like a plain mesh of its geometry,
 * and is drawn as one (detail-levels.ts, craft-batch.ts).
 */
export const swungOut = (mesh: T.Mesh): number | null =>
  mesh instanceof T.SkinnedMesh && mesh.skeleton instanceof SwingSkeleton ? mesh.skeleton.angle : null;
/** Lets the soft joint follow the pivot's rotation. */
export function swingFlex(pivot: T.Object3D) {
  const [nozzle] = pivot.children;
  if (nozzle) swinging.get(pivot)?.swing(pivot.quaternion, nozzle.position);
}
/** Frees the bone textures of the engines under `root`. */
export function disposeFlex(root: T.Object3D) {
  root.traverse(o => {
    const skeleton = swinging.get(o);
    if (!skeleton) return;
    skeleton.dispose();
    swinging.delete(o);
  });
}
