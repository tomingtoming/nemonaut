// What makes a rocket stable that the air would turn over: how much larger its own fins must be, or how wide four new
// ones at its foot. Tried out on the climb itself (aero-stability.ts), one trial at a call so that the hall does not
// halt. Pure.
import * as T from 'three';
import {DESIGN_LIMIT, flyClimb} from './aero-stability.js';
import {spec, type Part} from './catalog.js';
import type {FlightPart} from './core.js';
import {CraftBuilder} from './craft-builder.js';
import {partRotation} from './part-frame.js';
import {reshape} from './reshape.js';
import {shapeCard} from './shape-cards.js';
import {limitWing} from './shape-fit.js';
import {bodySkin} from './shape-skin.js';
import type {WingShape} from './shape.js';

export type Cure =
  /** Its own fins this many times as large. */
  | {kind: 'larger'; times: number; fins: string[]}
  /** Four fins of this span (m) round this body. */
  | {kind: 'four'; span: number; at: string}
  /** No fins would do. */
  | {kind: 'none'};
const TIMES = [1.25, 1.5, 1.75, 2, 2.5],
  SPANS = [0.6, 0.9, 1.2, 1.6, 2, 2.6, 3.2];
const upright = (p: Part) => Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)).y) > 0.99;
/** The body at the foot of the rocket's middle. */
function footOf(parts: readonly FlightPart[]): FlightPart | null {
  const middle = parts.filter(p => upright(p) && !spec(p).thrust && Math.hypot(p.p[0], p.p[2]) < 0.3),
    bodies = middle.filter(
      p => p.shape?.kind === 'body' || p.shape?.kind === 'shell' || spec(p).stackDiameters
    );
  return bodies.reduce<FlightPart | null>((low, p) => (!low || p.p[1] < low.p[1] ? p : low), null);
}
/** The rocket fin of the library, at another size. */
function fin(span: number): WingShape {
  const shape = shapeCard('rocketFin')?.shape;
  if (shape?.kind !== 'wing') throw Error('Not a wing');
  const k = span / shape.span;
  return limitWing({...shape, span, root: shape.root * k, tip: shape.tip * k});
}
/** The craft with a cure tried on it; null where it cannot be put on. */
function tried(
  parts: readonly FlightPart[],
  own: readonly FlightPart[],
  foot: FlightPart | null,
  size: number
): FlightPart[] | null {
  try {
    if (own.length) {
      let made = [...parts];
      const done = new Set<string>();
      for (const p of own) {
        if (p.shape?.kind !== 'wing' || (p.symmetryGroup && done.has(p.symmetryGroup))) continue;
        if (p.symmetryGroup) done.add(p.symmetryGroup);
        const {span, root, tip} = p.shape;
        made = reshape(
          made,
          p.id,
          limitWing({...p.shape, span: span * size, root: root * size, tip: tip * size})
        );
      }
      return made;
    }
    if (!foot) return null;
    const c = new CraftBuilder('vab'),
      half = spec(foot).size[1] / 2,
      shape = fin(size),
      y = foot.p[1] - half + 0.55 * shape.root,
      r =
        foot.shape?.kind === 'body'
          ? bodySkin(foot.shape).at(T.MathUtils.clamp(y - foot.p[1], -half, half)).w / 2
          : spec(foot).size[0] / 2;
    c.parts.push(...parts);
    c.mount(foot, shape, [foot.p[0] + r, y, foot.p[2]], [1, 0, 0], {copies: '4'});
    return c.parts;
  } catch {
    return null;
  }
}
/** The craft with a cure carried out; null where there is none to carry out. */
export const withCure = (parts: readonly FlightPart[], cure: Cure): FlightPart[] | null =>
  cure.kind === 'none'
    ? null
    : tried(
        parts,
        cure.kind === 'larger' ? parts.filter(p => cure.fins.includes(p.id)) : [],
        cure.kind === 'four' ? (parts.find(p => p.id === cure.at) ?? null) : null,
        cure.kind === 'larger' ? cure.times : cure.span
      );
/** Finds the smallest cure; each step of the iteration is one trial. */
export function* cureOf(parts: readonly FlightPart[]): Generator<undefined, Cure> {
  const foot = footOf(parts),
    weight =
      parts.reduce((sum, p) => sum + p.p[1] * spec(p).mass, 0) /
      parts.reduce((sum, p) => sum + spec(p).mass, 0),
    own = parts.filter(p => p.shape?.kind === 'wing' && p.p[1] < weight);
  /** The least of these sizes that holds the craft; -1: none does. Larger is always steadier: halved down to it. */
  function* least(sizes: readonly number[], fins: readonly FlightPart[]): Generator<undefined, number> {
    let low = 0,
      high = sizes.length;
    while (low < high) {
      const middle = (low + high) >> 1,
        made = tried(parts, fins, foot, sizes[middle]),
        climb = made && flyClimb(made);
      if (climb && climb.worst.share <= DESIGN_LIMIT) high = middle;
      else low = middle + 1;
      yield;
    }
    return low < sizes.length ? low : -1;
  }
  if (own.length >= 2) {
    const at = yield* least(TIMES, own);
    if (at >= 0) return {kind: 'larger', times: TIMES[at], fins: own.map(p => p.id)};
  }
  // (Lane F.) Fins on boosters leave with them: what the rest needs then is fins of its own.
  const at = foot ? yield* least(SPANS, []) : -1;
  return at >= 0 && foot ? {kind: 'four', span: SPANS[at], at: foot.id} : {kind: 'none'};
}
