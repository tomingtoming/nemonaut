// What the automatic ascent shows of itself: the phase, what comes next and when, and the numbers a
// pilot watches during an insertion (apoapsis against the target, time to it, the circularisation burn).
// Pure: reads the pilot and the vessel, steers nothing.
import * as T from 'three';
import {INSERTION_LAW, type AscentLimiter, type AscentPrototype} from './ascent-prototype.js';
import type {AscentOptions} from './ascent-options.js';
import {burnStages, guidedBurn} from './burn-estimate.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {bodyOrbitState} from './celestial.js';
import {formatDuration} from './orbit-plan.js';
import {orbitReadout} from './orbit-readout.js';
import {compassHeading} from './navigation.js';
import {separationFuelLevels} from './stage-fuel.js';
import {PLANET, atmosphere, localUp, orbitState} from './planet.js';
import {spec} from './catalog.js';
import {availableEngineForce} from './descent.js';
import {raiseTime} from './ascent-estimate.js';
/** What an ascent that leaves the staging to the player asks for. */
const WAITING = '「点火 / 次段」（Space）を押してください。押すと続けます';
const LIMITED: Record<Exclude<AscentLimiter, 'angleOfAttack'>, string> = {
  dynamicPressure: '動圧で推力を抑制中 ',
  acceleration: '加速度で推力を抑制中 ',
  throttle: '推力の上限 '
};
/** Which limit of the settings acts now, for the phase; '' while none does. */
export function limiterText(limiters: readonly AscentLimiter[] | undefined, f: {throttle: number}): string {
  return (limiters ?? [])
    .map(l =>
      l === 'angleOfAttack' ? '迎角の上限で機首を抑制中' : LIMITED[l] + Math.round(f.throttle * 100) + '%'
    )
    .join(' · ');
}
export interface AscentReadout {
  phase: string;
  /** What comes next and when ('' when nothing is known). */
  next: string;
  /** Label and value rows for the window; a value that does not apply is '—'. */
  rows: readonly (readonly [label: string, value: string])[];
}
/** km with one decimal above 10 km, whole metres below. */
export function formatAltitude(m: number): string {
  if (!Number.isFinite(m)) return '—';
  return Math.abs(m) >= 10000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
}
const until = (seconds: number): string => (Number.isFinite(seconds) ? formatDuration(seconds) : '—');
/** How the flying ascent throttles, by its settings. */
type PilotLaw = Partial<Pick<AscentPrototype, 'law' | 'thrustShare'>>;
/** The orbit numbers of the insertion: where the apsides are, and what circularising at the apoapsis costs (`low`: at the periapsis, by braking). */
export function insertionNumbers(f: Flight, acceleration = 0, pilot: PilotLaw | null = null, low = false) {
  const o = orbitState(centerOfMass(f), f.vel),
    bound = o.energy < 0,
    // Circularising pays off only at an apoapsis in space.
    apsis =
      bound && o.apoapsis > PLANET.atmosphereTop ? (low ? o.periapsis : o.apoapsis) + PLANET.radius : NaN,
    semiMajor = bound ? -PLANET.mu / (2 * o.energy) : NaN,
    faster = Math.sqrt(PLANET.mu / apsis) - Math.sqrt(Math.max(0, PLANET.mu * (2 / apsis - 1 / semiMajor))),
    circularDv = low ? -faster : faster;
  return {
    apoapsis: bound ? o.apoapsis : NaN,
    periapsis: o.periapsis,
    circularDv,
    // Through the stages it empties and with its easing off at the end, as the ascent flies it.
    circularBurn:
      acceleration > 0 && circularDv > 0
        ? (guidedBurn(
            burnStages(f).map(s => ({...s, acceleration: s.acceleration * (pilot?.thrustShare ?? 1)})),
            circularDv,
            pilot?.law ?? INSERTION_LAW
          )?.duration ?? circularDv / acceleration)
        : NaN
  };
}
/** Seconds until the raising burn ends, from the state of the vessel and its lit stage. */
function raiseLeft(f: Flight, target: number, pilot: PilotLaw): number {
  const o = orbitState(centerOfMass(f), f.vel),
    air = atmosphere(o.altitude),
    acceleration =
      (availableEngineForce(f, air.density, air.pressure).length() / f.stats.mass) * (pilot.thrustShare ?? 1);
  let thrust = 0,
    flow = 0;
  for (const p of f.parts) {
    const d = spec(p);
    if (!f.active.has(p.id) || !d.thrust || !d.isp) continue;
    thrust += d.thrust;
    flow += d.thrust / (d.isp * 9.81);
  }
  if (!(acceleration > 0) || !(flow > 0)) return NaN;
  return raiseTime(
    {
      radius: o.radius,
      vertical: o.vertical,
      horizontal: Math.sqrt(Math.max(0, f.vel.lengthSq() - o.vertical * o.vertical)),
      acceleration,
      exhaust: thrust / flow,
      limit: pilot.law?.limit
    },
    target
  );
}
/**
 * Seconds until the ascent stages: its lit engines run dry at the present throttle, or the drop tanks that
 * are emptied first do. NaN without a lit engine.
 */
export function stageLeft(f: Flight): number {
  const drop = separationFuelLevels(f.parts, f.fuel).get(f.stage + 1),
    seen = new Set<string>();
  let fuel = 0,
    flow = 0;
  for (const p of f.parts) {
    const d = spec(p),
      network = f.active.has(p.id) && d.thrust && d.isp ? f.networks.network.get(p.id) : null;
    if (!network || !d.thrust || !d.isp || !network.tanks.some(t => (f.fuel.get(t.id) || 0) > 0)) continue;
    flow += ((d.thrust * (p.thrustLimit ?? 1)) / (d.isp * 9.81)) * (f.throttle || 1);
    for (const t of network.tanks) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      fuel += f.fuel.get(t.id) || 0;
    }
  }
  if (!(flow > 0)) return NaN;
  return (drop && drop.remaining > 0 ? Math.min(drop.remaining, fuel) : fuel) / flow;
}
/** What the staging ahead does, when it comes before `phaseEnds` (seconds); '' otherwise. */
function stagingNext(f: Flight, phaseEnds: number, options?: AscentOptions): string {
  const left = stageLeft(f);
  if (!(left < (Number.isFinite(phaseEnds) ? phaseEnds : Infinity))) return '';
  const lit = Math.max(0, ...f.parts.filter(p => f.active.has(p.id) && spec(p).thrust).map(p => p.stage)),
    ahead = f.parts.filter(p => p.stage > f.stage),
    ignites = ahead.some(p => spec(p).thrust),
    drops = ahead.some(p => spec(p).decoupler && p.stage === f.stage + 1),
    byHand =
      options && (!options.autostage || (options.lastStage.on && f.stage + 1 > options.lastStage.value));
  return (
    '段 ' +
    String(lit).padStart(2, '0') +
    ' 燃え尽き → ' +
    (byHand && ahead.length
      ? 'Spaceで次段へ'
      : ignites
        ? drops
          ? '切り離し・次段点火'
          : '次段点火'
        : drops
          ? '切り離し'
          : '残りの段なし') +
    ' あと約 ' +
    until(left)
  );
}
/** Compass headings of the nose and of the target orbit while the ascent still turns from one to the other. */
function headingChange(f: Flight, plane: T.Vector3 | null): string {
  if (!plane) return '';
  const com = centerOfMass(f),
    up = localUp(com),
    nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
  if (nose.angleTo(up) < HEADING_TILT) return '';
  const now = compassHeading(nose, com, f.universalTime),
    wanted = compassHeading(plane.clone().cross(up), com, f.universalTime);
  if (now === null || wanted === null) return '';
  const off = Math.abs(((now - wanted + 540) % 360) - 180),
    text = (degrees: number) => String(Math.round(degrees) % 360).padStart(3, '0') + '°';
  return off < HEADING_OFF ? '' : '針路を戻しています（方位 ' + text(now) + ' → ' + text(wanted) + '）';
}
/** Lean (rad) from which the nose has a heading worth reading, and degrees off the orbit's that count as a correction. */
const HEADING_TILT = (12 * Math.PI) / 180,
  HEADING_OFF = 15;
/** Between the thrust axis and where the guidance wants it (rad). */
const noseOff = (f: Flight, command: T.Vector3 | null): number =>
  command?.lengthSq() ? new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(command) : 0;
/** The circularisation while the nose is still on its way: a low thrust then turns the craft, it is not the burn. */
function turningPhase(f: Flight, command: T.Vector3 | null, burning: boolean): string {
  const off = noseOff(f, command);
  if (burning && off < TURNING) return '';
  return f.throttle > 0
    ? '向き合わせ中（推力' + Math.max(1, Math.round(f.throttle * 100)) + '%で回頭）'
    : off < TURNING / 2
      ? '円軌道化の点火待ち'
      : '円軌道化へ向き合わせ中';
}
/** Off the commanded direction by this much (rad) the guidance keeps the thrust at its floor. */
const TURNING = (20 * Math.PI) / 180;
/** The readout of a flying ascent, or, without a pilot, of the arc the vessel is on. */
export function ascentReadout(
  flying:
    | (Pick<AscentPrototype, 'phase' | 'nextIn' | 'ignitionIn' | 'burnAcceleration'> &
        Partial<
          Pick<
            AscentPrototype,
            'plane' | 'command' | 'options' | 'limiters' | 'waiting' | 'law' | 'thrustShare'
          >
        >)
    | null,
  f: Flight,
  target: number
): AscentReadout {
  const pilot: Exclude<typeof flying, null> = flying ?? {
      phase: '—',
      nextIn: NaN,
      ignitionIn: NaN,
      burnAcceleration: 0,
      plane: null
    },
    path = pilot.options?.path.on ? pilot.options.path : null,
    n = insertionNumbers(f, pilot.burnAcceleration, pilot, pilot.phase === '近点へ慣性飛行'),
    // The same rows as beside the navball.
    orbit = orbitReadout(
      bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
      f.landed || !!f.telemetry.groundContact
    ),
    burning = pilot.phase === '円軌道化' && !(pilot.ignitionIn > 0),
    // Burning, the time to the cut-off that the line above counts.
    burn = burning ? pilot.nextIn : n.circularBurn,
    raising = pilot.phase === '遠点上昇',
    // An orbit that is wide of the target is mended at the apsis nearer to it, which can be the lowest point.
    down = pilot.phase === '近点へ慣性飛行',
    coasting = down || pilot.phase === '遠点へ慣性飛行',
    powered = raising || pilot.phase === '垂直上昇' || pilot.phase === '重力ターン' || burning,
    raise = raising ? raiseLeft(f, target, pilot) : NaN,
    next =
      (pilot.waiting && WAITING) ||
      (powered && stagingNext(f, raising ? raise : pilot.nextIn, pilot.options)) ||
      (pilot.phase === '垂直上昇'
        ? (path
            ? formatAltitude(path.start * 1000) + 'で重力ターンへ · あと約 '
            : '高度800 mで重力ターンへ · あと約 ') + until(pilot.nextIn)
        : pilot.phase === '重力ターン'
          ? (path
              ? formatAltitude(path.end * 1000) + 'で遠点上昇へ · あと約 '
              : '高度35 kmで遠点上昇へ · あと約 ') + until(pilot.nextIn)
          : pilot.phase === '遠点上昇'
            ? '目標遠点で噴射停止まで ' + until(raise)
            : coasting
              ? (down ? '近点での噴射まで ' : '円軌道化噴射まで ') + until(pilot.ignitionIn)
              : pilot.phase === '円軌道化'
                ? burning
                  ? '噴射終了まで ' + until(pilot.nextIn)
                  : '点火まで ' + until(pilot.ignitionIn)
                : '');
  const limited =
    limiterText(pilot.limiters, f) ||
    // The last of the raise and of the circle is flown slowly, to stop on the target: a low thrust that means no trouble.
    ((raising ? raise < 60 : burning && pilot.nextIn < 30) && f.throttle > 0 && f.throttle < 0.95
      ? '目標の手前で推力を絞っています ' + Math.round(f.throttle * 100) + '%'
      : '');
  return {
    phase:
      (((raising || pilot.phase === '重力ターン') && headingChange(f, pilot.plane ?? null)) ||
        (coasting && noseOff(f, pilot.command ?? null) > TURNING ? pilot.phase + '（向き合わせ中）' : '') ||
        (pilot.phase === '円軌道化' && turningPhase(f, pilot.command ?? null, burning)) ||
        pilot.phase) + (limited && ' · ' + limited),
    next,
    rows: [
      ['遠点 現在 / 目標', formatAltitude(n.apoapsis) + ' / ' + formatAltitude(target)],
      down ? ['近点まで', orbit.toPeriapsis] : ['遠点まで', orbit.toApoapsis],
      ['近点', formatAltitude(n.periapsis)],
      ['円軌道化 Δv', Number.isFinite(n.circularDv) ? n.circularDv.toFixed(1) + ' m/s' : '—'],
      ['円軌道化 噴射時間', Number.isFinite(burn) ? burn.toFixed(1) + ' 秒' : '—'],
      ['円軌道化 点火まで', burning ? '噴射中' : until(pilot.ignitionIn)]
    ]
  };
}
