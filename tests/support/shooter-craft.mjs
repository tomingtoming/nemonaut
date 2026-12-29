// The rockets of a newcomer who shot as far as he could (n7-far): what the hall proposes, without the parachute; the
// stronger engine and longer tank of the card; a pointed nose on it, for which the hall made the fins larger; a longer tank.
import {nodePose} from '../../dist/attachment-nodes.js';
import {nextPart} from '../../dist/first-craft.js';
import {improve} from '../../dist/shot-judge.js';
import {shapeCard} from '../../dist/shape-cards.js';
import {cured, heavy} from './far-craft.mjs';
import {putOn} from './hall-craft.mjs';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
export function flightOne() {
  let parts = [];
  const passed = new Set(['chute']);
  for (let next; (next = nextPart('rocket', parts, passed));) parts = putOn(parts, next, 'vab');
  return parts;
}
export const flightTwo = () => done(improve(flightOne(), 288000, false)).find(b => b.kind === 'both').parts;
export function flightFour() {
  const parts = flightTwo(),
    capsule = parts.find(p => p.type === 'capsule'),
    top = [0, 1].map(n => nodePose(capsule, n).position).sort((a, b) => b.y - a.y)[0],
    card = shapeCard('nose');
  return cured(putOn(parts, {id: 'nose', type: card.type, shape: card.shape, at: top, copies: 1}, 'vab'));
}
export const flightFive = () => heavy(flightFour(), 5590);
