// What a rocket that is shot can do, judged by flying it (shot-trial.ts): the lean it comes through and how far that carries
// it, at full thrust and with less, what stops it from being laid lower; and what a change of the craft would give, judged
// the same way. The point on a curve (shot.ts) only says where to begin. Seconds of work: a worker does it. Pure.
import {carriesLight} from './kompeito.js';
import type {FlightPart} from './core.js';
import {climbStability, DESIGN_LIMIT} from './aero-stability.js';
import {longer, others, pointed, withStage, stouterFins, stronger} from './farther.js';
import {bestShot, shoot, shotOf, survives, type Shot} from './shot.js';
import {fly, type Trial} from './shot-trial.js';

export interface Way {
  /** Degrees from straight up, and the share of the thrust. */
  lean: number;
  throttle: number;
  /** Over the ground (m), as it is told: one who does what is asked reaches it. Infinity: it does not come down. */
  range: number;
  /** What it gives when all is hit just so (m). */
  most?: number;
  /** The engine is shut on the way, about this high (m): all its fuel would carry it so high that it falls nearer, or round the planet. */
  stop?: number;
  /** It goes straight up through the thick air and is laid over from about this height (m) on. */
  late?: number;
  /** The flattest lean (degrees) at which it still climbs all the way; left out: as flat as was tried. */
  flattest?: number;
}
export interface Verdict {
  /** The best at full thrust, and what becomes of it when it is laid lower; null: nothing does. */
  full: Way | null;
  limit: {how: 'breaks' | 'tumbles'; lean: number; speed: number} | null;
  /** The best of all, with less thrust where that carries it farther. */
  best: Way | null;
  /** How many stages burn one after the other. */
  stages?: number;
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
/**
 * What is told of a way: what it gives at five degrees less, for by hand it ends some degrees above the aim and the engine is
 * shut a moment late. `before`: the shot at five degrees less; null: not flown, or lost.
 */
function toldOf(way: Way, before: Trial | null): Way {
  const less = before && !before.lost ? wayOf(way.lean, way.throttle, before) : null;
  if (!less || less.range === Infinity) return {...way, range: way.range * SHORT, most: way.range};
  return {
    ...way,
    range: Math.min(way.range, less.range),
    most: way.range,
    // (Where all its fuel is too much five degrees beside it, the moment to shut the engine is looked out for as well.)
    ...(way.stop === undefined && less.stop !== undefined && {stop: less.stop})
  };
}
const LEANS = [15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75],
  /** What is tried besides full thrust. */
  LESS = [0.6, 0.45],
  /** So much farther has the next to be, to be worth it. */
  MORE = 1.04,
  /** The same of a change of the craft; one that gives less is named where there is no other. */
  MUCH = 1.08,
  /** The share of a figure that is told where the shot at five degrees less is not known. */
  SHORT = 0.9,
  /** The same of the first figure of all. */
  FIRST = 0.8,
  /** So much of it has to be left where it is laid over five degrees farther. */
  EDGE = 0.7;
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
        first({...way, range: way.range * (t.stop ? 0.8 : Math.min(1, up / here)) * FIRST});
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
  // (Not at the edge of where it falls short: a hand that lays it five degrees too low would lose most of it.)
  while (i > 1 && i + 1 < LEANS.length && far(yield* go(i + 1)) < far(yield* go(i)) * EDGE) i--;
  return {way: toldOf(wayOf(LEANS[i], throttle, yield* go(i)), i > 0 ? yield* go(i - 1) : null), limit};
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
const HIGH_LEANS = [80, 84, 88, 92],
  /** What the nose runs on after the stick is let go (degrees), before that is known of the craft: with two stages, with more. */
  RUNS_ON = [5, 8.5],
  /** Less climb (m/s) than this, and a hand a little too flat lets it sink back into the air with its engine burning. */
  CLIMBS = 40,
  /** So far (degrees) beside the lean that was meant, it is another one. */
  ASTRAY = 2,
  EDGE_LATE = 0.5;
function* lately(
  parts: readonly FlightPart[],
  stages: number,
  first: (way: Way) => void
): Generator<void, Way | null> {
  const flown: {lean: number; t: Trial}[] = [];
  let on = RUNS_ON[stages > 2 ? 1 : 0];
  /** Flies one of them; whether a flatter one is worth a look. */
  function* look(lean: number): Generator<void, boolean> {
    // (Told is the lean at which it is held: the stick is let go a little before.)
    let t = yield* fly(parts, {lean: lean - on, late: true});
    if (t.held !== undefined) {
      const off = t.held - lean;
      on += off;
      // (The first tells how far it runs on: it is flown again where that was not known.)
      if (!flown.length && Math.abs(off) > ASTRAY) t = yield* fly(parts, {lean: lean - on, late: true});
    }
    if (t.lost) return false;
    flown.push({lean, t});
    flown.sort((a, b) => a.lean - b.lean);
    const way = wayOf(lean, 1, t);
    if (way.range === Infinity) return false;
    if (flown.length === 1) first({...way, range: way.range * FIRST});
    // (Past the flat it only sinks back into the air.)
    const before = flown[flown.findIndex(f => f.lean === lean) - 1];
    return !before || way.range >= wayOf(0, 1, before.t).range * EDGE_LATE;
  }
  // From the second on as flat as it gives more; the first of them only where the choice falls beside it: each is a flight.
  const [upright, ...flatter] = HIGH_LEANS;
  for (const lean of flatter) if (!(yield* look(lean))) break;
  let told = choose(flown);
  if (!told || told.lean <= flatter[0]) {
    yield* look(upright);
    told = choose(flown);
  }
  return told;
}
/** The best of the leans that were flown, and what is told of it. */
function choose(flown: readonly {lean: number; t: Trial}[]): Way | null {
  // (Where it sinks on the way it is not sent, however far that went.)
  const sinks = flown.findIndex(({t}) => (t.climb ?? Infinity) < CLIMBS),
    flattest = sinks > 0 ? flown[sinks - 1].lean : undefined,
    given = flown.map(({lean, t}) => wayOf(lean, 1, t)).filter(w => w.range < Infinity);
  let best = -1;
  for (const [i, w] of given.entries())
    if (
      (best < 0 || w.range > given[best].range) &&
      w.lean <= (flattest ?? Infinity) &&
      // (Nor at the edge of that: a hand may lay it a few degrees too far.)
      (i === given.length - 1
        ? w.lean === HIGH_LEANS[HIGH_LEANS.length - 2] && flown[flown.length - 1].lean > w.lean
        : given[i + 1].range > w.range * EDGE_LATE)
    )
      best = i;
  if (best < 0) best = given.length > 1 ? given.length - 2 : given.length - 1;
  if (best < 0) return null;
  return {
    ...toldOf(given[best], best > 0 ? flown[best - 1].t : null),
    ...(flattest !== undefined && {flattest})
  };
}
/** Whether it bears to be laid over by hand on its way up, neither broken nor turned over. */
const LAID = 45;
export function* bears(parts: readonly FlightPart[]): Generator<void, boolean> {
  return !(yield* fly(parts, {lean: LAID})).lost;
}
/** What it can do as it stands; yields what is known so far. */
export function* judge(parts: readonly FlightPart[]): Generator<Verdict | null, Verdict | null> {
  // (One that pushes with light goes where it likes: there is nothing to tell of it.)
  if (carriesLight(parts)) return null;
  const shot = shotOf(parts);
  if (!shot) return null;
  let sure = surely(shot);
  if (shot.stages.length > 1) {
    const high = lately(
      parts,
      shot.stages.length,
      way => (sure = {full: way, limit: null, best: way, rough: true})
    );
    let next = high.next();
    while (!next.done) {
      yield sure;
      next = high.next();
    }
    if (next.value) return {full: next.value, limit: null, best: next.value, stages: shot.stages.length};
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
  /** Little, but more: told where nothing gives much. */
  let slight: Better | null = null;
  if (!(now < Infinity) || carriesLight(parts)) return found;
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
      if (!best || !(best.range < Infinity)) continue;
      const better: Better = {kind, ...best, parts: made};
      if (!(best.range > now * MUCH)) {
        if (best.range > (slight?.range ?? now * MORE)) slight = better;
        continue;
      }
      found.push(better);
      found.sort((a, b) => b.range - a.range);
      break;
    }
  return found.length || !slight ? found : [slight];
}
