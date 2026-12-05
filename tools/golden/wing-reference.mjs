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
