import {keplerDrift} from './coast-orbit.js';
import {circlingBodies, orbitShape} from './bodies.js';
import {bodyState, bodyOrbitState} from './celestial.js';
type OrbitState = import('./celestial.js').OrbitState;
export interface ClosestApproach {
  epoch: number;
  computedAt: number;
  horizon: number;
  time: number;
  distance: number;
  speed: number;
  own: import('three').Vector3;
  target: import('three').Vector3;
}
/** The next approach as the map follows it, or why the search has no approach to show. */
export interface NextApproach {
  /**
   * pass: they come closest at `approach` and part again; parting / closing: over the whole search they only
   * part (the start is nearest) or only close in (the end is); steady: the distance hardly changes.
   */
  kind: 'pass' | 'parting' | 'closing' | 'steady';
  approach: ClosestApproach;
}
export interface ManeuverApproach {
  baseline: ClosestApproach;
  planned: ClosestApproach;
  delay: number;
}
/** Below this change of the distance over the search (m) there is no approach to speak of. */
const STEADY = 1;
/** How far ahead both orbits are searched: one turn of the longer one, at most six hours. */
export const approachHorizon = (...orbits: Pick<OrbitState, 'period'>[]): number =>
  Math.min(21600, Math.max(...orbits.map(o => o.period)));
// Snapshot search of simultaneous positions. No burns, drag, or SOI transitions.
export function closestApproach(
  a: OrbitState,
  b: OrbitState | null | undefined,
  searchHorizon: number | null = null
): ClosestApproach {
  return search(a, b, searchHorizon).nearest;
}
/** Turns searched when the first one has no pass: craft on nearly the same orbit close in slowly. */
const TURNS = 3;
/** The nearest pass ahead: a distance that is only small now, at the start of the search, is no pass. */
export function nextApproach(a: OrbitState, b: OrbitState | null | undefined): NextApproach {
  let {nearest, pass, spread} = search(a, b, null);
  if (!pass && b) ({nearest, pass, spread} = search(a, b, Math.min(21600, nearest.horizon * TURNS)));
  if (spread < STEADY) return {kind: 'steady', approach: nearest};
  if (pass) return {kind: 'pass', approach: pass};
  return {kind: nearest.time > 0 ? 'closing' : 'parting', approach: nearest};
}
/** How far from its centre an orbit about a body stays its own: to the edge, or to the spheres of what goes round it. */
export const openTo = (body: OrbitState['body']): number =>
  Math.min(
    body.sphereOfInfluence ?? Infinity,
    ...circlingBodies(body).map(moon => orbitShape(moon).nearest - moon.sphereOfInfluence)
  );
function search(
  a: OrbitState,
  b: OrbitState | null | undefined,
  searchHorizon: number | null
): {nearest: ClosestApproach; pass: ClosestApproach | null; spread: number} {
  if (!b || a.bodyId !== b.bodyId || Math.abs(a.universalTime - b.universalTime) > 1e-4)
    throw Error('同じ天体・時刻の軌道を選んでください');
  for (const o of [a, b]) {
    if (!Number.isFinite(o.period) || o.periapsis <= o.body.atmosphereTop || o.normal.lengthSq() < 0.5)
      throw Error('大気・地表を横切らない周回軌道が必要です');
    const max = o.body.radius + o.apoapsis;
    if (max >= openTo(o.body)) throw Error('重力圏の移行を含む接近予測は未対応です');
  }
  const horizon = searchHorizon ?? approachHorizon(a, b);
  if (!Number.isFinite(horizon) || horizon <= 0 || horizon > 21600) throw Error('探索期間は6時間以内です');
  const steps = 512,
    dt = horizon / steps;
  const at = (t: number) => {
    const x = keplerDrift(a.r, a.relativeVelocity, a.body.mu, t),
      y = keplerDrift(b.r, b.relativeVelocity, b.body.mu, t);
    return {t, x, y, d: x.position.distanceToSquared(y.position)};
  };
  const earlierMinimum = (x: ReturnType<typeof at>, y: ReturnType<typeof at>) => {
    const difference = Math.sqrt(y.d) - Math.sqrt(x.d);
    return difference < -0.001 || (Math.abs(difference) <= 0.001 && y.t < x.t) ? y : x;
  };
  const samples = Array.from({length: steps + 1}, (_, i) => at(i * dt));
  let best = samples.reduce(earlierMinimum),
    pass: ReturnType<typeof at> | null = null;
  const refine = (lo: number, hi: number) => {
    for (let j = 0; j < 48; j++) {
      const l = lo + (hi - lo) / 3,
        r = hi - (hi - lo) / 3;
      if (at(l).d < at(r).d) hi = r;
      else lo = l;
    }
    return at((lo + hi) / 2);
  };
  for (let i = 1; i < steps; i++) {
    if (samples[i].d > samples[i - 1].d || samples[i].d > samples[i + 1].d) continue;
    const candidate = refine((i - 1) * dt, (i + 1) * dt);
    best = earlierMinimum(best, candidate);
    pass = pass ? earlierMinimum(pass, candidate) : candidate;
  }
  // The last seconds before a pass: nearer now than at the next sample, and still closing in.
  const soon = refine(0, dt);
  if (soon.t > 0.01 && soon.d < samples[0].d - 1e-6 && soon.d < samples[1].d)
    pass = pass ? earlierMinimum(pass, soon) : soon;
  const found = ({t, x, y, d}: ReturnType<typeof at>): ClosestApproach => {
    const epoch = a.universalTime + t,
      origin = bodyState(a.body, epoch).position;
    return {
      epoch,
      computedAt: a.universalTime,
      horizon,
      time: t,
      distance: Math.sqrt(d),
      speed: x.velocity.distanceTo(y.velocity),
      own: x.position.clone().add(origin),
      target: y.position.clone().add(origin)
    };
  };
  const distances = samples.map(s => Math.sqrt(s.d));
  return {
    nearest: found(best),
    pass: pass && found(pass),
    spread: Math.max(...distances) - Math.min(...distances)
  };
}

/** The two orbits at the burn, and the baseline without it; throws with the reason when they cannot be compared. */
function atBurn(
  preview:
    import('./maneuver.js').ManeuverPreview | import('./maneuver.js').NodeOrbitPreview | null | undefined,
  target: OrbitState | null | undefined
): {baseline: OrbitState; planned: OrbitState; targetAtBurn: OrbitState; delay: number} {
  if (!preview?.burnVel || !preview.original || !target) throw Error('目標と編集中のマニューバが必要です');
  const original = preview.original,
    epoch = preview.orbit.universalTime,
    delay = epoch - original.universalTime;
  if (
    !Number.isFinite(delay) ||
    delay < 0 ||
    delay > 21600 ||
    original.bodyId !== target.bodyId ||
    Math.abs(original.universalTime - target.universalTime) > 1e-4
  )
    throw Error('同じ天体で6時間以内の将来噴射を選んでください');
  // Validate the pre-burn coast as well as both post-burn alternatives.
  for (const o of [original, target]) {
    if (!o.stable || o.body.radius + o.apoapsis >= openTo(o.body))
      throw Error('大気・重力圏の移行を含むマニューバは比較できません');
  }
  const future = bodyState(target.body, epoch),
    coast = keplerDrift(target.r, target.relativeVelocity, target.body.mu, delay);
  const targetAtBurn = bodyOrbitState(
    coast.position.add(future.position),
    coast.velocity.add(future.velocity),
    epoch,
    target.body
  );
  const baseline = bodyOrbitState(preview.burnPos, preview.burnVel, epoch, original.body);
  return {baseline, planned: preview.orbit, targetAtBurn, delay};
}
// Compare both alternatives over the SAME interval, starting at the burn.
export function maneuverApproach(
  preview:
    import('./maneuver.js').ManeuverPreview | import('./maneuver.js').NodeOrbitPreview | null | undefined,
  target: OrbitState | null | undefined
): ManeuverApproach {
  const {baseline, planned, targetAtBurn, delay} = atBurn(preview, target),
    horizon = approachHorizon(baseline, targetAtBurn, planned);
  return {
    baseline: closestApproach(baseline, targetAtBurn, horizon),
    planned: closestApproach(planned, targetAtBurn, horizon),
    delay
  };
}
/** The next approach on the orbit a burn leads to, from the burn on. */
export function approachAfter(
  preview:
    import('./maneuver.js').ManeuverPreview | import('./maneuver.js').NodeOrbitPreview | null | undefined,
  target: OrbitState | null | undefined
): NextApproach {
  const {planned, targetAtBurn} = atBurn(preview, target);
  return nextApproach(planned, targetAtBurn);
}
