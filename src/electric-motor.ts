// Propellers that electricity turns: no fuel, no oxygen, any air. Pure.
//  - What reaches the air is EFFICIENCY of the electricity (motor and its electronics 0.9, blades 0.78). By momentum theory a
//    disc of area A that pushes with T at the airspeed V gives the air behind it the extra speed w, and
//        T = 2 rho A (V + w) w,        power into the air = T (V + w).
//    So much power on so large a disc in such air is one thrust and no other: large discs pull best, thin air costs a little.
//  - A blade carries only so much: T <= BLADE rho A u^2 at the speed u of its tips, which are kept below TIP_MACH together with
//    the speed of flight. In very thin air that is what ends it, and the motor then draws less.
//  - The throttle is a share of the thrust there is; what it draws follows (a half of it stands for a third of the power).
//  - Electricity: the motors may draw what the craft makes and does not use otherwise, and what the batteries hold above a
//    RESERVE, spread over FADE seconds. So a craft that runs out of charge comes down to what it makes little by little, and
//    keeps enough to steer. Nothing goes on and off.
import type {Shaped} from './shape.js';
import {spec} from './catalog.js';

const MOTOR = 0.9,
  EFFICIENCY = MOTOR * 0.78,
  BLADE = 0.11,
  TIP_MACH = 0.8;
/** The share of a full battery that is left for steering, and the seconds over which the rest is spread at the end. */
export const RESERVE = 0.1;
const FADE = 20;
/** With more than this share in the batteries it is no want of electricity that holds the motors, but how much comes out at a time. */
const PLENTY = 0.5;
export const stillPlenty = ({stored, capacity}: {stored: number; capacity: number}): boolean =>
  stored > PLENTY * capacity;
/** W for each EC/s (vessel-heat.ts has the same). */
const EC_WATT = 850;
/** The share of what a motor draws that is left in the craft as heat; the rest goes into the air. */
export const MOTOR_HEAT = 1 - MOTOR;
export interface MotorAir {
  /** kg/m³, m/s through it, and the speed of sound in it. */
  density: number;
  airspeed: number;
  soundSpeed: number;
}
/** Heat ratio of the airs without oxygen, and the speed of sound (m/s) where nobody says it: home's. */
const NO_OXYGEN = 1.3,
  SOUND = 340.3;
/**
 * The air about a propeller, from what an engine that burns something is told: `oxygen` is the density of the air it can
 * burn with. Where there is none a propeller finds all the same air, which its pressure and its speed of sound tell.
 */
export const airAbout = (
  oxygen: number,
  pressure: number,
  airspeed: number,
  soundSpeed: number
): MotorAir => ({
  density:
    oxygen > 0 || !Number.isFinite(soundSpeed) ? oxygen : (NO_OXYGEN * pressure) / (soundSpeed * soundSpeed),
  airspeed,
  soundSpeed: Number.isFinite(soundSpeed) ? soundSpeed : SOUND
});
/** Whether electricity turns this engine. */
export const isElectric = (p: Shaped): boolean => !!spec(p).motor;
interface Disc {
  area: number;
  /** The most its blades carry (N). */
  bears: number;
}
function discOf(p: Shaped, air: MotorAir): Disc {
  const d = spec(p),
    area = (Math.PI * (d.disc ?? 0) ** 2) / 4,
    tip = Math.min(
      d.screwTipSpeed ?? 0,
      Math.sqrt(Math.max(0, (TIP_MACH * air.soundSpeed) ** 2 - air.airspeed ** 2))
    );
  return {area, bears: BLADE * air.density * area * tip * tip};
}
/** W into the air for a thrust. */
function powerFor(thrust: number, area: number, {density, airspeed}: MotorAir): number {
  if (!(thrust > 0)) return 0;
  const half = airspeed / 2;
  return thrust * (half + Math.sqrt(half * half + thrust / (2 * density * area)));
}
/** The thrust (N) that so much power (W) into the air gives. */
function thrustOf(power: number, area: number, air: MotorAir): number {
  if (!(power > 0)) return 0;
  // (Standing still it is the cube root; flying it is less than that and less than power over speed.)
  let low = 0,
    high = Math.min(
      Math.cbrt(2 * air.density * area * power * power),
      air.airspeed > 0 ? power / air.airspeed : Infinity
    );
  for (let i = 0; i < 40 && high - low > 1e-9 * high; i++) {
    const middle = (low + high) / 2;
    if (powerFor(middle, area, air) > power) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}
/** Thrust (N) and what it draws (EC/s) of one electric propeller; `given`: the most electricity it gets. */
export function motorThrust(
  p: Shaped & {thrustLimit?: number},
  throttle: number,
  air: MotorAir,
  given = Infinity
): {thrust: number; draw: number} {
  const rated = spec(p).motor ?? 0;
  if (!rated || !(air.density > 1e-9) || !(throttle > 0) || !(given > 0)) return {thrust: 0, draw: 0};
  const {area, bears} = discOf(p, air),
    share = Math.min(1, throttle) * (p.thrustLimit ?? 1),
    toAir = EFFICIENCY * EC_WATT,
    wanted = share * Math.min(bears, thrustOf(rated * toAir, area, air)),
    draw = powerFor(wanted, area, air) / toAir;
  return draw <= given ? {thrust: wanted, draw} : {thrust: thrustOf(given * toAir, area, air), draw: given};
}
/** What the motors of a craft may draw (EC/s), by the propellant networks of the craft; without an entry all they want. */
const supplies = new WeakMap<object, number>();
export const supplyMotors = (networks: object, most: number): void => void supplies.set(networks, most);
/** What each lit motor drew, by the thrusts of the step it drew it in. */
const draws = new WeakMap<ReadonlyMap<string, number>, Map<string, number>>(),
  held = new WeakSet<ReadonlyMap<string, number>>();
/** Whether they would have taken more electricity than there was for them. */
export const motorsHeld = (thrust: ReadonlyMap<string, number>): boolean =>
  thrust.size > 0 && held.has(thrust);
/** EC/s that each motor drew for these thrusts; null where no craft of motors made them. */
export const drawsOf = (thrust: ReadonlyMap<string, number>): ReadonlyMap<string, number> | null =>
  draws.get(thrust) ?? null;
/** EC/s of all motors for these thrusts. (The rails clear the thrusts.) */
export function motorDemand(thrust: ReadonlyMap<string, number> | undefined): number {
  const drew = thrust?.size && draws.get(thrust);
  let sum = 0;
  if (drew) for (const [id, draw] of drew) if (thrust.has(id)) sum += draw;
  return sum;
}
const motorsOf = new WeakMap<object, readonly (Shaped & {id: string; thrustLimit?: number})[]>();
/** Has the lit motors of a craft turn: adds their thrust to `thrust`. */
export function turnMotors<P extends Shaped & {id: string; thrustLimit?: number}>(
  networks: {readonly groups: readonly {readonly parts: readonly P[]}[]},
  active: {has(id: string): boolean},
  throttle: number,
  air: MotorAir,
  thrust: Map<string, number>,
  exposure?: (engine: P) => number
): void {
  let motors = motorsOf.get(networks);
  if (!motors) motorsOf.set(networks, (motors = networks.groups.flatMap(g => g.parts.filter(isElectric))));
  if (!motors.length) return;
  const lit = networks.groups.flatMap(g => g.parts.filter(p => isElectric(p) && active.has(p.id))),
    free = lit.map(p => ({p, ...motorThrust(p, throttle * (exposure?.(p) ?? 1), air)})),
    wanted = free.reduce((sum, m) => sum + m.draw, 0),
    most = supplies.get(networks) ?? Infinity,
    drew = new Map<string, number>();
  for (const {p, ...asked} of free) {
    const got =
      wanted > most
        ? motorThrust(p, throttle * (exposure?.(p) ?? 1), air, (asked.draw * most) / wanted)
        : asked;
    thrust.set(p.id, got.thrust);
    drew.set(p.id, got.draw);
  }
  draws.set(thrust, drew);
  // (At the very edge it is not said yet.)
  if (wanted > 1.03 * most) held.add(thrust);
}
/** What motors may draw of a craft that makes `made` EC/s, uses `other` beside them and holds so much charge. */
export const motorSupply = (made: number, other: number, stored: number, capacity: number): number =>
  Math.max(0, made - other + (stored - RESERVE * capacity) / FADE);
