// Which press of the stage button lets a probe go that lands by itself, from a ship that flies on without it. The
// hints name that press, the landing by itself makes it before it burns, and a practice in orbit starts facing the way
// the probe has to leave: against the flight, so that its braking burn takes it away from the ship and not back into it.
import {spec, type Part} from './catalog.js';

type StagedPart = Pick<Part, 'id' | 'type' | 'shape' | 'stage' | 'parent'>;
/** The stage that parts a probe, with its parachute, its heat shield and an engine to brake with, from a ship with a command part. */
export function probeRelease(parts: readonly StagedPart[], stage: number): number | null {
  const byId = new Map(parts.map(p => [p.id, p])),
    /** The last press that still finds the part on the craft; it leaves with that one. */
    leaves = (p: StagedPart): number => {
      let first = Infinity;
      for (let at: StagedPart | undefined = p; at?.parent; at = byId.get(at.parent))
        if (spec(at).decoupler && at.stage > stage) first = Math.min(first, at.stage);
      return first;
    },
    gone = new Map(parts.map(p => [p.id, leaves(p)])),
    stays = (after: number, has: (d: ReturnType<typeof spec>) => boolean) =>
      parts.some(p => (gone.get(p.id) ?? 0) > after && has(spec(p)));
  let found: number | null = null;
  for (const at of new Set(gone.values()))
    if (
      Number.isFinite(at) &&
      at > (found ?? -Infinity) &&
      parts.some(p => gone.get(p.id) === at && spec(p).control) &&
      stays(at, d => !!d.control) &&
      stays(at, d => !!d.parachute) &&
      stays(at, d => !!d.ablator) &&
      stays(at, d => !!d.thrust && d.thrustMedium === 'independent')
    )
      found = at;
  return found;
}
