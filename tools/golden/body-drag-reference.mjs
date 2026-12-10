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
  slenderBody,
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
// The wind's components are rounded to 1/QUANTUM to find the exposed faces (engine/src/body_drag.rs).
const QUANTUM = 1024;
// Rust's signum: +1 for +0, -1 for -0; and its round, half away from zero.
const signum = x => (x < 0 || Object.is(x, -0) ? -1 : 1);
const roundAway = x => Math.sign(x) * Math.round(Math.abs(x));
export function createBodyAerodynamics(parts, gearDeployed = true) {
  const boxes = bodyDragBoxes(parts, gearDeployed).map(box => ({
    ...box,
    inverse: box.rotation.clone().invert()
  }));
  let key = null,
    exposure = [];
  const firing = new Set(),
    friction = SKIN_FRICTION * wettedArea(boxes);
  const maxCdArea =
    boxes.reduce(
      (sum, b) =>
        sum +
        4 *
          (b.half.x * b.half.y + b.half.y * b.half.z + b.half.z * b.half.x) *
          (PARTS[b.type].bodyDragShape === 'disc-y' ? 1.1 : Math.max(0.4, CROSSFLOW_DRAG)) +
        8 * b.half.x * b.half.z * (BASE_DRAG * 2.5 + (slenderBody(PARTS[b.type]) ? 1 : 0)),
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
      return -this.forceArea(direction, mach).force.dot(direction.clone().normalize());
    },
    // The whole force (Cd·A along it, m²) and its moment about the vessel origin (m³), the skin
    // friction along the wind included.
    forceArea(direction, mach) {
      if (Number.isNaN(mach)) {
        const nan = () => new T.Vector3(NaN, NaN, NaN);
        return {force: nan(), moment: nan(), normal: nan()};
      }
      if (direction.lengthSq() < 1e-12) return {force: new T.Vector3(), moment: new T.Vector3(), normal: new T.Vector3()};
      const wind = direction.clone().normalize(),
        rounded = wind.toArray().map(x => roundAway(x * QUANTUM)),
        next = rounded.join();
      if (key !== next) {
        expose(new T.Vector3(...rounded.map(k => k / QUANTUM)).normalize());
        key = next;
      }
      // Along the wind: the ends' pressure drag and the bases. Across it: the normal forces at the parts.
      let cdArea = 0,
        gained = 0,
        returned = 0;
      const givenBack = [],
        force = new T.Vector3(),
        moment = new T.Vector3(),
        push = (size, normal, point) => {
          const part = normal.clone().multiplyScalar(size);
          force.add(part);
          moment.add(point.clone().cross(part));
        };
      boxes.forEach((box, index) => {
        const e = exposure[index],
          local = wind.clone().applyQuaternion(box.inverse),
          d = PARTS[box.type],
          roundPart = round(d),
          across = Math.sqrt(local.x * local.x + local.z * local.z),
          against =
            across > 1e-6
              ? wind.clone().addScaledVector(box.axes[1], -local.y).multiplyScalar(-1 / across)
              : new T.Vector3();
        if (roundPart && across > 1e-6) {
          const ux = local.x / across,
            uz = local.z / across,
            width = 2 * Math.sqrt((box.half.z * ux) ** 2 + (box.half.x * uz) ** 2);
          let seen = 0,
            total = 0;
          for (const axis of [0, 2]) {
            const incident = local[axes[axis]];
            if (Math.abs(incident) < 1e-6) continue;
            const area = 4 * box.half[axes[(axis + 1) % 3]] * box.half[axes[(axis + 2) % 3]] * Math.abs(incident);
            seen += (area * e.side[axis]) / 16;
            total += area;
          }
          if (seen > 0)
            push(
              width * 2 * box.half.y * (seen / total) * across ** 2 * face(CROSSFLOW_DRAG, CROSSFLOW_DRAG, 0, mach * across),
              against,
              box.center
            );
        }
        // Potential lift (sin 2α·cos(α/2)) on the cross-section gained at a windward end, given back
        // at a faired leeward end.
        if (slenderBody(d) && across > 1e-6 && Math.abs(local.y) > 1e-6) {
          const along = Math.abs(local.y),
            factor = 2 * across * along * Math.cos(Math.atan2(across, along) / 2),
            endFace = 4 * box.half.z * box.half.x * (roundPart ? Math.PI / 4 : 1),
            lee = local.y > 0 ? 1 : 0,
            faired = faceKind(axialDragCoefficients(d)[lee], d.bodyDragShape === 'disc-y') === 1,
            gain = ((endFace * e.side[1]) / 16) * factor;
          if (gain > 0) {
            push(gain, against, box.center);
            gained += gain;
          }
          if (faired && e.leeEnd) {
            const back = ((endFace * e.leeEnd) / 16) * factor;
            givenBack.push([back, against, box.center]);
            returned += back;
          }
        }
        for (let axis = 0; axis < 3; axis++) {
          const key = axes[axis],
            cos = Math.abs(local[key]);
          if (cos < 1e-6 || (axis !== 1 && roundPart)) continue;
          const u = axes[(axis + 1) % 3],
            v = axes[(axis + 2) % 3],
            sign = Math.sign(local[key]),
            area = 4 * box.half[u] * box.half[v] * cos,
            exposed = e.side[axis] / 16;
          if (axis !== 1) {
            if (exposed)
              push(area * cos * exposed * face(0.4, 0.4, 0, mach * cos), box.axes[axis].clone().multiplyScalar(-sign), box.center);
            continue;
          }
          if (exposed) {
            const [front, rear] = axialDragCoefficients(d),
              cd = sign > 0 ? front : rear,
              wave = waveDragBases(d)[sign > 0 ? 0 : 1];
            cdArea +=
              area * (roundPart ? Math.PI / 4 : 1) * exposed * face(cd, wave, faceKind(cd, d.bodyDragShape === 'disc-y'), mach * cos);
          }
          // The aft end of the part's axis, if blunt; none behind a firing engine.
          const end = sign > 0 ? 1 : 0;
          if (baseDragCoefficients(d)[end] > 0 && !(end === 1 && d.thrust && firing.has(box.id)))
            cdArea += ((area * e.leeBase) / 16) * baseDragCoefficients(d)[end] * base(mach);
        }
      });
      // No more potential lift is given back than was gained.
      const share = returned > gained ? gained / returned : 1;
      for (const [back, against, point] of givenBack) push(-back * share, against, point);
      // The normal forces act at the parts; the rest along the wind through the centre of mass.
      const normal = force.clone();
      force.addScaledVector(wind, -(cdArea + friction));
      return {force, moment, normal};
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
  // Which faces the (rounded) wind reaches, and which aft ends are open downstream.
  function expose(wind) {
    for (const box of boxes) box.wind = box.axes.map(a => a.dot(wind));
    const leeward = wind.clone().negate();
    exposure = boxes.map(box => {
      const d = PARTS[box.type],
        p = box.wind,
        side = [0, 1, 2].map(axis =>
          open(box, axes[axis], axes[(axis + 1) % 3], axes[(axis + 2) % 3], signum(p[axis]), wind, 1)
        ),
        end = p[1] > 0 ? 1 : 0,
        faired = faceKind(axialDragCoefficients(d)[end], d.bodyDragShape === 'disc-y') === 1,
        leeEnd = slenderBody(d) && faired ? open(box, 'y', 'z', 'x', -signum(p[1]), leeward, -1) : 0,
        leeBase =
          baseDragCoefficients(d)[end] > 0 ? open(box, 'y', 'z', 'x', -signum(p[1]), leeward, -1, baseSpans(d)[end]) : 0;
      return {side, leeEnd, leeBase};
    });
  }
}
