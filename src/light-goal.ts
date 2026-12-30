// The world a craft that pushes with light shall go to: the one whose card was opened last on the map. No import-time
// side effects.
import {PRIMARY, SUN, orbitingById, type OrbitingBody} from './bodies.js';
let chosen: OrbitingBody | null = null;
export const goalWorld = (): OrbitingBody | null => chosen;
/** The Sun and what is no world leave the choice as it is. */
export function chooseWorld(id: string): void {
  chosen = orbitingById(id) ?? chosen;
}
/**
 * Where the drive can take a craft from the world it is at: a moon only from its own planet or the other moons of that,
 * else the planet it goes round. Once it is there the way is home; null at home.
 */
export function wayTo(goal: OrbitingBody, at: string): OrbitingBody | null {
  const near = orbitingById(at),
    same = goal.parent === SUN.id || goal.parent === at || goal.parent === near?.parent,
    to = same ? goal : (orbitingById(goal.parent) ?? PRIMARY);
  return to.id !== at ? to : at === PRIMARY.id || goal.parent === PRIMARY.id ? null : PRIMARY;
}
