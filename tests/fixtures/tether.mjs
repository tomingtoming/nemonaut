// A ship of 29 t with a winch ring: pod and tank over it (a third of that), three tanks and an engine under it.
import {PARTS, part} from '../../dist/catalog.js';
export function ringShip({crew = 0.547, rest = 0.32, propellant = 1} = {}) {
  const parts = [part('capsuleWide', [0, 0, 0])];
  let y = -PARTS.capsuleWide.size[1] / 2;
  const add = (type, own = {}) => {
    const high = PARTS[type].size[1];
    parts.push({...part(type, [0, y - high / 2, 0], [0, 0, 0], parts.at(-1).id), stage: 0, ...own});
    y -= high;
  };
  add('tankLarge', {fuelLoad: crew});
  add('winchRing', {fuelLoad: propellant, stage: 5});
  for (let i = 0; i < 3; i++) add('tankLarge', {fuelLoad: rest});
  add('engineVacMedium');
  return parts;
}
