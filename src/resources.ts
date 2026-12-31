import type {Shaped} from './shape.js';
import RAPIER, {sharedPhysics} from './physics.js';
import {PARTS, spec, type Part} from './catalog.js';
import {airAbout, turnMotors} from './electric-motor.js';
import {usesGrains} from './light-drive.js';
await RAPIER.init();
/** The part fields resource bookkeeping reads (a catalog Part satisfies it). */
export interface ResourcePart extends Shaped {
  id: string;
  parent?: string | null;
  stage: number;
  fuelLoad?: number;
  thrustLimit?: number;
  fuelCrossfeed?: boolean;
  fuelEnabled?: boolean;
}
/** Remaining propellant (kg) by part id. */
export type FuelMap = Map<string, number>;
/**
 * Parts sharing one propellant supply: every member, its enabled tanks and its non-water engines.
 * tiers is set only when the supply spans a crossfeeding separator with tanks on both sides: the
 * enabled tanks in drain order, the ones behind the most crossfeeding separators (counted from the
 * supply's root) first. Engines empty one tier before they draw on the next.
 */
export interface FuelGroup<P extends ResourcePart = ResourcePart> {
  parts: P[];
  tanks: P[];
  engines: P[];
  tiers?: P[][];
}
/** fuelNetworks result: all groups plus each part's group by id. */
export interface FuelNetworks<P extends ResourcePart = ResourcePart> {
  groups: FuelGroup<P>[];
  network: Map<string, FuelGroup<P>>;
}
/** Ids of the engines that are lit (a Set, or any collection with has). */
export type EngineSet = {has(id: string): boolean};
/** One stagePerformance row (SI units; dv in m/s). */
export interface StagePerformance {
  stage: number;
  thrust: number;
  mass: number;
  seaTwr: number;
  twr: number;
  fuel: number;
  dv: number;
  /**
   * More than one supply burns in this stage (boosters beside a core, solid or liquid). The figures then
   * assume they all burn dry before the next stage, which overstates this stage and understates the next.
   * Set only when true and not enumerable: a note for the read-out, not one of the stage's figures.
   */
  parallel?: boolean;
}
/** The current fuel map stores total onboard propellant mass; it includes oxidizer for rockets. */
export function usesTankPropellant(p: Pick<ResourcePart, 'type' | 'shape'>): boolean {
  const source = spec(p).oxidizerSource;
  return source === 'onboard' || source === 'atmosphere';
}
export const engineMaxThrust = (p: Pick<ResourcePart, 'type' | 'shape' | 'thrustLimit'>): number =>
  (spec(p).thrust || 0) * (p.thrustLimit ?? 1);
/** The catalog (vacuum) specific impulse of an engine part; every part with thrust defines one. */
export function vacuumIsp(p: Pick<ResourcePart, 'type' | 'shape'>): number {
  const isp = spec(p).isp;
  if (isp === undefined) throw Error('エンジンの比推力が定義されていません: ' + p.type);
  return isp;
}
/** Home's pressure at the sea (Pa), and what a rocket engine whose maker names no loss does lose for each such pressure more. */
const BAR = 101325,
  UNNAMED_LOSS = 0.1;
/**
 * The impulse at home's sea level that the straight line of the loss runs through. An engine without that figure loses
 * nothing up to there, as it always has; beyond, in the air of a clouded planet, a tenth for each bar.
 */
function seaLevelIsp(p: Pick<ResourcePart, 'type' | 'shape'>, pressure: number): number {
  const d = spec(p),
    isp = vacuumIsp(p);
  if (d.ispSeaLevel !== undefined) return d.ispSeaLevel;
  if (!(pressure > BAR) || d.thrustMedium !== 'independent') return isp;
  const bars = pressure / BAR;
  return isp - (isp * UNNAMED_LOSS * (bars - 1)) / bars;
}
/**
 * The specific impulse against the air's pressure: what the nozzle loses grows with it, in air thicker than home's too,
 * until next to nothing is left.
 */
export function engineIsp(p: Pick<ResourcePart, 'type' | 'shape'>, pressure = 0): number {
  const d = spec(p),
    isp = vacuumIsp(p);
  return Math.max(1, isp + (seaLevelIsp(p, pressure) - isp) * Math.max(0, pressure / 101325));
}
/** Thrust of a solid motor as a fraction of nominal, at `burnt` (0..1) of its loaded propellant. */
export function solidThrustFraction(type: string, burnt: number): number {
  const curve = PARTS[type].thrustCurve;
  if (!curve?.length) return 1;
  const x = Math.min(1, Math.max(0, burnt));
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1],
      [x1, y1] = curve[i];
    if (x <= x1) return x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
  }
  return curve[curve.length - 1][1];
}
/** Fraction of static thrust an air-breathing engine keeps at `airspeed` (m/s); 1 without a lapse speed. */
export function thrustLapse(type: string, airspeed: number): number {
  const half = PARTS[type].thrustLapseSpeed;
  return half && half > 0 && airspeed > 0 ? 1 / (1 + airspeed / half) : 1;
}
/** Fraction of the density-scaled static thrust an air-breathing engine gives at `mach`: its ram rise. */
export function thrustMachFactor(type: string, mach: number): number {
  const curve = PARTS[type].thrustMachCurve;
  if (!curve?.length || !(mach > 0)) return curve?.[0]?.[1] ?? 1;
  if (mach <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1],
      [x1, y1] = curve[i];
    if (mach <= x1) return x1 > x0 ? y0 + ((y1 - y0) * (mach - x0)) / (x1 - x0) : y1;
  }
  return curve[curve.length - 1][1];
}
/** True for an engine that, once lit, takes no throttle, limit or stop command (a solid motor). */
export const committedThrust = (p: Pick<ResourcePart, 'type' | 'shape'>): boolean => !!spec(p).solidMotor;
type SolidVessel = {
  parts: readonly Pick<ResourcePart, 'id' | 'type' | 'shape'>[];
  active: EngineSet;
  fuel: ReadonlyMap<string, number>;
};
/** True while a lit solid motor still has propellant: thrust the vessel cannot take back. */
export const solidBurning = (f: SolidVessel): boolean =>
  f.parts.some(p => spec(p).solidMotor && f.active.has(p.id) && (f.fuel.get(p.id) || 0) > 0);
/**
 * True while any solid motor aboard that could push the craft still has propellant, lit or not. An escape tower
 * flies off the moment it lights.
 */
export const solidUnspent = (f: SolidVessel): boolean =>
  f.parts.some(p => spec(p).solidMotor && !spec(p).decoupler && (f.fuel.get(p.id) || 0) > 0);
/** What an autopilot that needs to command thrust says while a solid burns. */
export const SOLID_BURNING = '固体モーターの燃焼が終わるまで開始できません';
export const createFuel = (parts: readonly ResourcePart[]): FuelMap =>
  new Map<string, number>(
    parts.flatMap(p => {
      const capacity = spec(p).fuel || spec(p).monoprop;
      return capacity ? [[p.id, capacity * (p.fuelLoad ?? 1)] as const] : [];
    })
  );
export const fuelMass = (
  p: Pick<ResourcePart, 'id' | 'type' | 'shape' | 'fuelLoad'>,
  fuel: FuelMap | number
): number =>
  fuel instanceof Map
    ? fuel.get(p.id) || 0
    : (spec(p).fuel || spec(p).monoprop || 0) * fuel * (p.fuelLoad ?? 1);
/**
 * The engines that no tank feeds: they will not light. `fuel`: what is left in each tank in flight; left out for a design,
 * whose tanks are as full as they were made. (What takes its air from outside needs fuel all the same.)
 */
export function unfedEngines<P extends ResourcePart = Part>(
  parts: readonly P[],
  fuel?: ReadonlyMap<string, number>
): P[] {
  return fuelNetworks(parts)
    .groups.filter(g => !g.tanks.some(t => (fuel ? (fuel.get(t.id) ?? 0) > 0 : (spec(t).fuel ?? 0) > 0)))
    .flatMap(g => g.engines);
}
// A separator blocks the parent edge unless its crossfeed is switched on. Its children share the
// discarded side's fuel.
/** P defaults to the catalog Part so an untyped (`any`) argument still yields catalog parts. */
export function fuelNetworks<P extends ResourcePart = Part>(parts: readonly P[]): FuelNetworks<P> {
  const byId = new Map<string, P>(parts.map(p => [p.id, p])),
    groups = new Map<string, FuelGroup<P>>(),
    network = new Map<string, FuelGroup<P>>(),
    depths = new Map<string, number>();
  for (const p of parts) {
    let root = p,
      depth = 0;
    for (
      let parent = root.parent ? byId.get(root.parent) : undefined;
      parent &&
      // A solid motor is a supply of its own: nothing joins it from below, and nothing passes through it.
      !spec(root).solidMotor &&
      !spec(parent).solidMotor &&
      !(spec(root).decoupler && root.fuelCrossfeed !== true) &&
      !(spec(root).docking && root.fuelCrossfeed === false) &&
      !(spec(parent).docking && parent.fuelCrossfeed === false);
      parent = root.parent ? byId.get(root.parent) : undefined
    ) {
      if (spec(root).decoupler) depth++;
      root = parent;
    }
    // (Glowing grains and ordinary propellant never mix: a supply each, along the same ways.)
    const supply = usesGrains(p) ? root.id + '*' : root.id;
    let group = groups.get(supply);
    if (!group) {
      group = {parts: [], tanks: [], engines: []};
      groups.set(supply, group);
    }
    group.parts.push(p);
    if (spec(p).fuel && (p.fuelEnabled !== false || spec(p).solidMotor)) {
      group.tanks.push(p);
      depths.set(p.id, depth);
    }
    if (usesTankPropellant(p)) group.engines.push(p);
    network.set(p.id, group);
  }
  for (const group of groups.values()) {
    const levels = [...new Set(group.tanks.map(t => depths.get(t.id) ?? 0))].sort((a, b) => b - a);
    if (levels.length > 1)
      group.tiers = levels.map(level => group.tanks.filter(t => (depths.get(t.id) ?? 0) === level));
  }
  return {groups: [...groups.values()], network};
}
// Take `drawn` kg from a tiered supply: each tier in turn, shared within a tier in proportion to content.
function drainTiers(tiers: readonly (readonly ResourcePart[])[], fuel: FuelMap, drawn: number): void {
  for (const tier of tiers) {
    const held = tier.reduce((n, t) => n + (fuel.get(t.id) || 0), 0);
    if (held <= 0) continue;
    const left = drawn >= held ? 0 : 1 - drawn / held;
    for (const t of tier) fuel.set(t.id, (fuel.get(t.id) || 0) * left);
    drawn -= held;
    if (drawn <= 0) return;
  }
}
/**
 * The tanks a supply empties while `stage` is current in the sequential reference burn. A tiered
 * supply stops at the tier holding the last fuelled tank that the next separation discarding any of
 * its tanks would take; any other supply burns dry.
 */
export function stageDrain<P extends ResourcePart>(
  group: FuelGroup<P>,
  parts: readonly ResourcePart[],
  fuel: ReadonlyMap<string, number>,
  stage: number
): P[] {
  const tiers = group.tiers;
  if (!tiers) return group.tanks;
  const later = [...new Set(parts.filter(p => p.stage > stage).map(p => p.stage))].sort((a, b) => a - b);
  for (const next of later) {
    const dropped = new Set<string | null | undefined>(
      parts.filter(p => p.parent && spec(p).decoupler && p.stage === next).map(p => p.id)
    );
    if (!dropped.size) continue;
    let more = true;
    while (more) {
      more = false;
      for (const p of parts)
        if (dropped.has(p.parent) && !dropped.has(p.id)) {
          dropped.add(p.id);
          more = true;
        }
    }
    if (!group.tanks.some(t => dropped.has(t.id))) continue;
    // Tanks about to be discarded that are already empty leave nothing to burn before the separation.
    const last = tiers.findLastIndex(tier => tier.some(t => dropped.has(t.id) && (fuel.get(t.id) || 0) > 0));
    return tiers.slice(0, last + 1).flat();
  }
  return group.tanks;
}
/**
 * One step of every lit engine: returns the thrust delivered per engine and draws the propellant.
 * `airspeed` (m/s through the air) only matters to engines with a `thrustLapseSpeed`, and with
 * `soundSpeed` (m/s of the surrounding air) to those with a `thrustMachCurve`. Solid motors are
 * burnt in a pass of their own at full throttle whatever `throttle` says, their thrust following their
 * `thrustCurve`; vessels without them take exactly the path they always took.
 */
export function engineBurn<P extends ResourcePart>(
  networks: Pick<FuelNetworks<P>, 'groups'>,
  fuel: FuelMap,
  active: EngineSet,
  throttle: number,
  density: number,
  dt: number,
  pressure = (density / 1.225) * 101325,
  intakeExposure?: (engine: P) => number,
  airspeed = 0,
  soundSpeed = Infinity
): Map<string, number> {
  const thrust = new Map<string, number>(),
    liquid: FuelGroup<P>[] = [],
    solid: FuelGroup<P>[] = [];
  for (const group of networks.groups)
    (group.engines.some(p => spec(p).solidMotor) ? solid : liquid).push(group);
  burnGroups(
    liquid,
    fuel,
    active,
    throttle,
    density,
    dt,
    pressure,
    intakeExposure,
    airspeed / soundSpeed,
    airspeed,
    thrust
  );
  turnMotors(
    networks,
    active,
    throttle,
    airAbout(density, pressure, airspeed, soundSpeed),
    thrust,
    intakeExposure
  );
  if (solid.length)
    burnGroups(
      solid,
      fuel,
      active,
      1,
      density,
      dt,
      pressure,
      intakeExposure,
      airspeed / soundSpeed,
      airspeed,
      thrust
    );
  return thrust;
}
function burnGroups<P extends ResourcePart>(
  networkGroups: readonly FuelGroup<P>[],
  fuel: FuelMap,
  active: EngineSet,
  throttle: number,
  density: number,
  dt: number,
  pressure: number,
  intakeExposure: ((engine: P) => number) | undefined,
  mach: number,
  airspeed: number,
  thrust: Map<string, number>
): void {
  const groups = [];
  let length = 0;
  for (const {engines, tanks, tiers} of networkGroups) {
    const lit = engines.filter(p => active.has(p.id));
    if (!lit.length) continue;
    const exposure = lit.map(p => {
      const d = spec(p),
        intake = d.oxidizerSource === 'atmosphere' ? (intakeExposure?.(p) ?? 1) : 1,
        ram = d.thrustMachCurve ? thrustMachFactor(p.type, mach) : 1;
      return (d.thrustLapseSpeed ? intake * thrustLapse(p.type, airspeed) : intake) * ram;
    });
    groups.push({lit, tanks, tiers, exposure, start: length});
    length += 2 + lit.length * 5 + tanks.length;
  }
  if (!length) return;
  const wasm = sharedPhysics();
  if (!wasm) throw Error('Rust燃焼計算を初期化できませんでした');
  const ptr = wasm.fuel_prepare(length);
  const buf = new Float64Array(wasm.memory.buffer, ptr, length);
  for (const {lit, tanks, exposure, start} of groups) {
    let i = start;
    buf[i++] = lit.length;
    buf[i++] = tanks.length;
    for (const [index, p] of lit.entries()) {
      const d = spec(p),
        air = d.oxidizerSource === 'atmosphere';
      buf[i++] = d.solidMotor
        ? engineMaxThrust(p) *
          solidThrustFraction(p.type, 1 - (fuel.get(p.id) || 0) / ((d.fuel || 1) * (p.fuelLoad ?? 1) || 1))
        : engineMaxThrust(p);
      const isp = vacuumIsp(p);
      buf[i++] = isp;
      buf[i++] = seaLevelIsp(p, pressure);
      buf[i++] = Number(air);
      buf[i++] = exposure[index];
    }
    for (const tank of tanks) buf[i++] = fuel.get(tank.id) || 0;
  }
  wasm.fuel_burn_vessel(throttle, density, pressure, dt);
  for (const {lit, tanks, tiers, start} of groups) {
    let i = start + 2;
    for (const p of lit) {
      thrust.set(p.id, buf[i]);
      i += 5;
    }
    if (!buf[start]) continue;
    if (!tiers) for (const p of tanks) fuel.set(p.id, buf[i++]);
    else {
      // The kernel sizes the draw and the delivered thrust from the whole supply; only the split
      // between tanks differs, so one step can finish a tier and start the next without a gap.
      let before = 0,
        after = 0;
      for (const p of tanks) {
        before += fuel.get(p.id) || 0;
        after += buf[i++];
      }
      drainTiers(tiers, fuel, before - after);
    }
  }
}
// Sequential reference burn: vacuum Isp, no gravity/drag losses, burn connected tanks dry before next stage
// (a crossfeeding supply: only as far as the tanks the next separation discards, see stageDrain).
export function stagePerformance(
  parts: readonly ResourcePart[],
  fuel: ReadonlyMap<string, number> = createFuel(parts),
  thermal: ReadonlyMap<string, {ablator?: number}> | null = null,
  /** rocketOnly leaves air-breathing engines unlit: a Δv is a rocket's figure (a jet's would count air as free propellant). */
  {rocketOnly = false}: {rocketOnly?: boolean} = {}
): StagePerformance[] {
  let remaining = structuredClone(parts),
    propellant = new Map<string, number>(fuel),
    active = new Set<string>();
  const plan: StagePerformance[] = [];
  for (const stage of [...new Set<number>(parts.map(p => p.stage))].sort((a, b) => a - b)) {
    const removed = new Set<string | null | undefined>(
      remaining.filter(p => p.parent && spec(p).decoupler && p.stage === stage).map(p => p.id)
    );
    let more = true;
    while (more) {
      more = false;
      for (const p of remaining)
        if (removed.has(p.parent) && !removed.has(p.id)) {
          removed.add(p.id);
          more = true;
        }
    }
    remaining = remaining.filter(p => !removed.has(p.id));
    for (const p of remaining)
      if (p.stage === stage && usesTankPropellant(p) && !(rocketOnly && spec(p).oxidizerSource !== 'onboard'))
        active.add(p.id);
    const networks = fuelNetworks(remaining),
      burning = networks.groups.filter(
        g =>
          g.engines.some(e => active.has(e.id) && engineMaxThrust(e) > 0) &&
          g.tanks.some(t => (propellant.get(t.id) || 0) > 0)
      ),
      engines = burning.flatMap(g => g.engines.filter(e => active.has(e.id) && engineMaxThrust(e) > 0)),
      thrust = engines.reduce((s, p) => s + engineMaxThrust(p), 0);
    if (!thrust) continue;
    const before = remaining.reduce(
        (s, p) =>
          s +
          spec(p).mass +
          (propellant.get(p.id) || 0) +
          (thermal?.get(p.id)?.ablator ?? spec(p).ablator ?? 0),
        0
      ),
      drained = burning.map(g => stageDrain(g, remaining, propellant, stage)),
      fuel = drained.reduce((s, tanks) => s + tanks.reduce((n, p) => n + (propellant.get(p.id) || 0), 0), 0),
      isp = thrust / engines.reduce((s, p) => s + engineMaxThrust(p) / vacuumIsp(p), 0);
    plan.push({
      stage,
      thrust,
      mass: before,
      seaTwr:
        engines.reduce((s, p) => s + (engineMaxThrust(p) * engineIsp(p, 101325)) / vacuumIsp(p), 0) /
        (before * 9.81),
      twr: thrust / (before * 9.81),
      fuel,
      dv: isp * 9.81 * Math.log(before / Math.max(1, before - fuel))
    });
    if (burning.length > 1) Object.defineProperty(plan[plan.length - 1], 'parallel', {value: true});
    for (const tanks of drained) for (const p of tanks) propellant.set(p.id, 0);
  }
  return plan;
}
