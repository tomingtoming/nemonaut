// RADIATORS — design note (not implemented; `radiatorArea` in the catalogue does nothing yet).
// What the model is today: every part has its own temperature. The only heat source is aerodynamic
// heating (flux ∝ sqrt(density / nose radius) · speed³ on the area facing the flow, 2.5% behind a
// heat shield); the only sinks are the part's own radiation ε σ A (T⁴ − T_env⁴) and convection to the air
// (engine/src/thermal.rs in flight, engine/src/coast_cooling.rs while coasting). There is no conduction
// between parts and no internal heat: engines, electronics and sunlight add none.
// Consequence: a radiator has nothing to reject except what re-entry or a fast ascent put into a part.
//  Option A (small; about a day with goldens): a working radiator lends its radiating area to the part it
//   is mounted on. The parent's loss gains ε_r σ A_r (T_parent⁴ − T_env⁴); one new per-part number in
//   thermal.rs (0 for every part without a radiator, so craft without one keep every number bit for
//   bit — adding 0.0 changes no value) and the same term in the coast-cooling row. The radiator itself
//   stays an ordinary thin part that overheats and fails in re-entry, after which the term is gone.
//   Play it creates: faster cool-down between aerobraking passes and after ascent, a little margin in
//   long hypersonic flight, and a reason to fold or shield radiators before entry. It never matters in a
//   long burn or a sunlit coast, because nothing heats the craft there.
//  Option B (large; several days, new parts and goldens): give the vessel heat to reject — waste heat of
//   chosen engines while they burn, absorbed sunlight — collected in a vessel-level loop that radiators
//   empty, with consequences when it saturates. This is what makes "keep cool during a long burn" real,
//   but it is a new mechanic for existing engines unless only new parts produce heat.
// Neither needs part-to-part conduction. A is honest but thin; B is the function the owner probably means.
import {PARTS, type PartDefinition, type Part} from './catalog.js';
/** Per-part thermal state, updated in place during flight. Temperatures in K, ablator in kg. */
export interface ThermalState {
  temperature: number;
  ablator: number;
  failed: boolean;
  /** Of an insulated body (vault.ts): the temperature inside (K), and the share of its cold store that has melted. */
  core?: number;
  melted?: number;
}
/** Thermal state by part id. */
export type ThermalMap = Map<string, ThermalState>;
/** The part fields the thermal model reads (a catalog Part satisfies it). */
export type ThermalPart = Pick<Part, 'id' | 'type' | 'shape' | 'p' | 'r'>;
/** Free-stream air: density kg/m³, static temperature K. */
export interface ThermalAir {
  density: number;
  temperature: number;
}
/** One part's thermal reading; heat/loss in W. */
export interface ThermalReading {
  temperature: number;
  limit: number;
  flux: number;
  shielded: boolean;
  heat: number;
  loss: number;
  ablated: number;
  failed: boolean;
}
/** The part closest to its temperature limit (ratio = temperature/limit). */
export interface ThermalHotspot {
  id: string;
  temperature: number;
  ratio: number;
}
export interface ThermalStepResult {
  parts: Map<string, ThermalReading>;
  hottest: ThermalHotspot | null;
  consumed: number;
  failed: string[];
}
/** A catalog definition plus the optional per-part ablation overrides the thermal model honours. */
export type ThermalDefinition = PartDefinition & {ablationTemperature?: number; ablatorEnergy?: number};
/** Part definitions by type, as thermal functions accept them (PARTS by default). */
export type ThermalCatalog = Record<string, ThermalDefinition>;
// Default material properties used by flight and coast cooling.
export const THERMAL = {
  sigma: 5.670374419e-8,
  heatCapacity: 900,
  emissivity: 0.8,
  maxTemperature: 1100,
  ablatorEnergy: 2e7,
  ablationTemperature: 650
};
export function createThermal(
  parts: readonly Pick<Part, 'id' | 'type' | 'shape'>[],
  definitions: ThermalCatalog = PARTS
): ThermalMap {
  return new Map<string, ThermalState>(
    parts.map(p => [p.id, {temperature: 288.15, ablator: definitions[p.type]?.ablator || 0, failed: false}])
  );
}
