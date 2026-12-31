// Automatic burn of a fixed maneuver node: holds the burn attitude, waits for the planned start,
// throttles to the plan, and stops when the node completes or the vessel or plan changes. A node that
// is overdue or partly burnt (a stopped burn started again) burns what is left as soon as the attitude
// settles. While the player holds an attitude key the vessel is theirs: the burn pauses off its
// direction and the session takes the attitude back, and realigns, when the key is released.
// Wheels without the electricity for the turn leave it to the engine where that swivels: the craft waits as
// it is, and shortly before the ignition a weak burn turns it (thrust-turn.ts). The node takes that push off
// its remaining Δv as a vector, so the burn that follows at once makes up for it and the orbit is the planned
// one (tests/thrust-turn.test.mjs). That turn alone is `turnOnly`: the player's button for a hand-flown burn.
import {partedText} from './tether.js';
import {solidBurning, SOLID_BURNING} from './resources.js';
import * as T from 'three';
import {transferBurnTiming} from './timed-rendezvous.js';
import {canControl} from './fleet.js';
import {spec} from './catalog.js';
import {attitudeTarget} from './navigation.js';
import {bodyOrbitState} from './celestial.js';
import {terminalBurnDuration} from './maneuver-thrust-profile.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {maneuverDirection, validateManeuverNode, type ManeuverNodeRecord} from './maneuver-node.js';
import {flyByAutopilot} from './node-timing.js';
import {
  ALIGNMENT_WINDOW,
  maneuverExecutionPlan,
  maneuverExecutionThrottle,
  type ManeuverExecutionPlan,
  type ManeuverSettings
} from './maneuver-execution-plan.js';
import {holdAttitude} from './attitude-hold.js';
import type {Flight} from './core.js';
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import {litStageDry, safeStaging} from './safe-staging.js';
import {STAGE_CLEAR} from './staged-burn.js';
import {centerOfMass} from './center-of-mass.js';
import {batteryOut, wheelsFallShort} from './autopilot-power.js';
import {
  TURNED_ANGLE,
  TURNED_RATE,
  noseRate,
  thrustTurn,
  turnLead,
  turnWithin,
  type ThrustTurn
} from './thrust-turn.js';
export type {ManeuverExecutionPlan, ManeuverSettings} from './maneuver-execution-plan.js';

/** Δv (m/s) left at the end of a burn that a craft without electricity does not turn for again. */
const LAST_BIT = 1;
const TOO_SMALL = '電力切れ：このマニューバは小さく、向き合わせの噴射のほうが大きくなります';
const planKey = (n: ManeuverNodeRecord): string =>
  JSON.stringify([
    n.universalTime,
    n.time,
    n.impulse,
    n.plannedThrottle,
    n.tolerance,
    n.capture,
    n.returnPlan,
    n.departure,
    n.rendezvous
  ]);
const craftKey = (f: Flight): string =>
  JSON.stringify([
    f.stage,
    [...f.active],
    f.parts.map(p => [p.id, p.thrustLimit, p.fuelEnabled, p.fuelCrossfeed])
  ]);
/** A plan worked out for the thrust profile of the lit stage: another stage would fly another burn. */
const profiled = (n: ManeuverNodeRecord): boolean => !!(n.returnPlan || n.departure || n.rendezvous);
/** The player's choice, or a plan that was made to run through more than one stage. */
const staged = (n: ManeuverNodeRecord | null | undefined, wanted?: boolean): boolean =>
  wanted === true || !!n?.capture?.staged;
const STAGE_SHORT = '現在の点火段の燃料が不足しています';
/** Seconds of burn at full thrust: in the lit stage, or with `autostage` through the ones after it too. */
function burnLength(f: Flight, n: ManeuverNodeRecord, left: number, autostage: boolean): {duration: number} {
  let refused = Error(STAGE_SHORT);
  if (!litStageDry(f) || !autostage || profiled(n))
    try {
      const estimate = captureBurnEstimate(f, left);
      if (estimate.enough) return estimate;
    } catch (error) {
      if (!autostage || profiled(n) || !(error instanceof Error)) throw error;
      refused = error;
    }
  const next = profiled(n) ? '' : safeStaging(f),
    duration = typeof next === 'number' ? stagedBurnTime(burnStages(f), left) : null;
  if (typeof next === 'number' && duration === null)
    throw Error('残りの全段でもΔvが足りません（このマニューバの残り ' + left.toFixed(1) + ' m/s）');
  if (autostage && duration !== null) return {duration};
  throw autostage && next
    ? Error(refused.message + '。自動では次段へ進めません：' + next)
    : duration !== null
      ? Error(refused.message + '。「自動で次段へ進む」を入れると、燃え尽きたら次の段で続けます')
      : refused;
}
/** When and how long the Δv left on a node burns from now on: at its time, or at once when that has passed. */
export function remainingBurnPlan(
  f: Flight,
  n: ManeuverNodeRecord,
  settings: ManeuverSettings = {}
): ManeuverExecutionPlan {
  const left = new T.Vector3(...n.remaining).length(),
    estimate = burnLength(f, n, left, staged(n, settings.autostage));
  const plan = maneuverExecutionPlan(n, f.universalTime, estimate.duration, {...settings, overdue: 'now'});
  if (n.rendezvous)
    plan.duration = transferBurnTiming(f, left, {burnThrottle: n.rendezvous.burnThrottle}).duration;
  if (n.returnPlan || n.departure) {
    plan.duration = terminalBurnDuration(left, dv => captureBurnEstimate(f, dv).duration, n.tolerance ?? 0.5);
    if (plan.duration > 1200) throw Error('20分を超える噴射は未対応です');
  }
  return plan;
}
export class ManeuverSession {
  declare owner: Flight | null;
  declare state: string;
  declare message: string;
  // The fields below are assigned by start() and describe the burn only while owner is set.
  declare plan: ManeuverExecutionPlan | undefined;
  declare node: ManeuverNodeRecord | null | undefined;
  declare previousStop: boolean | undefined;
  declare signature: string | undefined;
  declare craft: string | undefined;
  declare body: string | undefined;
  declare stable: number;
  declare offAxis: number;
  declare lit: boolean | undefined;
  /** Δv (m/s) left on the node when this run started; the node was partly burnt before it. */
  declare planned: number;
  declare resumed: boolean;
  /** Angle (rad) between the thrust axis and the burn direction at the last step. */
  declare angle: number;
  /** The player is holding an attitude key (the last step). */
  declare manual: boolean;
  /** The player took the attitude at some point: realigning afterwards is given time. */
  declare overridden: boolean;
  /** Seconds lost to manual attitude input and the realignment after it. */
  declare delay: number;
  /** The weak burn that turns the craft because the wheels cannot; null while they do. */
  declare turn: ThrustTurn | null;
  /** The weak throttle that brings the nose back in the middle of the burn (the wheels cannot), else 0. */
  declare righting: number;
  /** That weak burn is on. */
  declare steering: boolean;
  /** The run ends when the craft points: the burn is the player's. */
  declare turnOnly: boolean;
  /** Drops a dry stage and lights the next one by itself; until `clearAt` the engine then rests. */
  declare autostage: boolean;
  declare private clearAt: number;
  /** Flight time at which `turn` was worked out, and at which its burn began. */
  declare private judged: number;
  declare private steeredFrom: number;
  /** The attitude held until the turn begins. */
  declare private waitingAt: T.Quaternion | null;
  constructor() {
    this.owner = null;
    this.state = 'idle';
    this.message = '待機';
    this.planned = 0;
    this.resumed = false;
    this.angle = NaN;
    this.manual = false;
    this.overridden = false;
    this.delay = 0;
    this.turn = null;
    this.righting = 0;
    this.steering = false;
    this.turnOnly = false;
    this.autostage = false;
    this.clearAt = -Infinity;
  }
  start(f: Flight | null | undefined, settings: ManeuverSettings = {}, turnOnly = false): void {
    if (this.owner) throw Error('実行中の噴射を停止してください');
    if (!f || !canControl(f)) throw Error('操縦可能な機体が必要です');
    if (partedText(f)) throw Error(partedText(f));
    if (f.throttle !== 0) throw Error('スロットルを0にしてください');
    const orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
    if (orbit.altitude < Math.max(1000, orbit.body.atmosphereTop ?? 0))
      throw Error('大気圏外で開始してください');
    const n = validateManeuverNode(f.maneuver);
    if (!n) throw Error('マップでマニューバを作成してください');
    const left = new T.Vector3(...n.remaining).length();
    if (n.complete || left < (n.tolerance ?? 0.5))
      throw Error('このマニューバは噴射済みです（残り ' + left.toFixed(2) + ' m/s）');
    const resumed = new T.Vector3(...n.remaining).distanceTo(new T.Vector3(...n.impulse)) > 1e-5;
    if (
      n.rendezvous &&
      (f.targetPartId !== n.rendezvous.targetPartId || !f.navigationTarget || f.navigationTarget.crashed)
    )
      throw Error('会合マニューバの目標が変更されたか失われました');
    if (turnOnly && !thrustTurn(f, 90)) throw Error('噴射で向きを変えられるエンジンが点火していません');
    this.plan = remainingBurnPlan(f, n, settings);
    this.node = f.maneuver;
    if (!this.node) throw TypeError('The validated maneuver is no longer on the vessel');
    flyByAutopilot(this.node);
    this.previousStop = this.node.stopAtTarget;
    this.signature = planKey(this.node);
    this.craft = craftKey(f);
    this.body = orbit.bodyId;
    this.owner = f;
    this.state = 'aligning';
    this.message = '姿勢合わせ';
    this.stable = 0;
    this.offAxis = 0;
    this.lit = false;
    this.planned = left;
    this.resumed = resumed;
    this.angle = NaN;
    this.manual = false;
    this.overridden = false;
    this.delay = 0;
    this.turn = null;
    this.righting = 0;
    this.steering = false;
    this.turnOnly = turnOnly;
    this.setAutostage(staged(this.node, settings.autostage));
    this.clearAt = -Infinity;
    this.judged = -Infinity;
    this.steeredFrom = 0;
    this.waitingAt = null;
  }
  /**
   * Whether the engine has to turn the craft. Decided on the estimate while the turn has not begun; a turn the
   * wheels are on is left to them until the store is empty: half way the estimate for the rest is too high.
   */
  private judge(f: Flight, angle: number, wait: number): void {
    if (this.steering || Math.abs(f.universalTime - this.judged) < 1) return;
    const first = this.judged === -Infinity;
    this.judged = f.universalTime;
    const within = turnWithin(wait);
    if (this.turnOnly) this.turn = thrustTurn(f, angle, within);
    else if (first || this.turn || batteryOut(f))
      this.turn =
        (angle > TURNED_ANGLE || noseRate(f) > 3 * TURNED_RATE || this.turn) &&
        wheelsFallShort(f, Math.max(angle, 2), wait)
          ? thrustTurn(f, angle, within)
          : null;
  }
  setAutostage(on: boolean): void {
    this.autostage = staged(this.node, on) && !!this.node && !profiled(this.node) && !this.turnOnly;
  }
  stop(state = 'cancelled', message = '中止'): void {
    const f = this.owner;
    if (!f) return;
    f.throttle = 0;
    holdAttitude(f);
    if (!this.node) throw TypeError('No maneuver node to restore');
    if (this.previousStop === undefined) delete this.node.stopAtTarget;
    else this.node.stopAtTarget = this.previousStop;
    this.owner = null;
    this.state = state;
    this.message = message;
    this.steering = false;
    this.turn = null;
    this.righting = 0;
  }
  /** `manual`: the player holds an attitude key this step (the core then follows the player). */
  step(f: Flight, dt: number, manual = false): void {
    if (!this.owner) return;
    if (f !== this.owner) {
      this.stop('cancelled', '機体切替');
      return;
    }
    if (!Number.isFinite(dt) || dt < 0) {
      this.stop('failed', '無効な時間刻み');
      return;
    }
    if (dt === 0) return;
    if (!canControl(f)) {
      this.stop('failed', '機体の制御を失いました');
      return;
    }
    if (
      f.maneuver !== this.node ||
      !this.node ||
      planKey(this.node) !== this.signature ||
      craftKey(f) !== this.craft
    ) {
      this.stop('cancelled', '機体またはマニューバが変更されました');
      return;
    }
    if (
      this.node.rendezvous &&
      (f.targetPartId !== this.node.rendezvous.targetPartId ||
        !f.navigationTarget ||
        f.navigationTarget.crashed)
    ) {
      this.stop('cancelled', '会合マニューバの目標が変更されたか失われました');
      return;
    }
    if (this.node.complete) {
      this.stop('complete', '予定噴射を完了しました');
      return;
    }
    const orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
    if (orbit.bodyId !== this.body || orbit.altitude < Math.max(1000, orbit.body.atmosphereTop ?? 0)) {
      this.stop('failed', '噴射の適用範囲を外れました');
      return;
    }
    if (!this.plan) throw TypeError('No execution plan');
    if (this.autostage && litStageDry(f)) {
      const presses = safeStaging(f);
      if (typeof presses === 'string') {
        this.stop('failed', '燃料切れ · 自動では次段へ進めません：' + presses);
        return;
      }
      f.throttle = 0;
      for (let i = 0; i < presses; i++) f.stageNext({keepBrake: true});
      this.craft = craftKey(f);
      this.clearAt = f.universalTime + STAGE_CLEAR;
    }
    if (f.universalTime > this.plan.startTime + this.plan.duration * 2 + 60 + this.delay) {
      this.stop('failed', '予定噴射を完了できませんでした');
      return;
    }
    f.sas = true;
    // captureBurnEstimate validated the stage's thrust along assembly +Y.
    // The pilot may have chosen a different forward direction on the command part.
    const thrustAxis = new T.Vector3(0, 1, 0),
      direction = maneuverDirection(this.node);
    f.sasMode = 'hold';
    // Both are null only without a node, and the node was checked above.
    const hold = attitudeTarget(f.q, thrustAxis, direction);
    if (!direction || !hold) throw TypeError('A maneuver node always has a burn direction');
    f.holdQ = hold;
    // The player's button hands the SAS over to the plan's direction from the start (the core takes it from there).
    if (this.turnOnly && f.rocketAxes) f.sasMode = 'maneuver';
    this.node.stopAtTarget = true;
    const angle = thrustAxis.applyQuaternion(f.q).angleTo(direction);
    if (!this.lit && !manual)
      this.judge(
        f,
        (angle * 180) / Math.PI,
        this.plan.onAlignment ? 0 : Math.max(0, this.plan.startTime - f.universalTime)
      );
    // An engine turns the nose, not the craft about its length: what is left of that rotation does no harm.
    const aligned =
      !manual &&
      !this.steering &&
      angle < (2 * Math.PI) / 180 &&
      (this.turn ? (noseRate(f) * Math.PI) / 180 : f.omega.length()) < 0.03;
    this.angle = angle;
    this.manual = manual;
    this.righting = 0;
    this.stable = aligned ? this.stable + dt : 0;
    f.throttle = 0;
    if (manual) this.overridden = true;
    if (this.overridden && this.stable < 0.5) {
      this.delay += dt;
      // The start passed, or is about to, with the attitude in the player's hands: the burn starts
      // late, once the attitude has settled again.
      if (!this.lit && !this.plan.onAlignment && f.universalTime >= this.plan.startTime - 1) {
        this.plan.onAlignment = true;
        this.plan.late = true;
      }
      if (!this.lit && this.plan.onAlignment)
        this.plan.startTime = Math.max(this.plan.startTime, f.universalTime + ALIGNMENT_WINDOW);
    }
    if (manual) {
      this.offAxis = 0;
      this.steering = false;
      this.message = '手動操縦中';
      if (!this.lit || angle > (5 * Math.PI) / 180) return;
    }
    if (this.turn && !this.lit && !this.steer(f, (angle * 180) / Math.PI, this.turn, this.plan)) return;
    if (this.turnOnly) {
      this.message = '向きを確かめています';
      if (this.stable < 0.5) return;
      this.stop('complete', 'マニューバの向きにそろいました');
      f.sasMode = 'maneuver';
      return;
    }
    if (this.plan.onAlignment && !this.lit && this.stable >= 0.5 && f.universalTime < this.plan.startTime)
      this.plan.startTime = f.universalTime;
    if (f.universalTime < this.plan.startTime) {
      this.state = aligned ? 'waiting' : 'aligning';
      this.message = aligned ? '噴射待機' : '姿勢合わせ';
      return;
    }
    if (!this.lit) {
      if (this.stable < 0.5) {
        if (f.universalTime > this.plan.startTime + 2)
          this.stop('failed', '開始時刻に姿勢が整いませんでした');
        return;
      }
      this.lit = true;
    }
    // At the end of a burn the rest swings round faster than the craft can follow. Without electricity that
    // last bit is not worth another turn: a weak push takes off what lies ahead of the nose, and that is it.
    const rest = new T.Vector3(...this.node.remaining).length();
    if (angle > (5 * Math.PI) / 180 && !manual && wheelsFallShort(f, (angle * 180) / Math.PI, 0)) {
      if (rest <= LAST_BIT && angle > Math.PI / 3) {
        this.node.complete = true;
        this.stop('complete', '予定噴射を完了しました');
        return;
      }
      const turn = thrustTurn(f, (angle * 180) / Math.PI);
      if (turn) {
        this.message = '噴射で向きを戻しています';
        this.righting = turn.throttle;
        f.throttle = turn.throttle;
        this.offAxis = 0;
        return;
      }
    }
    if (angle > (5 * Math.PI) / 180) {
      this.offAxis += dt;
      this.message = '方向ずれで噴射停止';
      // After the player's own steering the vessel may be far off: it gets the time of a full turn.
      if (this.offAxis > (this.overridden ? ALIGNMENT_WINDOW : 5))
        this.stop('failed', '噴射方向を維持できませんでした');
      return;
    }
    this.offAxis = 0;
    if (!manual && this.stable >= 0.5) this.overridden = false;
    const engines = f.parts.filter(
      p =>
        f.active.has(p.id) &&
        spec(p).thrust &&
        spec(p).thrustMedium !== 'air' &&
        spec(p).thrustMedium !== 'water'
    );
    if (!engines.some(p => f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) || 0) > 0))) {
      this.stop('failed', '燃料切れ · 噴射未達');
      return;
    }
    // A solid cannot be cut at the end of the burn: the node would be overshot by whatever it has left.
    if (solidBurning(f)) {
      this.stop('failed', SOLID_BURNING);
      return;
    }
    this.state = 'burning';
    this.message = '予定噴射';
    // The stage that was dropped gets out of the way first.
    if (f.universalTime < this.clearAt) return;
    f.throttle = maneuverExecutionThrottle(
      this.node,
      this.plan,
      new T.Vector3(...this.node.remaining).length()
    );
  }
  /** The turn by thrust: waits for its time, burns, stops the rotation. True once the craft points. */
  private steer(f: Flight, angle: number, turn: ThrustTurn, plan: ManeuverExecutionPlan): boolean {
    // Turned once, it is kept there: it does not wait for a later start again.
    const due =
        this.turnOnly ||
        this.steeredFrom > 0 ||
        plan.onAlignment ||
        f.universalTime >= plan.startTime - turnLead(turn),
      rate = noseRate(f);
    // A plan smaller than the push that turns the craft to it would be chased round and round.
    if (
      !this.steeredFrom &&
      turn.deltaV > 2 * new T.Vector3(...(this.node?.remaining ?? [0, 0, 0])).length()
    ) {
      this.stop('failed', TOO_SMALL);
      return false;
    }
    if (!due) {
      // What charge there is stays in store: the wheels are not asked for a turn they cannot finish.
      if (!this.waitingAt) this.waitingAt = f.q.clone();
      f.holdQ = this.waitingAt;
      this.stable = 0;
      this.state = 'aligning';
      this.message = '噴射待機（電力切れ）';
      return false;
    }
    this.waitingAt = null;
    if (!this.steering) {
      // The burn itself takes 2° (`aligned`): a drift within that is not worth another push.
      if (angle < (this.steeredFrom > 0 ? 1.9 : 1.5) * TURNED_ANGLE && rate < 3 * TURNED_RATE) return true;
      this.steering = true;
      this.steeredFrom = f.universalTime;
    } else if (angle < TURNED_ANGLE && rate < TURNED_RATE) {
      this.steering = false;
      return true;
    } else if (f.universalTime > this.steeredFrom + 1.5 * turn.seconds + 15) {
      this.stop('failed', '弱い噴射でも向きが合いませんでした');
      return false;
    }
    // Not there in time: it burns late instead of letting the node pass.
    if (!plan.onAlignment && f.universalTime >= plan.startTime - 1) plan.onAlignment = plan.late = true;
    if (plan.onAlignment) plan.startTime = Math.max(plan.startTime, f.universalTime + ALIGNMENT_WINDOW);
    this.state = 'aligning';
    this.message = '弱い噴射で向き合わせ';
    f.throttle = turn.throttle;
    return false;
  }
}
