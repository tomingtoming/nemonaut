// How strongly a craft can turn itself: the torque of its reaction wheels, RCS and gimballed engines against
// its inertia, and how long the SAS needs with it. The workshop's check (info-hub.ts) and the HUD's SAS state
// (attitude-state.ts) read the same figures. Pure: no DOM, no state.
//
// What the SAS does with a craft follows from one figure, its angular acceleration at full torque α. A strong
// one gets the plain command (core.ts) and stops. One that is heavy for its wheels gets gains of its own
// (sas-gain.ts): it speeds up, brakes in time and stops without a swing, so its time grows only with 1/√α. The times here were flown: a 90° turn about the weakest axis, to rest
// within 1°, in every rocket among the examples and its upper stage, with full, half and a tenth of the fuel
// (tests/attitude-authority.test.mjs).
import * as T from 'three';
import {partCenter, partMass, partRotation} from './aero.js';
import {cargoCollisionBoxes, hasCargoBay} from './cargo-geometry.js';
import {PARTS, isPartType, spec, type Part, type PartDefinition, type PartType} from './catalog.js';
import {stageThrustDiagnostics} from './design-diagnostics.js';
import {shroudedEngines} from './engine-shrouds.js';
import {orbitDeltaV} from './orbit-capability.js';
import {mixRCS, rcsThrusters} from './rcs.js';
import {createFuel, fuelNetworks, stageDrain, stagePerformance, type FuelMap} from './resources.js';
import {STRONG_FROM, topRate, weakness} from './sas-gain.js';
const DEG = 180 / Math.PI;
/**
 * The longest time (s) a 90° turn may take before the craft counts as too weak to steer itself. Flown on their
 * own batteries, the slowest craft that manages is Trident with full tanks (109 s, a third of its charge); its
 * planned burns start on time. The next one is Atlas on its first stage: 227 s with a tenth of the fuel left
 * and 360 s full, when the battery runs out in the middle of the turn and the burn is missed. The limit
 * stands in that gap.
 */
export const TURN_LIMIT = 150;
export interface AttitudeAuthority {
  /** About the vessel's own x, y, z axes: moment of inertia (kg·m²) and the torques (N·m) that work now. */
  inertia: T.Vector3;
  wheels: number;
  rcs: T.Vector3;
  gimbal: T.Vector3;
}
export interface AuthorityOptions {
  /** Left out: full tanks. */
  fuel?: FuelMap;
  /** Thrust (N) by engine id: only an engine that pushes steers. */
  thrust?: ReadonlyMap<string, number>;
  /** Share of the wheels' torque the electricity allows; 0 with the wheels switched off. */
  wheels?: number;
  rcs?: boolean;
}
/** The moments of inertia about the centre of mass, of the same boxes the physics is built from. */
function momentOfInertia(parts: readonly Part[], fuel: FuelMap): {com: T.Vector3; inertia: T.Vector3} {
  const com = new T.Vector3(),
    inertia = new T.Vector3();
  let mass = 0;
  for (const p of parts) {
    const m = partMass(p, fuel);
    mass += m;
    com.addScaledVector(partCenter(p), m);
  }
  com.divideScalar(mass || 1);
  for (const p of parts) {
    const d = spec(p),
      m = partMass(p, fuel),
      rotation = partRotation(p),
      center = partCenter(p).sub(com),
      boxes = (hasCargoBay(d) ? cargoCollisionBoxes(d, p.cargoOpen) : d.collisionBoxes) ?? [
        {center: [0, 0, 0], size: d.size}
      ],
      volume = boxes.reduce((sum, b) => sum + b.size[0] * b.size[1] * b.size[2], 0);
    for (const box of boxes) {
      const [x, y, z] = box.size,
        share = (m * x * y * z) / volume,
        r = new T.Vector3(box.center[0], box.center[1], box.center[2]).applyQuaternion(rotation).add(center),
        turn = rotation.clone();
      if ('rotation' in box && box.rotation)
        turn.multiply(
          new T.Quaternion().setFromEuler(new T.Euler(box.rotation[0], box.rotation[1], box.rotation[2]))
        );
      const own = new T.Vector3(y * y + z * z, x * x + z * z, x * x + y * y).multiplyScalar(share / 12);
      for (const [i, axis] of [
        new T.Vector3(1, 0, 0),
        new T.Vector3(0, 1, 0),
        new T.Vector3(0, 0, 1)
      ].entries()) {
        const local = axis.clone().applyQuaternion(turn.clone().invert());
        inertia.setComponent(
          i,
          inertia.getComponent(i) +
            own.x * local.x ** 2 +
            own.y * local.y ** 2 +
            own.z * local.z ** 2 +
            share * (r.lengthSq() - r.getComponent(i) ** 2)
        );
      }
    }
  }
  return {com, inertia};
}
export function attitudeAuthority(
  parts: readonly Part[],
  {fuel = createFuel(parts), thrust, wheels = 1, rcs = false}: AuthorityOptions = {}
): AttitudeAuthority {
  const {com, inertia} = momentOfInertia(parts, fuel),
    jets = new T.Vector3(),
    gimbal = new T.Vector3();
  if (rcs) {
    const thrusters = rcsThrusters(parts, PARTS).filter(t => (fuel.get(t.id) ?? 0) > 0);
    if (thrusters.length)
      for (const i of [0, 1, 2]) {
        const command = new T.Vector3().setComponent(i, 1),
          levels = mixRCS(thrusters, com, command, new T.Vector3());
        jets.setComponent(
          i,
          Math.max(
            0,
            thrusters.reduce(
              (sum, t, j) =>
                sum +
                t.position.clone().sub(com).cross(t.direction).getComponent(i) * t.thrust * (levels[j] ?? 0),
              0
            )
          )
        );
      }
  }
  if (thrust?.size) {
    const shrouded = shroudedEngines(parts);
    for (const p of parts) {
      const d = spec(p),
        force = thrust.get(p.id) ?? 0;
      if (!d.gimbal || !force || p.gimbalEnabled === false || shrouded.has(p.id)) continue;
      const rotation = partRotation(p),
        lever = partCenter(p)
          .sub(com)
          .dot(new T.Vector3(0, 1, 0).applyQuaternion(rotation)),
        torque = Math.abs(lever) * force * Math.sin(d.gimbal / DEG);
      for (const axis of [new T.Vector3(1, 0, 0), new T.Vector3(0, 0, 1)]) {
        axis.applyQuaternion(rotation);
        gimbal.add(
          new T.Vector3(Math.abs(axis.x), Math.abs(axis.y), Math.abs(axis.z)).multiplyScalar(torque)
        );
      }
    }
  }
  return {
    inertia,
    wheels:
      wheels *
      parts.reduce((sum, p) => sum + (p.reactionEnabled === false ? 0 : (spec(p).reactionTorque ?? 0)), 0),
    rcs: jets,
    gimbal
  };
}
/** Angular acceleration at full torque about each of the vessel's axes, °/s². */
export function angularAcceleration(a: AttitudeAuthority): T.Vector3 {
  const about = (i: number) =>
    ((a.wheels + a.rcs.getComponent(i) + a.gimbal.getComponent(i)) /
      Math.max(1e-9, a.inertia.getComponent(i))) *
    DEG;
  return new T.Vector3(about(0), about(1), about(2));
}
/**
 * Seconds the SAS takes to turn a coasting craft of this angular acceleration (°/s²) by 90° and bring it to
 * rest: within 5% of the turns flown up to 10°/s², within a quarter above. Not `coasting`, on the thrust of an
 * engine, the plain command swings from 20°/s² on.
 */
export function turnTime(acceleration: number, coasting = true): number {
  if (!(acceleration > 0)) return Infinity;
  const braked = 25 / Math.sqrt(acceleration) + 2.3;
  if (!coasting) {
    const heavy = weakness(acceleration / DEG, false);
    return 1 / (heavy / braked + (1 - heavy) / Math.max(5, 530 / acceleration));
  }
  if (acceleration >= STRONG_FROM * DEG) return braked;
  // From 10°/s² on both commands are mixed and the turn is quicker; from some 60°/s² its rate is bounded.
  const mixed = braked * (1 - 0.15 * T.MathUtils.clamp((acceleration - 10) / 3, 0, 1));
  return acceleration > 10 ? Math.max(4.8, mixed) : braked;
}
/**
 * Seconds until a turn with `angle` degrees to go comes to rest, at `closing` °/s towards its end now, for a
 * craft of this angular acceleration (°/s²). The same turn as turnTime: full torque up to the rate that half
 * of it can still stop (sas-gain.ts), then the brake.
 */
export function turnTimeLeft(angle: number, closing: number, acceleration: number, coasting = true): number {
  if (!(acceleration > 0)) return Infinity;
  const peak = Math.sqrt((2 * acceleration * angle + closing * closing) / 3),
    moving = (to: number, from: number) =>
      peak > from ? (3 * peak - from) / acceleration : from > 0 ? (2 * to) / from : 0,
    settle = 2.3;
  return (
    (moving(angle, closing) + settle) *
    (turnTime(acceleration, coasting) /
      ((3 * Math.sqrt((2 * acceleration * 90) / 3)) / acceleration + settle))
  );
}
/**
 * The electricity (EC) wheels of `torque` N·m use for a turn of `angle` degrees from rest. Flown with Gemini,
 * Trident, Luna Expedition, Pioneer Heavy, Surveyor and Tug Launcher over 30°, 90° and 170°: within a third,
 * mostly within a tenth, and rather too much than too little (tests/autopilot-power.test.mjs).
 */
export function turnCharge(angle: number, acceleration: number, torque: number, coasting = true): number {
  if (!(angle > 0)) return 0;
  const alpha = acceleration / DEG,
    heavy = weakness(alpha, coasting),
    share = 0.57 * (angle / 90) ** 0.15 * (0.55 + 0.45 * heavy),
    free = turnTimeLeft(angle, 0, acceleration, coasting) * share;
  if (!coasting) return (torque / 1000) * free;
  // Up to the greatest rate and back again, at full torque; a tenth more for the approach.
  const bounded = Math.min(free, 2.2 * (topRate(alpha, true) / alpha));
  return (torque / 1000) * (free + (bounded - free) * Math.min(1, heavy / 0.8));
}
export const tooWeak = (acceleration: number): boolean => turnTime(acceleration) > TURN_LIMIT;

export interface StageAuthority {
  stage: number;
  mass: number;
  /** Seconds for a 90° turn of the slowest axis on the wheels alone, and with RCS as well (null: no RCS). */
  turn: number;
  turnRcs: number | null;
  /** The same without the reaction wheels that are parts of their own; null: it carries none that is switched on. */
  without: number | null;
  /** For one that is too slow with all it has: the least wheel as wide as its hull that helps it, and the time with it. */
  helps: {type: PartType; turn: number} | null;
}
/** Whether it turns the craft and does nothing else: a reaction wheel that is a part of its own. */
const isWheelPart = (d: Pick<PartDefinition, 'reactionTorque' | 'control' | 'hidden'>): boolean =>
  !!d.reactionTorque && !d.control && !d.hidden;
/** The reaction wheels one can add, the small one first. */
export const WHEEL_PARTS: readonly PartType[] = Object.keys(PARTS)
  .filter(isPartType)
  .filter(type => isWheelPart(PARTS[type]))
  .sort((a, b) => PARTS[a].size[0] - PARTS[b].size[0]);
/** The wheel that would make a stage turn in time, or the strongest that fits it where none does; null: none fits, or helps. */
function wheelFor(parts: readonly Part[], fuel: FuelMap, now: number): StageAuthority['helps'] {
  const a = attitudeAuthority(parts, {fuel, rcs: true}),
    // As wide as the widest thing it has: a wheel fits between two of those, and a narrower one beside them.
    wide = Math.max(
      ...parts.map(p => (p.shape?.kind === 'body' || spec(p).stackDiameters ? spec(p).size[0] : 0))
    );
  let best: StageAuthority['helps'] = null;
  for (const type of WHEEL_PARTS) {
    const d = PARTS[type];
    if (d.size[0] > wide + 0.05) break;
    const c = angularAcceleration({...a, wheels: a.wheels + (d.reactionTorque ?? 0)}),
      turn = turnTime(Math.min(c.x, c.y, c.z));
    if (turn < now * 0.8) best = {type, turn};
    if (best && turn <= TURN_LIMIT) break;
  }
  return best;
}
/**
 * The weakest configuration that coasts in space, or null when none does: every stage as it stands once its
 * tanks are down to a tenth. From the pad a stage counts only when the Δv up to its end reaches orbit: one
 * that is dropped on the way up steers with its burning engines and never has to hold itself.
 */
export function weakestStage(parts: readonly Part[], fromPad: boolean): StageAuthority | null {
  const need = fromPad ? orbitDeltaV() : 0,
    gained = stagePerformance(parts, undefined, null, {rocketOnly: true}),
    fuel = new Map(createFuel(parts));
  let weakest: StageAuthority | null = null;
  if (!gained.length) return null;
  for (const s of stageThrustDiagnostics(parts, null, {density: 0}).stages) {
    const retained = parts.filter(p => s.partIds.includes(p.id)),
      drained = fuelNetworks(retained)
        .groups.filter(g => g.engines.some(p => s.full.engineIds.includes(p.id)))
        .flatMap(g => stageDrain(g, retained, fuel, s.stage));
    for (const tank of drained) fuel.set(tank.id, (fuel.get(tank.id) ?? 0) * 0.1);
    if (gained.reduce((sum, p) => sum + (p.stage <= s.stage ? p.dv : 0), 0) >= need) {
      const turn = (rcs: boolean, of = retained) => {
          const a = angularAcceleration(attitudeAuthority(of, {fuel, rcs}));
          return turnTime(Math.min(a.x, a.y, a.z));
        },
        now = turn(false),
        most = retained.some(p => spec(p).rcsThrust) ? turn(true) : null;
      if (!weakest || now > weakest.turn)
        weakest = {
          stage: s.stage,
          mass: retained.reduce((sum, p) => sum + partMass(p, fuel), 0),
          turn: now,
          turnRcs: most,
          without: retained.some(p => isWheelPart(spec(p)) && p.reactionEnabled !== false)
            ? turn(
                false,
                retained.map(p => (isWheelPart(spec(p)) ? {...p, reactionEnabled: false} : p))
              )
            : null,
          helps: Math.min(now, most ?? Infinity) > TURN_LIMIT ? wheelFor(retained, fuel, most ?? now) : null
        };
    }
    for (const tank of drained) fuel.set(tank.id, 0);
  }
  return weakest;
}
