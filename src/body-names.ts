// The names of the bodies in the game's texts. The texts are written for the first moon (モナカ, Monaka); about
// another moon they say its name in the same places, in Japanese by named() where they are put together, in
// English because the dictionary holds the same phrases for every further moon (withBodyNames, i18n.ts). So a
// new body needs no new strings. What is true of any moon says 衛星 (a moon); home is 母星 in guidance, its name
// ラムネ (Ramune) stands where a place is named. Pure.
import {MOON, PRIMARY, WORLDS, satelliteById, type Satellite} from './bodies.js';
import {AZUKI_PLACES, type AzukiPlace} from './azuki-places.js';

/** A text written for the Moon, about the body it is really about; the home planet and that moon change nothing. */
export function named(text: string, body: {readonly id: string} | string | null | undefined): string {
  const moon = satelliteById(typeof body === 'string' ? body : body?.id);
  return !moon || moon.id === MOON.id || !text.includes(MOON.name) ? text : renamed(text, moon.name);
}
/** What the game calls the home planet where a text about a world is about it: 母星, home. */
const HOME = {name: '母星', english: 'home'};
/** The same for a place a path comes to, which may be the home planet. */
export const namedPlace = (text: string, body: {readonly id: string} | null | undefined): string =>
  body?.id === PRIMARY.id ? renamed(text, HOME.name) : named(text, body);
/** A text about a landing on the Moon, about one in a named place of the red planet: one of LANDINGS. */
export const placed = (text: (typeof LANDINGS)[number], place: AzukiPlace): string =>
  renamed(text, place.name);
const LANDINGS = [
  'モナカに着陸しました！',
  'モナカに着陸して、ぶじに帰ってきました！',
  'モナカに着陸'
] as const;
const renamed = (text: string, name: string): string => text.replaceAll(MOON.name, name);
/** An English text about the first moon with another moon's name in it. */
export const namedEnglish = (text: string, moon: {readonly english: string}): string =>
  text.replaceAll(MOON.english, moon.english);
/** The dictionary with the phrases about the Moon for every other moon as well; what it says itself comes first. */
export function withBodyNames(dictionary: Record<string, string>): Record<string, string> {
  const all: Record<string, string> = {};
  for (const moon of WORLDS) {
    if (moon.id === MOON.id) continue;
    for (const [key, text] of Object.entries(dictionary))
      if (key.includes(MOON.name)) all[renamed(key, moon.name)] = namedEnglish(text, moon);
  }
  for (const place of AZUKI_PLACES)
    for (const key of LANDINGS) {
      const text = dictionary[key];
      if (text) all[renamed(key, place.name)] = text.replace('on ' + MOON.english, place.inEnglish);
    }
  // Coming home from another planet.
  for (const [key, text] of Object.entries(dictionary))
    if (/モナカ(の重力圏|最接近|に衝突)|そのときのモナカ/.test(key))
      all[renamed(key, HOME.name)] = namedEnglish(text, HOME);
  return {...all, ...dictionary};
}
/**
 * The words of an element built from markup that speaks of the Moon, for the body they are about: collected
 * where the element is made (before the English display rewrites them), put in place whenever the body changes.
 */
export function bodyTexts(root: Element): (body: {readonly id: string} | null | undefined) => void {
  const places: {text: string; set(text: string): void}[] = [],
    walk = (node: Node) => {
      if (node instanceof Text) {
        if (node.data.includes(MOON.name)) places.push({text: node.data, set: text => (node.data = text)});
      } else if (node instanceof Element)
        for (const name of ['title', 'aria-label']) {
          const text = node.getAttribute(name);
          if (text?.includes(MOON.name)) places.push({text, set: value => node.setAttribute(name, value)});
        }
      node.childNodes.forEach(walk);
    };
  walk(root);
  let shown: string = MOON.id;
  return body => {
    const id = satelliteById(body?.id)?.id ?? MOON.id;
    if (id === shown) return;
    shown = id;
    for (const {text, set} of places) set(named(text, id));
  };
}
