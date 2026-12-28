// The stage a part gets when it is placed in the workshop, and the check that a staging would wreck the
// craft at ignition. Every new part used to get stage 0, so side boosters on new decouplers lit and
// separated on the same press. Applies to placement only: loaded designs and the example craft keep
// the stages they were saved with. Pure: no DOM, no state.
import type {PartShape} from './shape.js';
import * as T from 'three';
import {spec, type PartType} from './catalog.js';
/** The part fields the stage defaults read (a design part satisfies it). */
export interface StagedPart {
  id: string;
  type: PartType;
  shape: PartShape | undefined;
  p: readonly number[];
  r: readonly number[];
  parent: string | null;
  stage: number;
}
const LAST_STAGE = 9;
const staged = (p: StagedPart) => {
  const d = spec(p);
  return !!(d.thrust || d.decoupler || d.parachute);
};
/** The separator whose firing takes `id` away: the nearest one on the way to the root, the part itself included. */
function cutOf(byId: ReadonlyMap<string, StagedPart>, id: string | null): StagedPart | null {
  for (let p = id === null ? undefined : byId.get(id), n = 0; p && n < 1000; n++) {
    if (spec(p).decoupler && p.parent) return p;
    p = p.parent === null ? undefined : byId.get(p.parent);
  }
  return null;
}
/** True when `other` lies on the nozzle side of engine `engine` (its exhaust leaves along its own -Y). */
function behindNozzle(engine: StagedPart, other: StagedPart): boolean {
  const exhaust = new T.Vector3(0, -1, 0).applyEuler(new T.Euler(engine.r[0], engine.r[1], engine.r[2]));
  return new T.Vector3(...other.p).sub(new T.Vector3(...engine.p)).dot(exhaust) > 0;
}
/**
 * The stages after one placement: `created` are the copies of one part just placed (not yet in `parts`).
 * Returns copies; a new separator may open a stage of its own, which moves the later stages of `parts`
 * one up.
 *  - A separator right under an engine's nozzle fires with that engine (the upper stage lights as the
 *    lower one leaves, as the example craft do).
 *  - Any other separator gets a stage right after the ignition of the engines it hangs beside, so side
 *    boosters light with the core and leave on the next press. It opens a new stage unless the one
 *    there holds only separators hanging beside the same engines.
 *  - An engine lights with the engines of its own section. The first engine under a separator lights one
 *    stage before that separator fires; one above it lights as it fires.
 *  - An escape tower, a separator with a motor of its own, leaves on the press after the first ignition.
 *  - A parachute goes after everything else, with those that are there already, and stays there: the parts placed after it come before it, unless
 *    the player has given it a place among them.
 */
export function placementStages<P extends StagedPart>(
  parts: readonly P[],
  created: readonly P[]
): {parts: P[]; created: P[]} {
  const chute = (p: StagedPart) => !!spec(p).parachute,
    others = parts.filter(p => staged(p) && !chute(p)).map(p => p.stage),
    closing = parts.filter(p => chute(p) && p.stage > Math.max(-1, ...others));
  if (!closing.length || !created[0] || !staged(created[0]) || chute(created[0]))
    return stagesFor(parts, created);
  const rest = parts.filter(p => !closing.includes(p)),
    placed = stagesFor(rest, created),
    last = Math.max(...[...placed.parts, ...placed.created].filter(staged).map(p => p.stage)),
    order = [...new Set(closing.map(p => p.stage))].sort((a, b) => a - b),
    moved = new Map(placed.parts.map(p => [p.id, p]));
  for (const p of closing)
    moved.set(p.id, {
      ...p,
      stage: Math.min(LAST_STAGE, Math.max(p.stage, last + 1 + order.indexOf(p.stage)))
    });
  return {parts: parts.map(p => moved.get(p.id) ?? p), created: placed.created};
}
function stagesFor<P extends StagedPart>(
  parts: readonly P[],
  created: readonly P[]
): {parts: P[]; created: P[]} {
  const first = created[0];
  const definition = first ? spec(first) : null;
  if (!first || !definition || !staged(first)) return {parts: [...parts], created: [...created]};
  const byId = new Map<string, StagedPart>(parts.map(p => [p.id, p])),
    parent = first.parent === null ? undefined : byId.get(first.parent),
    section = cutOf(byId, first.parent),
    sectionEngines = parts.filter(p => spec(p).thrust && cutOf(byId, p.id) === section),
    used = parts.filter(staged).map(p => p.stage),
    lastUsed = used.length ? Math.max(...used) : -1;
  let shiftFrom: number | null = null,
    stage = 0;
  /**
   * A stage of its own at `at`: later stages move up when it is taken and there is room. Separators
   * that already hang on the same section there are joined instead (a second pair of boosters leaves
   * with the first).
   */
  const open = (at: number) => {
    stage = Math.min(Math.max(at, 0), LAST_STAGE);
    const there = parts.filter(p => staged(p) && p.stage === stage),
      joins =
        !!definition.decoupler &&
        !definition.thrust &&
        there.every(
          p => spec(p).decoupler && !spec(p).thrust && cutOf(byId, p.parent) === section && p.parent
        );
    if (there.length && !joins && Math.max(-1, ...parts.map(p => p.stage)) < LAST_STAGE) shiftFrom = stage;
  };
  if (definition.decoupler) {
    const lit = parts.filter(p => spec(p).thrust && !spec(p).decoupler).map(p => p.stage);
    if (definition.thrust) open(lit.length ? Math.min(...lit) + 1 : 1);
    else if (parent && spec(parent).thrust && behindNozzle(parent, first)) stage = parent.stage;
    else if (sectionEngines.length) open(Math.max(...sectionEngines.map(p => p.stage)) + 1);
    else if (section) open(section.stage);
    else stage = Math.min(Math.max(1, lastUsed + 1), LAST_STAGE);
  } else if (definition.thrust) {
    if (sectionEngines.length) stage = Math.min(...sectionEngines.map(p => p.stage));
    else if (!section) stage = 0;
    else if (!behindNozzle(first, section)) {
      // Below the separator: this engine burns first and is dropped by it.
      if (section.stage > 0) stage = section.stage - 1;
      else open(0);
    } else stage = section.stage;
  } else {
    // (One press readies them all.)
    const others = parts.filter(p => staged(p) && !spec(p).parachute).map(p => p.stage),
      last = parts.filter(p => spec(p).parachute && p.stage > Math.max(-1, ...others)).map(p => p.stage);
    stage = last.length ? Math.max(...last) : Math.min(lastUsed + 1, LAST_STAGE);
  }
  const from = shiftFrom;
  return {
    parts: from === null ? [...parts] : parts.map(p => (p.stage >= from ? {...p, stage: p.stage + 1} : p)),
    created: created.map(p => ({...p, stage}))
  };
}
/** An engine that lights on the very press that cuts it loose: the piece flies into the craft. */
export interface StagingHazard {
  stage: number;
  /** The separators firing in that stage that carry a lighting engine. */
  separators: string[];
  /** The engines that light on the piece being cut loose. */
  engines: string[];
}
/** Stages in which a separator fires together with an engine on the piece it cuts loose; empty when the staging is safe. */
export function stagingHazards(parts: readonly StagedPart[]): StagingHazard[] {
  const byId = new Map<string, StagedPart>(parts.map(p => [p.id, p])),
    hazards = new Map<number, StagingHazard>();
  for (const engine of parts) {
    if (!spec(engine).thrust) continue;
    // Every separator between the engine and the root; the one firing with the engine is the hazard.
    for (let cut = cutOf(byId, engine.id); cut; cut = cutOf(byId, cut.parent)) {
      // An escape tower is its own separator: it lights to fly off.
      if (cut.stage !== engine.stage || cut.id === engine.id) continue;
      const hazard = hazards.get(cut.stage) ?? {stage: cut.stage, separators: [], engines: []};
      if (!hazard.separators.includes(cut.id)) hazard.separators.push(cut.id);
      if (!hazard.engines.includes(engine.id)) hazard.engines.push(engine.id);
      hazards.set(cut.stage, hazard);
    }
  }
  return [...hazards.values()].sort((a, b) => a.stage - b.stage);
}
/**
 * The staging with every hazard removed: the separators that cut a lighting engine loose fire one stage
 * later, in a stage of their own when the next one is taken and there is room. Returns copies.
 */
export function repairStaging<P extends StagedPart>(parts: readonly P[]): P[] {
  let next = parts.map(p => ({...p}));
  // Each pass moves the separators of the earliest hazard; ten stages bound the passes.
  for (let pass = 0; pass < 10; pass++) {
    const hazard = stagingHazards(next)[0];
    if (!hazard || hazard.stage >= LAST_STAGE) break;
    const target = hazard.stage + 1,
      taken = next.some(p => staged(p) && p.stage === target),
      room = Math.max(...next.map(p => p.stage)) < LAST_STAGE;
    next = next.map(p =>
      hazard.separators.includes(p.id)
        ? {...p, stage: target}
        : taken && room && p.stage >= target
          ? {...p, stage: p.stage + 1}
          : p
    );
  }
  return next;
}
/** The first stage that opens a parachute together with an engine's ignition or a separation; null when there is none. */
export function chuteHazard(parts: readonly StagedPart[]): number | null {
  const early = parts
    .filter(
      p =>
        spec(p).parachute &&
        parts.some(o => o.stage === p.stage && (spec(o).thrust || (spec(o).decoupler && o.parent)))
    )
    .map(p => p.stage);
  return early.length ? Math.min(...early) : null;
}
