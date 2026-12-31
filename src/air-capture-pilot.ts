// Flies the capture by air (air-capture.ts): small burns on the way in put the lowest point where the plan has it,
// the craft goes through the air tail first, the engine takes what the air has left, and at the highest point the
// lowest one is lifted out of the air. Turning, fine burns and holding the tail to the wind are the landing's own
// (rocket-landing.ts). What the air really does is looked at all the way through: too much of it, and the engine
// carries the craft out again.
import {partedText} from './tether.js';
import * as T from 'three';
import {
  LOW_ENOUGH,
  cooled,
  lowestAhead,
  passThrough,
  planAirCapture,
  reachOf,
  type AirCapturePlan
} from './air-capture.js';
import {satelliteById, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {burnStages} from './burn-estimate.js';
import {referenceBody} from './celestial.js';
import type {Flight} from './core.js';
import {availableEngineForce} from './descent.js';
import {turnNeed} from './autopilot-power.js';
import {powerTotals} from './power.js';
import {canControl} from './fleet.js';
import {fixedUnit, type LanderBurn} from './lander-forecast.js';
import {fall, groundVelocity, sinks, velocityOver, type Goal, type Motion} from './lander-guidance.js';
import {altitudeText} from './map-rows.js';
import {bodyAir} from './planet.js';
import {RocketLanding, craftOf, early, leadOf, motionOf} from './rocket-landing.js';
import {solidBurning, SOLID_BURNING} from './resources.js';
const DEG = 180 / Math.PI;
/** Seconds before the lowest point at which the way in is put right once more: the later the finer. */
const TRIMS = [9000, 2700];
/** The lowest point may lie this far (m) off the plan, or this share of its margin: each trim costs two turns. */
const NEAR = 250,
  NEAR_SHARE = 0.12;
const nearEnough = (plan: AirCapturePlan): number => Math.max(NEAR, NEAR_SHARE * plan.margin);
/** In danger of coming down the craft is pushed out until its highest point lies this far (m) over the air. */
const OUT = 15000;
/** What the craft of this flight can bear, for the plan. */
function planFor(f: Flight, m: Motion, body: Satellite, gently: boolean): AirCapturePlan {
  // (What the last pass has heated cools until the next one.)
  const {energy} = reachOf(m, body.mu),
    rests =
      energy < 0 && m.r.dot(m.v) > 0 ? Math.PI * Math.sqrt((-body.mu / (2 * energy)) ** 3 / body.mu) : 0;
  const craft = craftOf(f, body),
    plan = planAirCapture(
      m,
      body,
      {
        parts: f.parts,
        thermal: rests ? cooled(f.parts, f.thermal, rests) : f.thermal,
        drag: craft.drag,
        hold: craft.hold,
        lit: f.started ? (burnStages(f)[0]?.dv ?? 0) : 0,
        // Not coasting: the turns of a pass are partly made in the air.
        turn: turnNeed(f, 90, false)?.charge ?? 0,
        charge: powerTotals(f.parts, f.charge).stored,
        made: f.telemetry.power?.generation ?? 0
      },
      gently
    );
  if ('refusal' in plan) throw Error(plan.refusal);
  return plan;
}
export class AirCapture extends RocketLanding {
  plan: AirCapturePlan | null = null;
  gently = false;
  /** 'in': on the way to the air; 'air': in it; 'lift': the lowest point is lifted out of it. */
  stage: 'in' | 'air' | 'lift' = 'in';
  /** Passes flown. */
  flown = 0;
  /** The highest point (m over the ground) the orbit is expected to have after this pass; Infinity: it leaves. */
  expected = Infinity;
  burning = false;
  /** Δv (m/s) the engine still has to add in this pass, as last looked at. */
  private short = 0;
  /** Universal time at which this pass is out of the air again, as last looked at; NaN: it comes down. */
  leaves = NaN;
  private rescue = false;
  /** Pushed out of the air once, it does not turn its tail to the wind again on this pass. */
  turned = false;
  private seen = -Infinity;
  private trimmed = 0;
  /** The capture from where the craft is, without touching it; throws why there is none. */
  static look(f: Flight, gently: boolean): {plan: AirCapturePlan; body: Satellite} {
    if (!canControl(f)) throw Error('この機体は操縦できません');
    if (partedText(f)) throw Error(partedText(f));
    if (solidBurning(f)) throw Error(SOLID_BURNING);
    const body = satelliteById(referenceBody(f.pos, f.universalTime).id);
    if (!body || !sinks(body))
      throw Error('大気で減速できるのは、大気のある惑星に着いたときだけです（母星へは「自動着陸」）');
    const m = motionOf(f, body),
      {high} = reachOf(m, body.mu);
    if (f.landed || m.r.length() < body.radius + body.atmosphereTop)
      throw Error('大気の外にいるときに始めてください');
    if (high === Infinity && m.r.dot(m.v) > 0) throw Error(named('モナカから離れていく道すじです', body));
    return {plan: planFor(f, m, body, gently), body};
  }
  begin(f: Flight, gently: boolean): void {
    if (this.owner) throw Error('実行中の自動着陸を停止してください');
    const {plan, body} = AirCapture.look(f, gently);
    f.throttle = 0;
    f.maneuver = null;
    f.transferGuide = null;
    this.owner = f;
    this.state = 'running';
    this.message = '';
    this.manual = this.turning = this.steadying = this.byThrust = this.burning = this.rescue = false;
    this.spent = 0;
    this.crafted = this.judged = this.looked = this.seen = -Infinity;
    // (No stage is dropped on the way: what is flown is the whole craft.)
    this.settled = true;
    this.craft = null;
    this.last = Infinity;
    this.crew = f.parts.length;
    this.harm = f.failureEvents.length;
    this.lead = leadOf(f);
    this.gently = gently;
    this.flown = this.trimmed = 0;
    this.stage = 'in';
    this.goal = {body, unit: new T.Vector3(0, 1, 0), stand: 0, touchdown: 0};
    this.burns = [];
    this.phase = 'coast';
    this.aim = null;
    this.plan = plan;
    this.aimLow(motionOf(f, body), true);
  }
  /** The body it is about. */
  get body(): Satellite {
    const body = satelliteById(this.goal?.body.id);
    if (!body) throw TypeError('No body to be captured by');
    return body;
  }
  /** Δv (m/s) still to be given. */
  get toCome(): number {
    const {plan} = this;
    return plan ? (this.burns[0]?.deltaV ?? 0) + (this.flown ? 0 : plan.engine) + plan.lift : 0;
  }
  // Nothing comes down here: there is no landing to be forecast.
  override look(): null {
    return null;
  }
  /** Seconds until the lowest point of the path; NaN past it on a path that leaves. */
  private untilLow(m: Motion): number {
    const {mu} = this.body,
      {low, energy} = reachOf(m, mu),
      climb = m.r.dot(m.v);
    // (By the anomalies: exactly opposite the lowest point a way over it has no plane.)
    if (energy >= 0) {
      if (climb > 0) return NaN;
      const way = velocityOver(m.r, lowestAhead(m, mu), low, mu, m.r.clone().cross(m.v));
      return way ? way.time : NaN;
    }
    const a = -mu / (2 * energy),
      e = 1 - low / a,
      cos = e > 1e-9 ? (1 - m.r.length() / a) / e : 1,
      E = Math.acos(Math.min(1, Math.max(-1, cos))),
      since = (E - e * Math.sin(E)) * Math.sqrt(a ** 3 / mu);
    return climb < 0 ? since : 2 * Math.PI * Math.sqrt(a ** 3 / mu) - since;
  }
  /** Lays the small burn that brings the lowest point to `low`, `now` or later; none where it lies there. */
  private lay(m: Motion, time: number, low: number, over: T.Vector3 | null = null): boolean {
    const {body} = this,
      at = fall(m, time - m.t, body),
      normal = at.r.clone().cross(at.v),
      to = (ahead: T.Vector3) => velocityOver(at.r, ahead, low, body.mu, normal),
      axis = normal.clone().normalize(),
      now = lowestAhead(at, body.mu),
      turned = (angle: number) => now.clone().applyAxisAngle(axis, angle),
      cost = (angle: number) => to(turned(angle))?.velocity.sub(at.v).length() ?? Infinity;
    let ahead = over ?? now;
    if (!over) {
      // Where the lowest point lies may shift a little: held in its place it would cost many times as much.
      let from = -0.4,
        high = 0.4;
      for (let i = 0; i < 50; i++) {
        const a = from + (high - from) / 3,
          b = high - (high - from) / 3;
        if (cost(a) < cost(b)) high = b;
        else from = a;
      }
      ahead = turned((from + high) / 2);
    }
    const way = to(ahead);
    if (!way) return false;
    const deltaV = way.velocity.sub(at.v).length(),
      burn: LanderBurn = {
        kind: 'over',
        time,
        arrival: time + way.time,
        low,
        deltaV,
        aim: fixedUnit(ahead, {body}, time + way.time),
        fine: true
      };
    if (deltaV < 0.03) return false;
    this.burns = [burn];
    this.phase = 'wait';
    this.event = time;
    this.aim = null;
    return true;
  }
  private aimLow(m: Motion, first = false): void {
    const {plan, body} = this;
    if (!plan) return;
    const {low, high} = reachOf(m, body.mu);
    if (Math.abs(low - plan.low) < nearEnough(plan)) return;
    // On an orbit it takes least at the highest point; on the way in at once.
    const toLow = this.untilLow(m),
      half = high === Infinity ? Infinity : Math.PI * Math.sqrt(((low + high) / 2) ** 3 / body.mu),
      // (A little past it: exactly opposite the lowest point no plane is defined.)
      wait = first && toLow - half > this.lead + 30 ? toLow - 0.97 * half : this.lead;
    this.lay(m, m.t + wait, plan.low);
  }
  override step(f: Flight, dt: number, manual = false): void {
    if (!this.owner) return;
    if (f !== this.owner) return this.stop('cancelled', '機体の切り替え');
    if (!Number.isFinite(dt) || dt < 0) return this.stop('failed', '無効な時間刻み');
    if (dt === 0) return;
    if (f.crashed || f.failureEvents.length > this.harm) return this.stop('failed', '機体が損傷しました');
    if (!canControl(f)) return this.stop('failed', '機体の制御を失いました');
    const g = this.goal,
      {plan} = this;
    if (!g || !plan) throw TypeError('No capture plan');
    if (referenceBody(f.pos, f.universalTime).id !== g.body.id)
      return this.stop('failed', g.body.name + 'の重力圏を離れました');
    this.manual = manual;
    this.spent += (f.lastThrust / f.stats.mass) * dt;
    f.sas = true;
    f.sasMode = 'hold';
    if (!this.keepThrust(f)) return;
    const m = motionOf(f, g.body),
      top = g.body.radius + g.body.atmosphereTop,
      air = bodyAir(g.body, m.r.length() - g.body.radius),
      force = availableEngineForce(f, air.oxygen, air.pressure),
      full = force.length() / f.stats.mass,
      axis = force.lengthSq() ? force.normalize() : new T.Vector3(0, 1, 0);
    this.craftNow(f, g);
    if (this.stage !== 'air' && m.r.length() < top) {
      this.stage = 'air';
      this.burns = [];
      this.phase = 'coast';
      this.burning = this.rescue = this.turned = false;
    }
    if (this.stage === 'air') return this.through(f, m, g, axis, full, plan);
    if (this.phase === 'wait') return this.wait(f, m, g, axis);
    if (this.phase === 'burn') return this.burn(f, m, g, axis, full);
    this.between(f, m, g, axis, plan);
  }
  /** Seconds the craft goes on in the air, or until it is there with its tail turned to the wind; null: neither. */
  thinAir(now: number): number | null {
    if (this.manual || this.rescue || this.burning) return null;
    if (this.stage === 'air') return Number.isFinite(this.leaves) ? Math.max(0, this.leaves - now) : null;
    return this.stage === 'in' && this.phase === 'coast' && this.entry <= this.lead + 60
      ? Math.max(0, this.entry)
      : null;
  }
  /** Seconds until the air, as last looked at. */
  private entry = Infinity;
  /** Out of the air with nothing to burn. */
  private between(f: Flight, m: Motion, g: Goal, axis: T.Vector3, plan: AirCapturePlan): void {
    const {body} = this,
      left = this.untilLow(m);
    f.throttle = 0;
    if (this.stage === 'lift') {
      this.stop('complete', named('モナカを回る軌道に入りました（', body) + this.orbitWords(m) + '）');
      return;
    }
    if (!Number.isFinite(left)) return this.stop('failed', '大気に入る道すじから外れました');
    const next = this.trimmed < TRIMS.length ? TRIMS[this.trimmed] : 0,
      entry = (this.entry = left - this.fromEdge(m));
    if (this.trimmed < TRIMS.length && left <= next + 5) {
      // (More than one may be due where the way in begins near.)
      while (this.trimmed < TRIMS.length && left <= TRIMS[this.trimmed] + 5) this.trimmed++;
      if (entry > this.lead + 90) {
        this.aimLow(m);
        if (this.burns.length) return;
      }
    }
    // (Nothing changes the path meanwhile: one that is right needs no other look, and no stop of the fast time for it.)
    const off = Math.abs(reachOf(m, body.mu).low - plan.low) >= nearEnough(plan),
      trim = off && this.trimmed < TRIMS.length ? left - TRIMS[this.trimmed] : Infinity;
    this.event = m.t + Math.min(trim, Math.max(0, entry - this.lead - 30));
    // Tail first in good time.
    if (entry < this.lead + 60) {
      const wind = m.v.clone().sub(groundVelocity(g.body, m.r)).negate();
      this.prepare(f, axis, wind, entry);
    } else if (!this.aim) this.point(f, axis, axis.clone().applyQuaternion(f.q));
    if (Math.abs(reachOf(m, body.mu).low - plan.low) > 4000 && entry < this.lead && this.flown === 0)
      return this.stop('failed', '近点が計画の高さから外れています。もう一度始めてください');
  }
  /** Seconds the craft needs from the edge of the air to the lowest point. */
  private fromEdge(m: Motion): number {
    const {mu, radius, atmosphereTop} = this.body,
      {low, energy} = reachOf(m, mu),
      top = radius + atmosphereTop;
    if (low >= top) return 0;
    const speed = Math.sqrt(2 * (energy + mu / low));
    return Math.sqrt(top * top - low * low) / speed;
  }
  private orbitWords(m: Motion): string {
    const {mu, radius} = this.body,
      {low, high} = reachOf(m, mu);
    return '近点 ' + altitudeText(low - radius) + '・遠点 ' + altitudeText(high - radius);
  }
  /** Through the air: the tail to the wind, and the engine for what is left. */
  private through(f: Flight, m: Motion, g: Goal, axis: T.Vector3, full: number, plan: AirCapturePlan): void {
    const {body} = this,
      {mu, radius} = body,
      top = radius + body.atmosphereTop,
      climbing = m.r.dot(m.v) > 0;
    if (climbing && m.r.length() > top) return this.outside(f, m, plan);
    this.event = NaN;
    const wind = m.v.clone().sub(groundVelocity(g.body, m.r)),
      wanted = this.flown === 0 ? plan.stay : plan.goal,
      drag = this.craft?.drag ?? 0;
    if (Math.abs(m.t - this.seen) >= 0.5) {
      this.seen = m.t;
      const {out} = passThrough(m, body, drag),
        high = out ? reachOf(out, mu).high : 0;
      this.expected = high - radius;
      this.leaves = out ? out.t : NaN;
      // Too much: out again on the engine, before the ground is near.
      if (high < top + 4000) this.rescue = this.turned = true;
      else if (high > top + OUT) this.rescue = false;
      // What the air will have left over by the time the craft is out again.
      const then = out && reachOf(out, mu),
        need = then
          ? Math.max(
              0,
              Math.sqrt(2 * (then.energy + mu / then.low)) -
                Math.sqrt(2 * mu * (1 / then.low - 1 / (then.low + wanted)))
            )
          : 0,
        ahead = climbing ? 0 : this.untilLow(m);
      this.short = need;
      // Half of the burn before the lowest point, where a push counts most.
      this.burning =
        !this.turned && this.helps(plan) && high > wanted && need > 0
          ? this.burning || !(ahead > need / Math.max(0.1, full) / 2)
          : false;
    }
    const way = this.turned ? wind : wind.clone().negate();
    this.point(f, axis, early(way, m, body));
    if (this.rescue) f.throttle = this.off < 30 / DEG ? 1 : this.windy(f) ? 0.3 : 0.1;
    else if (this.burning && this.off < 15 / DEG)
      // (No more than is asked for until it is looked at again.)
      f.throttle = Math.min(1, Math.max(0.05, this.short / 0.5 / Math.max(0.1, full)));
    else {
      const off = this.off * DEG;
      this.steadying = !this.manual && this.windy(f) && (off > 3 || (this.steadying && off > 1.5));
      f.throttle = this.steadying ? 0.4 : 0;
    }
    if (this.manual) f.throttle = 0;
  }
  /**
   * Whether the engine has a part in this pass: in the first, to stay at the planet; later only where the plan, made anew
   * after each pass, ends with this one. (It once burnt in the second of many what the air would have taken for nothing.)
   */
  private helps(plan: AirCapturePlan): boolean {
    return this.flown === 0 || (plan.passes <= 1 && plan.engine > 1);
  }
  /** Out of the air again: another pass, or up with the lowest point. */
  private outside(f: Flight, m: Motion, plan: AirCapturePlan): void {
    const {body} = this,
      {mu, radius} = body,
      {low, high} = reachOf(m, mu);
    f.throttle = 0;
    this.flown++;
    this.burning = this.rescue = this.steadying = false;
    this.aim = null;
    if (high === Infinity || high > body.sphereOfInfluence * 0.9)
      return this.stop('failed', named('大気で十分に減速できず、モナカから離れていきます', body));
    const half = Math.PI * Math.sqrt(((low + high) / 2) ** 3 / mu),
      // (A little past the highest point: exactly opposite the lowest one no plane is defined.)
      toHigh = this.untilLow(m) - 0.97 * half;
    if (high > radius + LOW_ENOUGH && this.flown < 24) {
      this.stage = 'in';
      this.trimmed = 0;
      this.phase = 'coast';
      try {
        this.plan = {...planFor(f, m, body, this.gently), stay: plan.goal};
      } catch {
        // (With the plan it had: only the height of the pass matters.)
        this.plan = {...plan, passes: Math.max(1, plan.passes - 1)};
      }
      // The lowest point is set right at the highest one, where that takes least.
      if (this.plan && Math.abs(low - this.plan.low) > nearEnough(this.plan))
        this.lay(m, m.t + Math.max(this.lead, toHigh), this.plan.low);
      return;
    }
    this.stage = 'lift';
    const over = Math.min(high - 500, radius + body.guide.mend.aim),
      time = m.t + Math.max(20, toHigh);
    if (low >= over - 1000 || !this.lay(m, time, over)) this.phase = 'coast';
  }
}
