// The thread of glowing grains that runs from the Sun to Oboro: where it lies, how wide it is, and whether a craft has passed
// through it. It goes with the planet. Out of the planet's sight it leans away from the Sun's light, back along the
// planet's way; close by it swings round the edge of the planet and ends over the clouds of the night. Pure.
import * as T from 'three';
import {OBORO, SUN} from './bodies.js';
import {bodyState} from './celestial.js';
import {keplerDrift} from './coast-orbit.js';

const DEGREE = Math.PI / 180,
  /** Angle between the thread and the Sun, seen from the planet: far out, and where it ends over the clouds. */
  LEAN = 38 * DEGREE,
  END = 152 * DEGREE,
  /** The plane it lies in goes through the Sun, a little out of that of the planet's orbit. */
  TILT = 10 * DEGREE,
  /** It has swung round after so many radii. */
  SWING = 1.3,
  /** Heights (m) over the planet's radius at which it ends, and up to which it is drawn. */
  LOW = 250e3,
  HIGH = 3e9,
  POINTS = 220;
/** Half its width (m) at a height: a hair over the clouds, wider farther out. */
export const halfWidth = (height: number): number => Math.min(500e3, 40e3 + 0.05 * Math.max(0, height));
/** Its middle line from the clouds outwards, in the axes of bandFrame(): x toward the Sun, y across, in its plane; m. */
export const LINE: readonly (readonly [x: number, y: number])[] = Array.from({length: POINTS}, (_, i) => {
  const height = LOW * (HIGH / LOW) ** (i / (POINTS - 1)),
    r = OBORO.radius + height,
    angle = LEAN + (END - LEAN) * Math.exp((LOW - height) / (SWING * OBORO.radius));
  return [r * Math.cos(angle), r * Math.sin(angle)];
});
/** The axes of the thread at a moment: toward the Sun, back along the planet's way (and a little out of its plane), and across both. */
export function bandFrame(time: number, m = new T.Matrix4()): T.Matrix4 {
  const oboro = bodyState(OBORO, time),
    sun = bodyState(SUN, time),
    x = sun.position.sub(oboro.position).normalize(),
    way = oboro.velocity.sub(sun.velocity),
    back = way.addScaledVector(x, -way.dot(x)).normalize().negate(),
    y = back.clone().multiplyScalar(Math.cos(TILT)).addScaledVector(back.cross(x), Math.sin(TILT));
  return m.makeBasis(x, y, x.clone().cross(y));
}
export interface Place {
  /** From the middle line (m), and half the width there. */
  off: number;
  half: number;
  /** The nearest point of the middle line, from the planet's middle, and the way of the line there; world axes. */
  foot: T.Vector3;
  way: T.Vector3;
}
const inverse = new T.Matrix4(),
  local = new T.Vector3();
/** Where a point stands to the thread; `r`: from the middle of the planet, in the world's axes. */
export function placeInBand(r: T.Vector3, frame: T.Matrix4): Place {
  local.copy(r).applyMatrix4(inverse.copy(frame).transpose());
  let best = Infinity,
    half = 0,
    found = [1, 0, 1, 0];
  for (let i = 0; i + 1 < LINE.length; i++) {
    const [ax, ay] = LINE[i],
      [bx, by] = LINE[i + 1],
      [dx, dy] = [bx - ax, by - ay],
      t = T.MathUtils.clamp(((local.x - ax) * dx + (local.y - ay) * dy) / (dx * dx + dy * dy), 0, 1),
      [px, py] = [ax + t * dx, ay + t * dy],
      off = Math.hypot(local.x - px, local.y - py, local.z),
      width = halfWidth(Math.hypot(px, py) - OBORO.radius);
    // (By how far it is from the edge: it is not equally wide.)
    if (off - width < best - half) {
      [best, half] = [off, width];
      found = [px, py, dx, dy];
    }
  }
  const [px, py, dx, dy] = found;
  return {
    off: best,
    half,
    foot: new T.Vector3(px, py, 0).applyMatrix4(frame),
    way: new T.Vector3(dx, dy, 0).normalize().applyMatrix4(frame)
  };
}
export interface Pass {
  /** How deep it has been in the thread: 0 not at all, 1 through its middle. */
  deep: number;
  /** The nearest it came to the middle line, in half widths there; and what it is now. */
  near: number;
  now: number;
}
/**
 * The way of a craft past the thread during the last `seconds` of a free fall about the planet. `r`, `v`: against the
 * planet's middle at `time`. It follows the path back in steps that cannot jump over the thread, however fast time runs.
 */
export function passOf(r: T.Vector3, v: T.Vector3, time: number, seconds: number): Pass {
  const frame = new T.Matrix4(),
    // Nothing on this path is faster than this.
    fastest = Math.sqrt(v.lengthSq() + 2 * OBORO.mu * Math.max(0, 1 / OBORO.radius - 1 / r.length())) + 1;
  let near = Infinity,
    now = Infinity;
  for (let back = 0, i = 0; back <= seconds && i < 4000; i++) {
    const at = back ? keplerDrift(r, v, OBORO.mu, -back).position : r;
    if (at.length() > OBORO.sphereOfInfluence) break;
    const {off, half} = placeInBand(at, bandFrame(time - back, frame));
    near = Math.min(near, off / half);
    if (!back) now = near;
    back += Math.max((off - half) / fastest, half / (8 * fastest), 0.5);
  }
  return {deep: Math.max(0, 1 - near), near, now};
}
