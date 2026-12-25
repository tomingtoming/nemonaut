// The inside of a pressure-proof, insulated body: equipment behind a thick shell and insulation, with a store of cold
// that takes up what comes through by melting. It has a temperature of its own beside the vessel's (vessel-heat.ts), and
// what is in it fails by that alone. In the part's thermal state: `core`, the temperature inside, and `melted`, the share
// of the cold store that is used up. A craft without such a part is not touched by any of this.
//   load + conductance · (skin − core)  goes into the store while it melts, and into the equipment before and after.
import {spec, type Part} from './catalog.js';
import {VESSEL_HEAT} from './vessel-heat.js';
import type {ThermalMap, ThermalState} from './thermal.js';
/** What the catalogue says of it. */
export interface Vault {
  /** W/K through shell, insulation, windows and feeds. */
  readonly conductance: number;
  /** J/K of what is inside. */
  readonly capacity: number;
  /** The cold store: where it melts (K) and what that takes (J). */
  readonly melts: number;
  readonly store: number;
  /** W the equipment itself gives off. */
  readonly load: number;
}
type VaultPart = Pick<Part, 'id' | 'type' | 'shape'>;
export const isVault = (p: VaultPart): boolean => !!spec(p).vault;
/** A longer step (s) is cut: the inside takes the better part of an hour to follow. */
const STEP = 20;
/** The inside after `dt` seconds behind a skin of `skin` K. */
export function vaultStep(
  v: Vault,
  at: {core: number; melted: number},
  skin: number,
  dt: number
): {core: number; melted: number} {
  let {core, melted} = at;
  for (let left = dt; left > 1e-9;) {
    const h = Math.min(left, STEP);
    let heat = (v.load + v.conductance * (skin - core)) * h;
    left -= h;
    // Up to the melting point, or down to it.
    if ((heat > 0 && core < v.melts) || (heat < 0 && core > v.melts)) {
      const reach = (v.melts - core) * v.capacity;
      if (Math.abs(heat) < Math.abs(reach)) {
        core += heat / v.capacity;
        continue;
      }
      core = v.melts;
      heat -= reach;
    }
    // At it the store takes the heat, or freezes again.
    const room = heat > 0 ? (1 - melted) * v.store : -melted * v.store;
    if (Math.abs(heat) <= Math.abs(room)) melted += heat / v.store;
    else {
      melted = heat > 0 ? 1 : 0;
      core += (heat - room) / v.capacity;
    }
  }
  return {core, melted};
}
export const insideOf = (s: ThermalState): {core: number; melted: number} => ({
  core: s.core ?? VESSEL_HEAT.initial,
  melted: s.melted ?? 0
});
/** Steps every such body of a craft; the ids of those whose inside has become too hot. */
export function stepVaults(parts: readonly VaultPart[], thermal: ThermalMap, dt: number): string[] {
  const over: string[] = [];
  for (const p of parts) {
    const {vault} = spec(p),
      s = vault && thermal.get(p.id);
    if (!vault || !s) continue;
    Object.assign(s, vaultStep(vault, insideOf(s), s.temperature, dt));
    if (insideOf(s).core > VESSEL_HEAT.limit && !s.failed) over.push(p.id);
  }
  return over;
}
/** How a craft whose command lies in such bodies alone fares; null for every other craft. */
export function vaultState(
  parts: readonly VaultPart[],
  thermal: ReadonlyMap<string, ThermalState>
): 'ok' | 'warning' | 'over' | null {
  let worst: 'ok' | 'warning' | 'over' | null = null;
  for (const p of parts) {
    const d = spec(p);
    if (d.control && !d.vault) return null;
    const s = d.vault && thermal.get(p.id);
    if (!s) continue;
    const {core} = insideOf(s);
    worst =
      core > VESSEL_HEAT.limit || worst === 'over'
        ? 'over'
        : core >= VESSEL_HEAT.warning || worst === 'warning'
          ? 'warning'
          : 'ok';
  }
  return worst;
}
