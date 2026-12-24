// The shroud of a payload wider than its mouth (a lander under the pod it flies with) opens as Apollo's adapter did:
// once let go its wall parts into four petals that swing out about its foot, clear of what stood in it. Looks only:
// the spent stage keeps the drag and the mass of the closed shell.
import * as T from 'three';
import type {FlightPart} from './core.js';
import {vesselPointToPart} from './part-frame.js';
import {shellSkin} from './shape-skin.js';
import {shellStack, type StackedShell} from './shell-stack.js';

/** Seconds the petals take, and how far (rad) they swing. */
const SWING = 1.4,
  OPEN = (80 * Math.PI) / 180,
  PETALS = 4;
/** Above the foot of the shell the petals are hinged; what is lower stays on the stage. */
export const PETAL_HINGE = 0.1;
/** The shroud a part is a wall of, where that opens in petals once nothing holds its mouth: a cone that narrows over the
 * room for a payload, with a straight wall under it or without. Else null. */
export function petalShroud(parts: readonly FlightPart[], p: FlightPart): StackedShell[] | null {
  const stack = shellStack(parts, p),
    low = stack.at(0),
    high = stack.at(-1);
  if (
    !low ||
    !high ||
    low.shape.form !== 'interstage' ||
    high.shape.front.w > 0.75 * low.shape.rear.w ||
    low.shape.inset < 0.4 * low.shape.rear.w
  )
    return null;
  // Nothing stands in it or on its wall.
  const base = parts.find(q => q.id === low.id) ?? p,
    empty = parts.every(q => {
      if (stack.some(s => s.id === q.id)) return true;
      const at = vesselPointToPart(base, new T.Vector3(...q.p));
      return at.y < -low.shape.length / 2 + 0.3 || Math.hypot(at.x, at.z) > low.shape.rear.w;
    });
  return empty ? stack : null;
}
/** The triangles of a geometry for which `mine` holds, with points of their own. */
function piece(from: T.BufferGeometry, mine: (middle: T.Vector3) => boolean): T.BufferGeometry | null {
  const at = from.getAttribute('position'),
    index = from.getIndex(),
    count = index ? index.count : at.count,
    old: number[] = [],
    now = new Map<number, number>(),
    out: number[] = [],
    middle = new T.Vector3(),
    v = new T.Vector3();
  for (let i = 0; i < count; i += 3) {
    const corners = [0, 1, 2].map(k => (index ? index.getX(i + k) : i + k));
    middle.set(0, 0, 0);
    for (const c of corners) middle.addScaledVector(v.fromBufferAttribute(at, c), 1 / 3);
    if (!mine(middle)) continue;
    for (const c of corners) {
      let own = now.get(c);
      if (own === undefined) {
        now.set(c, (own = old.length));
        old.push(c);
      }
      out.push(own);
    }
  }
  if (!out.length) return null;
  const dressed = from instanceof T.InstancedBufferGeometry,
    geometry = dressed ? new T.InstancedBufferGeometry() : new T.BufferGeometry();
  if (geometry instanceof T.InstancedBufferGeometry) geometry.instanceCount = 1;
  for (const [name, attribute] of Object.entries(from.attributes)) {
    // Its paint, the same for every point (dress.ts).
    if (attribute instanceof T.InstancedBufferAttribute) {
      geometry.setAttribute(name, attribute.clone());
      continue;
    }
    const size = attribute.itemSize,
      values = new Float32Array(old.length * size);
    old.forEach((c, i) => {
      for (let k = 0; k < size; k++) values[i * size + k] = attribute.getComponent(c, k);
    });
    geometry.setAttribute(name, new T.BufferAttribute(values, size));
  }
  geometry.setIndex(out);
  return geometry;
}
/** Parts the wall of a shell's visual into its petals; `stack`: the shroud it belongs to (petalShroud()). */
export function cutPetals(o: T.Object3D, p: FlightPart, stack: readonly StackedShell[]): void {
  const own = stack.find(s => s.id === p.id),
    low = stack.at(0);
  if (!own || !low || o.userData.petals) return;
  const {shape} = own,
    skin = shellSkin(shape),
    foot = -low.shape.length / 2 + PETAL_HINGE - own.over,
    turn = (2 * Math.PI) / PETALS,
    // The base plate of a skirt would be a floor in the way: a shroud has none.
    plate = (v: T.Vector3) => shape.form === 'skirt' && skin.locate(v).out < -0.12,
    petalOf = (v: T.Vector3) =>
      plate(v) ? null : v.y < foot ? -1 : Math.floor((Math.atan2(v.z, v.x) + 2 * Math.PI) / turn) % PETALS,
    meshes: T.Mesh[] = [];
  o.traverse(m => {
    if (m instanceof T.Mesh) meshes.push(m);
  });
  const petals = Array.from({length: PETALS}, (_, i) => {
    const hinge = new T.Group(),
      a = (i + 0.5) * turn,
      out = new T.Vector3(Math.cos(a), 0, Math.sin(a));
    hinge.name = 'shroud-petal';
    hinge.position
      .copy(out)
      .multiplyScalar(low.shape.rear.w / 2)
      .setY(foot);
    // Up turns toward the outside about it.
    hinge.userData.axis = new T.Vector3(0, 1, 0).cross(out);
    return hinge;
  });
  for (const mesh of meshes)
    for (let i = -1; i < PETALS; i++) {
      const geometry = piece(mesh.geometry, v => petalOf(v) === i);
      if (!geometry) continue;
      const cut = mesh.clone(false);
      cut.geometry = geometry;
      if (i < 0) mesh.parent?.add(cut);
      else {
        cut.position.sub(petals[i].position);
        petals[i].add(cut);
      }
    }
  for (const mesh of meshes) mesh.removeFromParent();
  o.add(...petals);
  o.userData.petals = petals;
}
/** Swings the petals out from when they are first seen; `long`: they were let go long before that. */
export function updatePetals(o: T.Object3D, time: number, long: boolean): void {
  const petals: unknown = o.userData.petals;
  if (!Array.isArray(petals)) return;
  const since: unknown = (o.userData.petalsFrom ??= long ? time - SWING : time),
    t = typeof since === 'number' ? T.MathUtils.clamp((time - since) / SWING, 0, 1) : 1,
    // Thrown open, and brought to rest at the end.
    angle = OPEN * (1 - (1 - t) ** 2);
  for (const petal of petals)
    if (petal instanceof T.Object3D && petal.userData.axis instanceof T.Vector3)
      petal.quaternion.setFromAxisAngle(petal.userData.axis, angle);
}
