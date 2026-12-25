// Another number for a symmetric set that is already on the craft: from two boosters to four, with everything on them.
// The set is taken off and put down again as the toolbar would have done it with the other number. Pure.
import * as T from 'three';
import {extractBranch} from './assembly-branch.js';
import {descendants, validateCraft, type FlightPart} from './core.js';
import {normalizeSymmetry, symmetryTargets} from './symmetry.js';
import {placeSymmetricBranch} from './symmetric-branch.js';
import {symmetryCopies, type PlacementSource, type SymmetryAxisMode} from './symmetry-placement.js';

/** The choices, as in the toolbar. */
export const SET_MODES = ['1', 'mirror', '2', '3', '4', '6', '8'] as const;
export type SetMode = (typeof SET_MODES)[number];
export interface SymmetrySet {
  /** The part of the set nearest the craft: the separator that carries the booster. */
  rootId: string;
  mode: SetMode;
  axis: SymmetryAxisMode;
}
const SAME_SPOT = 1e-3;
const sizeOf = (parts: readonly FlightPart[], id: string) => symmetryTargets(parts, id).length;
function sourceOf(root: FlightPart): PlacementSource {
  return {
    pos: new T.Vector3(...root.p),
    q: new T.Quaternion().setFromEuler(new T.Euler(...root.r)),
    parent: root.parent,
    attachment: root.attachment ?? {mode: 'surface'}
  };
}
/** The craft without the set. */
function without(parts: readonly FlightPart[], rootId: string): FlightPart[] {
  const gone = new Set(symmetryTargets(parts, rootId).flatMap(p => [...descendants(parts, p.id)]));
  return parts.filter(p => !gone.has(p.id));
}
/** Whether every number gives one part there: it stands on the axis, or in the hangar on the mirror plane. */
const onAxis = (parts: readonly FlightPart[], p: FlightPart, bay: string, axis: SymmetryAxisMode): boolean =>
  symmetryCopies(without(parts, p.id), sourceOf(p), bay === 'sph' ? 'mirror' : '3', bay, p, axis).length < 2;
/** The set a part belongs to; null where it is alone, or where the set was changed by hand and has no such order. */
export function symmetrySet(parts: readonly FlightPart[], id: string, bay: string): SymmetrySet | null {
  const at = (key: string | null) => parts.find(p => p.id === key);
  let root = at(id);
  if (!root?.parent) return null;
  // What hangs on a set in the same number goes with it: the booster with its separator, also where there is one of each.
  const size = sizeOf(parts, id);
  for (let up = at(root.parent); up?.parent && sizeOf(parts, up.id) === size; up = at(up.parent)) {
    if (size === 1 && onAxis(parts, up, bay, 'vessel')) break;
    root = up;
  }
  const spots = symmetryTargets(parts, root.id).map(p => new T.Vector3(...p.p)),
    rest = without(parts, root.id),
    modes: readonly SetMode[] = bay === 'sph' ? SET_MODES : ['1', '2', '3', '4', '6', '8', 'mirror'];
  if (!rest.some(p => p.id === root?.parent)) return null;
  for (const axis of ['vessel', 'parent'] as const)
    for (const mode of modes) {
      const copies = symmetryCopies(rest, sourceOf(root), mode, bay, root, axis);
      if (copies.length !== spots.length) continue;
      if (!spots.every(s => copies.some(c => c.pos.distanceTo(s) < SAME_SPOT))) continue;
      if (onAxis(parts, root, bay, axis)) return null;
      return {rootId: root.id, mode, axis};
    }
  return null;
}
/** The craft with the set of a part in another number. Throws, changing nothing, where the copies find no place. */
export function withSetMode(
  parts: readonly FlightPart[],
  id: string,
  mode: SetMode,
  bay: string
): {parts: FlightPart[]; selected: string; count: number} {
  const set = symmetrySet(parts, id, bay),
    root = parts.find(p => p.id === set?.rootId);
  if (!set || !root) throw Error('この組の数は変えられません');
  const branch = extractBranch([...parts], set.rootId),
    index = branch.parts.findIndex(p => p.id === id),
    rest = normalizeSymmetry(structuredClone(without(parts, set.rootId)));
  for (const p of rest)
    if (p.dockPartner !== undefined && !rest.some(q => q.id === p.dockPartner)) delete p.dockPartner;
  // The marks of the old set go; a set that lies within the branch keeps its own.
  for (const p of branch.parts) {
    const own = p.symmetryGroup && branch.parts.filter(q => q.symmetryGroup === p.symmetryGroup).length > 1;
    if (own) continue;
    delete p.symmetryGroup;
    delete p.symmetryFrame;
  }
  const next = placeSymmetricBranch(rest, branch, sourceOf(root), mode, bay, set.axis),
    kept = new Set(rest.map(p => p.id)),
    old = parts.filter(p => !kept.has(p.id)),
    // What stands where it stood is the same part as before: only the others are new, or gone.
    names = new Map(
      next.parts.flatMap(p => {
        const same = old.find(
          q => q.type === p.type && new T.Vector3(...q.p).distanceTo(new T.Vector3(...p.p)) < SAME_SPOT
        );
        return kept.has(p.id) || !same ? [] : [[p.id, same.id] as const];
      })
    ),
    named = (key: string) => names.get(key) ?? key;
  if (new Set(next.parts.map(p => named(p.id))).size !== next.parts.length)
    throw Error('この組の数は変えられません');
  return {
    parts: validateCraft({
      version: 1,
      parts: next.parts.map(p => ({
        ...p,
        id: named(p.id),
        parent: p.parent === null ? null : named(p.parent),
        ...(p.dockPartner !== undefined && {dockPartner: named(p.dockPartner)})
      }))
    }),
    selected: id === branch.parts[index]?.id && names.size ? id : named(next.rootId),
    count: next.count / branch.parts.length
  };
}
