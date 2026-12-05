import * as T from 'three';
import {PARTS} from '../../dist/catalog.js';
import {
  bodyDragBoxes,
  axialDragCoefficients,
  waveDragBases,
  baseDragCoefficients,
  faceKind,
  wettedArea,
  baseSpans,
  round,
  SKIN_FRICTION,
  BASE_DRAG,
  CROSSFLOW_DRAG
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
          (PARTS[b.type].bodyDragShape === 'disc-y' ? 1.1 : Math.max(0.4, CROSSFLOW_DRAG)) +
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
      for (const [weight, cos, cd, kind, wave] of faces) cdArea += weight * face(cd, wave, kind, mach * cos);
      for (const [weight, box, end] of bases)
        if (!(end === 1 && PARTS[box.type].thrust && firing.has(box.id)))
          cdArea += weight * baseDragCoefficients(PARTS[box.type])[end] * base(mach);
      return cdArea + friction;
    }
  };
  function open(box, key, u, v, side, ray, flip, span = 1) {
    let exposed = 0;
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        const p = new T.Vector3();
        p[key] = side * box.half[key];
        p[u] = span * box.half[u] * ((i + 0.5) / 2 - 1);
        p[v] = span * box.half[v] * ((j + 0.5) / 2 - 1);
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
      const local = wind.clone().applyQuaternion(box.inverse),
        d = PARTS[box.type],
        roundPart = round(d);
      // Crossflow on a round part's sides: its planform across the wind, sin³α along the wind.
      if (roundPart) {
        const across = Math.sqrt(local.x * local.x + local.z * local.z);
        if (across > 1e-6) {
          const ux = local.x / across,
            uz = local.z / across,
            width = 2 * Math.sqrt((box.half.z * ux) ** 2 + (box.half.x * uz) ** 2);
          let seen = 0,
            total = 0;
          for (const axis of [0, 2]) {
            const key = axes[axis],
              incident = local[key];
            if (Math.abs(incident) < 1e-6) continue;
            const u = axes[(axis + 1) % 3],
              v = axes[(axis + 2) % 3],
              area = 4 * box.half[u] * box.half[v] * Math.abs(incident);
            seen += (area * open(box, key, u, v, Math.sign(incident), wind, 1)) / 16;
            total += area;
          }
          if (seen > 0)
            faces.push([width * 2 * box.half.y * (seen / total) * across ** 3, across, CROSSFLOW_DRAG, 0, CROSSFLOW_DRAG]);
        }
      }
      for (let axis = 0; axis < 3; axis++) {
        const key = axes[axis],
          cos = Math.abs(local[key]);
        if (cos < 1e-6 || (axis !== 1 && roundPart)) continue;
        const u = axes[(axis + 1) % 3],
          v = axes[(axis + 2) % 3],
          sign = Math.sign(local[key]),
          face = 4 * box.half[u] * box.half[v] * cos;
        const exposed = open(box, key, u, v, sign, wind, 1);
        if (axis !== 1) {
          if (exposed) faces.push([(face * cos * cos * exposed) / 16, cos, 0.4, 0, 0.4]);
          continue;
        }
        if (exposed) {
          const [front, rear] = axialDragCoefficients(d),
            cd = sign > 0 ? front : rear,
            wave = waveDragBases(d)[sign > 0 ? 0 : 1];
          faces.push([
            (face * (roundPart ? Math.PI / 4 : 1) * exposed) / 16,
            cos,
            cd,
            faceKind(cd, d.bodyDragShape === 'disc-y'),
            wave
          ]);
        }
        // The aft end of the part's axis, if blunt: rays downstream from its own disc.
        const end = sign > 0 ? 1 : 0;
        if (baseDragCoefficients(d)[end] > 0) {
          const leeward = open(box, key, u, v, -sign, wind.clone().negate(), -1, baseSpans(d)[end]);
          if (leeward) bases.push([(face * leeward) / 16, box, end]);
        }
      }
    }
    lastDirection = wind;
  }
}
