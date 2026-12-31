// A part exchanged for another of its kind where it stands, in the middle of a stack too: what hangs on it, the way it
// looks, its stage, its paint and its counterparts stay, and the rest of the craft closes up to the new length. Pure;
// workshop-place.ts offers it to a part that is carried over another, workshop-apart.ts from a list.
import * as T from 'three';
import {partOperations} from './action-groups.js';
import {attachmentMismatch, attachmentSizeLabel} from './attachment-label.js';
import {nodeConnection, nodePose} from './attachment-nodes.js';
import {PARTS, isPartType, nodeAxis, nodePoint, nodes, spec, withShape} from './catalog.js';
import {descendants, validateCraft, type FlightPart} from './core.js';
import {isStackEnd} from './node-pick.js';
import {partRotation, vesselPointToPart} from './part-frame.js';
import {SHAPE_CARDS} from './shape-cards.js';
import {partName} from './shape-names.js';
import {limitShape, sectionAt} from './shape-fit.js';
import {mirrorShape, sameShape, type BodyShape, type PartShape, type Shaped} from './shape.js';
import {isSeat} from './smart-snap.js';
import {definitionMount, definitionSkinRadius} from './surface-mount.js';
import {symmetryCounterparts, type PlacedPart} from './symmetry-placement.js';
import {normalizeSymmetry, transformSymmetryFrames} from './symmetry.js';

/** What a part is for, as far as another could take its place; null: nothing could. */
export function kindOf(p: Shaped): string | null {
  const d = spec(p),
    ends = nodes(p).some((_, i) => isStackEnd(p, i));
  if (p.shape && p.shape.kind !== 'body') return null;
  if (p.shape?.kind === 'body') return stretch(p.shape) ? 'body' : null;
  if (d.decoupler)
    return d.thrust || d.volume ? null : isSeat(p) ? 'side-separator' : ends ? 'separator' : null;
  if (d.thrust)
    return d.solidMotor ? 'solid' : d.motor ? 'motor' : d.thrustMedium === 'independent' ? 'rocket' : 'jet';
  if (d.heatShield) return 'shield';
  if (d.docking) return 'port';
  if (d.parachute) return 'chute';
  if (d.control) return d.stackDiameters || ends ? 'command' : null;
  if (d.fuel) return ends && d.stackDiameters ? 'body' : null;
  if (d.leg) return 'gear';
  if (d.wheel) return 'wheel';
  if (d.solarPanels) return 'solar';
  return null;
}
/** A plain stretch of a hull, open at both ends: what it holds can change and the rest stay. */
const stretch = (s: BodyShape): boolean =>
  !s.caps && !s.intake && ['tank', 'empty', 'cabin', 'bay'].includes(s.use);
/**
 * The shape a shaped part takes in the place of another: the outline of what stood there, with its own content. A hull
 * is fitted to its neighbours; what changes is what it holds.
 */
function inPlaceOf(old: FlightPart, held: Shaped): PartShape | undefined {
  if (held.shape?.kind !== 'body') return held.shape;
  const {use, fill, bay, light, structure} = held.shape,
    content = {
      use,
      ...(fill !== undefined && {fill}),
      ...(bay && {bay}),
      ...(light && {light}),
      ...(structure && {structure})
    };
  if (old.shape?.kind === 'body') {
    const outline: BodyShape = {...old.shape};
    for (const key of ['fill', 'bay', 'light', 'structure'] as const) delete outline[key];
    return limitShape({...outline, ...content});
  }
  const [front, rear] = [sectionAt(old, 0), sectionAt(old, 1)];
  return limitShape({
    ...held.shape,
    length: spec(old).size[1],
    front: front ?? held.shape.front,
    rear: rear ?? held.shape.rear
  });
}
/** Whether the carried part can take the place of one that stands there, and would change something. */
export function canExchange(old: FlightPart, held: Shaped): boolean {
  const kind = kindOf(old);
  if (!kind || kind !== kindOf(held)) return false;
  if (kind === 'body') {
    if (!held.shape) return false;
    return !old.shape || !sameShape(inPlaceOf(old, held), old.shape);
  }
  return old.type !== held.type;
}
/** The node of the new part that stands for one of the old: the same end, or the one that looks the same way. */
function nodeFor(old: Shaped, index: number, now: Shaped): number {
  const n = nodes(old)[index],
    way = new T.Vector3(...nodeAxis(n)),
    end = isStackEnd(old, index);
  let best = -1,
    most = 0.95;
  for (const [i, m] of nodes(now).entries()) {
    if (isStackEnd(now, i) !== end) continue;
    const as = way.dot(new T.Vector3(...nodeAxis(m))) + (i === index ? 1e-3 : 0);
    if (as > most) [best, most] = [i, as];
  }
  return best;
}
/** What of a part's settings its successor has too. */
function settingsFor({id, p, r, parent, stage, ...old}: FlightPart, now: Shaped): Partial<FlightPart> {
  const d = spec(now),
    keep: Partial<FlightPart> = {...old},
    without = (gone: boolean, ...keys: (keyof FlightPart)[]) => {
      if (gone) for (const key of keys) delete keep[key];
    };
  without(!(d.fuel || d.monoprop), 'fuelLoad', 'fuelEnabled');
  without(!d.docking && !d.decoupler, 'fuelCrossfeed');
  without(!d.docking, 'dockPartner');
  without(!d.thrust, 'thrustLimit');
  without(!d.controlAxis, 'controlLimit');
  without(!d.commandFrame, 'referenceDirection');
  without(!d.cargoBay, 'cargoOpen');
  without(!d.solarPanels, 'solarOpen');
  without(!d.steer, 'steeringReverse');
  if (keep.actionGroups) {
    const allowed = new Set(partOperations(now).map(o => o.id)),
      left = Object.entries(keep.actionGroups).filter(([operation]) => allowed.has(operation));
    if (left.length) keep.actionGroups = Object.fromEntries(left);
    else delete keep.actionGroups;
  }
  return keep;
}
export interface Exchanged {
  parts: FlightPart[];
  /** The parts that were exchanged: the one that was meant, and its counterparts. */
  ids: string[];
  /** Where a neighbour is of another size: 「Ø1.25 m ↔ Ø2.5 m · 異径」, else ''. */
  size: string;
}
/** The craft with a part and its counterparts exchanged; they keep their names, so all that points to them holds. */
export function exchange(
  parts: readonly FlightPart[],
  id: string,
  held: PlacedPart,
  {linked = true}: {linked?: boolean} = {}
): Exchanged {
  const all = validateCraft({version: 1, parts: [...parts]}),
    first = all.find(p => p.id === id);
  if (!first) throw Error('部品が見つかりません');
  if (!canExchange(first, held)) throw Error('この部品とは入れ替えられません');
  const shape = inPlaceOf(first, held),
    members = linked ? symmetryCounterparts(all, id) : [{id, mapping: new T.Matrix4()}];
  for (const member of members) {
    const at = all.findIndex(p => p.id === member.id),
      old = structuredClone(all[at]),
      worn = shape && member.mapping.determinant() < 0 ? mirrorShape(shape) : shape,
      now = {type: held.type, shape: worn};
    all[at] = withShape({
      ...settingsFor(old, now),
      id: old.id,
      type: held.type,
      p: old.p,
      r: old.r,
      parent: old.parent,
      stage: old.stage,
      shape: worn
    });
    stand(all, old, at);
  }
  for (const p of all)
    if (p.dockPartner && all.find(q => q.id === p.dockPartner)?.dockPartner !== p.id) delete p.dockPartner;
  // One alone is no counterpart of the others any more.
  if (!linked) {
    const alone = all.find(p => p.id === id);
    if (alone) {
      delete alone.symmetryGroup;
      delete alone.symmetryFrame;
    }
  }
  const next = validateCraft({version: 1, parts: linked ? all : normalizeSymmetry(all)});
  return {parts: next, ids: members.map(m => m.id), size: sizeOf(next, id)};
}
/** Moves a part by so much, with everything on it. */
function carry(parts: FlightPart[], id: string, by: T.Vector3) {
  if (by.lengthSq() < 1e-18) return;
  const ids = descendants(parts, id),
    motion = new T.Matrix4().makeTranslation(by);
  for (const p of parts) {
    if (!ids.has(p.id)) continue;
    p.p = new T.Vector3(...p.p).add(by).toArray();
    transformSymmetryFrames([p], motion);
  }
}
/** Stands the new part where the old one stood, and what hung on the old one on the new one. */
function stand(all: FlightPart[], old: FlightPart, at: number) {
  const now = all[at],
    q = partRotation(old),
    parent = all.find(p => p.id === old.parent),
    joint = parent ? nodeConnection([parent, old], old) : null;
  let by = new T.Vector3();
  if (joint) {
    const own = nodeFor(old, joint.ownNode, now);
    if (own < 0) throw Error('この部品は、ここのつなぎ目に合いません');
    by = nodePose(old, joint.ownNode).position.sub(nodePose(now, own).position);
    now.attachment = {mode: 'node', parentNode: joint.parentNode, ownNode: own};
  } else if (parent) {
    // By the foot it stands on: its mount on a skin, its upper end under a plate.
    const [a, b] = [old, now].map(p => {
      const m = definitionMount(spec(p));
      return under(old, parent) && nodes(p)[0] ? new T.Vector3(...nodePoint(nodes(p)[0])) : m.point;
    });
    by = a.clone().sub(b).applyQuaternion(q);
  }
  now.p = new T.Vector3(...now.p).add(by).toArray();
  transformSymmetryFrames([now], new T.Matrix4().makeTranslation(by));
  for (const child of all.filter(p => p.parent === old.id)) {
    const c = nodeConnection([old, child], child);
    if (c) {
      const node = nodeFor(old, c.parentNode, now);
      if (node >= 0) {
        carry(all, child.id, nodePose(now, node).position.sub(nodePose(old, c.parentNode).position));
        child.attachment = {mode: 'node', parentNode: node, ownNode: c.ownNode};
        continue;
      }
      child.attachment = {mode: 'surface'};
    }
    // On the skin: as far along as it stood, in shares of the length, and out or in with the wall.
    const local = vesselPointToPart(old, new T.Vector3(...child.p)),
      [long, longNow] = [old, now].map(p => spec(p).size[1]),
      out = new T.Vector3(local.x, 0, local.z),
      y = (local.y / long) * longNow,
      wall = (p: FlightPart, height: number) =>
        definitionSkinRadius(spec(p), height) ?? Math.min(spec(p).size[0], spec(p).size[2]) / 2,
      onEnd = Math.abs(local.y) > long / 2 - 1e-3,
      to = out.lengthSq() < 1e-8 ? out.clone() : out.clone().normalize();
    if (onEnd) to.multiplyScalar(out.length()).setY(local.y + (Math.sign(local.y) * (longNow - long)) / 2);
    else to.multiplyScalar(out.length() + wall(now, y) - wall(old, local.y)).setY(y);
    const place = to.applyQuaternion(q).add(new T.Vector3(...now.p));
    carry(all, child.id, place.sub(new T.Vector3(...child.p)));
  }
}
/** Whether a part stands under the end of its parent, beside the middle: one engine of a ring of them. */
function under(p: FlightPart, parent: FlightPart): boolean {
  if (!nodes(p).some((_, i) => isStackEnd(p, i))) return false;
  const {y} = vesselPointToPart(parent, nodePose(p, 0).position),
    half = spec(parent).size[1] / 2;
  return Math.abs(Math.abs(y) - half) < 0.05;
}
/** The first joint of a part where the sizes differ, in words. */
function sizeOf(parts: readonly FlightPart[], id: string): string {
  for (const child of parts) {
    if (child.id !== id && child.parent !== id) continue;
    const c = nodeConnection(parts, child),
      parent = c && parts.find(p => p.id === c.parent);
    if (c && parent && attachmentMismatch(parent, c.parentNode, child, c.ownNode))
      return attachmentSizeLabel(parent, c.parentNode, child, c.ownNode);
  }
  return '';
}
/** What was done, for the message. */
export const exchangeWords = (old: PlacedPart, held: PlacedPart, count: number, size: string): string =>
  `「${partName(old)}」を「${partName(held)}」に入れ替えました` +
  (count > 1 ? ' ×' + count : '') +
  (size ? ` · ⚠ 太さが違います（${size}）` : '');
export interface Choice extends PlacedPart {
  /** The catalogue card, where it is one of a shape. */
  card?: string;
  /** It joins its neighbours as it is. */
  fits: boolean;
}
/** What could stand in the place of a part, that which fits its neighbours first. */
export function choicesFor(parts: readonly FlightPart[], id: string): Choice[] {
  const old = parts.find(p => p.id === id),
    kind = old && kindOf(old);
  if (!old || !kind) return [];
  const cards = kind === 'body' ? SHAPE_CARDS.filter(c => c.shape.kind === 'body') : [],
    all: Omit<Choice, 'fits'>[] = [
      ...cards.map(c => ({type: c.type, shape: c.shape, card: c.id})),
      ...(kind === 'body' ? [] : Object.keys(PARTS)).flatMap(type =>
        isPartType(type) && !PARTS[type].hidden ? [{type, shape: undefined}] : []
      )
    ],
    [wide] = spec(old).size;
  return all
    .flatMap((c): (Choice & {off: number})[] => {
      if (!canExchange(old, c)) return [];
      try {
        return [{...c, fits: !exchange(parts, id, c).size, off: Math.abs(spec(c).size[0] - wide)}];
      } catch {
        return [];
      }
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits) || a.off - b.off)
    .map(({off: _, ...c}) => c);
}
