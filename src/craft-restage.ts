// The order of the stages when two halves of a craft come together again. An engine whose flame would strike a stage
// that still hangs under it has to wait until that is let go. Built from nothing the order comes out right by itself
// (stage-defaults.ts); a lower stage put back under a new engine left that burning on the pad. Pure.
import * as T from 'three';
import {spec} from './catalog.js';
import {descendants, type FlightPart} from './core.js';
import {repairStaging} from './stage-defaults.js';

const rocket = (p: FlightPart): boolean => {
  const d = spec(p);
  return !!d.thrust && !d.decoupler && d.thrustMedium === 'independent';
};
/** A separator under an engine, further out than this share of its width, is beside the flame. */
const IN_LINE = 0.35;
export interface EarlyFire {
  /** The engines that light too early, all in one stage. */
  engines: string[];
  /** The separator under them, and the stage it fires in: that is when they should light. */
  ring: string;
  stage: number;
}
/** The engines that light while a lower stage still stands under their nozzles, by the ring that lets it go. */
export function earlyFires(parts: readonly FlightPart[]): EarlyFire[] {
  const engines = parts.filter(rocket),
    rings = parts.filter(p => p.parent && spec(p).decoupler && !spec(p).thrust),
    found = new Map<string, EarlyFire>();
  if (engines.length < 2 || !rings.length) return [];
  const far = new Map(rings.map(r => [r.id, descendants(parts, r.id)]));
  for (const engine of engines) {
    const flame = new T.Vector3(0, -1, 0).applyEuler(new T.Euler(...engine.r)),
      at = new T.Vector3(...engine.p);
    let next: FlightPart | null = null,
      least = Infinity;
    for (const ring of rings) {
      const by = new T.Vector3(...ring.p).sub(at),
        behind = by.dot(flame),
        beside = by.addScaledVector(flame, -behind).length();
      if (behind > 0 && behind < least && beside < IN_LINE * spec(ring).size[0])
        [next, least] = [ring, behind];
    }
    if (!next || next.stage <= engine.stage) continue;
    // What lies beyond the ring: a stage with an engine of its own that burns first.
    const branch = far.get(next.id) ?? new Set<string>(),
      above = branch.has(engine.id),
      lower = engines.filter(e => branch.has(e.id) !== above && e.stage <= engine.stage);
    if (!lower.some(e => new T.Vector3(...e.p).sub(at).dot(flame) > least)) continue;
    const key = next.id + ' ' + engine.stage,
      fire = found.get(key) ?? {engines: [], ring: next.id, stage: next.stage};
    fire.engines.push(engine.id);
    found.set(key, fire);
  }
  return [...found.values()];
}
/**
 * The craft with such engines lit as the ring under them lets go. Where that is the very press that cuts them loose from the
 * stage above, that one goes a press later, and so on up the stack. `wanted`: which of them.
 */
export function lateFires(
  parts: readonly FlightPart[],
  wanted: (f: EarlyFire) => boolean = () => true
): {parts: FlightPart[]; moved: EarlyFire[]} {
  let next = [...parts];
  const moved: EarlyFire[] = [];
  for (let i = 0; i < 10; i++) {
    const fires = earlyFires(next).filter(wanted);
    if (!fires.length) break;
    moved.push(...fires);
    const stage = new Map(fires.flatMap(f => f.engines.map(id => [id, f.stage] as const)));
    next = repairStaging(next.map(p => ({...p, stage: stage.get(p.id) ?? p.stage})));
  }
  return {parts: next, moved};
}
/** What the player has put into a stage by hand in this visit: it is not moved again without being asked. */
const byHand = new Set<string>();
export const stagedByHand = (ids: Iterable<string>): void => {
  for (const id of ids) byHand.add(id);
};
export const letStage = (ids: Iterable<string>): void => {
  for (const id of ids) byHand.delete(id);
};
/** The new names of parts that were put down again. */
export function renamedByHand(names: ReadonlyMap<string, string>): void {
  for (const [old, now] of names) if (byHand.has(old)) byHand.add(now);
}
/**
 * After two halves have come together: engines that were in order before and now light too early wait for the ring under
 * them, unless the player chose their stage. Returns the craft and what was moved.
 */
export function restage(
  joined: readonly FlightPart[],
  before: readonly (readonly FlightPart[])[],
  names: ReadonlyMap<string, string> = new Map()
): {parts: FlightPart[]; moved: EarlyFire[]} {
  const known = new Set(
    before.flatMap(parts => earlyFires(parts).flatMap(f => f.engines.map(id => names.get(id) ?? id)))
  );
  return lateFires(joined, f => ![...f.engines, f.ring].some(id => known.has(id) || byHand.has(id)));
}
/** What the player is told of engines that wait for the ring under them now. */
export const restageWords = (moved: readonly EarlyFire[]): string =>
  moved.length
    ? ' · 上のエンジンの点火を段 ' +
      String(moved[0].stage).padStart(2, '0') +
      '（下を切り離すとき）へ移しました'
    : '';
