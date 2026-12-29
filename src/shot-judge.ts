// What a rocket that is shot can do, judged by flying it (shot-trial.ts): the lean it comes through and how far that carries
// it, at full thrust and with less, what stops it from being laid lower; and what a change of the craft would give, judged
// the same way. The point on a curve (shot.ts) only says where to begin. Seconds of work: a worker does it. Pure.
import type {FlightPart} from './core.js';
import {climbStability, DESIGN_LIMIT} from './aero-stability.js';
import {longer, others, pointed, withStage, stouterFins, stronger} from './farther.js';
import {bestShot, shoot, shotOf, survives, type Shot} from './shot.js';
import {fly, type Trial} from './shot-trial.js';

export interface Way {
  /** Degrees from straight up, and the share of the thrust. */
  lean: number;
  throttle: number;
  /** Over the ground (m); Infinity: it does not come down. */
  range: number;
  /** The engine is shut on the way, about this high (m): all its fuel would carry it so high that it falls nearer, or round the planet. */
  stop?: number;
  /** It goes straight up through the thick air and is laid over from about this height (m) on. */
  late?: number;
}
export interface Verdict {
  /** The best at full thrust, and what becomes of it when it is laid lower; null: nothing does. */
  full: Way | null;
  limit: {how: 'breaks' | 'tumbles'; lean: number; speed: number} | null;
  /** The best of all, with less thrust where that carries it farther. */
  best: Way | null;
  /** More is to come: it surely goes as far as this, and maybe much farther. */
  rough?: true;
}
export interface Better extends Way {
  /** 'both': a stronger engine, and the longer tank that it lifts. 'nose': a pointed nose, the fins it asks for and a longer tank. */
  kind: 'tank' | 'engine' | 'fins' | 'both' | 'nose' | 'stage';
  parts: FlightPart[];
}
/** What came of a flight: burnt out, or with the engine shut in time where that carries it farther. */
const wayOf = (lean: number, throttle: number, {range, stop, laid}: Trial): Way => ({
  ...(stop ? {lean, throttle, range: stop.range, stop: stop.height} : {lean, throttle, range}),
  ...(laid !== undefined && {late: laid})
});
const LEANS = [15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75],
  /** What is tried besides full thrust. */
  LESS = [0.6, 0.45],
  /** So much farther has the next to be, to be worth it. */
  MORE = 1.04,
  /** The share of a figure that has to be left five degrees beside it. */
  NARROW = 0.8;
/** Flown at a share of the thrust: the best lean at which it still comes through five degrees lower, where a hand may lay it. */
function* at(
  parts: readonly FlightPart[],
  shot: Shot,
  throttle: number,
  from: number | null,
  /** Told, once the first shot has come through, what five degrees nearer to straight up gives: that it bears for certain. */
  first: (way: Way) => void = () => {}
): Generator<void, {way: Way | null; limit: Verdict['limit']}> {
  const flown = new Map<number, Trial>();
  function* go(i: number): Generator<void, Trial> {
    let t = flown.get(i);
    if (!t) {
      flown.set(i, (t = yield* fly(parts, {lean: LEANS[i], throttle})));
      if (i > 0 && !t.lost && ![...flown.values()].some(o => o !== t && !o.lost)) {
        const [up, here] = [LEANS[i - 1], LEANS[i]].map(lean => shoot(shot, {lean, throttle}).range),
          way = wayOf(LEANS[i - 1], throttle, t);
        // (With the engine shut in time five degrees make some 15 %.)
        first({...way, range: way.range * (t.stop ? 0.8 : Math.min(1, up / here)) * NARROW});
      }
    }
    return t;
  }
  const start = from ?? bestShot(shot, {throttle}, h => survives(h))?.lean ?? 40,
    far = (t: Trial) => (t.lost ? 0 : wayOf(0, 1, t).range);
  let i = Math.max(
      2,
      LEANS.findIndex(l => l >= Math.min(55, Math.max(35, start)))
    ),
    limit: Verdict['limit'] = null;
  const stop = (k: number, t: Trial) => {
    if (t.lost) limit = {how: t.lost, lean: LEANS[k], speed: t.speed};
  };
  // (One in the middle first: what it gives is told while the rest is flown.)
  if ((yield* go(i)).lost) i = Math.max(1, i - 3);
  // Down to where it comes through, with one to spare.
  for (; i >= 0; i--) {
    const next = yield* go(Math.min(i + 1, LEANS.length - 1));
    if (next.lost) {
      stop(i + 1, next);
      continue;
    }
    if (!(yield* go(i)).lost) break;
  }
  if (i < 0) return {way: null, limit};
  let now = far(yield* go(i));
  // Lower, as long as that carries it farther and it bears the next as well.
  for (; i + 2 < LEANS.length && now < Infinity; i++) {
    const lower = far(yield* go(i + 1));
    if (!(lower > now * MORE)) break;
    const spare = yield* go(i + 2);
    if (spare.lost) {
      stop(i + 2, spare);
      break;
    }
    now = lower;
  }
  // Or higher, where it began too low.
  for (; i > 0 && !limit; i--) {
    const higher = far(yield* go(i - 1));
    if (!(higher > now * MORE)) break;
    now = higher;
  }
  const way = wayOf(LEANS[i], throttle, yield* go(i)),
    // Where five degrees less, burnt out, fall far short, nobody hits it by hand: told as with the engine shut in time there.
    up = i > 0 ? yield* go(i - 1) : null;
  if (
    up &&
    !up.lost &&
    up.stop &&
    way.stop === undefined &&
    !(up.range > way.range * NARROW && up.range < Infinity)
  )
    return {way: {...way, range: Math.min(way.range, up.stop.range), stop: up.stop.height}, limit};
  return {way, limit};
}
/**
 * What a small lean gives for certain, before anything is flown: by the reckoning, less what that does not know. Null where
 * it goes so high, or is so near to what it bears, that the reckoning is no word to give.
 */
const SMALL = 20,
  HIGH = 500000;
function surely(shot: Shot): Verdict | null {
  const [hit, more] = [SMALL, SMALL + 10].map(lean => shoot(shot, {lean}));
  if (hit.tumbled || more.tumbled || more.load > 0.3 || hit.top > HIGH || !(hit.range > 10000)) return null;
  const way: Way = {lean: SMALL, throttle: 1, range: hit.range * 0.8};
  return {full: way, limit: null, best: way, rough: true};
}
/**
 * Straight up through the thick air, and laid over above it: the way of a rocket with more than one stage, which the air
 * down there would turn over or break, and which has the fuel for it.
 */
const HIGH_LEANS = [75, 80];
function* lately(parts: readonly FlightPart[], first: (way: Way) => void): Generator<void, Way | null> {
  let best: Way | null = null;
  for (const lean of HIGH_LEANS) {
    const t = yield* fly(parts, {lean, late: true});
    if (t.lost) break;
    const way = wayOf(lean, 1, t);
    if (way.range === Infinity || way.range < (best?.range ?? 0)) break;
    // (By hand it ends some degrees above the aim: half way to what that gives is what is told.)
    best = best ? {...way, range: (way.range + best.range) / 2} : way;
    first({...way, range: best.range * 0.9});
  }
  return best;
}
/** Whether it bears to be laid over by hand on its way up, neither broken nor turned over. */
const LAID = 45;
export function* bears(parts: readonly FlightPart[]): Generator<void, boolean> {
  return !(yield* fly(parts, {lean: LAID})).lost;
}
/** What it can do as it stands; yields what is known so far. */
export function* judge(parts: readonly FlightPart[]): Generator<Verdict | null, Verdict | null> {
  const shot = shotOf(parts);
  if (!shot) return null;
  let sure = surely(shot);
  if (shot.stages.length > 1) {
    const high = lately(parts, way => (sure = {full: way, limit: null, best: way, rough: true}));
    let next = high.next();
    while (!next.done) {
      yield sure;
      next = high.next();
    }
    if (next.value) return {full: next.value, limit: null, best: next.value};
    sure = surely(shot);
  }
  const work = at(parts, shot, 1, null, way => {
    if (way.range < Infinity) sure = {full: way, limit: null, best: way, rough: true};
  });
  let step = work.next();
  while (!step.done) {
    yield sure;
    step = work.next();
  }
  const {way: full, limit} = step.value,
    verdict: Verdict = {full, limit, best: full};
  if (!limit || full?.range === Infinity) return verdict;
  // It would go farther than it bears: with less thrust it is slower where the air is thick.
  for (const throttle of LESS) {
    if (shot.stages[0].sea * throttle < shot.stages[0].mass * 9.81 * 1.15) break;
    const less = at(parts, shot, throttle, (full?.lean ?? 40) + 5);
    let next = less.next();
    while (!next.done) {
      yield {...verdict, rough: true};
      next = less.next();
    }
    const {way} = next.value;
    if (way && way.range < Infinity && way.range > (verdict.best?.range ?? 0) * 1.1) verdict.best = way;
  }
  return verdict;
}
/** What would carry it farther than it goes now (m), most first; yields what is known so far. */
export function* improve(
  parts: readonly FlightPart[],
  now: number,
  limited: boolean
): Generator<Better[], Better[]> {
  const found: Better[] = [];
  if (!(now < Infinity)) return found;
  const reach = (p: FlightPart[]) => {
      const s = shotOf(p);
      return s ? (bestShot(s, {}, () => true)?.range ?? 0) : 0;
    },
    /** What the point on a curve says of it as it is: it only tells which change is worth a flight. */
    own = reach([...parts]),
    /** The two of a kind that promise most. */
    promising = (tried: Iterable<FlightPart[]>) =>
      [...tried]
        .map(p => ({p, r: reach(p)}))
        // (One that would not come down at full burn has its engine shut in time: the smallest change of those first.)
        .filter(({r}) => r > own * 1.02 || r === Infinity)
        .sort((a, b) => (a.r === b.r ? 0 : b.r - a.r))
        .slice(0, 2)
        .map(({p}) => p);
  // (One stage more is the last thing to try: it is the greatest change of all.)
  function* nothingElse(): Generator<FlightPart[]> {
    const made = found.length ? null : withStage(parts);
    if (made) yield made;
  }
  const candidates: [Better['kind'], Iterable<FlightPart[]>][] = [
    ['fins', limited ? stouterFins(parts) : []],
    ['tank', promising(longer(parts, [1.15, 1.25, 1.5, 1.75], 1.05))],
    ['engine', promising(others(parts, (thrust, own) => thrust !== own))],
    ['both', promising(stronger(parts).flatMap(p => longer(p, [1.5, 2, 2.5], 1.2)))],
    ['nose', pointed(parts)]
  ];
  candidates.push(['stage', nothingElse()]);
  for (const [kind, tried] of candidates)
    for (const made of tried) {
      // (Done, the hall is not to say of it that it turns over.)
      if ((climbStability(made)?.worst.share ?? 0) > DESIGN_LIMIT) continue;
      const work = judge(made);
      let step = work.next();
      while (!step.done) {
        yield [...found];
        step = work.next();
      }
      const best = step.value?.best;
      if (!best || !(best.range < Infinity) || !(best.range > now * 1.08)) continue;
      found.push({kind, ...best, parts: made});
      found.sort((a, b) => b.range - a.range);
      break;
    }
  return found;
}
