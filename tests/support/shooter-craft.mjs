// The rockets of a newcomer who shot as far as he could (n7-far): what the hall proposes, without the parachute; the
// stronger engine and longer tank of the card; a pointed nose on it, for which the hall made the fins larger; a longer tank.
import * as T from 'three';
import {spec} from '../../dist/catalog.js';
import {pointed, withStage} from '../../dist/farther.js';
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
/** The third flight of another newcomer (n8-far): the pointed nose, the fins and the longer tank that the card gave to the second. */
export const pointedOne = () => pointed(flightTwo())[0];
const lowEnd = p => [0, 1].map(n => nodePose(p, n).position).sort((a, b) => a.y - b.y)[0];
const card = id => {
  const {type, shape} = shapeCard(id);
  return {id, type, shape, copies: 1};
};
/** His fourth: an interstage, a tank and the medium engine below, put there one by one; then four fins on the lower tank. */
export function staged({fins = true} = {}) {
  let parts = pointedOne();
  const foot = () =>
    parts.reduce((low, p) => (lowEnd(p).y < lowEnd(low).y && !spec(p).wing ? p : low), parts[0]);
  for (const next of [card('interstage'), card('tank'), {id: 'engine', type: 'engineSeaMedium', copies: 1}]) {
    parts = putOn(parts, {...next, at: lowEnd(foot())}, 'vab');
    // (In the hall the ring goes with the engine that it stands round, as it is put there.)
    if (next.id === 'interstage') parts = parts.map(p => ({...p, stage: 0}));
  }
  if (!fins) return parts;
  const tank = parts.filter(p => p.shape?.kind === 'body' && spec(p).fuel).sort((a, b) => a.p[1] - b.p[1])[0],
    at = new T.Vector3(...tank.p).add(new T.Vector3(spec(tank).size[0] / 2, 0.5 - spec(tank).size[1] / 2, 0));
  return putOn(parts, {...card('rocketFin'), copies: '4', at}, 'vab');
}
/** The fifth of a fourth newcomer (n10-far): under the rocket of two stages that the card had made, a ring, a tank and the medium engine once more, and the fins of the middle one larger. */
export function threeStages({cure = true} = {}) {
  let parts = withStage(pointedOne()).map(p => ({...p, stage: p.stage + 1}));
  const foot = () =>
    parts.reduce((low, p) => (lowEnd(p).y < lowEnd(low).y && !spec(p).wing ? p : low), parts[0]);
  for (const next of [card('interstage'), card('tank'), {id: 'engine', type: 'engineSeaMedium', copies: 1}]) {
    const before = new Set(parts.map(p => p.id));
    parts = putOn(parts, {...next, at: lowEnd(foot())}, 'vab').map(p =>
      before.has(p.id)
        ? {...p, stage: parts.find(q => q.id === p.id).stage}
        : {...p, stage: +(next.id === 'interstage')}
    );
  }
  return cure ? cured(parts) : parts;
}
