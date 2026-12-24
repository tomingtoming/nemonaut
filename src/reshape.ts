// Changing the shape of a placed part, so that the craft stays put together. Pure: takes the design's parts and
// returns new, validated ones; nothing here knows of the workshop.
//  - The joint to the parent holds still: the end or the root that stands on the parent does not move. A part
//    without a parent holds the point the caller names (its middle by default).
//  - Every child comes along with its branch. On an attachment node it goes where the node goes. On the skin of a
//    body it keeps its height as a fraction of the length, its direction round the section and its distance
//    from the skin, and leans with the skin if it stood square to it; on an end face it goes with that end. On a wing
//    it keeps its place in the span and in the chord.
//  - Control surfaces are made from the wing's cuts: one child per cut, added, changed or taken away with it.
//  - Symmetric counterparts get the same shape, mirrored where they are mirror images, as moving a part does.
//  - Smooth joints between shaped bodies of equal sections share one slope (blendJoints), computed afresh.
import * as T from 'three';
import {randomId} from './random-id.js';
import {nodeConnection, releaseDisplacedAttachments} from './attachment-nodes.js';
import {nodes, nodePoint, spec, type AttachmentNode} from './catalog.js';
import {validateCraft, descendants, type FlightPart} from './core.js';
import {partPointToVessel, partRotation, vesselPointToPart} from './part-frame.js';
import {
  assertShape,
  cutShape,
  mirrorShape,
  normalizeShape,
  sameShape,
  type BodyEnd,
  type BodyShape,
  type CutShape,
  type PartShape,
  type Section,
  type ShellShape,
  type Slope,
  type WingShape
} from './shape.js';
import {bodySkin, cutOffset, fromEdges, shellSkin, toEdges, wingSkin, type BodySkin} from './shape-skin.js';
import {WALLS, sectionAt} from './shape-fit.js';
import {definitionMount} from './surface-mount.js';
import {
  hasSymmetryGeometry,
  normalizeSymmetry,
  symmetryTargets,
  transformSymmetryFrames
} from './symmetry.js';

export interface ReshapeOptions {
  /** Change the symmetric counterparts too (as every linked edit in the workshop). */
  linked?: boolean;
  /**
   * What holds still in the hall. 'parent' (the default): the joint to the parent, or the middle of a part that has
   * none. Another point of the part, for a handle dragged at its far side: its middle, or an end (front +Y, rear
   * -Y; of a wing, root and tip). The joints hold either way: then the rest of the craft makes way.
   */
  hold?: 'parent' | 'middle' | 'front' | 'rear';
  /** How far the held point goes itself (m, in the craft's axes), where it does not hold quite still. */
  carried?: readonly [number, number, number];
  makeId?: () => string;
  /** Bodies that change in the same stroke: the neighbours that stay flush at a joint. */
  also?: readonly {id: string; shape: PartShape}[];
  /**
   * The parts are the editor's own, checked before, and what comes out is checked when the edit is kept: a step of a
   * drag, dozens of times a second, does neither.
   */
  live?: boolean;
}
const stackSkin = (shape: BodyShape | ShellShape): BodySkin =>
  shape.kind === 'shell' ? shellSkin(shape) : bodySkin(shape);
/** Sections closer than this (m) are the same: their skins run on into each other. */
const FLUSH = 1e-3;
const UP = new T.Vector3(0, 1, 0);

/**
 * The parts with one part's shape changed. Throws, in the player's language, where the shape is outside its limits.
 * A cut taken out of a wing takes its control surface away, with whatever is mounted on it.
 */
export function reshape(
  parts: readonly FlightPart[],
  id: string,
  shape: PartShape,
  {
    linked = true,
    hold = 'parent',
    carried = [0, 0, 0],
    makeId = () => randomId(),
    live = false,
    also = []
  }: ReshapeOptions = {}
): FlightPart[] {
  const copy = live ? parts.map(p => ({...p})) : validateCraft({version: 1, parts: [...parts]}),
    selected = copy.find(p => p.id === id);
  if (!selected) throw Error('部品が見つかりません');
  assertShape(shape);
  if (!selected.shape) throw Error('この部品は形を変えられません。');
  if (selected.shape.kind !== shape.kind) throw Error('部品の種類と形が合いません。');
  if (shape.kind === 'cut') return reshapeCut(copy, selected, shape, {linked, hold, makeId, live});
  const frame = (p: FlightPart) => new T.Matrix4().fromArray(p.symmetryFrame ?? new T.Matrix4().toArray()),
    withCounterparts = (p: FlightPart) => {
      const targets = linked && hasSymmetryGeometry(copy, p.id) ? symmetryTargets(copy, p.id) : [p],
        seen = new Set<string>();
      for (const q of targets)
        for (const key of descendants(copy, q.id)) {
          if (seen.has(key))
            throw Error('対称の部品どうしが重なってつながっています。連動を外して1つずつ動かしてください');
          seen.add(key);
        }
      return targets;
    };
  const editor = new Editor(copy, makeId),
    held = () =>
      partPointToVessel(
        selected,
        hold === 'middle' ? [0, 0, 0] : nodePoint(nodes(selected)[hold === 'rear' ? 1 : 0])
      ),
    before = held();
  for (const edit of [{id, shape}, ...also]) {
    const first = copy.find(p => p.id === edit.id);
    if (!first?.shape || first.shape.kind !== edit.shape.kind) throw Error('部品の種類と形が合いません。');
    assertShape(edit.shape);
    const targets = withCounterparts(first),
      inverse = frame(first).invert();
    for (const p of targets) {
      const mirrored = p !== first && frame(p).multiply(inverse).determinant() < 0;
      editor.change(p, normalizeShape(mirrored ? mirrorShape(edit.shape) : edit.shape));
    }
    editor.pairSurfaces(targets);
  }
  editor.blend();
  if (hold !== 'parent') {
    const motion = new T.Matrix4().makeTranslation(before.sub(held()).add(new T.Vector3(...carried)));
    for (const p of editor.parts) {
      p.p = new T.Vector3(...p.p).applyMatrix4(motion).toArray();
      transformSymmetryFrames([p], motion);
    }
  }
  const done = releaseDisplacedAttachments(editor.parts);
  return live ? done : validateCraft({version: 1, parts: done});
}
/** A control surface is edited in its wing: the wing's cut of that name takes its place, its chord and its role. */
function reshapeCut(
  parts: FlightPart[],
  surface: FlightPart,
  shape: CutShape,
  options: ReshapeOptions
): FlightPart[] {
  const wing = parts.find(p => p.id === surface.parent);
  if (wing?.shape?.kind !== 'wing') throw Error('動翼の主翼が見つかりません。');
  const {key, role, from, to, chord} = shape,
    own = surface.shape?.kind === 'cut' ? surface.shape.key : key;
  return reshape(
    parts,
    wing.id,
    {...wing.shape, cuts: wing.shape.cuts.map(c => (c.key === own ? {key, role, from, to, chord} : c))},
    options
  );
}
/**
 * Every wing's missing control surfaces made and every smooth joint's slope found, for parts just placed or put
 * together by hand. Changes nothing else.
 */
export function completeShapes(
  parts: readonly FlightPart[],
  makeId: () => string = () => randomId()
): FlightPart[] {
  const editor = new Editor(validateCraft({version: 1, parts: [...parts]}), makeId),
    groups = new Map<string, FlightPart[]>();
  for (const p of [...editor.parts])
    if (p.shape?.kind === 'wing') {
      editor.surfaces(p, p.shape);
      const group = p.symmetryGroup ?? p.id;
      groups.set(group, [...(groups.get(group) ?? []), p]);
    }
  for (const wings of groups.values()) editor.pairSurfaces(wings);
  editor.blend();
  return validateCraft({version: 1, parts: editor.parts});
}
/** The parts with the slopes of their smooth joints found again, after joints were made or parted. */
export function blendJoints(parts: readonly FlightPart[]): FlightPart[] {
  const editor = new Editor(validateCraft({version: 1, parts: [...parts]}), () => randomId());
  editor.blend();
  return validateCraft({version: 1, parts: editor.parts});
}
/**
 * The shape turned so that a wing's upper side looks along `up` in a pose: for the first wing of a pair, before it
 * is placed (its mirror image then follows by itself).
 */
export function uprightShape(shape: PartShape, rotation: T.Quaternion, up: T.Vector3): PartShape {
  const looks = new T.Vector3(0, 0, 1).applyQuaternion(rotation).dot(up);
  if (Math.abs(looks) < 0.05) return shape;
  const hand = looks > 0 ? 1 : -1;
  if (shape.kind === 'wing') return normalizeShape({...shape, hand});
  if (shape.kind === 'cut') return normalizeShape({...shape, panel: {...shape.panel, hand}});
  return shape;
}

class Editor {
  constructor(
    public parts: FlightPart[],
    private readonly makeId: () => string
  ) {}
  /** Gives `p` its new shape, keeps its joint to the parent where it is and re-seats its children. */
  change(p: FlightPart, shape: PartShape) {
    const joint = this.seat(p),
      before = partPointToVessel(p, joint(p)),
      children = this.children(p).map(child => ({child, place: this.place(p, child)}));
    p.shape = shape;
    // The part itself moves so that its joint stays; its children are placed from its new surface.
    const shift = before.sub(partPointToVessel(p, joint(p)));
    p.p = [p.p[0] + shift.x, p.p[1] + shift.y, p.p[2] + shift.z];
    if (p.symmetryFrame) transformSymmetryFrames([p], new T.Matrix4().makeTranslation(shift));
    if (shape.kind === 'wing') this.surfaces(p, shape);
    for (const {child, place} of children) if (place && this.parts.includes(child)) place(child);
  }
  private children(p: FlightPart): FlightPart[] {
    return this.parts.filter(q => q.parent === p.id);
  }
  /** Which point of `p` its joint to the parent is, as a function that finds it again on its new shape. */
  private seat(p: FlightPart): (p: FlightPart) => readonly number[] {
    const parent = p.parent && this.parts.find(q => q.id === p.parent);
    if (!parent) return () => [0, 0, 0];
    const node = p.attachment?.mode === 'node' ? p.attachment.ownNode : undefined;
    if (node !== undefined) return q => nodePoint(nodes(q)[node]);
    const end = this.standsOn(p, parent);
    return q => (end === null ? definitionMount(spec(q)).point.toArray() : nodePoint(nodes(q)[end]));
  }
  /**
   * The end (node 0 or 1) a stack body put on a surface stands on, which touches the parent while the other end is
   * clear of it; null where it lies alongside, and for a part that has a mount of its own.
   */
  private standsOn(p: FlightPart, parent: FlightPart): 0 | 1 | null {
    const d = spec(p);
    if (d.surfaceMount || !(d.stackDiameters || d.shape?.kind === 'body')) return null;
    // Against an end face, or the plate inside a skirt, wherever on it.
    if (parent.shape)
      for (const i of [0, 1] as const) {
        const own = this.nodeAt(p, i);
        for (const j of [0, 1]) {
          if (!nodes(parent)[j]) continue;
          const face = this.nodeAt(parent, j);
          if (
            own.normal.dot(face.normal) < -0.999 &&
            Math.abs(own.point.sub(face.point).dot(face.normal)) < 0.02
          )
            return i;
        }
      }
    const [front, rear] = [0, 1].map(i => this.outside(parent, partPointToVessel(p, nodePoint(nodes(p)[i])))),
      clear = d.size[1] / 2;
    if (front < 0.03 && rear > clear) return 0;
    return rear < 0.03 && front > clear ? 1 : null;
  }
  /** Distance (m) of a point from a part's box. */
  private outside(p: FlightPart, point: T.Vector3): number {
    const local = vesselPointToPart(p, point),
      [x, y, z] = spec(p).size;
    return Math.hypot(
      Math.max(0, Math.abs(local.x) - x / 2),
      Math.max(0, Math.abs(local.y) - y / 2),
      Math.max(0, Math.abs(local.z) - z / 2)
    );
  }
  /** Moves a child and all that hangs on it by a rigid motion of the craft's axes. */
  private move(child: FlightPart, motion: T.Matrix4) {
    const ids = descendants(this.parts, child.id),
      turn = new T.Quaternion(),
      position = new T.Vector3(),
      scale = new T.Vector3();
    motion.decompose(position, turn, scale);
    const still = Math.abs(turn.w) > 1 - 1e-15;
    for (const q of this.parts) {
      if (!ids.has(q.id)) continue;
      q.p = new T.Vector3(...q.p).applyMatrix4(motion).toArray();
      if (!still) {
        const e = new T.Euler().setFromQuaternion(turn.clone().multiply(partRotation(q)));
        q.r = [e.x, e.y, e.z];
      }
      transformSymmetryFrames([q], motion);
    }
  }
  /**
   * How a child stands on `p` now, as a function that puts it back in the same way once `p` has changed; null for a
   * control surface, which surfaces() places.
   */
  private place(p: FlightPart, child: FlightPart): ((child: FlightPart) => void) | null {
    const shape = p.shape;
    if (!shape || (shape.kind === 'wing' && child.shape?.kind === 'cut')) return null;
    const joint = nodeConnection(this.parts, child);
    if (joint) {
      const old = this.nodeAt(p, joint.parentNode);
      return q => {
        const now = this.nodeAt(p, joint.parentNode),
          turn = new T.Quaternion().setFromUnitVectors(old.normal, now.normal);
        this.move(q, about(old.point, now.point, turn));
      };
    }
    const mount = definitionMount(spec(child)),
      end = this.standsOn(child, p),
      node = end === null ? null : nodes(child)[end],
      // The point on the skin: what counts is where the child touches, not where its middle is.
      touch = partPointToVessel(child, node ? nodePoint(node) : mount.point.toArray()),
      into = (node ? new T.Vector3(node[3], node[4], node[5]) : mount.normal.clone()).applyQuaternion(
        partRotation(child)
      ),
      local = vesselPointToPart(p, touch),
      inward = into.clone().applyQuaternion(partRotation(p).invert());
    if (shape.kind === 'body' || shape.kind === 'shell')
      return this.onStack(p, child, shape, touch, local, inward);
    if (shape.kind === 'wing') return this.onWing(p, shape, touch, local);
    // What stands on a cover (lane E) stays where it is.
    if (shape.kind === 'cover') return () => {};
    // On a control surface: with its hinge.
    const old = nodePoint(nodes(p)[0]);
    return q => {
      const now = nodePoint(nodes(p)[0]),
        shift = new T.Vector3(...now).sub(new T.Vector3(...old)).applyQuaternion(partRotation(p));
      this.move(q, about(touch, touch.clone().add(shift), new T.Quaternion()));
    };
  }
  private nodeAt(p: FlightPart, index: number): {point: T.Vector3; normal: T.Vector3} {
    const n: AttachmentNode = nodes(p)[index];
    return {
      point: partPointToVessel(p, nodePoint(n)),
      normal: new T.Vector3(n[3], n[4], n[5]).applyQuaternion(partRotation(p))
    };
  }
  private onStack(
    p: FlightPart,
    child: FlightPart,
    shape: BodyShape | ShellShape,
    touch: T.Vector3,
    local: T.Vector3,
    inward: T.Vector3
  ) {
    const skin = stackSkin(shape),
      faces = nodes(p),
      // On an end face, or on the plate inside a shell, that looks at the child.
      end: BodyEnd | null =
        Math.abs(inward.y) > 0.9
          ? ((['front', 'rear'] as const).find(
              (_, i) => faces[i] && Math.abs(local.y - faces[i][1]) < 0.1 && faces[i][4] * inward.y < 0
            ) ?? null)
          : null;
    if (end && !skin.capped(end)) {
      // Standing on an end face (an engine of a cluster): with the middle of that face.
      const index = end === 'front' ? 0 : 1,
        old = this.nodeAt(p, index).point;
      return (q: FlightPart) => {
        const shift = this.nodeAt(p, index).point.sub(old);
        this.move(q, about(touch, touch.clone().add(shift), new T.Quaternion()));
      };
    }
    const place = skin.locate(local),
      y = local.y,
      normal = skin.normal(y, skin.theta(local)),
      lying = Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)).y) < 0.5,
      // Square to the skin, it leans as the skin does, a rocket's fin too. An aircraft's wing does not: its chord
      // stays along the flight.
      square = normal.dot(inward) < -1 + 1e-6 && !(lying && spec(child).wing);
    return (q: FlightPart) => {
      if (p.shape?.kind !== 'body' && p.shape?.kind !== 'shell') return;
      const now = stackSkin(p.shape),
        at = now.place(place),
        rotation = partRotation(p),
        turn = square
          ? new T.Quaternion()
              .setFromUnitVectors(normal, now.normal(at.y, at.theta))
              .premultiply(rotation)
              .multiply(rotation.clone().invert())
          : new T.Quaternion();
      this.move(q, about(touch, partPointToVessel(p, at.point.toArray()), turn));
    };
  }
  private onWing(p: FlightPart, shape: WingShape, touch: T.Vector3, local: T.Vector3) {
    const skin = wingSkin(shape),
      {s, x, z} = skin.locate(local),
      side = z * shape.hand > 0 ? 1 : -1,
      over = local.z - skin.point(s, Math.min(1, Math.max(0, x)), side).z;
    return (q: FlightPart) => {
      if (p.shape?.kind !== 'wing') return;
      const now = wingSkin(p.shape),
        // Turned over with its wing (a change of hand), it stays on the side it was on.
        turned = p.shape.hand === shape.hand ? 1 : -1,
        at = now.point(s, x);
      at.z = now.point(s, Math.min(1, Math.max(0, x)), side).z + over * turned;
      this.move(q, about(touch, partPointToVessel(p, at.toArray()), new T.Quaternion()));
    };
  }
  /** One control surface per cut of `wing`, in its place: made, changed or removed. */
  surfaces(p: FlightPart, wing: WingShape) {
    const own = new Map<string, FlightPart>();
    for (const child of this.children(p)) if (child.shape?.kind === 'cut') own.set(child.shape.key, child);
    for (const [key, child] of own) {
      if (wing.cuts.some(c => c.key === key)) continue;
      const branch = descendants(this.parts, child.id);
      this.parts = this.parts.filter(q => !branch.has(q.id));
    }
    for (const cut of wing.cuts) {
      const shape = cutShape(wing, cut),
        at = partPointToVessel(p, cutOffset(wing, shape).toArray()).toArray(),
        known = own.get(cut.key);
      if (!known) {
        const made: FlightPart = {
          id: this.makeId(),
          type: 'shapedSurface',
          p: at,
          r: [p.r[0], p.r[1], p.r[2]],
          parent: p.id,
          stage: p.stage,
          attachment: {mode: 'surface'},
          shape,
          ...(p.paint !== undefined && {paint: p.paint})
        };
        this.parts.push(made);
        continue;
      }
      // What hangs on the surface goes with it, then the surface takes its new shape.
      if (!sameShape(known.shape, shape)) {
        const places = this.children(known).map(child => ({child, place: this.place(known, child)}));
        this.move(
          known,
          new T.Matrix4().makeTranslation(new T.Vector3(...at).sub(new T.Vector3(...known.p)))
        );
        known.shape = shape;
        for (const {child, place} of places) place?.(child);
      } else
        this.move(
          known,
          new T.Matrix4().makeTranslation(new T.Vector3(...at).sub(new T.Vector3(...known.p)))
        );
      known.p = at;
      known.r = [...p.r];
    }
  }
  /** Puts the equal control surfaces of symmetric wings into symmetry groups of their own, as the wings are. */
  pairSurfaces(wings: readonly FlightPart[]) {
    if (wings.length < 2 || wings.some(w => !w.symmetryFrame)) return;
    const byKey = new Map<string, {surface: FlightPart; wing: FlightPart}[]>();
    for (const wing of wings)
      for (const child of this.children(wing))
        if (child.shape?.kind === 'cut')
          byKey.set(child.shape.key, [...(byKey.get(child.shape.key) ?? []), {surface: child, wing}]);
    for (const members of byKey.values()) {
      const known = members[0].surface.symmetryGroup;
      if (known && members.every(m => m.surface.symmetryGroup === known && m.surface.symmetryFrame)) continue;
      const group = this.makeId();
      for (const {surface, wing} of members) {
        surface.symmetryGroup = group;
        surface.symmetryFrame = [...(wing.symmetryFrame ?? [])];
      }
    }
    normalizeSymmetry(this.parts);
  }
  /** Finds every smooth joint's slope again; what stands on a skin that changes with it stays on the skin. */
  blend() {
    const slopes = new Map<FlightPart, {front?: Slope; rear?: Slope}>();
    for (const child of this.parts) {
      const joint = nodeConnection(this.parts, child),
        parent = joint && this.parts.find(p => p.id === joint.parent);
      if (!joint || !parent || joint.ownNode > 1 || joint.parentNode > 1) continue;
      const shared = sharedSlope(
        parent,
        joint.parentNode === 0 ? 'front' : 'rear',
        child,
        joint.ownNode === 0 ? 'front' : 'rear'
      );
      if (!shared) continue;
      for (const [p, end, slope] of shared) slopes.set(p, {...slopes.get(p), [end]: slope});
    }
    for (const p of this.parts) {
      if (p.shape?.kind !== 'body') continue;
      const {slope: _, ...plain} = p.shape,
        slope = slopes.get(p),
        shape = normalizeShape({...plain, ...(slope && {slope})});
      if (!sameShape(shape, p.shape)) this.change(p, shape);
    }
  }
}
/** The motion that turns about `from` and carries it to `to`. */
function about(from: T.Vector3, to: T.Vector3, turn: T.Quaternion): T.Matrix4 {
  return new T.Matrix4()
    .makeTranslation(to)
    .multiply(new T.Matrix4().makeRotationFromQuaternion(turn))
    .multiply(new T.Matrix4().makeTranslation(-from.x, -from.y, -from.z));
}
/** A neighbour's quantity seen from this part: X and Z may point the other way, never across. */
interface Turned {
  x: 1 | -1;
  y: 1 | -1;
  z: 1 | -1;
}
function turnedBetween(a: FlightPart, b: FlightPart): Turned | null {
  const relative = partRotation(a).invert().multiply(partRotation(b)),
    sign = (axis: T.Vector3): 1 | -1 | null => {
      const v = axis.clone().applyQuaternion(relative).dot(axis);
      return v > 1 - 1e-6 ? 1 : v < -1 + 1e-6 ? -1 : null;
    },
    x = sign(new T.Vector3(1, 0, 0)),
    y = sign(UP),
    z = sign(new T.Vector3(0, 0, 1));
  return x && y && z ? {x, y, z} : null;
}
const flush = (a: Section, b: Section) =>
  Math.abs(a.w - b.w) < FLUSH && Math.abs(a.h - b.h) < FLUSH && Math.abs(a.n - b.n) < 0.05;
/**
 * The slope a body takes from a neighbour that cannot give way (lane D: joint 'flow'): that of the neighbour's wall, a
 * stage's shell or a stock part between its two diameters; level where nothing more is known of it.
 */
function givenSlope(
  p: FlightPart,
  end: BodyEnd,
  from: FlightPart,
  fromEnd: BodyEnd
): [FlightPart, BodyEnd, Slope][] | null {
  if (p.shape?.kind !== 'body' || p.shape.joint?.[end] !== 'flow' || p.shape.crease?.[end]) return null;
  const turned = turnedBetween(p, from),
    theirs = sectionAt(from, fromEnd === 'front' ? 0 : 1);
  if (!turned || !theirs || bodySkin(p.shape).capped(end) || !flush(p.shape[end], theirs)) return null;
  const {stackDiameters, size} = spec(from),
    [front, rear] = stackDiameters ?? [null, null],
    cone = front !== null && rear !== null ? (front - rear) / size[1] : (WALLS[from.type] ?? 0),
    own: Slope =
      from.shape?.kind === 'shell' ? shellSkin(from.shape).chord(fromEnd) : {w: cone, h: cone, x: 0, z: 0};
  return [
    [
      p,
      end,
      {
        w: own.w * turned.y,
        h: own.h * turned.y,
        x: own.x * turned.y * turned.x,
        z: own.z * turned.y * turned.z
      }
    ]
  ];
}
/** The slope both skins take at a joint, in each part's own axes; null where the joint is not a smooth one. */
function sharedSlope(
  a: FlightPart,
  aEnd: BodyEnd,
  b: FlightPart,
  bEnd: BodyEnd
): [FlightPart, BodyEnd, Slope][] | null {
  if (a.shape?.kind !== 'body') return b.shape?.kind === 'body' ? givenSlope(b, bEnd, a, aEnd) : null;
  if (b.shape?.kind !== 'body') return givenSlope(a, aEnd, b, bEnd);
  if (a.shape.crease?.[aEnd] || b.shape.crease?.[bEnd]) return null;
  if (a.shape.joint?.[aEnd] === 'free' || b.shape.joint?.[bEnd] === 'free') return null;
  const one = bodySkin(a.shape),
    two = bodySkin(b.shape),
    turned = turnedBetween(a, b);
  if (!turned || one.capped(aEnd) || two.capped(bEnd) || !flush(a.shape[aEnd], b.shape[bEnd])) return null;
  const own = one.chord(aEnd),
    other = two.chord(bEnd),
    // The neighbour's slopes in a's axes: per metre along a's +Y, positions along a's X and Z.
    seen: Slope = {
      w: other.w * turned.y,
      h: other.h * turned.y,
      x: other.x * turned.y * turned.x,
      z: other.z * turned.y * turned.z
    },
    // The harmonic mean, edge by edge: no overshoot, and level where either side is or where they turn back.
    mean = (m: number, n: number) => (m * n <= 0 ? 0 : (2 * m * n) / (m + n)),
    [left, right, bottom, top] = toEdges(own),
    far = toEdges(seen),
    slope = fromEdges([mean(left, far[0]), mean(right, far[1]), mean(bottom, far[2]), mean(top, far[3])]);
  return [
    [a, aEnd, slope],
    [
      b,
      bEnd,
      {
        w: slope.w * turned.y,
        h: slope.h * turned.y,
        x: slope.x * turned.y * turned.x,
        z: slope.z * turned.y * turned.z
      }
    ]
  ];
}
