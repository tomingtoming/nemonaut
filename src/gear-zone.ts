// Where the undercarriage of an aircraft may stand: far enough behind the centre of mass that it does not sit down on
// its tail, near enough that the tail can lift the nose on the runway, and wide enough that it does not fall over; and
// the nose wheel ahead, with a share of the weight that lets it steer. Found by standing the craft on trial wheels
// (craft-figures.ts). Pure; gear-strip.ts draws it, workshop-place.ts draws the hand to it.
import * as T from 'three';
import {boundsOf, orientedBounds} from './assembly-interference.js';
import {bodyDrag, createBodyAerodynamics} from './body-drag.js';
import {spec} from './catalog.js';
import type {Shaped} from './shape.js';
import {liftOffOf, stanceOf, weightOf, type FigurePart, type Weight} from './craft-figures.js';
import type {FlightPart} from './core.js';
import {holdsUp, underside} from './craft-stand.js';

export type GearRole = 'main' | 'nose';
export interface GearZone {
  role: GearRole;
  /** Along the craft (Z, m): from the rear end of the strip to its front end, and the best place. */
  rear: number;
  front: number;
  best: number;
  /** Least distance from the middle for a pair (m); 0 for a nose wheel. */
  aside: number;
  /** Height of the ground under it. */
  ground: number;
  /** Height at which such a leg is fixed. */
  top: number;
}
const RAD = Math.PI / 180,
  /** Least lean onto the tail and to a side that is safe (with something in hand over craft-will.ts), and the best. */
  BACK = 5 * RAD,
  SIDE = 19 * RAD,
  GOOD = 8.5 * RAD,
  /** Take-off speed (m/s) that is still no worry (craft-will.ts). */
  LATE = 105,
  /** Least air (m) between the ground and the craft. */
  CLEAR = 0.25,
  SAMPLES = 18,
  /** Shares of the weight on the nose wheel. */
  LEAST = 0.06,
  MOST = 0.2;
const isGear = (p: Shaped) => !!spec(p).wheel && !spec(p).arm;
/** What the carried wheel is for; null for a part or a craft that has no use for the strip. */
export function gearRole(held: Shaped, parts: readonly FlightPart[]): GearRole | null {
  if (!isGear(held) || !parts.some(p => spec(p).wing && !spec(p).controlAxis)) return null;
  if (/^gearNose/.test(held.type)) return 'nose';
  if (/^gear/.test(held.type)) return 'main';
  const {com} = weightOf(parts);
  return parts.some(p => isGear(p) && p.p[2] < com.z) ? 'nose' : 'main';
}
/** How far below the point it is fixed at a leg reaches the ground. */
const reachOf = (p: Shaped) => {
  const d = spec(p);
  return (d.surfaceMount?.[1] ?? 0) + Math.min(d.size[1], d.size[2]) / 2;
};
const wheelAt = (type: Shaped, id: string, x: number, z: number, ground: number): FigurePart => ({
  id,
  type: type.type,
  shape: undefined,
  p: [x, ground + spec(type).size[1] / 2, z],
  r: [0, 0, 0],
  parent: null,
  stage: 0
});
/** The ground of the wheels a craft has already; null without any. */
export function groundOf(parts: readonly FlightPart[]): number | null {
  const wheels = parts.filter(isGear);
  return wheels.length
    ? Math.min(...wheels.map(p => p.p[1] - Math.min(spec(p).size[1], spec(p).size[2]) / 2))
    : null;
}
/** Height of the wing over a place beside the body; null: none there. */
function wingOver(parts: readonly FlightPart[], x: number, z: number): number | null {
  for (const p of parts) {
    if (p.shape?.kind !== 'wing') continue;
    const {aabb} = orientedBounds(p, boundsOf(p));
    if (
      x > aabb.min.x &&
      x < aabb.max.x &&
      z > aabb.min.z &&
      z < aabb.max.z &&
      aabb.max.y - aabb.min.y < aabb.max.x - aabb.min.x
    )
      return (aabb.min.y + aabb.max.y) / 2;
  }
  return null;
}
/** The strip for a wheel in the hand; `parts`: the craft without it. */
export function gearZone(held: Shaped, parts: readonly FlightPart[]): GearZone | null {
  const zone = place(held, parts);
  return zone && {...zone, top: zone.ground + reachOf(held)};
}
function place(held: Shaped, parts: readonly FlightPart[]): Omit<GearZone, 'top'> | null {
  const role = gearRole(held, parts);
  if (!role) return null;
  const bare = parts.filter(p => !isGear(p)),
    {com} = weightOf(parts),
    ends = bare.flatMap(p => {
      const half = Math.max(...spec(p).size) / 2;
      return spec(p).wing ? [] : [p.p[2] - half, p.p[2] + half];
    }),
    [tail, nose] = [Math.min(...ends), Math.max(...ends)],
    bodies = bare.filter(holdsUp),
    belly = (z: number) => underside(bodies, com.x, z) ?? com.y - 0.5,
    mains = parts.filter(p => isGear(p) && p.p[2] < com.z),
    front = parts.filter(p => isGear(p) && p.p[2] >= com.z).sort((a, b) => b.p[2] - a.p[2])[0];
  if (role === 'nose') {
    if (!mains.length) {
      const best = com.z + 0.72 * (nose - com.z);
      return {
        role,
        rear: com.z + 0.4 * (nose - com.z),
        front: nose - 0.3,
        best,
        aside: 0,
        ground: belly(best) - reachOf(held)
      };
    }
    const main = mains.reduce((sum, p) => sum + p.p[2], 0) / mains.length,
      arm = com.z - main,
      at = (share: number) =>
        T.MathUtils.clamp(main + arm / share, com.z + 0.25 * (nose - com.z), nose - 0.25),
      ground = groundOf(mains) ?? 0;
    return {role, rear: at(MOST), front: at(LEAST), best: at(0.11), aside: 0, ground};
  }
  let ground = front ? (groundOf([front]) ?? 0) : belly(com.z - 0.1 * (com.z - tail)) - reachOf(held),
    ahead = front ?? wheelAt(held, '·nose', com.x, com.z + 0.72 * (nose - com.z), ground),
    others = parts.filter(p => !(isGear(p) && p.p[2] < com.z)),
    body = createBodyAerodynamics(bare, true);
  try {
    const stand = (z: number, x: number) => {
        const craft = [
            ...others,
            ...(front ? [] : [ahead]),
            wheelAt(held, '·left', com.x + x, z, ground),
            wheelAt(held, '·right', com.x - x, z, ground)
          ],
          weight: Weight = weightOf(craft);
        return {craft, weight, stance: stanceOf(craft, weight)};
      },
      wide = Math.max(1, 0.25 * (nose - tail)),
      samples = Array.from({length: SAMPLES}, (_, i) => {
        const z = com.z - ((i + 0.5) / SAMPLES) * Math.min(com.z - tail, 0.34 * (nose - tail)),
          {craft, weight, stance} = stand(z, wide),
          off = liftOffOf(craft, weight, (flow, density, sound) =>
            bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com)
          );
        return {z, back: stance?.back ?? 0, speed: off === 'none' ? Infinity : (off?.speed ?? 0)};
      }),
      standing = samples.filter(s => s.back >= BACK),
      quickest = Math.min(...standing.map(s => s.speed)),
      // Where the nose still comes up: hardly later than at the best place. Without an engine nothing is known of it.
      good = standing.filter(s =>
        quickest === Infinity ? s.back < 25 * RAD : s.speed <= Math.max(1.2 * quickest, LATE)
      );
    // One strip: from the foremost place back as far as it holds together.
    const strip: typeof good = [];
    for (const s of good) {
      const last = strip.at(-1);
      if (last && samples.indexOf(s) !== samples.indexOf(last) + 1) break;
      strip.push(s);
    }
    const [first] = strip,
      last = strip.at(-1);
    if (!first || !last) return null;
    // The lowest take-off speed of those that stand well.
    const well = strip.filter(s => s.back >= GOOD),
      best =
        well.reduce<(typeof strip)[number] | null>((a, b) => (a && a.speed <= b.speed ? a : b), null) ?? last,
      step = samples.length > 1 ? Math.abs(samples[1].z - samples[0].z) / 2 : 0;
    const wideEnough = () => {
      let x = 0.2;
      while (x < 6 && (stand(best.z, x).stance?.side ?? 0) < SIDE) x += 0.1;
      return x;
    };
    let aside = wideEnough();
    // Wider than the body is there, the pair stands under the wing, on a ground that much higher.
    const under =
      !front && underside(bodies, com.x + aside, best.z) === null ? wingOver(bare, aside, best.z) : null;
    if (under !== null) {
      ground = under - reachOf(held);
      aside = wideEnough();
    }
    // The farther back the pair, the wider it would have to stand: the strip ends where this width no longer does.
    const steady = strip.filter(s => s.z >= best.z || (stand(s.z, aside).stance?.side ?? 0) > SIDE - 2 * RAD),
      rear = steady.at(-1) ?? best;
    return {role, rear: rear.z - (rear === last ? step : 0), front: first.z, best: best.z, aside, ground};
  } finally {
    body.dispose();
  }
}
/** How far (rad) the nose can come up on the runway before something behind the rear wheels scrapes. */
export function tailRoom(parts: readonly FlightPart[]): number {
  const ground = groundOf(parts),
    rear = Math.min(...parts.filter(isGear).map(p => p.p[2]));
  if (ground === null) return 0;
  let room = Math.PI / 2;
  for (const p of parts) {
    if (isGear(p) || p.shape?.kind === 'cut') continue;
    const {min} = orientedBounds(p, boundsOf(p)).aabb,
      back = rear - min.z;
    if (back > 0.2) room = Math.min(room, Math.atan2(min.y - ground, back));
  }
  return room;
}
/** Whether a wheel whose foot is this high leaves the craft almost on its belly: longer legs are needed. */
export function tooShort(parts: readonly FlightPart[], foot: number): boolean {
  return parts.some(
    p => !isGear(p) && p.shape?.kind !== 'cut' && orientedBounds(p, boundsOf(p)).aabb.min.y - foot < CLEAR
  );
}
