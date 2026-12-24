// Changing the marks of a craft (marks.ts): one put on, moved or taken off, with its twin on the other side. Pure
// but for three.js: the workshop's tool (workshop-marks.ts) calls it, the tests too.
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {
  boundMark,
  marksOf,
  markAspect,
  markAxes,
  mirrorMark,
  MOST_MARKS_ON_PART,
  paintWith,
  roundSkin,
  type Mark
} from './marks.js';
import {Vector3} from 'three';
import {partRotation} from './part-frame.js';
import {symmetryCounterparts} from './symmetry-placement.js';

export interface MarkOn {
  id: string;
  mark: Mark;
}
/** How near two marks are to be the same one: what rounding in a save leaves, and a hair. */
const same = (a: Mark, b: Mark): boolean =>
  a.kind === b.kind &&
  a.text === b.text &&
  a.ink === b.ink &&
  a.side === b.side &&
  Math.abs(a.at[0] - b.at[0]) < 0.004 &&
  Math.abs(Math.sin((a.at[1] - b.at[1]) / 2)) < 0.004 &&
  Math.abs(Math.sin((a.turn - b.turn) / 2)) < 0.02 &&
  Math.abs(a.size - b.size) < 0.004;
/**
 * The other marks that belong to one: on every counterpart of its part, or, on a part that stands in the middle, on
 * its other side (of a standing hull the one across it). `aspect`: width over height of its words. A mark on the middle line is its own twin.
 */
export function twinsOf(parts: readonly FlightPart[], {id, mark}: MarkOn, aspect: number): MarkOn[] {
  const part = parts.find(p => p.id === id);
  if (!part) return [];
  const {shape} = spec(part),
    others = symmetryCounterparts(parts, id).filter(c => c.id !== id);
  if (others.length)
    return others.map(({id: other, mapping}) => ({
      id: other,
      mark: mapping.determinant() < 0 ? mirrorMark(mark, shape, 'mirrored part') : mark
    }));
  // The craft's middle plane is x = 0 in both halls.
  if (Math.abs(part.p[0]) > 0.02) return [];
  const round = roundSkin(shape),
    axis = new Vector3(0, 1, 0).applyQuaternion(partRotation(part));
  // A rocket has no left and right: the other side of a standing hull is the one across it.
  if (round && Math.abs(axis.y) > 0.9) {
    const [y, theta] = mark.at;
    return [{id, mark: {...mark, at: [y, theta > 0 ? theta - Math.PI : theta + Math.PI]}}];
  }
  const twin = mirrorMark(mark, shape, 'same part');
  if (shape?.kind === 'cover' && Math.abs(2 * mark.at[1]) < mark.size * markAspect(mark, aspect)) return [];
  if (round) {
    const {w, h} = round.at(mark.at[0]),
      {read, up} = markAxes(mark),
      wide = (Math.abs(read[0]) * markAspect(mark, aspect) + Math.abs(up[0])) * mark.size,
      apart = Math.abs(Math.sin(mark.at[1])) * ((w + h) / 2);
    if (apart < wide) return [];
  }
  return [{id, mark: twin}];
}
/**
 * The parts with `before` gone and `after` in its place (null: none), and the twins of both as well when `twins`.
 * Returns copies and where the mark is now; null when a part has no room for another.
 */
export function changeMark(
  parts: readonly FlightPart[],
  before: MarkOn | null,
  after: MarkOn | null,
  twins: boolean,
  aspect: (m: Mark) => number
): {parts: FlightPart[]; changed: Set<string>; at: {id: string; index: number} | null} | null {
  const lists = new Map<string, Mark[]>(),
    list = (id: string): Mark[] => {
      let known = lists.get(id);
      if (!known) {
        const part = parts.find(p => p.id === id);
        lists.set(id, (known = part ? [...marksOf(part)] : []));
      }
      return known;
    },
    remove = ({id, mark}: MarkOn) => {
      const l = list(id),
        i = l.findIndex(m => same(m, mark));
      if (i >= 0) l.splice(i, 1);
    };
  if (before) {
    remove(before);
    if (twins) for (const t of twinsOf(parts, before, aspect(before.mark))) remove(t);
  }
  let at: {id: string; index: number} | null = null;
  if (after) {
    const mark = boundMark(after.mark);
    if (twins) for (const t of twinsOf(parts, {id: after.id, mark}, aspect(mark))) list(t.id).push(t.mark);
    list(after.id).push(mark);
    at = {id: after.id, index: list(after.id).length - 1};
  }
  for (const l of lists.values()) if (l.length > MOST_MARKS_ON_PART) return null;
  const changed = new Set<string>();
  return {
    parts: parts.map(p => {
      const l = lists.get(p.id);
      if (!l) return p;
      const paint = paintWith(p.paint, l);
      if (paint === p.paint) return p;
      changed.add(p.id);
      const copy = {...p};
      if (paint === undefined) delete copy.paint;
      else copy.paint = paint;
      return copy;
    }),
    changed,
    at
  };
}
