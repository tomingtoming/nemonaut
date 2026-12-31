// The next step towards another craft that is the target: what the planner of the map (目標への移送, 速度合わせ) and the
// automatic docking can do from here, as one line and at most one button, like the way to a world (target-way.ts). What is
// missing is said, not mended: another plane, another world. No DOM.
import {centerOfMass} from './center-of-mass.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import {spec} from './catalog.js';
import {nextApproach, type ClosestApproach} from './closest-approach.js';
import type {Flight} from './core.js';
import type {GuideInput} from './flight-guide.js';
import {untilText} from './map-rows.js';
import {maneuverPreview} from './maneuver.js';
import {createManeuverNode, type ManeuverNodeRecord} from './maneuver-node.js';
import {formatDistance} from './orbit-readout.js';
import {playerName} from './player-name.js';
import {relativeOrbitPlane} from './relative-orbit-plane.js';
import {relativeState} from './relative-navigation.js';
import {relativeStopPlan} from './relative-stop-plan.js';
import {RendezvousPlanBinding} from './rendezvous-burn.js';
import {rendezvousTransfer, type RendezvousTransfer} from './rendezvous-transfer.js';
import {timedRelativeStopPlan, timedRendezvousTransfer} from './timed-rendezvous.js';
import {goesUp, roundText, unlit, type Offer, type Way} from './target-way.js';
import {deltaVLeft} from './way-home.js';

/** Planes farther apart than this (degrees) are matched first. */
const PLANE = 2,
  /** A pass as near as this (m) is one to stop at; and so long before it (s) there is time to plan that. */
  PASS = 2000,
  LEAD = 100,
  /** From here (m, m/s) the automatic docking takes over (docking-autopilot.ts). */
  NEAR = 500,
  SLOW = 1,
  /** An answer of the search for a transfer stands so long (ms), and as long as the flight has not gone on much (s). */
  STANDS = 15000,
  GONE_ON = 120;
const orbitOf = (v: Flight): OrbitState => bodyOrbitState(centerOfMass(v), v.vel, v.universalTime);
let searched: {
  f: Flight;
  target: Flight;
  at: number;
  time: number;
  found: RendezvousTransfer | string;
} | null = null;
function transfer(f: Flight, target: Flight): RendezvousTransfer | string {
  const now = performance.now();
  if (
    searched?.f === f &&
    searched.target === target &&
    (now - searched.at < STANDS || Math.abs(f.universalTime - searched.time) < GONE_ON)
  )
    return searched.found;
  let found: RendezvousTransfer | string;
  try {
    found = rendezvousTransfer(orbitOf(f), orbitOf(target), {duration: 'auto'});
  } catch (e) {
    found = e instanceof Error ? e.message : String(e);
  }
  searched = {f, target, at: now, time: f.universalTime, found};
  return found;
}
/** The burns of the way there as plans, timed for the engine; throws why there is none. */
export function meetNode(f: Flight, act: 'meet' | 'stop'): ManeuverNodeRecord {
  const {navigationTarget: target} = f;
  if (!target) throw Error('目標の機体がありません');
  const other = orbitOf(target),
    options = {burnThrottle: null},
    plan =
      act === 'meet'
        ? timedRendezvousTransfer(f, other, {duration: 'auto', ...options})
        : timedRelativeStopPlan(f, other, options),
    epoch = 'location' in plan ? plan.location.universalTime : plan.epoch,
    preview = maneuverPreview(
      centerOfMass(f),
      f.vel,
      {universalTime: epoch},
      plan.components,
      f.universalTime
    ),
    binding = new RendezvousPlanBinding();
  binding.remember(f, preview, plan.burn);
  return createManeuverNode(preview, f.time, binding.options(f, preview));
}
const freePort = (v: Flight): boolean => v.parts.some(p => spec(p).docking && !p.dockPartner);
const thrusters = (f: Flight): boolean =>
  f.parts.some(p => spec(p).rcsThrust && p.fuelEnabled !== false && (f.fuel.get(p.id) ?? 0) > 0);
const ms = (v: number): string => (v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')) + ' m/s';

/** The next step; null where it has nothing to say. */
export function meetOn(
  f: Flight,
  g: Pick<
    GuideInput,
    | 'rocket'
    | 'onGround'
    | 'fromHome'
    | 'reached'
    | 'started'
    | 'flown'
    | 'crashed'
    | 'controllable'
    | 'piloted'
    | 'thrusting'
    | 'pending'
    | 'between'
    | 'ignitionIn'
    | 'nodeLeft'
    | 'ascentReady'
    | 'orbited'
    | 'boosters'
    | 'reachesOrbit'
    | 'engineReady'
    | 'nextStage'
    | 'stageAbove'
    | 'touch'
  >
): Way | null {
  const {navigationTarget: target} = f,
    relative = relativeState(f, target);
  if (!target || !relative || g.crashed || !g.controllable || !g.rocket) return null;
  const name = '「' + (playerName(target.vesselName) || '名称未設定') + '」',
    say = (key: string, text: string, offer: Offer | null = null): Way => ({
      key: 'meet-' + key,
      text,
      offer,
      others: []
    }),
    far = name + 'まで ' + formatDistance(relative.distance);
  if (g.piloted) return say('piloted', far);
  const own = orbitOf(f),
    other = orbitOf(target);
  if (target.landed || target.crashed || !other.stable) return say('down', name + ' · 周回軌道にいません');
  if (own.bodyId !== other.bodyId) return say('elsewhere', name + ' · ' + roundText(other.body));
  const ascent: Offer = {act: 'ascent', label: '自動で軌道へ'},
    first = name + 'へ行くなら、まず軌道へ';
  if (g.onGround || (!g.started && own.altitude < 1000))
    return g.flown && own.bodyId === 'planet'
      ? null
      : say(
          'ground',
          first,
          g.boosters || g.reachesOrbit === false || (g.started && !g.orbited) ? null : ascent
        );
  if (!own.stable) return goesUp(g) && g.ascentReady ? say('climb', first, ascent) : null;
  if (g.thrusting) return say('burning', far);
  if (g.pending)
    return say(
      'burn',
      (g.ignitionIn ? '噴射まで ' + untilText(g.ignitionIn) + ' · ' : '噴射の残り ') + ms(g.nodeLeft ?? 0),
      {act: 'burn', label: '自動で噴射'}
    );
  if (g.between) return say('between', far);
  if (relative.distance < NEAR) {
    if (relative.speed > SLOW) return say('close', far + ' · 相対速度 ' + ms(relative.speed));
    const ports = freePort(f) && freePort(target);
    return ports && thrusters(f)
      ? say('dock', far + ' · ドッキングできます', {act: 'dock', label: '自動ドッキング'})
      : say('beside', far + (ports ? ' · 自動ドッキングにはRCSの燃料が要ります' : ' · となりに並んでいます'));
  }
  const pass = passOf(own, other),
    // (No engine is lit: which press is wanted first.)
    cold = unlit({guide: g});
  if (pass && pass.distance < PASS && pass.time < LEAD) return say('passing', far);
  if (pass && pass.distance < PASS) {
    const needs = stopNeed(own, other) ?? pass.speed;
    return say(
      'stop',
      '最接近 ' +
        formatDistance(pass.distance) +
        '（あと ' +
        untilText(pass.time) +
        '） · 速度を合わせるには ' +
        ms(needs) +
        cold,
      cold ? null : {act: 'stop', label: '速度を合わせるマニューバを作る'}
    );
  }
  const off = relativeOrbitPlane(own, other)?.inclination ?? 0;
  if (off > PLANE)
    return say(
      'plane',
      name +
        'とは軌道面が ' +
        off.toFixed(1) +
        '° ちがいます · 合わせるには 約 ' +
        ms(2 * own.speed * Math.sin((off * Math.PI) / 360))
    );
  const plan = transfer(f, target);
  if (typeof plan === 'string') return say('none', far + ' · ' + plan);
  const need = plan.deltaV + plan.arrivalSpeed,
    have = deltaVLeft(f);
  return say(
    'meet',
    name +
      'へは 約 ' +
      untilText(plan.arrivalTime - own.universalTime) +
      ' · ' +
      ms(need) +
      ' · 残り ' +
      ms(have) +
      cold,
    have < need || cold ? null : {act: 'meet', label: 'ランデブーのマニューバを作る'}
  );
}
function passOf(own: OrbitState, other: OrbitState): ClosestApproach | null {
  try {
    const {kind, approach} = nextApproach(own, other);
    return kind === 'pass' ? approach : null;
  } catch {
    return null;
  }
}
function stopNeed(own: OrbitState, other: OrbitState): number | null {
  try {
    return relativeStopPlan(own, other).deltaV;
  } catch {
    return null;
  }
}
