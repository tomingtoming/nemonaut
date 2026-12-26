// Draws the parts of all craft in few calls. Every part keeps its own objects (makePartVisual): they are picked,
// outlined, moved, tinted and hidden as before. What is taken over here is only their drawing: a mesh of a shared
// material is passed over by the camera and joins the pool of its material (craft-pool.ts), which draws it where its
// object stands. Once a frame syncPools() looks at every part again: what moved is moved in its pool, what is
// hidden is not drawn, and a mesh whose material was replaced (a wreck, a glow, a highlighted stage) or whose points
// move (a shape under the hand) draws itself again until it is itself again. So no other module needs to know.
//
// A stage that separates brings new objects over the same geometry: they join the pools that hold it already, and
// nothing is built or sent anew.
import * as T from 'three';
import {CraftPool, FLOWN_ROW, PAINT_ROWS, type PoolItem, type PoolRange} from './craft-pool.js';
import {drawnLevels} from './drawn-levels.js';
import {swungOut} from './engine-flex.js';
import {PartMaterial} from './part-materials.js';
import {SkinMaterial} from './skin-material.js';

/** The layers of the cameras for which the pools are drawn. */
const eyes = new WeakSet<T.Layers>();
/** What a mesh in a pool wears for layers: those cameras pass it over, everyone else (a ray above all) meets it. */
class PooledLayers extends T.Layers {
  test(other: T.Layers): boolean {
    return !eyes.has(other) && super.test(other);
  }
}
const POOLED = new PooledLayers();
type Attribute = T.BufferAttribute | T.InterleavedBufferAttribute;
/** A geometry held in a pool, by its positions (equal parts share them under different paint). */
interface Held {
  range: PoolRange;
  uses: number;
}
interface Kind {
  pool: CraftPool;
  /** The pool hangs in a mirrored frame: for meshes turned inside out by a negative scale. */
  mirrored: boolean;
  held: Map<Attribute, Held>;
  /** Of its material, when its program was last asked for. */
  version: number;
  /** Since when nothing is in it. */
  empty: number;
}
interface Entry {
  mesh: T.Mesh;
  kind: Kind;
  item: PoolItem;
  geometry: T.BufferGeometry;
  material: T.Material;
  version: number;
  /** Its geometry at each level it was drawn at so far; the first is its own. */
  held: Map<Attribute, Held>;
  /** The same among what casts shadows, from when it first cast one. */
  shadow: {kind: Kind; item: PoolItem; held: Map<Attribute, Held>} | null;
  /** Its own layers, put back when it leaves. */
  layers: T.Layers;
  seen: number;
}
const SKIN = [
    {name: 'position', size: 3},
    {name: 'normal', size: 3},
    {name: 'skin', size: 2},
    {name: 'seam', size: 2},
    {name: 'tone', size: 2},
    {name: 'girth', size: 1},
    {name: 'feature', size: 4}
  ],
  HERO = [
    {name: 'position', size: 3},
    {name: 'normal', size: 3},
    {name: 'partPos', size: 3},
    {name: 'partNrm', size: 3},
    {name: 'partTone', size: 4}
  ],
  PART = [...HERO, {name: 'partGrid', size: 3}, {name: 'partCell', size: 3}],
  CAST = [{name: 'position', size: 3}],
  PAINT = ['paintX', 'paintY', 'paintZ', 'paintInfo', 'paintStain'];
const roots = new Set<T.Object3D>(),
  kinds = new Map<string, Kind>(),
  entries = new Map<T.Mesh, Entry>(),
  group = new T.Group(),
  /** Geometry whose points were seen to move, and when last. */
  restless = new WeakMap<Attribute, {version: number; at: number}>();
group.name = 'craft pools';
group.userData.craftBatches = true;
group.matrixAutoUpdate = false;
let frame = 0;
/** The pools themselves, for whoever makes their programs ahead (shader-gate.ts). */
export const poolGroup = (): T.Object3D => group;
/** From now on the parts under `root` are drawn in pools, for as long as it hangs in the scene. */
export function drawInPools(root: T.Object3D) {
  roots.add(root);
}
const materialOf = (mesh: T.Mesh): T.Material | null => {
  const material: T.Material | T.Material[] = mesh.material;
  return Array.isArray(material) ? null : material;
};
/** Whether a pool can draw a mesh as it would draw itself. */
function fits(mesh: T.Mesh): boolean {
  const material = materialOf(mesh);
  return (
    !!mesh.userData.sharedAsset &&
    !!material &&
    (material instanceof PartMaterial || material instanceof SkinMaterial) &&
    !material.transparent &&
    material.visible &&
    mesh.receiveShadow &&
    !mesh.renderOrder &&
    !!mesh.geometry.index &&
    !(mesh instanceof T.InstancedMesh) &&
    // (A soft mesh at rest is a plain one.)
    (!(mesh instanceof T.SkinnedMesh) || swungOut(mesh) !== null)
  );
}
/** Has rested for half a second: worth copying. */
function rests(position: Attribute, now: number): boolean {
  const version = versionOf(position),
    known = restless.get(position);
  if (!known) {
    restless.set(position, {version, at: -Infinity});
    return true;
  }
  if (known.version !== version) restless.set(position, {version, at: now});
  else return now - known.at > 500;
  return false;
}
const versionOf = (a: Attribute): number => (a instanceof T.BufferAttribute ? a.version : a.data.version);
/** What tells the programs of the pools' materials apart (part-materials.ts, skin-material.ts), as drawn before. */
const drawnBefore = new Set<string>();
let unknown = false;
const layoutOf = (material: T.Material) =>
  material instanceof SkinMaterial ? SKIN : material instanceof PartMaterial && material.hero ? HERO : PART;
function asksFor(material: T.Material) {
  const program = material.customProgramCacheKey();
  if (!drawnBefore.has(program)) unknown = true;
  drawnBefore.add(program);
}
function kindOf(material: T.Material, mirrored: boolean): Kind {
  const key = material.uuid + (mirrored ? '-' : '');
  let kind = kinds.get(key);
  if (!kind) {
    const pool = new CraftPool(material, layoutOf(material));
    asksFor(material);
    kinds.set(key, (kind = made(pool, mirrored)));
  }
  return kind;
}
function made(pool: CraftPool, mirrored: boolean): Kind {
  pool.matrixAutoUpdate = false;
  // The craft before all that stands behind it: a pixel it covers is then not shaded for the hall or the ground first. In the
  // hall, with a large craft close by, that was a tenth of the picture. Its skins first of all: they hide what is in them.
  pool.renderOrder = pool.material instanceof SkinMaterial ? -12 : -11;
  if (mirrored) pool.matrix.makeScale(-1, 1, 1);
  group.add(pool);
  return {pool, mirrored, held: new Map(), version: pool.material.version, empty: 0};
}
function hold({pool, held}: Kind, geometry: T.BufferGeometry): Held {
  const {position} = geometry.attributes;
  let known = held.get(position);
  if (!known) held.set(position, (known = {range: pool.admit(geometry), uses: 0}));
  known.uses++;
  return known;
}
/** The history of a part (flown.ts) on one of its meshes: its two rows. */
export function wearHistory(mesh: T.Mesh, rows: Float32Array) {
  mesh.userData.flown = rows;
  const entry = entries.get(mesh);
  if (entry) entry.kind.pool.rewrite(entry.item, FLOWN_ROW, rows);
}
/** The rows of a mesh: those dressing gave it (dress.ts), then its history; null for one that has neither. */
function paintOf({geometry: {attributes}, userData}: T.Mesh): Float32Array | null {
  const flown: unknown = userData.flown;
  if (!attributes.paintX && !(flown instanceof Float32Array)) return null;
  const rows = new Float32Array(PAINT_ROWS * 4);
  rows[FLOWN_ROW * 4 + 3] = 1;
  if (flown instanceof Float32Array) rows.set(flown, FLOWN_ROW * 4);
  for (const [i, name] of PAINT.entries()) {
    const row = attributes[name];
    if (row) for (let k = 0; k < 4; k++) rows[4 * i + k] = row.getComponent(0, k);
  }
  return rows;
}
/**
 * What a pool of casters wears: the picture never shows it, but three.js links its program all the same. So it is the same least one
 * for all of them, in the hall and in flight; which sides cast is said by `shadowSide`, as three.js would take it from `side`.
 */
const casterMaterial = (side: T.Side) =>
  new T.ShaderMaterial({
    name: 'caster',
    shadowSide: side === T.FrontSide ? T.BackSide : side === T.BackSide ? T.FrontSide : T.DoubleSide,
    toneMapped: false,
    vertexShader: 'void main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }'
  });
/** The pool of what casts shadows: one for all materials that show the same sides. */
function casters(side: T.Side, mirrored: boolean): Kind {
  const key = `shadow ${side}${mirrored ? '-' : ''}`;
  let kind = kinds.get(key);
  if (!kind) kinds.set(key, (kind = made(new CraftPool(casterMaterial(side), CAST, true), mirrored)));
  return kind;
}
function drop(entry: Entry) {
  const {mesh, kind, item, held, shadow} = entry;
  for (const at of [{kind, item, held}, shadow]) {
    if (!at) continue;
    at.kind.pool.leave(at.item);
    for (const h of at.held.values()) h.uses--;
  }
  entries.delete(mesh);
  mesh.layers = entry.layers;
}
/** Frees what no mesh uses any more, where a pool holds more of it than it uses. */
function sweep(kind: Kind) {
  let used = 0,
    idle = 0;
  for (const {range, uses} of kind.held.values())
    if (uses) used += range.vertexCount;
    else idle += range.vertexCount;
  if (idle <= used) return;
  for (const [key, h] of kind.held)
    if (!h.uses) {
      kind.pool.release(h.range);
      kind.held.delete(key);
    }
}
const inverse = new T.Matrix4(),
  relative = new T.Matrix4(),
  waiting: T.Mesh[] = [];
/**
 * Brings the pools up to date with the parts, just before the picture is drawn. `anchor` is the object whose axes the
 * pools stand in: the craft in the player's hand, so that its parts have small and steady coordinates. `camera`: the
 * one that draws them. Returns whether a material has come that was never drawn before.
 */
export function syncPools(
  scene: T.Scene,
  anchor: T.Object3D,
  camera: T.Camera,
  now = performance.now()
): boolean {
  eyes.add(camera.layers);
  if (group.parent !== scene) scene.add(group);
  frame++;
  anchor.updateWorldMatrix(true, false);
  group.matrix.copy(anchor.matrixWorld);
  group.matrixWorldNeedsUpdate = true;
  inverse.copy(anchor.matrixWorld).invert();
  waiting.length = 0;
  for (const root of roots) {
    if (!root.parent) {
      roots.delete(root);
      continue;
    }
    root.updateWorldMatrix(true, true);
    if (root.visible) visit(root, now);
  }
  for (const entry of entries.values())
    if (entry.seen !== frame) {
      if (stands(entry.mesh)) {
        entry.kind.pool.show(entry.item, null);
        if (entry.shadow) entry.shadow.kind.pool.show(entry.shadow.item, null);
      } else drop(entry);
    }
  if (waiting.length) enter();
  for (const [key, kind] of kinds) {
    const {pool} = kind;
    if (pool.material.version !== kind.version) {
      kind.version = pool.material.version;
      asksFor(pool.material);
    }
    pool.settle();
    if (pool.items.size) kind.empty = now;
    // A livery that is gone, a flight that is over: what it was drawn with is kept a while, for the way back.
    else if (now - kind.empty > 30000) {
      pool.dispose();
      pool.removeFromParent();
      kinds.delete(key);
    }
  }
  const news = unknown;
  unknown = false;
  return news;
}
/** Whether a mesh still hangs under one of the roots. */
function stands(mesh: T.Object3D): boolean {
  for (let o: T.Object3D | null = mesh; o; o = o.parent) if (roots.has(o)) return true;
  return false;
}
function visit(o: T.Object3D, now: number) {
  for (const child of o.children) {
    if (child instanceof T.Mesh) look(child, now);
    if (child.visible) visit(child, now);
  }
}
function look(mesh: T.Mesh, now: number) {
  const level = drawnLevels.get(mesh),
    // Hidden behind its other level, a mesh may still cast the shadow of both.
    casts = mesh.castShadow && (mesh.visible ? level?.shadow !== null : !!level?.standsIn);
  if (!mesh.visible && !casts) return;
  let entry = entries.get(mesh);
  const material = materialOf(mesh),
    {position} = mesh.geometry.attributes;
  if (
    entry &&
    (level?.bent ||
      entry.material !== material ||
      entry.geometry !== mesh.geometry ||
      entry.version !== versionOf(position) ||
      !material?.visible)
  ) {
    drop(entry);
    entry = undefined;
  }
  if (!entry) {
    if (!level?.bent && fits(mesh) && rests(position, now)) waiting.push(mesh);
    return;
  }
  entry.seen = frame;
  place(entry, casts);
}
function place(entry: Entry, casts: boolean) {
  const {mesh, kind, item} = entry,
    level = drawnLevels.get(mesh);
  relative.multiplyMatrices(inverse, mesh.matrixWorld);
  if (kind.mirrored) relative.premultiply(MIRROR);
  kind.pool.place(item, relative);
  const range = (
    from: Pick<Entry, 'kind' | 'held'>,
    geometry: T.BufferGeometry | null | undefined
  ): PoolRange => {
    const g = geometry ?? entry.geometry,
      {position} = g.attributes;
    let h = from.held.get(position);
    if (!h) from.held.set(position, (h = hold(from.kind, g)));
    return h.range;
  };
  kind.pool.show(item, mesh.visible && level?.shown !== null ? range(entry, level?.shown) : null);
  if (casts && !entry.shadow) {
    const cast = casters(entry.material.side, kind.mirrored);
    entry.shadow = {kind: cast, item: cast.pool.join(null), held: new Map()};
  }
  if (entry.shadow) {
    entry.shadow.kind.pool.place(entry.shadow.item, relative);
    entry.shadow.kind.pool.show(entry.shadow.item, casts ? range(entry.shadow, level?.shadow) : null);
  }
}
const MIRROR = new T.Matrix4().makeScale(-1, 1, 1);
function enter() {
  // Room for all newcomers of a pool in one step.
  const need = new Map<Kind, {vertices: number; indices: number; positions: Set<Attribute>}>(),
    wants = (kind: Kind, {index, attributes: {position}}: T.BufferGeometry) => {
      let sum = need.get(kind);
      if (!sum) need.set(kind, (sum = {vertices: 0, indices: 0, positions: new Set()}));
      if (kind.held.has(position) || sum.positions.has(position)) return;
      sum.positions.add(position);
      sum.vertices += position.count;
      sum.indices += index?.count ?? position.count;
    },
    where = waiting.map(mesh => {
      const material = materialOf(mesh);
      if (!material) throw Error('material');
      const kind = kindOf(material, mesh.matrixWorld.determinant() < 0),
        level = drawnLevels.get(mesh);
      wants(kind, mesh.geometry);
      // (Lane D: and for the plainer ones and the shadows, or the pool grew anew with each of them.)
      if (level?.shown) wants(kind, level.shown);
      if (mesh.castShadow && level?.shadow !== null)
        wants(casters(material.side, kind.mirrored), level?.shadow ?? mesh.geometry);
      return {mesh, material, kind};
    });
  for (const [kind, {vertices, indices}] of need) {
    if (vertices) sweep(kind);
    kind.pool.reserve(vertices, indices);
  }
  for (const {mesh, material, kind} of where) {
    const {geometry} = mesh,
      held = hold(kind, geometry),
      entry: Entry = {
        mesh,
        kind,
        item: kind.pool.join(paintOf(mesh)),
        geometry,
        material,
        version: versionOf(geometry.attributes.position),
        held: new Map([[geometry.attributes.position, held]]),
        shadow: null,
        layers: mesh.layers,
        seen: frame
      };
    entries.set(mesh, entry);
    mesh.layers = POOLED;
    const level = drawnLevels.get(mesh);
    place(entry, mesh.castShadow && (mesh.visible ? level?.shadow !== null : !!level?.standsIn));
  }
}
/**
 * A pool of its own with one mesh in it, in another material: compiled ahead, it makes the very program ready with which
 * the pools will draw that material. The caller disposes of it.
 */
export function trialPool(mesh: T.Mesh, material: T.Material): CraftPool {
  const pool = new CraftPool(material, layoutOf(material));
  pool.show(pool.join(paintOf(mesh)), pool.admit(mesh.geometry));
  pool.settle();
  return pool;
}
/** Lane D: copies the meshes under `root` into pools that are thrown away: for a browser that has never run this (craft-ahead.ts). */
export function* rehearsePools(root: T.Object3D): Generator<void, void> {
  const pools = new Map<T.Material, CraftPool>(),
    meshes: T.Mesh[] = [];
  root.traverse(o => {
    if (o instanceof T.Mesh && fits(o)) meshes.push(o);
  });
  try {
    for (const mesh of meshes) {
      const material = materialOf(mesh);
      if (!material) continue;
      let pool = pools.get(material);
      if (!pool) pools.set(material, (pool = new CraftPool(material, layoutOf(material))));
      const item = pool.join(paintOf(mesh));
      pool.show(item, pool.admit(mesh.geometry));
      pool.place(item, mesh.matrixWorld);
      yield;
    }
    for (const pool of pools.values()) pool.settle();
  } finally {
    // (Its geometry only: the materials are the craft's.)
    for (const pool of pools.values()) pool.dispose();
  }
}
/** What the pools draw now: calls (one per pool and pass), ranges and triangles, and the bytes they hold. */
export function poolCost() {
  const cost = {calls: 0, ranges: 0, triangles: 0, shadowCalls: 0, shadowTriangles: 0, bytes: 0};
  for (const {pool} of kinds.values()) {
    const calls = pool.ranges ? 1 : 0;
    if (pool.caster) {
      cost.shadowCalls += calls;
      cost.shadowTriangles += pool.triangles;
    } else {
      cost.calls += calls;
      cost.ranges += pool.ranges;
      cost.triangles += pool.triangles;
    }
    for (const a of [pool.geometry.index, ...Object.values(pool.geometry.attributes)])
      if (a instanceof T.BufferAttribute) cost.bytes += a.array.byteLength;
  }
  return cost;
}
