// The electric propellers of a craft and the rest of it, after each step of the flight: how much they may draw in the next one,
// and that most of what they drew has gone into the air. (Everything used aboard counts as heat in vessel-heat.ts; of a motor
// only MOTOR_HEAT stays.) Beside core.ts, as the generator is (grain-power.ts).
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {isElectric, motorDemand, MOTOR_HEAT, motorSupply, supplyMotors} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {powerTotals} from './power.js';
import {vesselHeatCapacity, VESSEL_HEAT} from './vessel-heat.js';

const hasMotor = (f: Flight): boolean => f.parts.some(isElectric);
/** Takes the work of the propellers out of the heat of the craft. */
export function sendWorkOut(vessels: readonly Flight[], dt: number): void {
  for (const f of vessels) {
    const draw = motorDemand(f.engineThrust);
    if (!(draw > 0) || !f.heat) continue;
    const work = draw * (f.telemetry.power?.ratio ?? 1) * (1 - MOTOR_HEAT) * VESSEL_HEAT.ecWatt;
    f.loopTemperature -= (work * dt) / vesselHeatCapacity(f.parts);
    f.heat.temperature = f.loopTemperature;
    f.heat.electrical = Math.max(0, f.heat.electrical - work);
  }
}
/** What a craft makes at most (EC/s): its panels now, and all its generators could give. */
export function makes(f: Flight): number {
  const made = generatorOf(f);
  return (f.telemetry.power?.generation ?? 0) + (made ? made.most - made.rate : 0);
}
/** Tells the motors of each craft what they may draw in the next step. */
export function supplyCraft(vessels: readonly Flight[]): void {
  for (const f of vessels) {
    if (!hasMotor(f)) continue;
    const {stored, capacity} = powerTotals(f.parts, f.charge),
      other = Math.max(0, (f.telemetry.power?.demand ?? 0) - motorDemand(f.engineThrust));
    supplyMotors(f.networks, motorSupply(makes(f), other, stored, capacity));
  }
}
/** The most the lit motors of a craft would draw (EC/s). */
export const motorsRated = (f: Pick<Flight, 'parts' | 'active'>): number =>
  f.parts.reduce((sum, p) => sum + (f.active.has(p.id) ? (spec(p).motor ?? 0) * (p.thrustLimit ?? 1) : 0), 0);
