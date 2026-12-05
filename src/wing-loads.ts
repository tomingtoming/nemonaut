import {Quaternion, Vector3} from 'three';
import {sharedPhysics} from './physics.js';

interface WingSample {
  orientation: Quaternion;
  velocity: Vector3;
  angle: number;
  medium: number;
  area: number;
  /** Aspect ratio of the lifting surface the part belongs to (wing-aspect.ts). */
  aspect: number;
  /** Speed of sound (m/s) of the fluid; Infinity in water, which then has no compressibility. */
  soundSpeed: number;
  /** Thickness-to-chord ratio of the section (wing-aspect.ts wingThickness), for its wave drag. */
  thickness: number;
  /** The section's high-lift and spoiler state (wing-section.ts); a clean section when absent. */
  section?: WingSectionState;
}
/**
 * Deployed flaps add `camber` to the lift coefficient below the stall and move the stall angle on the
 * camber's side by `stallShift` (rad); flaps and spoilers add `extraDrag` to the drag coefficient; spoilers leave the
 * section `liftShare` of its lift.
 */
export interface WingSectionState {
  camber: number;
  stallShift: number;
  extraDrag: number;
  liftShare: number;
}

/** Results use the input part order. Copy them before any subsequent shared-engine call can grow memory. */
export function wingLoads(samples: readonly WingSample[]) {
  if (!samples.length) return [];
  const wasm = sharedPhysics();
  if (!wasm) throw Error('翼の物理エンジンが未初期化です');
  const stride = 21;
  const ptr = wasm.wing_prepare(samples.length);
  const rows = new Float64Array(wasm.memory.buffer, ptr, samples.length * stride);
  const span = new Vector3(),
    normal = new Vector3(),
    forward = new Vector3(),
    hinge = new Quaternion();
  for (const [i, sample] of samples.entries()) {
    const j = i * stride;
    span.set(1, 0, 0);
    hinge.setFromAxisAngle(span, sample.angle);
    sample.velocity.toArray(rows, j);
    span.applyQuaternion(sample.orientation).toArray(rows, j + 3);
    normal
      .set(0, 0, 1)
      .applyQuaternion(hinge)
      .applyQuaternion(sample.orientation)
      .toArray(rows, j + 6);
    forward
      .set(0, 1, 0)
      .applyQuaternion(hinge)
      .applyQuaternion(sample.orientation)
      .toArray(rows, j + 9);
    rows[j + 12] = sample.medium;
    rows[j + 13] = sample.area;
    rows[j + 14] = sample.aspect;
    rows[j + 15] = 1 / sample.soundSpeed;
    rows[j + 16] = sample.thickness;
    rows[j + 17] = sample.section?.camber ?? 0;
    rows[j + 18] = sample.section?.stallShift ?? 0;
    rows[j + 19] = sample.section?.extraDrag ?? 0;
    rows[j + 20] = sample.section?.liftShare ?? 1;
  }
  wasm.wing_batch();
  return samples.map((_, i) => ({
    force: new Vector3().fromArray(rows, i * stride),
    alpha: rows[i * stride + 3],
    cl: rows[i * stride + 4],
    stalled: rows[i * stride + 5] !== 0
  }));
}
