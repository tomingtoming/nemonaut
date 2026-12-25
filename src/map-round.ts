// The round that Tab makes on the orbit map: the craft in control, then the body it is at, and from there outward: the
// body's moons, the body it goes round, what else goes round that one, and so on to the Sun and its other planets. Each
// body is followed by the craft at it, in the order of their numbers on the map. It begins where the player is, holds
// everything the map can show once, and changes only when a craft gets to another body. Pure.
import {bodyById, circlingBodies, type CelestialBody} from './bodies.js';
import {cycleSelection} from './map-select.js';

/** The craft in control, in the round. */
export const OWN = 'craft';
export const craftStop = (id: string): string => 'vessel:' + id;
export interface RoundVessel {
  id: string;
  controllable: boolean;
  target: boolean;
  orbit: {readonly bodyId: string};
}
/** The bodies from the one of that id outward, each once. */
export function bodiesFrom(id: string): string[] {
  const found: string[] = [],
    down = (body: {readonly id: string}) => {
      if (found.includes(body.id)) return;
      found.push(body.id);
      for (const b of [...circlingBodies(body)].sort((a, b) => a.orbitRadius - b.orbitRadius)) down(b);
    };
  for (let at: CelestialBody | null = bodyById(id); at; at = at.parent ? bodyById(at.parent) : null) down(at);
  return found;
}
/** What Tab goes through. Debris, which nobody can steer, is left out but for the target and `current`. */
export function mapRound(at: string, vessels: readonly RoundVessel[], current: string | null): string[] {
  const shown = vessels.filter(v => v.controllable || v.target || craftStop(v.id) === current);
  return [
    OWN,
    ...bodiesFrom(at).flatMap(id => [
      id,
      ...shown.filter(v => v.orbit.bodyId === id).map(v => craftStop(v.id))
    ])
  ];
}
/** The next stop, or the one before; from nowhere the first, which is the own craft, or the last. */
export const nextStop = (
  at: string,
  vessels: readonly RoundVessel[],
  current: string | null,
  step: 1 | -1
): string => cycleSelection(mapRound(at, vessels, current), current, step) ?? OWN;
