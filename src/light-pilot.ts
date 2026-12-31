// Flies a passage under light: waits for a clear way out, turns to it, pushes, turns over, brakes, and shuts the drive in
// an orbit beside the goal. It commands what a player commands (attitude hold and throttle), and says how long the time may
// run: nobody can meet by hand the second at which a craft of 500 km/s has to turn over.
import {partedText} from './tether.js';
import * as T from 'three';
import {SUN, SUN_FIRE, type OrbitingBody} from './bodies.js';
import {spec} from './catalog.js';
import {bodyOrbitState, bodyState, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {fleet} from './fleet.js';
import {beamAlong, lightFalls, lightMeets} from './light-burns.js';
import {LIGHT, pushesWithLight, usesGrains} from './light-drive.js';
import {
  besideGoal,
  flyAhead,
  leastDistance,
  planPassage,
  type LightBurn,
  type LightGoal,
  type LightPassage,
  type LightState
} from './light-passage.js';
import {engineMaxThrust} from './resources.js';

export type LightPhase = 'waiting' | 'aiming' | 'pushing' | 'turning' | 'braking' | 'done';
/** What is pleasant for hours (m/s²): one and a half of home's weight. */
export const PLEASANT = 15;
/** Pointed: nearer than this (rad), slower than this (rad/s). */
const POINTED = 0.004,
  STILL = 0.0015;
/** Seconds given to turning, first and halfway, and between two pieces of the braking. */
const TURNING = 120,
  MENDING = 15;
/** Share of the braking still to come that one piece takes; what is left is reckoned anew, down to so many seconds. */
const PIECE = 0.9,
  LAST = 240;
/** So far (rad) the braking may bend from one piece to the next. */
const MOST_BENT = 0.35;
/** A craft that has not turned after so many seconds more than it was given cannot. */
const GIVEN_UP = 900;
/** Metres kept above the air (or the ground) on the way out, and seconds between two looks for a clear one. */
const CLEAR = 50000,
  LOOKS = 60;
/** How near (m) the Sun a plan's way goes. */
const sunward = (plan: LightPassage, from: LightState, push: number): number => {
  const half = flyAhead(from, plan.first.way, push, plan.first.lasts);
  return Math.min(
    leastDistance(from, plan.first, push, SUN, Infinity),
    leastDistance(half, plan.second, push, SUN, Infinity)
  );
};
const stateOf = (f: Flight): LightState => ({
  position: centerOfMass(f),
  velocity: f.vel.clone(),
  time: f.universalTime
});
/** What a trip is told by before it is begun. */
export interface LightTrip {
  /** Seconds until the drive is lit, and until it is there. */
  wait: number;
  takes: number;
  /** Greatest speed (m/s) against where it sets out. */
  fastest: number;
  /** Grains (kg) it burns. */
  grains: number;
}
/** Why it does not leave, where a stage is all that stands in the way. */
export const NOT_LIT = '光子ドライブに点火してください',
  OTHERS_LIT = 'ほかのエンジンも点いています。先に切り離してください';
const grainsOf = (f: Flight): number =>
  f.parts.reduce((sum, p) => sum + (usesGrains(p) && spec(p).fuel ? (f.fuel.get(p.id) ?? 0) : 0), 0);
const tooFew = (needs: number, has: number): string =>
  'コンペイトウが足りません（' + needs.toFixed(0) + ' kg 要ります。残り ' + has.toFixed(0) + ' kg）';
const inTheWay = (o: Flight): string =>
  '光の先に「' + (o.vesselName || '名称未設定') + '」がいます。離れてから';
export class LightPilot {
  owner: Flight | null = null;
  goal: OrbitingBody | null = null;
  phase: LightPhase = 'done';
  plan: LightPassage | null = null;
  message = '';
  /** Universal time at which the present phase ends. */
  until = NaN;
  /** The braking as it is planned: the piece that is next or on, and the rest. */
  private pieces: [LightBurn, LightBurn] | null = null;
  private target: LightGoal | null = null;
  /** When the craft was last told to turn. */
  private asked = 0;
  private thrust = 0;
  private push = PLEASANT;
  private share = 1;
  private readonly way = new T.Vector3(0, 1, 0);
  /** How often a plan was given up because its light would have met the ground. */
  private again = 0;
  /** Another craft where the light would go along `way`, now. */
  private meets(f: Flight, way: T.Vector3): Flight | null {
    return lightMeets(f, fleet(f), 1, [beamAlong(centerOfMass(f), way, this.share * this.thrust)]);
  }
  /** What stands in the way of any trip, told without a search; throws it. Sets what the craft can do. */
  private able(f: Flight, accel: number): void {
    if (partedText(f)) throw Error(partedText(f));
    const lit = f.parts.filter(p => f.active.has(p.id) && spec(p).thrust);
    this.thrust = lit.filter(pushesWithLight).reduce((sum, p) => sum + engineMaxThrust(p), 0);
    if (!this.thrust) throw Error(NOT_LIT);
    if (
      lit.some(
        p => !pushesWithLight(p) && f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0)
      )
    )
      throw Error(OTHERS_LIT);
    this.push = Math.min(accel, this.thrust / f.stats.mass);
    const here = stateOf(f),
      home = referenceBody(here.position, here.time),
      {periapsis} = bodyOrbitState(here.position, here.velocity, here.time);
    if (home.id !== 'sun' && (f.landed || periapsis < Math.max(1000, home.atmosphereTop)))
      throw Error(
        home.atmosphereTop > 0
          ? 'まだ空気に近すぎます。近点を ' + home.atmosphereTop / 1000 + ' km より上げてから'
          : '先に、地面に当たらない軌道へ上がってください'
      );
  }
  /**
   * About how long a trip takes (s): half of the straight way faster and faster, half slower and slower. For the line that
   * offers it; `look` searches the way itself, which can take a second. Throws what stands in the way.
   */
  glance(f: Flight, goal: OrbitingBody, accel = PLEASANT): number {
    this.able(f, accel);
    const far = bodyState(goal, f.universalTime).position.distanceTo(centerOfMass(f)),
      takes = 2 * Math.sqrt(far / this.push),
      burns = f.stats.mass * (1 - Math.exp((-this.push * takes) / LIGHT)),
      grains = grainsOf(f);
    if (burns > grains) throw Error(tooFew(burns, grains));
    return takes + 2 * TURNING;
  }
  /** Looks the trip over and changes nothing of the craft; throws why it cannot be flown. */
  look(f: Flight, goal: OrbitingBody, accel = PLEASANT): LightTrip {
    this.able(f, accel);
    this.goal = goal;
    const here = stateOf(f),
      home = referenceBody(here.position, here.time),
      open = home.id === 'sun',
      height = (s: LightState) => s.position.distanceTo(bodyState(home, s.time).position),
      round = open ? 0 : Math.min(7200, 2 * Math.PI * Math.sqrt(height(here) ** 3 / home.mu));
    // From a low orbit the way out is clear for a part of each round only: the first moment at which it is.
    for (let wait = 0; wait <= round; wait += LOOKS) {
      const from = flyAhead(here, null, 0, wait + TURNING),
        plan = this.reckon(from, goal);
      if (!plan) continue;
      // Past the Sun a way may lead that nobody would come through.
      if (sunward(plan, from, this.push) < 1.5 * SUN_FIRE)
        throw Error('道すじが太陽に近すぎます。日を改めて');
      const floor = Math.min(height(from) - 1000, home.radius + home.atmosphereTop + CLEAR);
      if (!open && leastDistance(from, plan.first, this.push, home) < floor) continue;
      // Nor may its light fall on the ground or into the air.
      if (lightFalls(beamAlong(from.position, plan.first.way, this.push * f.stats.mass), from.time)) continue;
      const grains = grainsOf(f),
        burns = f.stats.mass * (1 - Math.exp(-plan.deltaV / LIGHT));
      if (burns > grains) throw Error(tooFew(burns, grains));
      this.share = Math.min(1, (this.push * f.stats.mass) / this.thrust);
      // (What flies along with it now is still beside it some minutes later.)
      const near = wait < 300 ? this.meets(f, plan.first.way) : null;
      if (near) throw Error(inTheWay(near));
      this.plan = plan;
      this.goal = goal;
      return {
        ...{wait: wait + TURNING, takes: plan.arrival - here.time, fastest: plan.fastest, grains: burns}
      };
    }
    throw Error('道すじが見つかりません');
  }
  /** Throws why it cannot be flown. */
  start(f: Flight, goal: OrbitingBody, accel = PLEASANT): LightTrip {
    const trip = this.look(f, goal, accel);
    f.throttle = 0;
    [this.owner, this.message, this.phase, this.pieces] = [f, '', 'waiting', null];
    this.brakes = false;
    if (this.plan) this.way.copy(this.plan.first.way);
    this.until = f.universalTime + trip.wait - TURNING;
    return trip;
  }
  /** Seconds it is given to point itself before it is lit. */
  readonly aims = TURNING;
  /** It brakes already, and only points itself anew between two pieces of that. */
  get mending(): boolean {
    return this.phase === 'turning' && this.brakes;
  }
  private brakes = false;
  /** Seconds until it is there. */
  get arrivesIn(): number {
    if (!this.owner || !this.plan) return NaN;
    const now = this.owner.universalTime;
    return this.pieces
      ? this.until - now + (this.phase === 'braking' ? 0 : this.pieces[0].lasts) + this.pieces[1].lasts
      : this.plan.arrival - now;
  }
  private reckon(from: LightState, goal: OrbitingBody): LightPassage | null {
    this.target = besideGoal(goal, Math.min(3 * goal.radius, 0.5 * goal.sphereOfInfluence), from.position);
    return planPassage(from, this.target, this.push, TURNING);
  }
  stop(message = ''): void {
    if (this.owner) this.owner.throttle = 0;
    this.owner = null;
    this.phase = 'done';
    this.message = message;
  }
  /** Seconds that may pass at once now: no step may go past the moment at which the drive is lit or shut. */
  get budget(): number {
    return this.owner ? Math.max(0, this.until - this.owner.universalTime) : Infinity;
  }
  private steady(f: Flight): boolean {
    return (
      new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(this.way) < POINTED && f.omega.length() < STILL
    );
  }
  private face(f: Flight): void {
    f.sas = true;
    f.sasMode = 'hold';
    const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q);
    f.holdQ = new T.Quaternion().setFromUnitVectors(nose, this.way).multiply(f.q).normalize();
  }
  private turn(f: Flight, phase: LightPhase, way: T.Vector3, seconds: number): void {
    f.throttle = 0;
    this.phase = phase;
    this.way.copy(way);
    this.asked = f.universalTime;
    this.until = f.universalTime + seconds;
  }
  private light(f: Flight, phase: LightPhase, lasts: number): void {
    // The thrust stays and the craft gets a little lighter: as the plan has it.
    if (phase === 'pushing') this.share = Math.min(1, (this.push * f.stats.mass) / this.thrust);
    this.phase = phase;
    this.brakes = phase === 'braking';
    this.until = f.universalTime + lasts;
    f.throttle = this.share;
  }
  /** What is left of the braking, reckoned from here in two pieces: most of it, and the rest. */
  private mend(f: Flight, left: LightBurn): [LightBurn, LightBurn] {
    const guess: [LightBurn, LightBurn] = [
        {way: left.way, lasts: left.lasts * PIECE},
        {way: left.way, lasts: left.lasts * (1 - PIECE)}
      ],
      // It begins when the nose stands on the new way.
      from = flyAhead(stateOf(f), null, 0, MENDING),
      better =
        this.target &&
        planPassage(from, this.target, (this.share * this.thrust) / f.stats.mass, MENDING, guess);
    // (So near its end a plan that turns the craft about gains nothing.)
    return better && better.first.way.angleTo(left.way) < MOST_BENT ? [better.first, better.second] : guess;
  }
  step(f: Flight): void {
    if (f !== this.owner || !this.goal || !this.plan) return;
    if (f.crashed) return this.stop('機体が損傷しました');
    if (this.phase === 'pushing' || this.phase === 'braking') {
      const near = lightMeets(f, fleet(f), 2);
      if (near) return this.stop(inTheWay(near));
    }
    const now = f.universalTime,
      over = now >= this.until - 1e-6;
    if (this.phase === 'waiting') {
      this.face(f);
      if (over) this.turn(f, 'aiming', this.way, TURNING);
      return;
    }
    if (this.phase === 'aiming' || this.phase === 'turning') {
      this.face(f);
      f.throttle = 0;
      if (!over) return;
      // (A heavy craft with weak wheels turns longer: the plan waits for it.)
      if (!this.steady(f)) {
        if (now - this.asked > GIVEN_UP) return this.stop('向きを変えられません。電力を確かめてください');
        this.until = now + 1;
        return;
      }
      if (this.phase === 'turning') {
        const near = this.meets(f, this.way);
        if (near) return this.stop(inTheWay(near));
        if (this.pieces) this.light(f, 'braking', this.pieces[0].lasts);
        return;
      }
      // Reckoned anew from the place and the second at which it is lit.
      const again = this.reckon(stateOf(f), this.goal);
      if (!again) return this.stop('道すじが見つかりません');
      this.plan = again;
      if (again.first.way.angleTo(this.way) > POINTED)
        return this.turn(f, 'aiming', again.first.way, MENDING);
      const near = this.meets(f, this.way);
      if (near) return this.stop(inTheWay(near));
      if (lightFalls(beamAlong(centerOfMass(f), this.way, this.share * this.thrust), now)) {
        // It took too long to turn: another moment.
        if (++this.again > 3) return this.stop('光の先に地面や空気があります');
        try {
          this.start(f, this.goal, this.push);
        } catch (e) {
          this.stop(e instanceof Error ? e.message : '道すじが見つかりません');
        }
        return;
      }
      this.again = 0;
      this.light(f, 'pushing', again.first.lasts);
      return;
    }
    if (this.phase === 'done' || !over) return;
    if (this.phase === 'pushing') {
      const {way, lasts} = this.plan.second;
      this.pieces = [
        {way, lasts: lasts * PIECE},
        {way, lasts: lasts * (1 - PIECE)}
      ];
      this.turn(f, 'turning', way, this.plan.turning);
      return;
    }
    const left = this.pieces?.[1];
    if (!left || left.lasts < 0.5) return this.stop('到着しました');
    this.pieces = left.lasts < LAST ? [left, {way: left.way, lasts: 0}] : this.mend(f, left);
    this.turn(f, 'turning', this.pieces[0].way, MENDING);
  }
}
