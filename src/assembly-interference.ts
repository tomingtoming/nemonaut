import * as T from 'three';
import type {Shaped} from './shape.js';
import {foldedBox, isFolded} from './solar-wings.js';
import {spec, SKIN_RATIO, type Part} from './catalog.js';
export interface OrientedBounds {
  center: T.Vector3;
  half: T.Vector3;
  axes: T.Vector3[];
  quaternion: T.Quaternion;
  aabb: T.Box3;
}
export interface InterferencePair {
  a: string;
  b: string;
  depth: number;
}
export interface AssemblyInterferences {
  total: number;
  pairs: InterferencePair[];
}
import {cargoShellBoxes, hasCargoBay} from './cargo-geometry.js';

/** A shaped part's box in its own axes (a loaded model's is in assetBounds, asset-loader.ts). */
export function boundsOf(p: Shaped): T.Box3 {
  const half = new T.Vector3(...spec(p).size).multiplyScalar(0.5);
  return new T.Box3(half.clone().negate(), half);
}
export function partInterferenceBounds(p: Part, bounds: ReadonlyMap<string, T.Box3>): OrientedBounds[] {
  const d = spec(p);
  // A leg's own model reaches into the body it folds into: its wheels alone count.
  if (d?.shape || d?.leg || d?.arm) return [orientedBounds(p, boundsOf(p))];
  if (isFolded(p)) {
    const {center, size} = foldedBox(p.type);
    return [
      orientedBounds(p, new T.Box3().setFromCenterAndSize(new T.Vector3(...center), new T.Vector3(...size)))
    ];
  }
  if (!d || !hasCargoBay(d)) return [orientedBounds(p, bounds.get(p.type))];
  const q = new T.Quaternion().setFromEuler(new T.Euler(...p.r));
  return cargoShellBoxes(d, p.cargoOpen).map(b => {
    const center = new T.Vector3(...b.center).applyQuaternion(q).add(new T.Vector3(...p.p)),
      rotation = new T.Euler().setFromQuaternion(
        q.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...(b.rotation || [0, 0, 0]))))
      ),
      half = new T.Vector3(...b.size).multiplyScalar(0.5);
    return orientedBounds(
      {...p, p: center.toArray(), r: [rotation.x, rotation.y, rotation.z]},
      new T.Box3(half.clone().negate(), half)
    );
  });
}

// Local bounds come from the loaded Blender asset, before any animation or mounts.
export function orientedBounds(
  part: Pick<Part, 'p' | 'r'>,
  bounds: T.Box3 | null | undefined
): OrientedBounds {
  if (!bounds || bounds.isEmpty()) throw Error('部品のモデル範囲がありません');
  const q = new T.Quaternion().setFromEuler(new T.Euler(...part.r));
  const center = bounds
    .getCenter(new T.Vector3())
    .applyQuaternion(q)
    .add(new T.Vector3(...part.p));
  const half = bounds.getSize(new T.Vector3()).multiplyScalar(0.5);
  const axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)].map(v =>
    v.applyQuaternion(q)
  );
  const extents = new T.Vector3();
  for (let i = 0; i < 3; i++) {
    const h = half.getComponent(i),
      axis = axes[i];
    extents.x += Math.abs(axis.x) * h;
    extents.y += Math.abs(axis.y) * h;
    extents.z += Math.abs(axis.z) * h;
  }
  return {
    center,
    half,
    axes,
    quaternion: q,
    aabb: new T.Box3(center.clone().sub(extents), center.clone().add(extents))
  };
}
/**
 * Boxes that lie inside a part's body, for a warning that must not cry wolf: a round body as the two square
 * prisms inscribed in it, an eighth of a turn apart, and any other part's box a little smaller.
 */
export function coreBounds(p: Part, bounds: ReadonlyMap<string, T.Box3>): OrientedBounds[] {
  const d = spec(p);
  // A fairing half is a shell round what stands in it.
  if (d.surfaceCentred) return [];
  const whole = partInterferenceBounds(p, bounds);
  if (whole.length > 1) return whole;
  const [top, bottom] = d.stackDiameters ?? [null, null],
    cone = d.surfaceRound === true || !!d.skinProfile || d.streamlinedNose === true;
  if (!d.stackDiameters && !cone) return whole.map(b => ({...b, half: b.half.clone().multiplyScalar(0.92)}));
  const across = Math.min(top ?? Infinity, bottom ?? Infinity, d.size[0]),
    side = (across / 2) * Math.SQRT1_2 * (cone ? 0.8 : SKIN_RATIO),
    half = new T.Vector3(side, (d.size[1] / 2) * 0.96, side),
    box = new T.Box3(half.clone().negate(), half),
    turned = new T.Euler().setFromQuaternion(
      new T.Quaternion()
        .setFromEuler(new T.Euler(...p.r))
        .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 4))
    );
  return [orientedBounds(p, box), orientedBounds({p: p.p, r: [turned.x, turned.y, turned.z]}, box)];
}
export function overlapDepth(a: OrientedBounds, b: OrientedBounds, tolerance = 0.002): number {
  if (!a.aabb.intersectsBox(b.aabb)) return 0;
  const delta = b.center.clone().sub(a.center),
    axes = [...a.axes, ...b.axes];
  for (const x of a.axes)
    for (const y of b.axes) {
      const cross = new T.Vector3().crossVectors(x, y);
      if (cross.lengthSq() > 1e-12) axes.push(cross.normalize());
    }
  let depth = Infinity;
  for (const axis of axes) {
    let reach = 0;
    for (let i = 0; i < 3; i++)
      reach +=
        Math.abs(axis.dot(a.axes[i])) * a.half.getComponent(i) +
        Math.abs(axis.dot(b.axes[i])) * b.half.getComponent(i);
    const penetration = reach - Math.abs(delta.dot(axis));
    if (penetration <= tolerance) return 0;
    depth = Math.min(depth, penetration);
  }
  return depth;
}
/** How far a mounted joint may reach into this part's envelope: its skin standoff and its embed depth. */
function seatDepth(part: Shaped): number {
  const d = spec(part),
    diameter = Math.max(d.stackDiameters?.[0] ?? 0, d.stackDiameters?.[1] ?? 0);
  return ((1 - SKIN_RATIO) * diameter) / 2 + (d.surfaceEmbed ?? 0);
}
export function assemblyInterferences(
  parts: readonly Part[],
  bounds: ReadonlyMap<string, T.Box3>,
  {
    tolerance = 0.002,
    limit = 60,
    focus,
    core = false
  }: {
    tolerance?: number;
    limit?: number;
    /** Only pairs of one of these parts with one that is not. */
    focus?: ReadonlySet<string>;
    /** Compare what surely belongs to each part (coreBounds) instead of the boxes around them. */
    core?: boolean;
  } = {}
): AssemblyInterferences {
  const boxes = parts
      .map(p => {
        const shapes = core ? coreBounds(p, bounds) : partInterferenceBounds(p, bounds),
          aabb = new T.Box3();
        for (const s of shapes) aabb.union(s.aabb);
        return {id: p.id, parent: p.parent, type: p.type, shape: p.shape, shapes, aabb};
      })
      .sort((a, b) => a.aabb.min.x - b.aabb.min.x),
    pairs: InterferencePair[] = [];
  let total = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i],
        b = boxes[j];
      if (b.aabb.min.x >= a.aabb.max.x - tolerance) break;
      if (focus && focus.has(a.id) === focus.has(b.id)) continue;
      // A part standing on its parent reaches into the parent's envelope by design: the skin of a round
      // body lies inside its box, and mounts are buried by their embed depth.
      const seated = a.parent === b.id || b.parent === a.id ? seatDepth(a) + seatDepth(b) : 0;
      let depth = 0;
      for (const x of a.shapes)
        for (const y of b.shapes) depth = Math.max(depth, overlapDepth(x, y, tolerance + seated));
      if (!depth) continue;
      total++;
      if (pairs.length < limit) pairs.push({a: a.id, b: b.id, depth});
    }
  return {total, pairs};
}
