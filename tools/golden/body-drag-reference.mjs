import * as T from 'three';
import {PARTS} from '../../dist/catalog.js';
import {
  bodyDragBoxes,
  axialDragCoefficients,
  baseDragCoefficients,
  faceKind,
  wettedArea,
  SKIN_FRICTION,
  BASE_DRAG
} from '../../dist/body-drag.js';
import {face, base} from './mach-reference.mjs';
const axes = ['x', 'y', 'z'];
function hitBox(point, flip, box) {
  const wind = box.wind?.map(x => x * flip);
  if (!wind) throw Error('抗力計算の風向きが未設定です');
  const x = point.x - box.center.x,
    y = point.y - box.center.y,
    z = point.z - box.center.z;
  let near = -Infinity,
    far = Infinity;
  for (let i = 0; i < 3; i++) {
    const axis = box.axes[i],
      o = x * axis.x + y * axis.y + z * axis.z,
      d = wind[i],
      h = box.half[axes[i]];
    if (Math.abs(d) < 1e-10) {
      if (Math.abs(o) > h + 1e-8) return null;
    } else {
      const a = (-h - o) / d,
        b = (h - o) / d;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
  }
  return far >= Math.max(near, 0) ? Math.max(near, 0) : null;
}
export function createBodyAerodynamics(parts, gearDeployed = true) {
  const boxes = bodyDragBoxes(parts, gearDeployed).map(box => ({
    ...box,
    inverse: box.rotation.clone().invert()
  }));
  let lastDirection = null,
    faces = [],
    bases = [];
  const firing = new Set(),
    friction = SKIN_FRICTION * wettedArea(boxes);
  const maxCdArea =
    boxes.reduce(
      (sum, b) =>
        sum +
        4 *
          (b.half.x * b.half.y + b.half.y * b.half.z + b.half.z * b.half.x) *
          (PARTS[b.type].bodyDragShape === 'disc-y' ? 1.1 : 0.4) +
        8 * b.half.x * b.half.z * BASE_DRAG * 2.5,
      0
    ) + friction;
  return {
    maxCdArea,
    burning(thrust) {
      firing.clear();
      for (const [id, value] of thrust) if (value > 0) firing.add(id);
    },
    dragArea(direction, mach) {
      if (Number.isNaN(mach)) return NaN;
      if (direction.lengthSq() < 1e-12) return friction;
      const wind = direction.clone().normalize();
      if (!lastDirection || lastDirection.distanceToSquared(wind) >= 1e-6) expose(wind);
      // Each exposed face sees the Mach number along its normal; base drag the free-stream Mach.
      let cdArea = 0;
      for (const [weight, cos, cd, kind] of faces) cdArea += weight * face(cd, kind, mach * cos);
      for (const [weight, box, end] of bases)
        if (!(end === 1 && PARTS[box.type].thrust && firing.has(box.id)))
          cdArea += weight * baseDragCoefficients(PARTS[box.type])[end] * base(mach);
      return cdArea + friction;
    }
  };
  function open(box, key, u, v, side, ray, flip) {
    let exposed = 0;
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        const p = new T.Vector3();
        p[key] = side * box.half[key];
        p[u] = box.half[u] * ((i + 0.5) / 2 - 1);
        p[v] = box.half[v] * ((j + 0.5) / 2 - 1);
        p.applyQuaternion(box.rotation).add(box.center);
        const start = p.clone().addScaledVector(ray, 1e-7);
        if (!boxes.some(other => other !== box && hitBox(start, flip, other) !== null)) exposed++;
      }
    return exposed;
  }
  function expose(wind) {
    for (const box of boxes) box.wind = box.axes.map(a => a.dot(wind));
    faces = [];
    bases = [];
    for (const box of boxes) {
      const local = wind.clone().applyQuaternion(box.inverse);
      for (let axis = 0; axis < 3; axis++) {
        const key = axes[axis],
          cos = Math.abs(local[key]);
        if (cos < 1e-6) continue;
        const u = axes[(axis + 1) % 3],
          v = axes[(axis + 2) % 3],
          sign = Math.sign(local[key]);
        const weight = count => (4 * box.half[u] * box.half[v] * cos * count) / 16,
          exposed = open(box, key, u, v, sign, wind, 1);
        if (exposed) {
          const [front, rear] = axialDragCoefficients(PARTS[box.type]),
            disc = PARTS[box.type].bodyDragShape === 'disc-y',
            cd = axis !== 1 ? 0.4 : sign > 0 ? front : rear,
            kind = axis !== 1 ? 0 : faceKind(cd, disc);
          faces.push([weight(exposed), cos, cd, kind]);
        }
        // The aft end of the part's axis, if blunt: rays downstream.
        if (axis === 1) {
          const end = sign > 0 ? 1 : 0;
          if (baseDragCoefficients(PARTS[box.type])[end] > 0) {
            const leeward = open(box, key, u, v, -sign, wind.clone().negate(), -1);
            if (leeward) bases.push([weight(leeward), box, end]);
          }
        }
      }
    }
    lastDirection = wind;
  }
}
