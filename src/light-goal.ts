// Where a craft that pushes with light goes on its way to a world that is the target. Pure.
import {PRIMARY, SUN, orbitingById, type OrbitingBody} from './bodies.js';
/**
 * Where the drive can take a craft from the world it is at: a moon only from its own planet or the other moons of that,
 * else the planet it goes round. Once it is there the way is home; null at home.
 */
export function wayTo(goal: OrbitingBody, at: string): OrbitingBody | null {
  const near = orbitingById(at),
    same = goal.parent === SUN.id || goal.parent === at || goal.parent === near?.parent,
    to = same ? goal : (orbitingById(goal.parent) ?? PRIMARY);
  return to.id !== at ? to : at === PRIMARY.id ? null : PRIMARY;
}
