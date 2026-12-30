// What makes a rocket stable that the air would turn over: how much larger its own fins must be, or how wide four new
// ones at its foot, or, where no fin holds it, an engine that does not drive it so hard. Tried out on the climb itself (aero-stability.ts), one trial at a call so that the hall does not
// halt. Pure.
import * as T from 'three';
import {DESIGN_LIMIT, flyClimb} from './aero-stability.js';
import {spec, typeOnly, type Part, type PartType} from './catalog.js';
import {choicesFor, exchange} from './craft-exchange.js';
import {stagePerformance} from './resources.js';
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
  | {kind: 'larger'; times: number; fins: string[]; thick?: number}
  /** Four fins of this span (m) round this body, in the place of those that are on the rocket's middle there already. */
  | {
      kind: 'four';
      span: number;
      at: string;
      instead: string[];
      thick?: number;
      /** The fins above them so many times as large as well: those of the next stage. */
      rest?: {times: number; fins: string[]};
    }
  /** An engine less strong in the place of its first one: no fin holds the craft at this pace. */
  | {kind: 'weaker'; engine: string; type: PartType}
  /** Nothing here would do. */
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
/** The craft less these parts, and what is on them. */
function without(parts: readonly FlightPart[], ids: readonly string[]): FlightPart[] {
  const gone = new Set(ids);
  for (let size = -1; size !== gone.size;) {
    size = gone.size;
    for (const p of parts) if (p.parent && gone.has(p.parent)) gone.add(p.id);
  }
  return parts.filter(p => !gone.has(p.id));
}
/** The craft with a cure tried on it; null where it cannot be put on. */
function tried(
  parts: readonly FlightPart[],
  own: readonly FlightPart[],
  foot: FlightPart | null,
  size: number,
  instead: readonly string[] = []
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
    c.parts.push(...without(parts, instead));
    c.mount(foot, shape, [foot.p[0] + r, y, foot.p[2]], [1, 0, 0], {copies: '4'});
    return c.parts;
  } catch {
    return null;
  }
}
function weaker(
  parts: readonly FlightPart[],
  {engine, type}: Extract<Cure, {kind: 'weaker'}>
): FlightPart[] | null {
  try {
    return exchange(parts, engine, {type, shape: undefined}).parts;
  } catch {
    return null;
  }
}
/** Lifts the craft off the pad well enough. */
const LIFTS = 1.2;
/** The craft with a cure carried out; null where there is none to carry out. */
export const withCure = (parts: readonly FlightPart[], cure: Cure): FlightPart[] | null => {
  const four = carried(parts, cure),
    made =
      four && cure.kind === 'four' && cure.rest
        ? carried(four, {kind: 'larger', times: cure.rest.times, fins: cure.rest.fins})
        : four;
  return made && 'thick' in cure && cure.thick ? thicker(made, cure.thick) : made;
};
/** The same cure with its fins so many times as thick, for a craft that would break them; the others have none. */
export const thickened = (cure: Cure): Cure[] =>
  cure.kind === 'larger' || cure.kind === 'four' ? [1.5, 2].map(thick => ({...cure, thick})) : [];
function thicker(parts: readonly FlightPart[], by: number): FlightPart[] | null {
  try {
    let made = [...parts];
    const done = new Set<string>();
    for (const {id, shape, symmetryGroup: group} of parts) {
      if (shape?.kind !== 'wing' || (group && done.has(group))) continue;
      if (group) done.add(group);
      made = reshape(made, id, limitWing({...shape, thick: [shape.thick[0] * by, shape.thick[1] * by]}));
    }
    return made;
  } catch {
    return null;
  }
}
const carried = (parts: readonly FlightPart[], cure: Cure): FlightPart[] | null =>
  cure.kind === 'none'
    ? null
    : cure.kind === 'weaker'
      ? weaker(parts, cure)
      : tried(
          parts,
          cure.kind === 'larger' ? parts.filter(p => cure.fins.includes(p.id)) : [],
          cure.kind === 'four' ? (parts.find(p => p.id === cure.at) ?? null) : null,
          cure.kind === 'larger' ? cure.times : cure.span,
          cure.kind === 'four' ? cure.instead : []
        );
/** Finds the smallest cure; each step of the iteration is one trial. */
export function* cureOf(parts: readonly FlightPart[]): Generator<undefined, Cure> {
  const foot = footOf(parts),
    weight =
      parts.reduce((sum, p) => sum + p.p[1] * spec(p).mass, 0) /
      parts.reduce((sum, p) => sum + spec(p).mass, 0),
    own = parts.filter(p => p.shape?.kind === 'wing' && p.p[1] < weight);
  /** The least of these sizes that holds the craft; -1: none does. One by one: a fin too large reaches up past the mass. */
  function* least(
    sizes: readonly number[],
    fins: readonly FlightPart[],
    instead: readonly string[] = []
  ): Generator<undefined, number> {
    for (const [i, size] of sizes.entries()) {
      const made = tried(parts, fins, foot, size, instead),
        climb = made && flyClimb(made);
      if (climb && climb.worst.share <= DESIGN_LIMIT) return i;
      yield;
    }
    return -1;
  }
  if (own.length >= 2) {
    const at = yield* least(TIMES, own);
    if (at >= 0) return {kind: 'larger', times: TIMES[at], fins: own.map(p => p.id)};
  }
  // (Lane F.) Fins on boosters leave with them: what the rest needs then is fins of its own.
  // Those of the rocket's middle are exchanged: a second set on top of the first is weight, and one in the other's way.
  const boosters = new Set(
      parts.filter(p => Math.hypot(p.p[0], p.p[2]) > 0.3 && p.shape?.kind !== 'wing').map(p => p.id)
    ),
    instead = own.filter(p => !p.parent || !boosters.has(p.parent)).map(p => p.id),
    at = foot ? yield* least(SPANS, [], instead) : -1;
  if (at >= 0 && foot) return {kind: 'four', span: SPANS[at], at: foot.id, instead};
  // Of two stages the fins of the upper one stand before the middle of the craft: larger alone they do not hold it, and four
  // at the foot do not either while those stay as they are.
  const all = parts.filter(p => p.shape?.kind === 'wing');
  if (all.length > own.length) {
    const more = own.length >= 2 ? yield* least(TIMES, all) : -1;
    if (more >= 0) return {kind: 'larger', times: TIMES[more], fins: all.map(p => p.id)};
    if (foot && !own.length)
      for (const span of SPANS.slice(1, 5))
        for (const times of [1.1, 1.25]) {
          const cure: Cure = {
              kind: 'four',
              span,
              at: foot.id,
              instead: [],
              rest: {times, fins: all.map(p => p.id)}
            },
            made = withCure(parts, cure),
            climb = made && flyClimb(made);
          if (climb && climb.worst.share <= DESIGN_LIMIT) return cure;
          yield;
        }
  }
  const first = stagePerformance(parts, undefined, null)[0]?.stage,
    engine = parts.find(
      p =>
        spec(p).thrust && spec(p).thrustMedium === 'independent' && !spec(p).solidMotor && p.stage === first
    ),
    thrust = (type: PartType) => spec(typeOnly(type)).thrust ?? 0,
    ground = (type: PartType) => {
      const {isp = 0, ispSeaLevel = 0} = spec(typeOnly(type));
      return ispSeaLevel > 0.7 * isp;
    };
  // (Lane E: what pushes with light is no weaker or stronger than another: nothing is offered for it.)
  if (engine && !spec(engine).grains)
    for (const {type} of choicesFor(parts, engine.id)
      .filter(c => thrust(c.type) < thrust(engine.type))
      // (One made for space burns badly down here: those come last.)
      .sort((a, b) => Number(ground(b.type)) - Number(ground(a.type)) || thrust(b.type) - thrust(a.type))) {
      const cure = {kind: 'weaker', engine: engine.id, type} as const,
        made = weaker(parts, cure);
      if (made && (stagePerformance(made, undefined, null)[0]?.seaTwr ?? 0) > LIFTS) {
        const climb = flyClimb(made);
        if (climb && climb.worst.share <= DESIGN_LIMIT) return cure;
      }
      yield;
    }
  return {kind: 'none'};
}
