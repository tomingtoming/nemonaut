// Independent wing calculation used by parity tests and benchmarks.
import * as T from 'three';
import {PARTS} from '../../dist/catalog.js';
import {panelAspect, wingThickness} from '../../dist/wing-aspect.js';
import {wingWave, supersonicLiftDrag} from './mach-reference.mjs';

export function surfaceForce(
  p,
  orientation,
  velocity,
  density,
  soundSpeed,
  deflection = 0,
  aspect = panelAspect(p.type),
  thickness = wingThickness(p.type),
  {camber = 0, stallShift = 0, extraDrag = 0, liftShare = 1} = {}
) {
  const d = PARTS[p.type],
    normal = new T.Vector3(0, 0, 1),
    forward = new T.Vector3(0, 1, 0),
    span = new T.Vector3(1, 0, 0);
  const hinge = new T.Quaternion().setFromAxisAngle(span, deflection);
  normal.applyQuaternion(hinge).applyQuaternion(orientation);
  forward.applyQuaternion(hinge).applyQuaternion(orientation);
  span.applyQuaternion(orientation);
  if (Number.isNaN(1 / soundSpeed)) return {force: new T.Vector3(NaN, NaN, NaN), alpha: NaN, cl: NaN, stalled: false};
  const flow = velocity.clone().addScaledVector(span, -velocity.dot(span)),
    speed = flow.length();
  if (speed < 0.05) return {force: new T.Vector3(), alpha: 0, cl: 0, stalled: false};
  const alpha = Math.atan2(-flow.dot(normal), flow.dot(forward)),
    a = Math.abs(alpha),
    stall = (15 * Math.PI) / 180;
  let cl, stalled, edgeAngle;
  if (camber === 0 && stallShift === 0) {
    stalled = a > stall;
    cl = !stalled ? 4.5 * alpha : Math.sign(alpha) * 1.18 * Math.cos(Math.min(Math.PI / 2, (a - stall) * 1.4));
    edgeAngle = stall;
  } else {
    // Flaps: the lift moves by the camber at every angle and the stall on the camber's side comes earlier.
    const high = camber < 0 ? stall : stall + stallShift,
      low = camber < 0 ? -(stall + stallShift) : -stall,
      at = alpha > 0 ? high : low;
    stalled = alpha > high || alpha < low;
    cl = stalled
      ? (4.5 * at + camber) * Math.cos(Math.min(Math.PI / 2, Math.abs(alpha - at) * 1.4))
      : 4.5 * alpha + camber;
    edgeAngle = Math.abs(at);
  }
  cl *= liftShare;
  const edge = Math.sin(edgeAngle) ** 2,
    separated = stalled ? (1.2 * (Math.sin(alpha) ** 2 - edge)) / (1 - edge) : 0;
  const m = speed * (1 / soundSpeed),
    induced = (cl * cl) / (Math.PI * 0.8 * aspect),
    liftDrag = m > 1 ? Math.max(induced, cl * cl * supersonicLiftDrag(m)) : induced;
  const cd = 0.01 + wingWave(m, thickness) + liftDrag + separated + extraDrag;
  const direction = flow.clone().normalize();
  const lift = normal.clone().addScaledVector(direction, -normal.dot(direction)).normalize();
  if (d.wing === undefined) throw Error('翼面積のない部品です');
  const q = 0.5 * density * speed * speed * d.wing;
  return {
    force: lift.multiplyScalar(q * cl).addScaledVector(direction, -q * cd),
    alpha,
    cl,
    stalled
  };
}

// The batch with downwash (engine/src/wing.rs wing_batch), on the samples wingLoads() takes.
function sectionLoad(s) {
  const span = new T.Vector3(1, 0, 0).applyQuaternion(s.orientation),
    hinge = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), s.angle),
    normal = new T.Vector3(0, 0, 1).applyQuaternion(hinge).applyQuaternion(s.orientation),
    forward = new T.Vector3(0, 1, 0).applyQuaternion(hinge).applyQuaternion(s.orientation);
  if (Number.isNaN(1 / s.soundSpeed)) return {force: new T.Vector3(NaN, NaN, NaN), alpha: NaN, cl: NaN, stalled: false};
  const flow = s.velocity.clone().addScaledVector(span, -s.velocity.dot(span)),
    speed = flow.length();
  if (speed < 0.05) return {force: new T.Vector3(), alpha: 0, cl: 0, stalled: false};
  const {camber = 0, stallShift = 0, extraDrag = 0, liftShare = 1} = s.section ?? {};
  const alpha = Math.atan2(-flow.dot(normal), flow.dot(forward)),
    a = Math.abs(alpha),
    stall = (15 * Math.PI) / 180;
  let cl, stalled, edgeAngle;
  if (camber === 0 && stallShift === 0) {
    stalled = a > stall;
    cl = !stalled ? 4.5 * alpha : Math.sign(alpha) * 1.18 * Math.cos(Math.min(Math.PI / 2, (a - stall) * 1.4));
    edgeAngle = stall;
  } else {
    const high = camber < 0 ? stall : stall + stallShift,
      low = camber < 0 ? -(stall + stallShift) : -stall,
      at = alpha > 0 ? high : low;
    stalled = alpha > high || alpha < low;
    cl = stalled
      ? (4.5 * at + camber) * Math.cos(Math.min(Math.PI / 2, Math.abs(alpha - at) * 1.4))
      : 4.5 * alpha + camber;
    edgeAngle = Math.abs(at);
  }
  cl *= liftShare;
  const edge = Math.sin(edgeAngle) ** 2,
    separated = stalled ? (1.2 * (Math.sin(alpha) ** 2 - edge)) / (1 - edge) : 0;
  const m = speed * (1 / s.soundSpeed),
    induced = (cl * cl) / (Math.PI * 0.8 * s.aspect),
    liftDrag = m > 1 ? Math.max(induced, cl * cl * supersonicLiftDrag(m)) : induced;
  const cd = 0.01 + wingWave(m, s.thickness) + liftDrag + separated + extraDrag;
  const direction = flow.clone().normalize();
  const lift = normal.clone().addScaledVector(direction, -normal.dot(direction));
  const length = lift.length();
  const q = 0.5 * s.medium * speed * speed * s.area;
  return {
    force: lift.multiplyScalar((length === 0 ? 1 : 1 / length) * q * cl).addScaledVector(direction, -q * cd),
    alpha,
    cl,
    stalled
  };
}
/** Velocity a lifting surface's horseshoe vortex induces at `point` (wing.rs Horseshoe::induced). */
function horseshoeInduced(w, point) {
  const core = w.core * w.core,
    total = new T.Vector3(),
    r0 = w.tip.clone().sub(w.root),
    r1 = point.clone().sub(w.root),
    r2 = point.clone().sub(w.tip),
    l1 = r1.length(),
    l2 = r2.length(),
    normal = r1.clone().cross(r2);
  if (l1 > 0 && l2 > 0)
    total.addScaledVector(normal, (r0.dot(r1) / l1 - r0.dot(r2) / l2) / (normal.lengthSq() + core * r0.lengthSq()));
  for (const [end, sign] of [
    [w.tip, 1],
    [w.root, -1]
  ]) {
    const r = point.clone().sub(end),
      length = r.length();
    if (length === 0) continue;
    const n = w.downstream.clone().cross(r);
    total.addScaledVector(n, (sign * (1 + w.downstream.dot(r) / length)) / (n.lengthSq() + core));
  }
  return total.multiplyScalar(w.strength);
}
export function wingBatch(samples) {
  const first = samples.map(sectionLoad),
    sums = new Map();
  samples.forEach((s, i) => {
    if (!s.surface) return;
    const speed = s.velocity.length(),
      force = first[i].force,
      lift = speed > 0 ? force.clone().addScaledVector(s.velocity, -force.dot(s.velocity) / (speed * speed)) : new T.Vector3();
    const sum = sums.get(s.surface.index) ?? {lift: new T.Vector3(), momentum: new T.Vector3(), density: 0, area: 0, surface: s.surface};
    sum.lift.add(lift);
    sum.momentum.addScaledVector(s.velocity, s.area);
    sum.density += s.medium * s.area;
    sum.area += s.area;
    sums.set(s.surface.index, sum);
  });
  const wakes = new Map();
  for (const [index, sum] of sums) {
    if (!(sum.area > 0)) continue;
    const stream = sum.momentum.clone().multiplyScalar(-1 / sum.area),
      density = sum.density / sum.area,
      bound = sum.surface.tip.clone().sub(sum.surface.root),
      normal = stream.clone().cross(bound),
      scale = density * normal.lengthSq(),
      speed = stream.length();
    if (!(scale > 0) || !(speed > 0) || !Number.isFinite(scale)) continue;
    wakes.set(index, {
      root: sum.surface.root,
      tip: sum.surface.tip,
      downstream: stream.clone().divideScalar(speed),
      strength: sum.lift.dot(normal) / scale / (4 * Math.PI),
      core: sum.surface.core
    });
  }
  return samples.map((s, i) => {
    if (!s.surface || ![...wakes.keys()].some(k => k !== s.surface.index)) return {...first[i], downwash: 0};
    const air = new T.Vector3();
    for (const [index, wake] of wakes) if (index !== s.surface.index) air.add(horseshoeInduced(wake, s.surface.point));
    const moved = s.velocity.clone().sub(air),
      a = s.velocity.length(),
      b = moved.length(),
      downwash = a > 0 && b > 0 ? Math.acos(Math.min(1, Math.max(-1, s.velocity.dot(moved) / (a * b)))) : 0;
    return {...sectionLoad({...s, velocity: moved}), downwash};
  });
}
