// What stands at the ends of a shaped body, and keeping two skins flush when one of them changes there. Pure.
import {nodeConnection} from './attachment-nodes.js';
import type {FlightPart} from './core.js';
import {sectionAt, withEnd, type StackShape} from './shape-fit.js';
import type {BodyEnd, BodyShape, PartShape, Section} from './shape.js';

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
/**
 * How the end of a body goes with the part at it: by size and slope, by size alone, or by neither. Null where nothing
 * with a size stands there.
 */
export type Joint = 'flow' | 'size' | 'free';
const says = (p: FlightPart | undefined, end: BodyEnd): Joint | null => {
  if (p?.shape?.kind !== 'body') return null;
  return p.shape.joint?.[end] ?? (p.shape.crease?.[end] ? 'size' : null);
};
export function jointOf(parts: readonly FlightPart[], p: FlightPart, end: BodyEnd): Joint | null {
  const next = neighbourAt(parts, p, end),
    own = p.shape;
  if (!next?.section || own?.kind !== 'body' || own.caps?.[end]) return null;
  const said = [says(p, end), says(next.part, next.end)];
  if (said.includes('free') || !sameSection(next.section, own[end])) return 'free';
  if (said.includes('size')) return 'size';
  // Two shaped bodies share their slope unless told otherwise; a part that cannot give way has to be followed.
  return next.part.shape?.kind === 'body' || said[0] === 'flow' ? 'flow' : 'size';
}
const told = (s: BodyShape, end: BodyEnd, to: Joint | null): BodyShape => {
  const {joint = {}, crease = {}, ...rest} = s,
    {[end]: _j, ...joints} = joint,
    {[end]: _c, ...creases} = crease,
    j = {...joints, ...((to === 'flow' || to === 'free') && {[end]: to})},
    c = {...creases, ...(to === 'size' && {[end]: true as const})};
  return {...rest, ...(Object.keys(j).length && {joint: j}), ...(Object.keys(c).length && {crease: c})};
};
/** The shapes that make a joint so: this body's own, with the neighbour's size where the two go together, and the other's. */
export function withJoint(
  parts: readonly FlightPart[],
  p: FlightPart,
  end: BodyEnd,
  to: Joint
): {shape: StackShape; also: {id: string; shape: StackShape}[]} | null {
  const next = neighbourAt(parts, p, end);
  if (!next?.section || p.shape?.kind !== 'body') return null;
  const own = told(p.shape, end, to);
  return {
    shape: to === 'free' ? own : withEnd(own, end, next.section),
    also:
      next.part.shape?.kind === 'body'
        ? [{id: next.part.id, shape: told(next.part.shape, next.end, null)}]
        : []
  };
}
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
    return next &&
      says(was, end) !== 'free' &&
      says(next.part, next.end) !== 'free' &&
      theirs &&
      stacks(theirs) &&
      sameSection(next.section, own[end])
      ? [{id: next.part.id, shape: withEnd(theirs, next.end, shape[end])}]
      : [];
  });
}
