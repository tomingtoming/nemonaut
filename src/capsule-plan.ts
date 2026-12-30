// When and how a capsule leaves its orbit for a place on the home planet: the burn that lets its fall
// (capsule-forecast.ts) end at the target, on the pass of the next hours that costs the least. Pure.
import * as T from 'three';
import {forecastEntry, type Capsule, type EntryForecast} from './capsule-forecast.js';
import {PRIMARY} from './celestial.js';
import type {CelestialBody} from './bodies.js';
import {named} from './body-names.js';
import {fall, type Motion} from './lander-guidance.js';
import {overWater, surfaceOrientation} from './surface-frame.js';
/** The lowest point (m) of the orbit into the air: steep enough to come down at once, shallow enough to stay cool. */
export const ENTRY_HEIGHT = 28000;
/** An orbit that reaches this low needs no burn to come down. */
export const ENTRY_SURE = 50000;
/** Seconds of orbit searched for a pass over the target. */
const SEARCH = 12 * 3600,
  PATIENCE = 0.003;
export interface EntryPlan {
  /** Turns the orbit over the target before that (the middle of the burn, its Δv and the angle in degrees). */
  plane?: {time: number; deltaV: T.Vector3; angle: number};
  /** The middle of the burn (universal time) and its Δv; null: the capsule is on its way down already. */
  burn: {time: number; deltaV: T.Vector3} | null;
  /** The target in the planet's fixed frame. */
  unit: T.Vector3;
  forecast: EntryForecast;
}
export interface EntryRefusal {
  refusal: string;
  /** The target is out of reach, but the capsule can come down elsewhere. */
  elsewhere?: boolean;
  /** The ground nearest to the target that needs no turn of the orbit (fixed frame). */
  near?: T.Vector3;
}
const heightsOf = (body: CelestialBody): {entry: number; sure: number} =>
  body.id === PRIMARY.id
    ? {entry: ENTRY_HEIGHT, sure: ENTRY_SURE}
    : {entry: 0.4 * body.atmosphereTop, sure: 0.7 * body.atmosphereTop};
const lowest = (r: T.Vector3, v: T.Vector3, body: CelestialBody): number => {
  const h = r.clone().cross(v).lengthSq(),
    energy = v.lengthSq() / 2 - body.mu / r.length(),
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * h) / body.mu ** 2));
  return h / body.mu / (1 + e) - body.radius;
};
export const lowPoint = (m: Motion, body: CelestialBody = PRIMARY): number => lowest(m.r, m.v, body);
/** The braking (m/s, along the flight) that lowers the orbit's lowest point to `height`. */
export function deorbitSpeed(m: Motion, body: CelestialBody = PRIMARY): number {
  const height = heightsOf(body).entry;
  let low = 0,
    high = 0.9;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (lowest(m.r, m.v.clone().multiplyScalar(1 - mid), body) > height) low = mid;
    else high = mid;
  }
  return high * m.v.length();
}

/** The push across the flight, in the plane of the path, that lowers its lowest point into the air; null: none does. */
function inwardPush(m: Motion, body: CelestialBody): T.Vector3 | null {
  const {entry} = heightsOf(body),
    along = m.v.clone().normalize(),
    inward = m.r.clone().negate();
  inward.addScaledVector(along, -inward.dot(along)).normalize();
  const low = (push: number) => lowest(m.r, m.v.clone().addScaledVector(inward, push), body);
  let least = 0,
    most = m.v.length() / 2;
  // (The first push that is enough: more would lead round the other side.)
  for (let k = 1; k <= 64; k++)
    if (low((most * k) / 64) <= entry) {
      [least, most] = [(most * (k - 1)) / 64, (most * k) / 64];
      break;
    }
  if (low(most) > entry) return null;
  for (let i = 0; i < 40; i++) {
    const mid = (least + most) / 2;
    if (low(mid) > entry) least = mid;
    else most = mid;
  }
  return inward.multiplyScalar(most);
}

/** Metres the forecast ends past the target along the flight, and to its left. */
function offTarget(
  place: T.Vector3,
  unit: T.Vector3,
  time: number,
  normal: T.Vector3,
  body: CelestialBody
): [number, number] {
  const turn = surfaceOrientation(time, body),
    at = place.clone().applyQuaternion(turn),
    to = unit.clone().applyQuaternion(turn),
    n = normal.clone().normalize(),
    ahead = n.clone().cross(to).normalize();
  return [
    Math.atan2(at.dot(ahead), at.dot(to)) * body.radius,
    Math.asin(T.MathUtils.clamp(at.dot(n) - to.dot(n), -1, 1)) * body.radius
  ];
}
/** The Δv that ends the fall at the target, looked for from `guess` in the flight's direction and across it. */
export function aimEntry(
  m: Motion,
  unit: T.Vector3,
  capsule: Capsule,
  guess: T.Vector3 = new T.Vector3()
): {deltaV: T.Vector3; forecast: EntryForecast; off: number} | null {
  const along = m.v.clone().normalize(),
    across = m.r.clone().cross(m.v).normalize(),
    burn = (a: number, b: number) => along.clone().multiplyScalar(a).addScaledVector(across, b),
    at = (a: number, b: number) => {
      const v = m.v.clone().add(burn(a, b)),
        forecast = forecastEntry({...m, v}, capsule);
      return (
        forecast && {
          forecast,
          off: offTarget(forecast.place, unit, forecast.touchdown, across, capsule.body ?? PRIMARY)
        }
      );
    };
  let a = guess.dot(along),
    b = guess.dot(across),
    here = at(a, b),
    best = here && {a, b, here, size: Math.hypot(...here.off)};
  for (let i = 0; i < 12 && here && best; i++) {
    if (Math.hypot(...here.off) < 30) break;
    const d = i ? 0.02 : 0.1,
      da = at(a + d, b),
      db = at(a, b + d * 10);
    if (!da || !db) break;
    const j11 = (da.off[0] - here.off[0]) / d,
      j21 = (da.off[1] - here.off[1]) / d,
      j12 = (db.off[0] - here.off[0]) / (d * 10),
      j22 = (db.off[1] - here.off[1]) / (d * 10),
      det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-6) break;
    const stepA = -(j22 * here.off[0] - j12 * here.off[1]) / det,
      stepB = -(j11 * here.off[1] - j21 * here.off[0]) / det,
      size = Math.hypot(...here.off);
    // Together or not at all: more to the side asks for more against the flight. Shorter while it gets worse.
    let part = Math.min(1, 25 / Math.max(1e-9, Math.abs(stepA)), 60 / Math.max(1e-9, Math.abs(stepB))),
      next: ReturnType<typeof at> = null;
    for (let k = 0; k < 6; k++, part /= 2.5) {
      next = at(a + part * stepA, b + part * stepB);
      if (next && Math.hypot(...next.off) < size) break;
      next = null;
    }
    if (!next) break;
    a += part * stepA;
    b += part * stepB;
    here = next;
    best = {a, b, here, size: Math.hypot(...here.off)};
  }
  return best && {deltaV: burn(best.a, best.b), forecast: best.here.forecast, off: best.size};
}
/** The turn of the orbit at `at` about the vertical that lets it pass over `to` (direction, not turning), rad. */
function planeTurn(at: Motion, to: T.Vector3): number {
  const up = at.r.clone().normalize(),
    normal = at.r.clone().cross(at.v).normalize(),
    wanted = up.clone().cross(to).normalize();
  if (wanted.dot(normal) < 0) wanted.negate();
  return Math.atan2(normal.clone().cross(wanted).dot(up), normal.dot(wanted));
}
const ms = (v: number): string => Math.round(v).toLocaleString('en-US') + ' m/s';
interface EntryOptions {
  /** Seconds a burn of this Δv lasts. */
  lasting?: (deltaV: number) => number;
  /** The orbit is turned already: only the passes until then (s), and no second turn. */
  until?: number;
}
/** `most`: the Δv there is for it. Returns the plan or why there is none. */
export function planEntry(
  m: Motion,
  unit: T.Vector3 | null,
  capsule: Capsule,
  lead: number,
  most: number,
  {lasting = v => v / 10, until}: EntryOptions = {}
): EntryPlan | EntryRefusal {
  const body = capsule.body ?? PRIMARY,
    home = body.id === PRIMARY.id,
    low = lowPoint(m, body),
    energy = m.v.lengthSq() / 2 - body.mu / m.r.length();
  if (energy >= 0 && m.r.dot(m.v) > 0)
    return {
      refusal: home
        ? '母星から離れる軌道です。先に周回軌道か、大気へ戻る軌道に入ってください'
        : named('モナカから離れています。先に周回軌道か、大気に入る道すじに乗ってください', body)
    };
  const falls =
    low < heightsOf(body).sure || (energy >= 0 && low < body.atmosphereTop)
      ? forecastEntry(m, capsule)
      : null;
  if (!falls && low < heightsOf(body).entry) return {refusal: '大気で減速しきれず、着地点を計算できません'};
  // (Through the top of the air and out again: from far off a push of a metre a second leads it lower, below.)
  if (falls) {
    const forecast = falls;
    if (!unit) return {burn: null, unit: forecast.place, forecast};
    if (forecast.place.angleTo(unit) * body.radius < 1500) return {burn: null, unit, forecast};
    // On its way down: a burn can still move the place by some tens of kilometres.
    const at = fall(m, lead, body),
      height = at.r.length() - body.radius,
      aimed = height > body.atmosphereTop + 5000 ? aimEntry(at, unit, capsule) : null;
    if (aimed && aimed.off < 3000 && aimed.deltaV.length() < most)
      return {burn: {time: at.t, deltaV: aimed.deltaV}, unit, forecast: aimed.forecast};
    return {
      refusal:
        '目標には届きません。このまま降りると目標から約 ' +
        Math.round((forecast.place.angleTo(unit) * body.radius) / 1000).toLocaleString('en-US') +
        ' km の所に着きます',
      elsewhere: true,
      near: forecast.place
    };
  }
  if (energy >= 0) {
    // Passing by, still on its way in: a small push toward the planet leads the path into the air.
    const at = fall(m, lead, body),
      push = at.r.dot(at.v) > 0 ? null : inwardPush(at, body),
      forecast =
        push && push.length() < most ? forecastEntry({...at, v: at.v.clone().add(push)}, capsule) : null;
    if (!push || !forecast) return {refusal: '大気へ届かない軌道です。先に周回軌道に入ってください'};
    if (!unit) return {burn: {time: at.t, deltaV: push}, unit: forecast.place, forecast};
    const aimed = aimEntry(at, unit, capsule, push);
    if (aimed && aimed.off < 3000 && aimed.deltaV.length() < most)
      return {burn: {time: at.t, deltaV: aimed.deltaV}, unit, forecast: aimed.forecast};
    return {
      refusal:
        '目標には届きません。この道すじから降りられるのは、目標から約 ' +
        Math.round((forecast.place.angleTo(unit) * body.radius) / 1000).toLocaleString('en-US') +
        ' km の所です',
      elsewhere: true,
      near: forecast.place
    };
  }
  const period = 2 * Math.PI * Math.sqrt((-body.mu / (2 * energy)) ** 3 / body.mu),
    normal = m.r.clone().cross(m.v).normalize(),
    N = 24,
    // How far round and how long a fall is, by the place of its burn on the orbit.
    phase = [...Array(N).keys()].map(i => {
      const at = fall(m, lead + (period * i) / N, body),
        speed = deorbitSpeed(at, body),
        v = at.v.clone().multiplyScalar(1 - speed / at.v.length()),
        end = forecastEntry({...at, v}, capsule);
      if (!end) return null;
      const place = end.place.clone().applyQuaternion(surfaceOrientation(end.touchdown, body)),
        up = at.r.clone().normalize(),
        turn = Math.atan2(place.dot(normal.clone().cross(up)), place.dot(up));
      return {
        turn: turn < 0 ? turn + 2 * Math.PI : turn,
        // The air turns with the planet and carries the fall out of the plane of an inclined orbit.
        drift: Math.asin(T.MathUtils.clamp(place.dot(normal), -1, 1)),
        time: end.touchdown - at.t,
        speed
      };
    }),
    about = (t: number) => {
      const x = (((t - lead) / period) * N) % N,
        i = Math.floor(x) % N,
        p = phase[i],
        q = phase[(i + 1) % N],
        s = x - Math.floor(x);
      if (!p || !q || Math.abs(p.turn - q.turn) > 1.5) return null;
      return {
        turn: p.turn + (q.turn - p.turn) * s,
        drift: p.drift + (q.drift - p.drift) * s,
        time: p.time + (q.time - p.time) * s,
        speed: p.speed + (q.speed - p.speed) * s
      };
    },
    landing = (t: number) => {
      const a = about(t);
      if (!a) return null;
      const at = fall(m, t, body),
        place = at.r
          .normalize()
          .applyAxisAngle(normal, a.turn)
          .multiplyScalar(Math.cos(a.drift))
          .addScaledVector(normal, Math.sin(a.drift)),
        touchdown = at.t + a.time;
      return {...a, touchdown, fixed: place.applyQuaternion(surfaceOrientation(touchdown, body).invert())};
    };
  let chosen: {t: number; speed: number} | null = null;
  const step = period / 90;
  if (!unit) {
    // The first place that is not water; the first of all when there is none.
    for (let t = lead; t < lead + 1.5 * period; t += step) {
      const l = landing(t);
      if (!l || l.speed > most) continue;
      const dry =
        !home ||
        [-0.012, 0, 0.012].every(
          d =>
            !overWater(
              l.fixed
                .clone()
                .applyAxisAngle(normal, d)
                .multiplyScalar(body.radius)
                .applyQuaternion(surfaceOrientation(0, body))
                .add(CENTER),
              0,
              body
            )
        );
      chosen ??= {t, speed: l.speed};
      if (dry) {
        chosen = {t, speed: l.speed};
        break;
      }
    }
    if (!chosen)
      return {
        refusal:
          '帰還に使うΔvが足りないか、降下経路を計算できません（残り ' +
          Math.round(most).toLocaleString('en-US') +
          ' m/s）'
      };
    const at = fall(m, chosen.t, body),
      straight = at.v.clone().setLength(-deorbitSpeed(at, body)),
      forecast = forecastEntry({...at, v: at.v.clone().add(straight)}, capsule);
    return forecast
      ? {burn: {time: at.t, deltaV: straight}, unit: forecast.place, forecast}
      : {refusal: '着地点を計算できません'};
  }
  const passes: Pass[] = [];
  let before: {t: number; off: number} | null = null;
  for (let t = lead; t < (until ?? lead + Math.max(1.2 * period, SEARCH)); t += step) {
    const l = landing(t);
    if (!l) {
      before = null;
      continue;
    }
    const [off] = offTarget(l.fixed, unit, l.touchdown, normal, body);
    if (before && before.off < 0 && off >= 0 && off - before.off < body.radius) {
      const at = before.t + (step * -before.off) / (off - before.off),
        exact = landing(at) ?? l,
        across = offTarget(exact.fixed, unit, exact.touchdown, normal, body)[1] / body.radius,
        speed = fall(m, at, body).v.length() - exact.speed,
        lever = Math.sin(exact.turn),
        side = (-speed * across) / (Math.sign(lever) * Math.max(0.2, Math.abs(lever)));
      passes.push({
        t: at,
        side,
        across: Math.abs(across),
        drift: exact.drift,
        touchdown: exact.touchdown,
        need: Math.hypot(exact.speed, side),
        turned: exact.speed + 2 * fall(m, at, body).v.length() * Math.sin(Math.abs(across) / 2)
      });
    }
    before = {t, off};
  }
  const {cheapest, nearest} = summary(passes);
  if (!cheapest || !nearest) return {refusal: NO_PASS, elsewhere: true};
  // Looked at closely in the order of what they cost on paper, until nothing cheaper is left.
  const ways = passes
    .flatMap(p => [
      {p, turned: false, need: p.need, cost: p.need + PATIENCE * p.t},
      ...(until === undefined && p.across > 0.005
        ? [{p, turned: true, need: p.turned, cost: p.turned + PATIENCE * p.t}]
        : [])
    ])
    .filter(w => w.need < most)
    .sort((a, b) => a.cost - b.cost);
  let best: {plan: EntryPlan; cost: number} | null = null,
    tries = 0;
  for (const {p, turned, cost} of ways) {
    if ((best && best.cost < cost + 3) || ++tries > 12) break;
    const plan = turned ? turnedEntry(p) : straightEntry(p);
    if (!plan) continue;
    const real = (plan.plane?.deltaV.length() ?? 0) + (plan.burn?.deltaV.length() ?? 0) + PATIENCE * p.t;
    if (!best || real < best.cost) best = {plan, cost: real};
  }
  if (best) return best.plan;
  const off = ((nearest.across * 180) / Math.PI).toFixed(1),
    lowest = Math.min(...phase.map(p => p?.speed ?? Infinity)),
    // Not even straight down: then no other place is nearer.
    out = {elsewhere: true, ...(lowest < most ? {near: nearGround(nearest)} : {})};
  if (cheapest.need >= most)
    return {
      refusal:
        'Δvが足りません：' +
        (cheapest.across > 0.005
          ? '軌道面が目標からずれているので（いちばん近い通過で ' + off + '°）、向きを変えて降りるのに'
          : '降りるのに') +
        ' 約' +
        ms(cheapest.need) +
        ' 要ります（予備を除いた残り ' +
        ms(most) +
        '）',
      ...out
    };
  return {
    refusal:
      'この軌道からは目標へ向けた降下を計算できません（軌道面と目標のずれは、いちばん近い通過で ' +
      off +
      '°）。円に近い低い軌道へ移すと届きます',
    ...out
  };
  /** One burn that slows down and turns together. */
  function straightEntry(p: Pass): EntryPlan | null {
    if (!unit) return null;
    const at = fall(m, p.t, body),
      straight = at.v.clone().setLength(-deorbitSpeed(at, body)),
      // Turned to the side as a whole, not pushed there: pushed it would be faster, and miss the air.
      slowed = at.v.clone().add(straight),
      guess = slowed
        .clone()
        .applyAxisAngle(at.r.clone().normalize(), Math.atan2(p.side, slowed.length()))
        .sub(at.v),
      aimed = aimEntry(at, unit, capsule, guess);
    if (!aimed || aimed.off > 5000 || aimed.deltaV.length() > most) return null;
    return {burn: {time: at.t, deltaV: aimed.deltaV}, unit, forecast: aimed.forecast};
  }
  /** The orbit turned first, a quarter of the way round from the target, where it takes the least. */
  function turnedEntry(p: Pass): EntryPlan | null {
    if (!unit) return null;
    const to = unit
        .clone()
        .applyQuaternion(surfaceOrientation(p.touchdown, body))
        .addScaledVector(normal, -Math.sin(p.drift))
        .normalize(),
      side = (t: number) => fall(m, t, body).r.dot(to),
      latest = p.t - lead - 60 - lasting(p.turned) / 2,
      earliest = lead + lasting(p.turned) / 2;
    for (let t = latest, here = side(t); t > earliest; t -= period / 24) {
      const early = Math.max(earliest, t - period / 24),
        next = side(early);
      if (here * next >= 0) {
        here = next;
        continue;
      }
      let a = early,
        b = t;
      for (let k = 0; k < 20; k++) {
        const mid = (a + b) / 2;
        if (side(mid) * next > 0) a = mid;
        else b = mid;
      }
      const at = fall(m, a, body),
        angle = planeTurn(at, to),
        v = at.v.clone().applyAxisAngle(at.r.clone().normalize(), angle),
        deltaV = v.clone().sub(at.v),
        size = deltaV.length();
      // A burn of a good part of the orbit is not the turn worked out here.
      if (size > most || lasting(size) > period / 6) return null;
      const rest = planEntry({...at, v}, unit, capsule, lead + lasting(size) / 2, most - size, {
        lasting,
        until: p.t - a + period / 4
      });
      if ('refusal' in rest) return null;
      return {...rest, plane: {time: at.t, deltaV, angle: Math.abs(angle * 180) / Math.PI}};
    }
    return null;
  }
  /** The ground under the orbit where it passes the target nearest. */
  function nearGround(p: Pass): T.Vector3 {
    const l = landing(p.t);
    return l ? l.fixed : fall(m, p.t, body).r.normalize();
  }
}
/** A pass by the target. */
interface Pass {
  /** The way down begins (s from now), and touches down (universal time). */
  t: number;
  touchdown: number;
  /** The target's distance from the plane of the orbit (rad) and the sideways push that makes up for it. */
  across: number;
  side: number;
  /** How far the turning air carries the fall out of the plane of the orbit (rad). */
  drift: number;
  /** Δv with one burn, and with a turn of the orbit first (m/s). */
  need: number;
  turned: number;
}
const NO_PASS = 'この軌道は目標の近くを通りません。先に円に近い周回軌道へ移してください';
function summary(passes: readonly Pass[]): {
  cheapest: {need: number; across: number} | null;
  nearest: Pass | null;
} {
  let cheapest: {need: number; across: number} | null = null,
    nearest: Pass | null = null;
  for (const p of passes) {
    const need = Math.min(p.need, p.turned);
    if (!cheapest || need < cheapest.need) cheapest = {need, across: p.across};
    if (!nearest || p.across < nearest.across) nearest = p;
  }
  return {cheapest, nearest};
}
const CENTER = new T.Vector3(0, -PRIMARY.radius, 0);
