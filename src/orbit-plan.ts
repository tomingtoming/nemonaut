import {PLANET} from './planet.js';
import {named} from './body-names.js';
import {satelliteById} from './bodies.js';
type BodyPhysics = import('./bodies.js').BodyPhysics & {readonly id?: string};
// The orbit fields apsisPlan reads; a bodyOrbitState result fits. Without a body, the planet is assumed.
export type ApsisInput = Pick<
  import('./celestial.js').OrbitState,
  'eccentricity' | 'normal' | 'p' | 'energy' | 'period' | 'periapsis' | 'apoapsis' | 'radius' | 'vertical'
> & {body?: BodyPhysics | null};
export interface ApsisPoint {
  altitude: number;
  time: number | null;
  deltaV: number | null;
}
export interface ApsisPlan {
  kind: 'ellipse' | 'escape' | 'radial' | 'circular';
  period: number;
  apoapsis: ApsisPoint | null;
  periapsis: ApsisPoint | null;
  caution: string;
}
const TAU = Math.PI * 2;
const wrap = (x: number) => ((x % TAU) + TAU) % TAU;
export function apsisPlan(o: ApsisInput): ApsisPlan {
  const body: BodyPhysics = o.body || PLANET,
    e = o.eccentricity,
    valid = o.normal.lengthSq() > 0.5 && o.p > 1,
    base: ApsisPlan = {
      kind: valid ? (o.energy < 0 ? 'ellipse' : 'escape') : 'radial',
      period: o.period,
      apoapsis: null,
      periapsis: null,
      caution:
        o.periapsis < 0
          ? '地表へもどる道すじ：当たるまでの予測です（空気の抵抗で変わります）'
          : o.periapsis < body.atmosphereTop
            ? '大気と交差：抗力によって予測が変わります'
            : '二体軌道の予測（今後の噴射は含みません）'
    };
  if (body.sphereOfInfluence && body.radius + o.apoapsis >= body.sphereOfInfluence)
    base.caution =
      body.id === 'planet'
        ? '母星の重力圏を出る軌道：この先は太陽のまわりの道すじです（「天体」で「太陽」を選ぶと見えます）'
        : satelliteById(body.id)?.parent === 'sun'
          ? named(
              'モナカの重力圏を出る軌道：この先は太陽のまわりの道すじです（「天体」で「太陽」を選ぶと見えます）',
              body.id
            )
          : named(
              'モナカの重力圏を出る軌道：この先は母星のまわりの道すじです（「全体」で見えます）。モナカの近点と遠点はモナカの近くだけの値です',
              body.id
            );
  if (!valid) return base;
  if (e < 1e-4 && o.energy < 0) return {...base, kind: 'circular'};
  const rp = body.radius + o.periapsis,
    ra = body.radius + o.apoapsis,
    a = -body.mu / (2 * o.energy);
  let periTime: number | null = null,
    apoTime: number | null = null;
  if (o.energy < 0 && e < 1) {
    const E = Math.atan2((o.radius * o.vertical) / (e * Math.sqrt(body.mu * a)), (1 - o.radius / a) / e),
      M = wrap(E - e * Math.sin(E)),
      n = Math.sqrt(body.mu / a ** 3),
      remaining = (target: number) => {
        const t = wrap(target - M) / n;
        return Math.min(t, o.period - t) < 0.001 ? 0 : t;
      };
    periTime = remaining(0);
    apoTime = remaining(Math.PI);
  } else if (o.energy > 0 && e > 1.0000001) {
    const H = Math.asinh((o.radius * o.vertical) / (e * Math.sqrt(body.mu * -a))),
      M = e * Math.sinh(H) - H,
      t = -M / Math.sqrt(body.mu / (-a) ** 3);
    if (t >= -0.001) periTime = Math.max(0, t);
  }
  const at = (radius: number, time: number | null): ApsisPoint => ({
    altitude: radius - body.radius,
    time,
    deltaV:
      radius >= body.radius
        ? Math.sqrt(body.mu / radius) - Math.sqrt(Math.max(0, 2 * (o.energy + body.mu / radius)))
        : null
  });
  base.periapsis = at(rp, periTime);
  if (Number.isFinite(ra)) base.apoapsis = at(ra, apoTime);
  return base;
}
/**
 * Seconds until the orbit next passes this radius going up and going down; null where it never does
 * (unbound, circular, or the radius is outside the apsides).
 */
export function radiusPassTimes(
  o: ApsisInput,
  radius: number
): {ascending: number; descending: number} | null {
  const body: BodyPhysics = o.body || PLANET,
    e = o.eccentricity;
  if (!(o.energy < 0) || !(e >= 1e-4) || e >= 1 || o.normal.lengthSq() < 0.5 || !(radius > 0)) return null;
  const cosNu = (o.p / radius - 1) / e;
  if (!(Math.abs(cosNu) <= 1)) return null;
  const a = -body.mu / (2 * o.energy),
    nu = Math.acos(cosNu),
    E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2)),
    M = E - e * Math.sin(E),
    now = Math.atan2((o.radius * o.vertical) / (e * Math.sqrt(body.mu * a)), (1 - o.radius / a) / e),
    Mnow = now - e * Math.sin(now),
    n = Math.sqrt(body.mu / a ** 3);
  return {ascending: wrap(M - Mnow) / n, descending: wrap(-M - Mnow) / n};
}
/** Seconds until the path leaves its body's sphere of influence; Infinity when it stays in it (the Sun has none). */
export function sphereExitTime(o: ApsisInput): number {
  const body: BodyPhysics = o.body || PLANET,
    edge = body.sphereOfInfluence,
    e = o.eccentricity;
  if (!edge || !(o.normal.lengthSq() > 0.5)) return Infinity;
  if (o.energy < 0)
    return body.radius + o.apoapsis < edge ? Infinity : (radiusPassTimes(o, edge)?.ascending ?? 0);
  const cos = (o.p / edge - 1) / e;
  if (!(e > 1.0000001) || !(Math.abs(cos) < 1)) return Infinity;
  const a = body.mu / (2 * o.energy),
    n = Math.sqrt(body.mu / a ** 3),
    now = Math.asinh((o.radius * o.vertical) / (e * Math.sqrt(body.mu * a))),
    // (Outward bound there: the angle is positive.)
    out = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(Math.acos(cos) / 2)),
    mean = (H: number) => e * Math.sinh(H) - H;
  return Math.max(0, (mean(out) - mean(now)) / n);
}
/** Said of a burn that would come after that. */
export const AFTER_EXIT =
  'その前に重力圏を出ます。もっと早い時刻か「できるだけ早く」にするか、出たあとの軌道で作ってください';
/** Seconds until an orbit whose periapsis is under the ground reaches the surface; Infinity when it never does. */
export function surfaceImpactTime(o: ApsisInput): number {
  if (!(o.periapsis < 0) || !(o.energy < 0)) return Infinity;
  return radiusPassTimes(o, (o.body || PLANET).radius)?.descending ?? Infinity;
}
/** Where a path that falls back meets the ball of its body, from the middle of that; null for one that does not. */
export function surfaceFoot(
  o: Pick<
    import('./celestial.js').OrbitState,
    'eccentricity' | 'evec' | 'normal' | 'p' | 'periapsis' | 'energy'
  > & {
    body: {radius: number};
  }
): import('three').Vector3 | null {
  if (!(o.periapsis < 0) || !(o.energy < 0) || !(o.eccentricity > 1e-6)) return null;
  const cos = (o.p / o.body.radius - 1) / o.eccentricity,
    ahead = o.evec.clone().normalize();
  if (!(Math.abs(cos) <= 1)) return null;
  // (On the way down to the periapsis, not on the way up from it.)
  const side = o.normal.clone().normalize().cross(ahead);
  return ahead
    .multiplyScalar(cos * o.body.radius)
    .addScaledVector(side, -Math.sqrt(1 - cos * cos) * o.body.radius);
}
/** Hours of a day at home, the day of every time to go in the game. */
const DAY_HOURS = 6;
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.round(seconds),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  // From two days of our own clock on, in days of the home planet (six hours), as in KSP.
  if (h >= 48) return `${Math.floor(h / DAY_HOURS)}日 ${h % DAY_HOURS}時間`;
  return h ? `${h}時間 ${m}分 ${s % 60}秒` : `${m}分 ${s % 60}秒`;
}
