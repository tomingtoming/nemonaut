// What can be changed of a rocket that is to go farther or higher: its longest tank longer, another engine, stouter fins.
// Whether that helps is judged elsewhere (shot-judge.ts). Pure: what is tried is tried on a copy.
import {spec, typeOnly} from './catalog.js';
import {climbStability, DESIGN_LIMIT} from './aero-stability.js';
import {nodeAvailable, nodePose, occupiedNodes} from './attachment-nodes.js';
import {validateCraft, type FlightPart} from './core.js';
import {CraftBuilder} from './craft-builder.js';
import {cureOf, withCure} from './fin-cure.js';
import {isStackEnd} from './node-pick.js';
import {shapeCard} from './shape-cards.js';
import {choicesFor, exchange} from './craft-exchange.js';
import {completeShapes, reshape} from './reshape.js';
import {stagePerformance} from './resources.js';
import {limitWing} from './shape-fit.js';

type Parts = readonly FlightPart[];
/** With less thrust over its weight than this no craft is offered. */
const LIFTS = 1.2;
const lift = (parts: Parts): number => stagePerformance(parts, undefined, null)[0]?.seaTwr ?? 0;
/** The longest tank longer, by each of these, as far as the engine still lifts it so well. */
export function longer(parts: Parts, times: readonly number[], twr: number): FlightPart[][] {
  const [tank] = parts
      .filter(p => p.shape?.kind === 'body' && !!spec(p).fuel)
      .sort((a, b) => (spec(b).fuel ?? 0) - (spec(a).fuel ?? 0)),
    list: FlightPart[][] = [];
  if (tank?.shape?.kind === 'body')
    for (const by of times)
      try {
        const made = reshape(parts, tank.id, {...tank.shape, length: tank.shape.length * by});
        if (lift(made) < twr) break;
        list.push(made);
      } catch {
        break;
      }
  return list;
}
/** A pointed nose on a blunt top, the fins that then hold it, and the tank longer as far as the engine lifts it; none where the top is no free end. */
export function pointed(parts: Parts): FlightPart[][] {
  const used = occupiedNodes(parts),
    [top] = parts
      .filter(p => !spec(p).thrust)
      .flatMap(p =>
        [0, 1]
          .filter(n => isStackEnd(p, n) && nodeAvailable(used, p.id, n))
          .map(n => ({p, n, ...nodePose(p, n)}))
      )
      .filter(e => e.normal.y > 0.7)
      .sort((a, b) => b.position.y - a.position.y),
    shape = shapeCard('nose')?.shape;
  if (!top || shape?.kind !== 'body' || (top.p.shape?.kind === 'body' && top.p.shape.caps)) return [];
  try {
    const c = new CraftBuilder('vab');
    c.parts.push(...structuredClone([...parts]));
    const on = c.parts.find(p => p.id === top.p.id);
    if (!on) return [];
    c.join(
      on,
      shape,
      {stage: on.stage},
      top.n,
      isStackEnd({type: 'shapedBody', shape}, 1 - top.n) ? 1 - top.n : top.n
    );
    let made = validateCraft({version: 1, parts: c.parts});
    if ((climbStability(made)?.worst.share ?? 0) > DESIGN_LIMIT) {
      const search = cureOf(made);
      let next = search.next();
      while (!next.done) next = search.next();
      made = withCure(made, next.value) ?? made;
    }
    return [longer(made, [1.1, 1.2], 1.05).at(-1) ?? made];
  } catch {
    return [];
  }
}
/** So many stages it may have already. */
const MOST_STAGES = 2;
/** The engine of the new stage has to lift the whole craft so well. */
const BOOSTS = 1.5;
/**
 * Another stage below a rocket that has one or two: a ring round its engine, a tank and the smallest engine for the ground that
 * lifts it all, and the fins that then hold it. None where it has more, or its engine is no free end.
 */
export function withStage(parts: Parts): FlightPart[] | null {
  const engines = parts.filter(p => spec(p).thrust && spec(p).thrustMedium === 'independent'),
    // (The one at the foot; two side by side are another matter.)
    [engine] = [...engines].sort((a, b) => a.p[1] - b.p[1]),
    ring = shapeCard('interstage')?.shape,
    tank = shapeCard('tank')?.shape;
  if (
    !engine ||
    engines.length > MOST_STAGES ||
    engines.some(e => Math.hypot(e.p[0], e.p[2]) > 0.05) ||
    ring?.kind !== 'shell' ||
    tank?.kind !== 'body'
  )
    return null;
  const used = occupiedNodes(parts),
    end = [0, 1].find(
      n => isStackEnd(engine, n) && nodeAvailable(used, engine.id, n) && nodePose(engine, n).normal.y < -0.7
    );
  if (end === undefined) return null;
  const ground = choicesFor(parts, engine.id)
    .map(c => c.type)
    .concat(engine.type)
    .filter(type => {
      const {isp = 0, ispSeaLevel = 0, solidMotor} = spec(typeOnly(type));
      return !solidMotor && ispSeaLevel > 0.7 * isp;
    })
    .sort((a, b) => (spec(typeOnly(a)).thrust ?? 0) - (spec(typeOnly(b)).thrust ?? 0));
  for (const type of ground)
    try {
      const c = new CraftBuilder('vab');
      // (All that was there goes one stage later; the ring leaves as the engine in it lights.)
      c.parts.push(...parts.map(p => ({...structuredClone(p), stage: p.stage + 1})));
      const on = c.parts.find(p => p.id === engine.id);
      if (!on) return null;
      const shell = c.join(on, ring, {stage: on.stage}, end, 0),
        body = c.join(shell, tank, {stage: 0}, 1, 0);
      c.join(body, type, {stage: 0}, 1, 0);
      const made = validateCraft({version: 1, parts: completeShapes(c.parts)});
      if (lift(made) < BOOSTS) continue;
      const search = cureOf(made);
      let next = search.next();
      while (!next.done) next = search.next();
      return withCure(made, next.value);
    } catch {
      continue;
    }
  return null;
}
/** The engine that burns first exchanged for each other one of its kind that the test takes, the weaker ones first. */
export function* others(
  parts: Parts,
  take: (thrust: number, own: number) => boolean
): Generator<FlightPart[]> {
  const first = stagePerformance(parts, undefined, null)[0]?.stage,
    old = parts.find(p => spec(p).thrustMedium === 'independent' && spec(p).thrust && p.stage === first);
  if (!old) return;
  const own = spec(old).thrust ?? 0,
    choices = choicesFor(parts, old.id)
      .filter(c => take(spec(c).thrust ?? 0, own) && spec(c).thrustMedium === 'independent')
      .sort((a, b) => Number(b.fits) - Number(a.fits) || (spec(a).thrust ?? 0) - (spec(b).thrust ?? 0));
  for (const choice of choices)
    try {
      const made = exchange(parts, old.id, choice).parts;
      if (lift(made) > LIFTS) yield made;
    } catch {
      continue;
    }
}
/** The next two stronger engines under it, whether the craft as it is needs them or not. */
export function stronger(parts: Parts): FlightPart[][] {
  const list: FlightPart[][] = [];
  for (const made of others(parts, (thrust, own) => thrust > own)) {
    list.push(made);
    if (list.length === 2) break;
  }
  return list;
}
/** The smallest engine of its kind that lifts the craft off the pad. */
export const strongerEngine = (parts: Parts): FlightPart[] | null =>
  others(parts, (thrust, own) => thrust > own).next().value ?? null;
/** The longest tank longer, as far as the engine still lifts it well; a stronger engine where it does not. */
export const furtherUp = (parts: Parts): FlightPart[] | null =>
  longer(parts, [1.25, 1.5, 1.75], 1.25).at(-1) ?? strongerEngine(parts);
/** A rocket's fins larger and thicker at once: larger alone they break, thicker and shorter they do not hold it. */
export function stouterFins(parts: Parts): FlightPart[][] {
  const fins = parts.filter(p => p.shape?.kind === 'wing');
  return STOUTER.flatMap(([size, thick]) => {
    try {
      let made: FlightPart[] = [...parts];
      const done = new Set<string>();
      for (const {id, shape, symmetryGroup: group} of fins) {
        if (shape?.kind !== 'wing' || (group && done.has(group))) continue;
        if (group) done.add(group);
        made = reshape(
          made,
          id,
          limitWing({
            ...shape,
            span: shape.span * size,
            root: shape.root * size,
            tip: shape.tip * size,
            thick: [shape.thick[0] * thick, shape.thick[1] * thick]
          })
        );
      }
      return fins.length ? [made] : [];
    } catch {
      return [];
    }
  });
}
const STOUTER = [
  [1.25, 1.5],
  [1.5, 1.6]
] as const;
