// Electricity from glowing grains. The generator makes only what the craft draws and its batteries still take, so one that
// has nothing to do stays cold. The grains are no limit: 50 EC/s are 42.5 kW, and at EFFICIENCY that is a millionth and a
// half of a milligram a second. The filling of HELD lasts five years at 1 EC/s and is not counted down.
// What limits it is heat (vessel-heat.ts): two and a third times what it gives stays in the craft as heat, and what is
// used aboard ends as heat too. So it gives no more than keeps the inside at HOLD, under the warning, until hull and
// radiators carry off the rest. The law is the same for a step of the flight and for an hour on the rails.
// It is laid on after a step of the flight, as the beams of light are (world-physics.ts), and within one of the rails
// (coast-flight.ts). Pure but for `stepGenerators`.
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {usesGrains} from './light-drive.js';
import type {PowerReading} from './power.js';
import type {Shaped} from './shape.js';
import {THERMAL} from './thermal.js';
import {
  hullRadiation,
  radiatorRadiation,
  sunHeat,
  vesselHeatCapacity,
  VESSEL_HEAT,
  type VesselHeatReading
} from './vessel-heat.js';

type AnyPart = Shaped & {readonly id: string};
/** Share of the light of the grains that becomes electricity. */
const EFFICIENCY = 0.3;
/** W of heat left behind by each EC/s. */
export const WASTE = VESSEL_HEAT.ecWatt * (1 / EFFICIENCY - 1);
/** Grains (kg) in the generator itself: what goes off when it is burnt open. */
export const HELD = 5e-6;
/** K up to which it lets the inside of the craft get warm; with all electronics in an insulated body, as hot as it bears. */
export const HOLD = 345;
const HOLD_SHELTERED = 900;

/** Grains (kg) that go off if this part is burnt open, with `fuel` kg in its tank. */
export const grainsOf = (p: AnyPart, fuel: number | undefined): number =>
  !usesGrains(p) ? 0 : spec(p).fuel ? (fuel ?? 0) : spec(p).generator ? HELD : 0;
/** The most (EC/s) that the generators of these parts give. */
export const ratedPower = (parts: readonly AnyPart[], failed?: (id: string) => boolean): number =>
  parts.reduce((sum, p) => {
    const rate = spec(p).generator;
    return rate && !failed?.(p.id) ? sum + rate : sum;
  }, 0);

export interface GeneratorReading {
  /** EC/s given now, the most it could give now, and the most it is built for. */
  rate: number;
  most: number;
  rated: number;
  /** W of heat it leaves in the craft. */
  waste: number;
  /** It gives less than is wanted, so as not to overheat the craft. */
  hot: boolean;
}
interface Craft {
  parts: readonly AnyPart[];
  charge: Map<string, number>;
}
interface Around {
  /** kg/m³ and K. */
  density: number;
  temperature: number;
}
/** W that hull, radiators and the air take off the craft at the temperature `at`, and how that grows with each K. */
function shed(parts: readonly AnyPart[], at: number, air: Around, failed?: (id: string) => boolean) {
  const hull = hullRadiation(parts),
    shines = THERMAL.sigma * (hull.emitting + radiatorRadiation(parts, failed)),
    inAir = air.density > 1e-9,
    ambient = inAir ? air.temperature : 3,
    blown = inAir ? air.density * 10 * hull.area : 0;
  return {
    loss: shines * (at ** 4 - ambient ** 4) + blown * (at - ambient),
    slope: 4 * shines * at ** 3 + blown
  };
}
/** Fills the batteries of a craft for `dt` seconds from its generators; null: it has none that works. */
export function generate(
  craft: Craft,
  dt: number,
  /** The inside now (K), and the W that come in beside the generator. */
  inside: number,
  sources: number,
  air: Around,
  failed: (id: string) => boolean
): GeneratorReading | null {
  const {parts, charge} = craft,
    rated = ratedPower(parts, failed);
  if (!rated || !(dt > 0)) return null;
  const hold = holdOf(parts),
    {loss, slope} = shed(parts, hold, air, failed),
    capacity = vesselHeatCapacity(parts),
    share = -Math.expm1((-slope * dt) / capacity),
    // So much heat for `dt` brings it from here to HOLD and not beyond: at first much, then what is carried off.
    room = loss - sources + ((hold - inside) * slope * (1 - share)) / share,
    most = Math.max(0, Math.min(rated, room / WASTE)),
    batteries = parts.filter(p => spec(p).battery),
    empty = batteries.map(p => Math.max(0, (spec(p).battery ?? 0) - (charge.get(p.id) ?? 0))),
    all = empty.reduce((a, b) => a + b, 0),
    rate = Math.min(most, all / dt),
    fill = all > 0 ? (rate * dt) / all : 0;
  for (const [i, p] of batteries.entries()) charge.set(p.id, (charge.get(p.id) ?? 0) + empty[i] * fill);
  return {rate, most, rated, waste: rate * WASTE, hot: most < rated && most * dt < all};
}
const readings = new WeakMap<object, GeneratorReading>();
/** What the generators of a craft did in its last step; null without one. */
export const generatorOf = (f: object): GeneratorReading | null => readings.get(f) ?? null;
/** Keeps what they did, and has the figures of the step (telemetry, heat) tell of it. */
export function tellGenerator(
  f: {telemetry: {power?: PowerReading}},
  made: GeneratorReading | null,
  charge: ReadonlyMap<string, number>
): void {
  if (!made) {
    readings.delete(f);
    return;
  }
  readings.set(f, made);
  const {power} = f.telemetry;
  if (!power) return;
  power.generation += made.rate;
  power.net += made.rate;
  power.stored = 0;
  for (const kept of charge.values()) power.stored += kept;
}
/** The generators of all craft for one step of the flight. */
export function stepGenerators(vessels: readonly Flight[], dt: number): void {
  for (const f of vessels) {
    const {heat} = f,
      air = f.telemetry.atmosphere,
      made =
        f.crashed || !heat || !f.parts.some(p => spec(p).generator)
          ? null
          : generate(
              f,
              dt,
              f.loopTemperature,
              heat.engines + heat.sunlight + heat.electrical,
              {density: air?.density ?? 0, temperature: air?.temperature ?? 3},
              id => !!f.thermal.get(id)?.failed
            );
    tellGenerator(f, made, f.charge);
    if (!made || !heat) continue;
    f.loopTemperature += (made.waste * dt) / vesselHeatCapacity(f.parts);
    heat.temperature = f.loopTemperature;
    addWaste(heat, made.waste);
  }
}
/** The heat it leaves is told with that of the electricity. */
function addWaste(heat: VesselHeatReading, waste: number): void {
  heat.electrical += waste;
}
/** How warm the generators let the inside get (K): as hot as an insulated body bears where nothing else commands. */
function holdOf(parts: readonly AnyPart[]): number {
  const command = parts.filter(p => spec(p).control);
  return command.length && command.every(p => spec(p).vault) ? HOLD_SHELTERED : HOLD;
}
/**
 * What the generators of a design give for good (EC/s) with its hull and radiators in such air, in the sun; as it stands in
 * space. `kept`: the share of the electricity that ends as heat aboard. Null without a generator.
 */
export function lastingPower(
  parts: readonly AnyPart[],
  air: Around = {density: 0, temperature: 3},
  kept = 1
): {rate: number; rated: number} | null {
  const rated = ratedPower(parts);
  if (!rated) return null;
  const {loss} = shed(parts, holdOf(parts), air),
    rate = (loss - sunHeat(parts)) / (WASTE + kept * VESSEL_HEAT.ecWatt);
  return {rated, rate: Math.max(0, Math.min(rated, rate))};
}
