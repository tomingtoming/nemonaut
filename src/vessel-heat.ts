// Vessel heat: one "loop" temperature for what is inside a vessel, beside the per-part skin temperatures
// of thermal.ts (aerodynamic heating, ablation), which stay exactly as they were. Real numbers throughout,
// so on ordinary craft this never becomes a problem; it does on power-dense ones.
//   capacity · dT/dt = sources − (hull + radiators) · σ ε A (T⁴ − T_env⁴) − convection   (engine/src/vessel_heat.rs)
// Sources:
//  - Engine waste heat: WASTE_HEAT_FRACTION of the jet power ½ · thrust · Isp · g0 of every rocket engine
//    delivering thrust. A regeneratively or ablatively cooled engine sends almost all of its heat out with
//    the exhaust; what soaks into the vehicle (radiation and conduction from chamber, nozzle and base) is
//    of the order of a few hundredths of a percent of the jet power. 0.05% is the owner-ruled figure.
//    Air-breathing engines are left out: their "specific impulse" counts fuel only, so the formula does
//    not give their jet power, and their heat leaves with the airflow.
//  - Sunlight: ABSORPTIVITY × projected sunlit hull area × SOLAR_CONSTANT, nothing in eclipse. The
//    projected area is a quarter of the hull's surface (the mean for a convex body). Planet shine is
//    ignored. Solar panels and radiators are not hull: the sunlight a panel does not convert heats the
//    panel, which radiates it from its own two faces.
//  - Electricity: every EC actually consumed on board ends as heat at EC_WATT per EC/s. 850 W makes the
//    panels 25% efficient: 0.8 EC/s from 2 m² is 680 W of 2722 W, and solarLarge (6.4 EC/s, 16 m²) and
//    solarArray (25.6 EC/s, 64 m²) come out the same. Array output that nothing draws is not vessel heat.
// Sinks: the hull radiates from its whole surface at each part's emissivity; every working radiator adds
// emissivity × radiatorArea (both faces are in the area). A radiator whose own skin has failed (re-entry)
// adds nothing. In air the hull also convects, by the same law as the parts (10 · density W/m²K).
// The environment is 3 K in vacuum and the air temperature in an atmosphere.
// Consequences: a warning from WARNING K; above LIMIT K the equipment fails through the ordinary thermal
// failure path, command parts first, then batteries, one more for every FAILURE_STEP K.
// Temperature is intensive: a vessel that splits gives both halves its temperature; vessels that join
// take the capacity-weighted mean.
import type {Shaped} from './shape.js';
import {spec} from './catalog.js';
import {LIGHT_WASTE, pushesWithLight} from './light-drive.js';
import {THERMAL} from './thermal.js';
import {sharedPhysics} from './physics.js';

export const VESSEL_HEAT = Object.freeze({
  /** Share of a rocket engine's jet power that ends in the vehicle. */
  wasteHeatFraction: 0.0005,
  /** W/m² at this system's planet. */
  solarConstant: 1361,
  /** Painted hull. */
  absorptivity: 0.3,
  /** W per EC/s. */
  ecWatt: 850,
  /** K: where a vessel starts and what an old save without the value gets. */
  initial: 290,
  warning: 350,
  limit: 400,
  failureStep: 10,
  g0: 9.80665
});
type HeatPart = Shaped & {id: string};
/** True for parts that are not hull: thin panels with a thermal balance of their own. */
const isPanel = (p: Shaped): boolean => !!(spec(p).solarPower || spec(p).radiatorArea);
const boxArea = ([x, y, z]: readonly number[]): number => 2 * (x * y + y * z + z * x);
/** J/K of the whole vessel: dry mass times specific heat. */
export function vesselHeatCapacity(parts: readonly HeatPart[]): number {
  return parts.reduce(
    (sum, p) => sum + Math.max(1, spec(p).mass) * (spec(p).heatCapacity || THERMAL.heatCapacity),
    0
  );
}
/** Hull surface in m² and its emissivity-weighted radiating area (ε·A, m²). */
export function hullRadiation(parts: readonly HeatPart[]): {area: number; emitting: number} {
  let area = 0,
    emitting = 0;
  for (const p of parts) {
    if (isPanel(p)) continue;
    const a = boxArea(spec(p).size);
    area += a;
    emitting += a * (spec(p).emissivity || THERMAL.emissivity);
  }
  return {area, emitting};
}
/** ε·A (m²) of the radiators that still work. */
export function radiatorRadiation(
  parts: readonly HeatPart[],
  failed: (id: string) => boolean = () => false
): number {
  return parts.reduce((sum, p) => {
    const d = spec(p);
    return d.radiatorArea && !failed(p.id)
      ? sum + d.radiatorArea * (d.emissivity || THERMAL.emissivity)
      : sum;
  }, 0);
}
/** W of sunlight that the hull takes up. */
export const sunHeat = (parts: readonly HeatPart[]): number =>
  (VESSEL_HEAT.absorptivity * VESSEL_HEAT.solarConstant * hullRadiation(parts).area) / 4;
/** W of waste heat from the rocket engines, given the thrust (N) each part delivers. */
export function engineWasteHeat(parts: readonly HeatPart[], thrust: ReadonlyMap<string, number>): number {
  let power = 0;
  for (const p of parts) {
    const d = spec(p),
      force = thrust.get(p.id) || 0;
    if (!(force > 0) || d.thrustMedium !== 'independent' || !d.isp) continue;
    power += pushesWithLight(p)
      ? LIGHT_WASTE * force
      : VESSEL_HEAT.wasteHeatFraction * 0.5 * force * d.isp * VESSEL_HEAT.g0;
  }
  return power;
}
export interface VesselHeatInput {
  /** N delivered per engine this step. */
  thrust: ReadonlyMap<string, number>;
  /** EC/s consumed on board. */
  consumption: number;
  /** W left behind by a generator (grain-power.ts). */
  waste?: number;
  eclipse: boolean;
  /** kg/m³ and K of the air around the vessel (density 0 in vacuum). */
  density: number;
  airTemperature: number;
  failed?: (id: string) => boolean;
}
export interface VesselHeatReading {
  temperature: number;
  /** W in: engines, sunlight, electricity. */
  engines: number;
  sunlight: number;
  electrical: number;
  /** W out through the hull and through the radiators at the temperature reached. */
  hull: number;
  radiators: number;
  /** W each working radiator rejects per m² of its emitting area (ε·A). */
  radiatorFlux: number;
  state: 'ok' | 'warning' | 'over';
}
/** One step of the loop from `temperature`: the new temperature and where the heat went. */
export function vesselHeatStep(
  parts: readonly HeatPart[],
  temperature: number,
  dt: number,
  input: VesselHeatInput
): VesselHeatReading {
  const wasm = sharedPhysics();
  if (!wasm) throw Error('Rust熱計算を初期化できませんでした');
  const hull = hullRadiation(parts),
    radiators = radiatorRadiation(parts, input.failed),
    inAir = input.density > 1e-9,
    ambient = inAir ? input.airTemperature : 3,
    engines = engineWasteHeat(parts, input.thrust),
    sunlight = input.eclipse ? 0 : (VESSEL_HEAT.absorptivity * VESSEL_HEAT.solarConstant * hull.area) / 4,
    electrical = Math.max(0, input.consumption) * VESSEL_HEAT.ecWatt + (input.waste ?? 0),
    next = wasm.vessel_heat_step(
      temperature,
      vesselHeatCapacity(parts),
      engines + sunlight + electrical,
      THERMAL.sigma * (hull.emitting + radiators),
      inAir ? input.density * 10 * hull.area : 0,
      ambient,
      dt
    );
  if (!Number.isFinite(next)) throw Error('機内温度の計算が不正です');
  const flux = THERMAL.sigma * (next ** 4 - ambient ** 4);
  return {
    temperature: next,
    engines,
    sunlight,
    electrical,
    hull: flux * hull.emitting,
    radiators: flux * radiators,
    radiatorFlux: flux,
    state: next > VESSEL_HEAT.limit ? 'over' : next >= VESSEL_HEAT.warning ? 'warning' : 'ok'
  };
}
/**
 * The part that fails next at loop temperature `temperature`, or null: command parts in order, then
 * batteries, the n-th of them once the loop is FAILURE_STEP · n above the limit.
 */
export function overheatVictim(
  parts: readonly HeatPart[],
  temperature: number,
  failed: (id: string) => boolean
): string | null {
  if (!(temperature > VESSEL_HEAT.limit)) return null;
  const command = parts.filter(p => spec(p).control),
    sheltered = command.length > 0 && command.every(p => spec(p).vault);
  const order = [
    ...parts.filter(p => spec(p).control && !spec(p).vault),
    // (Led from inside an insulated body, a craft does without the batteries it carries outside.)
    ...parts.filter(p => spec(p).battery && !spec(p).control && !sheltered)
  ];
  const due = Math.min(
    order.length,
    1 + Math.floor((temperature - VESSEL_HEAT.limit) / VESSEL_HEAT.failureStep)
  );
  for (let i = 0; i < due; i++) if (!failed(order[i].id)) return order[i].id;
  return null;
}
/** Temperature of vessels that join: the capacity-weighted mean. */
export function mergedHeat(
  vessels: readonly {parts: readonly HeatPart[]; loopTemperature: number}[]
): number {
  let heat = 0,
    capacity = 0;
  for (const v of vessels) {
    const c = vesselHeatCapacity(v.parts);
    heat += c * v.loopTemperature;
    capacity += c;
  }
  return capacity > 0 ? heat / capacity : VESSEL_HEAT.initial;
}
