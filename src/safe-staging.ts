// Whether the automatic burn may go on to the next stage by itself: only what is empty is left behind, and what
// is left flies on. Looked at on the parts alone, before anything is fired; the vessel is not touched.
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {fuelNetworks} from './resources.js';
type Staged = Pick<Flight, 'parts' | 'fuel' | 'active' | 'stage' | 'networks'>;
/** Propellant (kg) in a dropped part that no longer counts as fuel. */
const DREGS = 1;
const feeds = (f: Staged, p: FlightPart): boolean =>
  !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) || 0) > 0.001);
/** An escape tower: it flies off by its own motor. */
const towers = (p: FlightPart): boolean => !!spec(p).solidMotor && !!spec(p).decoupler;
const rocket = (p: FlightPart): boolean => !!spec(p).thrust && spec(p).thrustMedium === 'independent';
/** No lit rocket engine has anything to burn. */
export const litStageDry = (f: Staged): boolean =>
  !f.parts.some(p => rocket(p) && f.active.has(p.id) && feeds(f, p));
/**
 * How many presses of the stage button light the next engine once the lit stage is dry; or the reason why they
 * are left to the player: usable propellant would go, a parachute would be set, the controls would be lost, or no
 * engine that can be throttled comes.
 */
export function safeStaging(f: Staged): number | string {
  let parts = f.parts;
  const fuel = new Map(f.fuel);
  // What the lit engines still have is burnt by then.
  for (const p of parts)
    if (rocket(p) && f.active.has(p.id))
      for (const t of f.networks.network.get(p.id)?.tanks ?? []) fuel.set(t.id, 0);
  const last = Math.max(-1, ...parts.map(p => p.stage));
  for (let stage = f.stage + 1, presses = 1; stage <= last; stage++, presses++) {
    if (parts.some(p => p.stage === stage && spec(p).parachute)) return '次の段でパラシュートが開きます';
    const gone = new Set(
      parts.filter(p => p.parent && p.stage === stage && spec(p).decoupler).map(p => p.id)
    );
    for (let more = gone.size > 0; more;) {
      more = false;
      for (const p of parts)
        if (p.parent && gone.has(p.parent) && !gone.has(p.id)) {
          gone.add(p.id);
          more = true;
        }
    }
    // An escape tower takes its own motor along.
    if (parts.some(p => gone.has(p.id) && !towers(p) && (fuel.get(p.id) || 0) > DREGS))
      return '燃料の残るタンクを切り離すことになります';
    parts = parts.filter(p => !gone.has(p.id));
    if (!parts.some(p => spec(p).control)) return '操縦装置を切り離すことになります';
    const lit = parts.filter(p => p.stage === stage && spec(p).thrust && !spec(p).decoupler);
    if (!lit.length) continue;
    if (lit.some(p => !rocket(p) || spec(p).solidMotor)) return '次の段は推力を調整できないエンジンです';
    const networks = fuelNetworks(parts);
    return lit.some(p => networks.network.get(p.id)?.tanks.some(t => (fuel.get(t.id) || 0) > DREGS))
      ? presses
      : '次の段に燃料がありません';
  }
  return '次に点火する段がありません';
}
