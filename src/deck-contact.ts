// Where a craft on its own wheels or legs meets the turntable: the places of its feet, and the plane through them. A
// nose wheel may stand a few centimetres lower than the main ones, as the craft is drawn; the turntable leans that much,
// a part of a degree, so that every foot stands on it. Pure; workshop-bay.ts draws it.
import {spec, type Part} from './catalog.js';
import {boundsOf, orientedBounds} from './assembly-interference.js';
import {LEG} from './craft-stand.js';

export interface Foot {
  x: number;
  /** Its lowest point. */
  y: number;
  z: number;
  /** Size of what touches the ground, across and along (m). */
  wide: number;
  long: number;
}
export function feetOf(parts: readonly Part[]): Foot[] {
  return parts.flatMap(p => {
    const d = spec(p),
      wheel = !!d.wheel;
    if (!wheel && !LEG.test(p.type)) return [];
    const {min, max} = orientedBounds(p, boundsOf(p)).aabb,
      size = [max.x - min.x, max.z - min.z];
    return [
      {
        x: wheel ? (min.x + max.x) / 2 : p.p[0],
        // A wheel is as low as its radius, however it is turned about its axle.
        y: wheel ? Math.max(min.y, p.p[1] - Math.max(d.size[1], d.size[2]) / 2) : min.y,
        z: wheel ? (min.z + max.z) / 2 : p.p[2],
        wide: size[0],
        long: size[1]
      }
    ];
  });
}
export interface Plane {
  /** Height at z = 0, and what it rises for every metre along the craft (+Z). */
  height: number;
  rise: number;
}
/** Steeper than this (2 degrees) the turntable does not lean: the craft stands on its lowest feet alone. */
const MOST = 0.035;
/** The ground of a craft on its feet; nothing else of it goes under it either. */
export function groundPlane(parts: readonly Part[]): Plane | null {
  const feet = feetOf(parts);
  if (feet.length < 3) return null;
  // The longest line between two feet that has none under it: what a stiff craft comes to rest on.
  let span = 0.5,
    rise = 0;
  for (const a of feet)
    for (const b of feet) {
      const long = b.z - a.z,
        slope = (b.y - a.y) / long;
      if (long <= span || Math.abs(slope) > MOST) continue;
      if (feet.some(f => f.y < a.y + slope * (f.z - a.z) - 1e-4)) continue;
      span = long;
      rise = slope;
    }
  let height = Math.min(...feet.map(f => f.y - rise * f.z));
  // (Nothing of the craft goes through it: a tail that hangs lower holds it down.)
  for (const p of parts) {
    if (spec(p).wheel || LEG.test(p.type)) continue;
    const {min, max} = orientedBounds(p, boundsOf(p)).aabb;
    height = Math.min(height, min.y - rise * (rise > 0 ? max.z : min.z));
  }
  return {height, rise};
}
