// The outline of a row of joined bodies, seen square to its length: every section as its two edges, and what a pull at one
// of them does. Works in the craft's axes, over the joints: a section where two bodies meet is one, whichever part it
// belongs to, and what is not pulled stays where it is. Pure.
import * as T from 'three';
import type {FlightPart} from './core.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {limitShape} from './shape-fit.js';
import {jointOf, neighbourAt} from './shape-neighbours.js';
import {bodySkin} from './shape-skin.js';
import {SHAPE_LIMITS, type BodyEnd, type BodyShape, type PartShape} from './shape.js';

const ENDS = ['front', 'rear'] as const;
/** Which section of a body: an end, or one between them by its number. */
export type Which = BodyEnd | number;
export interface Knot {
  id: string;
  which: Which;
  /** The same section as the neighbour has it. */
  twin: {id: string; which: BodyEnd} | null;
  /** Its middle, and how far the edges are from it. */
  at: T.Vector3;
  half: number;
  /** Where it stands along the row (m). */
  along: number;
  /** It meets a part that cannot give way. */
  fixed: boolean;
}
export interface Outline {
  /** Along the row, and across it as the view shows it: to the edge called high. */
  axis: T.Vector3;
  across: T.Vector3;
  bodies: string[];
  knots: Knot[];
}
type Body = FlightPart & {shape: BodyShape};
const isBody = (p: FlightPart | undefined): p is Body => p?.shape?.kind === 'body';
/** The measure of a body's sections that lies along a direction of the craft, and its sign; null where it lies askew. */
function measure(p: FlightPart, across: T.Vector3): {key: 'w' | 'h'; index: 0 | 1; sign: 1 | -1} | null {
  const {x, z} = across.clone().applyQuaternion(partRotation(p).invert());
  if (Math.abs(x) > 0.999) return {key: 'w', index: 0, sign: x > 0 ? 1 : -1};
  if (Math.abs(z) > 0.999) return {key: 'h', index: 1, sign: z > 0 ? 1 : -1};
  return null;
}
/** The row a body stands in: what is joined to it end to end, through rings and pods too. `eye`: to the viewer. */
export function outlineOf(parts: readonly FlightPart[], id: string, eye: T.Vector3): Outline | null {
  const first = parts.find(p => p.id === id);
  if (!isBody(first)) return null;
  const axis = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(first)),
    across = new T.Vector3().crossVectors(axis, eye);
  if (across.lengthSq() < 0.5) return null;
  across.normalize();
  // High is up, or in an upright row to the right.
  if (across.y + 0.5 * across.z + 0.25 * across.x < 0) across.negate();
  const row: FlightPart[] = [first];
  for (const p of row)
    for (const end of ENDS) {
      const next = neighbourAt(parts, p, end)?.part;
      if (next && !row.includes(next)) row.push(next);
    }
  const bodies = row.filter(isBody).filter(p => measure(p, across)),
    knots: Knot[] = [];
  for (const p of bodies) {
    const skin = bodySkin(p.shape),
      own = measure(p, across);
    if (!own) continue;
    for (const [i, {y, section}] of skin.knots.entries()) {
      const which: Which = i === 0 ? 'rear' : i === skin.knots.length - 1 ? 'front' : i - 1,
        next = typeof which === 'string' ? neighbourAt(parts, p, which) : null,
        joined = typeof which === 'string' && !!next && (jointOf(parts, p, which) ?? 'free') !== 'free',
        twin =
          joined && next && bodies.some(q => q.id === next.part.id)
            ? {id: next.part.id, which: next.end}
            : null;
      if (twin && knots.some(k => k.id === twin.id && k.which === twin.which)) continue;
      const at = partPointToVessel(p, [section.x, y, section.z]);
      knots.push({
        id: p.id,
        which,
        twin,
        at,
        half: section[own.key] / 2,
        along: at.dot(axis),
        fixed: joined && !twin
      });
    }
  }
  knots.sort((a, b) => a.along - b.along);
  return {axis, across, bodies: bodies.map(p => p.id), knots};
}
/** An edge of a section as a point of the craft. */
export const edgeOf = ({at, half}: Knot, {across}: Outline, side: 1 | -1): T.Vector3 =>
  at.clone().addScaledVector(across, side * half);

export interface EdgePull {
  knot: Knot;
  side: 1 | -1;
  /** Metres, along `across`. */
  by: number;
  /** The other edge goes the other way. */
  both?: boolean;
  /** Sections within about this distance (m) come along, the nearer the more; 0: none does. */
  soft?: number;
}
/** The shapes a pull gives the bodies: that of the pulled one, the others', and which of its ends holds still. */
export function pullEdge(
  parts: readonly FlightPart[],
  {across, knots}: Outline,
  {knot, side, by, both = false, soft = 0}: EdgePull
): {
  id: string;
  shape: PartShape;
  also: {id: string; shape: PartShape}[];
  hold: BodyEnd;
  carried: readonly [number, number, number];
} | null {
  const [least, most] = SHAPE_LIMITS.section.size,
    change = new Map<string, {size: number; shift: number}>(),
    name = (id: string, which: Which) => id + ' ' + which;
  for (const k of knots) {
    const far = (k.along - knot.along) / Math.max(soft, 1e-9),
      share = k === knot ? 1 : soft && !k.fixed ? Math.exp(-far * far) : 0;
    if (share < 0.02) continue;
    const old = 2 * k.half,
      size = Math.min(most, Math.max(least, old + (both ? 2 : 1) * side * by * share)),
      // The edge that is not pulled stays.
      shift = both ? 0 : (side * (size - old)) / 2,
      made = {size, shift};
    change.set(name(k.id, k.which), made);
    if (k.twin) change.set(name(k.twin.id, k.twin.which), made);
  }
  const shapeOf = (p: Body): BodyShape | null => {
      const own = measure(p, across);
      if (!own) return null;
      const {key, index, sign} = own,
        {shape} = p,
        sections = shape.sections ?? [],
        [front, rear] = ENDS.map(end => change.get(name(p.id, end))),
        between = sections.map((_, i) => change.get(name(p.id, i)));
      if (!front && !rear && !between.some(Boolean)) return null;
      // Measured from the rear section's middle, which may have moved itself.
      const from = sign * (rear?.shift ?? 0),
        moved = (at: readonly [number, number] | undefined, by = 0): readonly [number, number] => {
          const [x, z] = at ?? [0, 0],
            d = sign * by - from;
          return index === 0 ? [x + d, z] : [x, z + d];
        };
      return {
        ...shape,
        ...(front && {front: {...shape.front, [key]: front.size}}),
        ...(rear && {rear: {...shape.rear, [key]: rear.size}}),
        shift: moved(shape.shift, front?.shift),
        ...(sections.length && {
          sections: sections.map((s, i) => ({
            ...s,
            ...(between[i] && {[key]: between[i].size}),
            shift: moved(s.shift, between[i]?.shift)
          }))
        })
      };
    },
    made = parts.filter(isBody).flatMap(p => {
      const shape = shapeOf(p);
      return shape ? [{id: p.id, shape: limitShape(shape)}] : [];
    }),
    main = made.find(m => m.id === knot.id);
  if (!main) return null;
  const drift = (end: BodyEnd) => change.get(name(main.id, end))?.shift ?? 0,
    hold = Math.abs(drift('front')) < Math.abs(drift('rear')) ? 'front' : 'rear',
    {x, y, z} = across.clone().multiplyScalar(drift(hold));
  return {...main, also: made.filter(m => m !== main), hold, carried: [x, y, z]};
}
