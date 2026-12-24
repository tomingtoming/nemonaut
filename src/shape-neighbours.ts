// What stands at the ends of a shaped body, and keeping two skins flush when one of them changes there. Pure.
import {nodeConnection} from './attachment-nodes.js';
import type {FlightPart} from './core.js';
import {sectionAt, withEnd, type StackShape} from './shape-fit.js';
import type {BodyEnd, PartShape, Section} from './shape.js';

export interface Neighbour {
  part: FlightPart;
  /** The neighbour's own end at the joint. */
  end: BodyEnd;
  /** Its section there; null where it declares none. */
  section: Section | null;
}
const nodeOf = (end: BodyEnd) => (end === 'front' ? 0 : 1),
  endOf = (node: number): BodyEnd => (node === 0 ? 'front' : 'rear');
/** The part joined to an end of a body, whichever of the two hangs on the other. */
export function neighbourAt(parts: readonly FlightPart[], p: FlightPart, end: BodyEnd): Neighbour | null {
  const own = nodeConnection(parts, p);
  if (own && own.ownNode === nodeOf(end) && own.parentNode < 2) {
    const part = parts.find(q => q.id === own.parent);
    return part ? {part, end: endOf(own.parentNode), section: sectionAt(part, own.parentNode)} : null;
  }
  for (const q of parts) {
    if (q.parent !== p.id) continue;
    const joint = nodeConnection(parts, q);
    if (joint && joint.parentNode === nodeOf(end) && joint.ownNode < 2)
      return {part: q, end: endOf(joint.ownNode), section: sectionAt(q, joint.ownNode)};
  }
  return null;
}
export const sameSection = (a: Section | null, b: Section | null): boolean =>
  !!a && !!b && Math.abs(a.w - b.w) < 1e-3 && Math.abs(a.h - b.h) < 1e-3 && Math.abs(a.n - b.n) < 0.05;
const stacks = (s: PartShape): s is StackShape => s.kind === 'body' || s.kind === 'shell';
/**
 * The changes that keep the shaped bodies flush with one that takes a new shape: those whose sections met its own
 * before, each with that end at the new section (reshape.ts `also`).
 */
export function followers(
  parts: readonly FlightPart[],
  id: string,
  shape: PartShape
): {id: string; shape: StackShape}[] {
  const was = parts.find(p => p.id === id);
  if (!was?.shape || !stacks(was.shape) || !stacks(shape)) return [];
  const own = was.shape;
  return (['front', 'rear'] as const).flatMap(end => {
    if ((own.kind === 'body' && own.caps?.[end]) || sameSection(own[end], shape[end])) return [];
    const next = neighbourAt(parts, was, end),
      theirs = next?.part.shape;
    return next && theirs && stacks(theirs) && sameSection(next.section, own[end])
      ? [{id: next.part.id, shape: withEnd(theirs, next.end, shape[end])}]
      : [];
  });
}
