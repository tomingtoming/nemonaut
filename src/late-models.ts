// Which models a change of screen waits for (transition-veil.ts), and what follows when one comes after the part that wears it
// was made (asset-loader.ts): the craft, what is in the hand and what lies aside are brought up to date, a moment later and not
// under the player's hand. No import-time side effects.
import {hooks} from './app-hooks.js';
import {state} from './app-state.js';
import {loadRest, whenLateComes, type Needed, type Needs} from './asset-loader.js';
import {fleet} from './fleet.js';
import {sinceInput} from './idle-work.js';

/** The parts that stand in the hall. */
export const hallParts = (): Needed[] => [...state.parts, ...state.aside.flatMap(piece => piece.parts)];
/** Those, and the parts of every craft of the world. */
export const everyPart = (): Needed[] => [
  ...hallParts(),
  ...(state.flight ? fleet(state.flight) : (state.parkedWorld?.vessels ?? [])).flatMap(craft => craft.parts)
];
/** Brings all models that are not here yet (asset-loader.ts): those of the craft of the world first, then `next`. */
export function bringRest(next: Needs): void {
  const come = new Set<string>();
  let under = false;
  const settle = () => {
    // (With a button or a finger down something may be pulled, which a rebuild would drop.)
    if (sinceInput() === 0) return void setTimeout(settle, 100);
    under = false;
    const {flight} = state,
      own = flight?.parts.some(p => !p.shape && come.has(p.type));
    come.clear();
    if (!flight) hooks.rebuild();
    // (Other craft are not drawn before their models are here: flight-visuals.ts.)
    else if (own) hooks.refreshDockedFlight(flight);
  };
  whenLateComes(type => {
    come.add(type);
    if (under) return;
    under = true;
    setTimeout(settle);
  });
  void loadRest([...everyPart(), ...next]);
}
