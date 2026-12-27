// The bodies in one chooser, for the maps: the Sun and its planets, then the moons of each. No import-time side effects.
import {PLANETS, SUN, moonsOf} from './bodies.js';
import type {CelestialBody} from './celestial.js';
export function bodyChooser(): HTMLSelectElement {
  const choice = document.createElement('select');
  choice.className = 'mapBodyChoice';
  choice.setAttribute('aria-label', '地図の中心にする天体');
  choice.append(new Option('天体', ''));
  for (const [name, list] of [
    ['太陽と惑星', [SUN, ...PLANETS]],
    ...PLANETS.map((p): [string, readonly CelestialBody[]] => [p.name + 'の衛星', moonsOf(p)])
  ] as const) {
    if (!list.length) continue;
    const group = document.createElement('optgroup');
    group.label = name;
    for (const b of list) group.append(new Option(b.name, b.id));
    choice.append(group);
  }
  return choice;
}
