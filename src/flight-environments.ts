// The start environments a flight can begin in. Saves, drafts, designs and launch requests all accept
// exactly this set. No import-time side effects.
import {SATELLITES, type Satellite} from './bodies.js';
/** A practice start on the ground of a moon or in a low orbit about it. */
export const moonStart = (moon: Pick<Satellite, 'id'>, place: 'orbit' | 'surface'): string =>
  moon.id + '-' + place;
/** The moon a start environment is at, and where there; null for every other start. */
export function startAtMoon(environment: string): {moon: Satellite; place: 'orbit' | 'surface'} | null {
  for (const moon of SATELLITES)
    for (const place of ['orbit', 'surface'] as const)
      if (environment === moonStart(moon, place)) return {moon, place};
  return null;
}
export const FLIGHT_ENVIRONMENTS: readonly string[] = [
  'land',
  'runway',
  'water',
  'drop',
  'orbit',
  'entry',
  ...SATELLITES.flatMap(moon => [moonStart(moon, 'orbit'), moonStart(moon, 'surface')]),
  'transfer'
];
