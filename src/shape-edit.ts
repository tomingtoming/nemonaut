// One change of a placed part's shape by hand, from the first touch of a slider or a handle to its release: the
// craft follows live (only what changes is drawn again), and the whole of it is one undo step. No import-time
// side effects; the sliders (shape-panel.ts) and the handles in the hall (shape-handles.ts) drive it.
import {spoil} from './craft-rebuild.js';
import * as T from 'three';
import {descendants, type FlightPart} from './core.js';
import {partPointToVessel} from './part-frame.js';
import {standingDresser} from './workshop-livery.js';
import {disposeVisuals, draftSkins, forgetSkin, makePartVisual} from './part-visuals.js';
import {randomId} from './random-id.js';
import {reshape, type ReshapeOptions} from './reshape.js';
import {objects, sceneCore, selectionOverlays} from './scene.js';
import {PulledPart} from './shape-draft.js';
import {limitShape} from './shape-fit.js';
import {followers, withJoint, type Joint} from './shape-neighbours.js';
import {shapeKey, type BodyEnd, type PartShape} from './shape.js';
import {canWarp} from './shape-warp.js';
import {wingAngles} from './wing-angles.js';
import {definitionMount} from './surface-mount.js';
import {spec} from './catalog.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';

interface Session {
  id: string;
  /** The craft before the first change. */
  base: FlightPart[];
  /** Ids of parts the change makes (control surfaces): the same ones at every step of a drag. */
  made: string[];
  /** The drawn parts whose points move along, by id; null: this one is made anew at every step. */
  pulled: Map<string, PulledPart | null>;
}
let session: Session | null = null;
const listeners = new Set<() => void>();
/** Called after every step of an edit: read-outs and handles follow the craft. */
export function onShapeEdit(listener: () => void): void {
  listeners.add(listener);
}
export const editingShape = (): boolean => !!session;
/** The craft as it was when the edit under way began, or as it is. */
export const editBase = (): readonly FlightPart[] => session?.base ?? state.parts;
function open(id: string): Session {
  if (session && session.id !== id) commitShape();
  if (!session) settleNow();
  if (!session) draftSkins(true);
  return (session ??= {id, base: state.parts, made: [], pulled: new Map()});
}
/** The moving points of a part's drawing, from the shape it had when the edit began; null where they do not do. */
function pulledPart(p: FlightPart, object: T.Object3D | undefined): PulledPart | null {
  if (!session || !object || !p.shape) return null;
  let pulled = session.pulled.get(p.id);
  if (pulled === undefined) {
    const base = session.base.find(q => q.id === p.id)?.shape;
    pulled = base && canWarp(base, p.shape) ? new PulledPart(object, base) : null;
    session.pulled.set(p.id, pulled);
  }
  if (pulled && !pulled.takes(p.shape)) {
    pulled.release();
    session.pulled.set(p.id, (pulled = null));
  }
  return pulled;
}
function endPull(done: Session) {
  for (const pulled of done.pulled.values()) pulled?.release();
  done.pulled.clear();
}
/** Draws the parts that differ between two states of the craft; the others keep their objects. */
function redraw(before: readonly FlightPart[], after: readonly FlightPart[]) {
  const {craftRoot} = sceneCore(),
    {highlight} = selectionOverlays(),
    old = new Map(before.map(p => [p.id, p])),
    craft = standingDresser();
  for (const p of after) {
    const was = old.get(p.id),
      object = objects.get(p.id);
    old.delete(p.id);
    if (
      was &&
      object &&
      (was.shape === p.shape || (was.shape && p.shape && shapeKey(was.shape) === shapeKey(p.shape)))
    ) {
      object.position.fromArray(p.p);
      object.rotation.set(...p.r);
      continue;
    }
    spoil(object);
    const {shape} = p,
      pulled = shape && pulledPart(p, object);
    if (object && pulled) {
      pulled.to({...p, shape});
      object.position.fromArray(p.p);
      object.rotation.set(...p.r);
      continue;
    }
    forgetSkin(p.id);
    const fresh = makePartVisual(p, after, craft);
    if (object) {
      disposeVisuals(object);
      object.removeFromParent();
    }
    craftRoot.add(fresh);
    objects.set(p.id, fresh);
    if (p.id === state.selected) highlight.setFromObject(fresh);
  }
  for (const id of old.keys()) {
    const object = objects.get(id);
    if (object) {
      disposeVisuals(object);
      object.removeFromParent();
    }
    objects.delete(id);
  }
}
/** Milliseconds the last step took, for the readiness of the figures and for measuring. */
export const lastStep = {ms: 0};
let figures = 0;
function show(next: FlightPart[]) {
  const before = state.parts;
  state.parts = next;
  redraw(before, next);
  for (const listener of listeners) listener();
  // Mass, Δv, lift centre and stability once a frame at most, after the picture.
  cancelAnimationFrame(figures);
  figures = requestAnimationFrame(figure);
}
/** What the figures cost last, and when they were last found (ms). */
let figuresTook = 0,
  figuresAt = 0;
/** Brings the figures up to date, at most a quarter of the time: on a slow phone the picture goes first. */
function figure() {
  if (!session) return;
  const now = performance.now();
  if (now - figuresAt < 3 * figuresTook) {
    figures = requestAnimationFrame(figure);
    return;
  }
  hooks.updateInfo();
  figuresAt = performance.now();
  figuresTook = figuresAt - now;
}
export interface EditOptions extends Pick<ReshapeOptions, 'hold' | 'also' | 'carried'> {
  /** The symmetric counterparts too; as set in the workshop when left out. */
  linked?: boolean;
  /** Bodies that were flush with this one stay flush. */
  follow?: boolean;
  /** A wing moved along its own chord as well (m, forward): one edge of its root stays where it was. */
  slide?: number;
  /** A wing turned about its root as well. */
  turn?: WingTurn;
}
/** Radians against how a wing stood when the edit began: `dihedral` lifts the tip, `incidence` the leading edge. */
export interface WingTurn {
  dihedral?: number;
  incidence?: number;
}
/**
 * Gives the part being edited a new shape, from the state the edit began in: `shape` is brought within the limits.
 * Returns false where the craft cannot take it (the last good state stays).
 */
export function previewShape(
  id: string,
  shape: PartShape,
  {linked = state.linkSymmetry, follow = false, hold, also, carried, slide = 0, turn}: EditOptions = {}
): boolean {
  const start = performance.now(),
    {base, made} = open(id);
  let n = 0;
  const options: ReshapeOptions = {
    linked,
    ...(hold && {hold}),
    ...(also && {also}),
    ...(carried && {carried}),
    makeId: () => (made[n++] ??= randomId()),
    live: true
  };
  try {
    const worn = limitShape(shape);
    let next = reshape(base, id, worn, {...options, ...(follow && {also: followers(base, id, worn)})});
    if (slide || turn) next = moved(next, id, turn ?? {}, slide, linked);
    show(next);
    return true;
  } catch {
    return false;
  } finally {
    lastStep.ms = performance.now() - start;
  }
}
/** A wing turned about its root and moved along its chord, with its counterparts. */
function moved(
  parts: readonly FlightPart[],
  id: string,
  {dihedral = 0, incidence = 0}: WingTurn,
  slide: number,
  linked: boolean
): FlightPart[] {
  const p = parts.find(q => q.id === id);
  if (!p) throw Error('部品が見つかりません');
  const q = new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
    root = partPointToVessel(p, definitionMount(spec(p)).point.toArray()),
    span = new T.Vector3(1, 0, 0).applyQuaternion(q),
    chord = new T.Vector3(0, 1, 0).applyQuaternion(q),
    up = new T.Vector3(0, 1, 0),
    // Of the two ways round the chord, the one that lifts the tip.
    lift = Math.sign(chord.clone().cross(span).dot(up)) || 1,
    {raise} = wingAngles(p),
    turn = new T.Quaternion()
      .setFromAxisAngle(chord, dihedral * lift)
      .multiply(new T.Quaternion().setFromAxisAngle(span, incidence * raise)),
    at = new T.Vector3(...p.p).sub(root).applyQuaternion(turn).add(root).addScaledVector(chord, slide),
    e = new T.Euler().setFromQuaternion(turn.multiply(q));
  return editSymmetryPose([...parts], id, {position: at.toArray(), rotation: [e.x, e.y, e.z]}, linked);
}
/** Makes a body's end go with the part at it: by size and slope, by size alone, or by neither. One undo step. */
export function joinEnd(id: string, end: BodyEnd, to: Joint, linked = state.linkSymmetry): void {
  const p = state.parts.find(q => q.id === id),
    made = p && withJoint(state.parts, p, end, to);
  if (made) applyShape(id, made.shape, {linked, also: made.also});
}
/** Turns a wing about its root, from the state the edit began in. */
export function previewTurn(id: string, turn: WingTurn, linked = state.linkSymmetry): boolean {
  const start = performance.now(),
    {base} = open(id);
  try {
    show(moved(base, id, turn, 0, linked));
    return true;
  } catch {
    return false;
  } finally {
    lastStep.ms = performance.now() - start;
  }
}
/** Ends the edit and keeps it, as one undo step. */
export function commitShape(): void {
  const done = session;
  if (!done) return;
  session = null;
  draftSkins(false);
  cancelAnimationFrame(figures);
  const next = state.parts;
  if (next === done.base) {
    endPull(done);
    return;
  }
  state.parts = done.base;
  checkpoint();
  state.parts = next;
  settling = {pulled: done, work: hooks.settle(), frame: requestAnimationFrame(settleOn)};
}
/** Time (ms) of a frame that the work after a pull may take before it waits for the next. */
const SHARE = 5;
/**
 * The end of a pull: its picture is right already (the points have moved), so the true skins, the paint and the figures
 * are made a piece a frame, and exchanged when all are there.
 */
let settling: {pulled: Session; work: Iterator<void>; frame: number} | null = null;
/** Whether the craft still waits for the skin of its last change. */
export const settlingShape = (): boolean => !!settling;
function settleOn() {
  if (!settling) return;
  if (state.flight || state.atCenter) {
    dropSettling();
    return;
  }
  const {work} = settling,
    start = performance.now();
  do {
    if (work.next().done) {
      dropSettling();
      return;
    }
  } while (performance.now() - start < SHARE);
  if (settling) settling.frame = requestAnimationFrame(settleOn);
  else rest = {work, frame: requestAnimationFrame(finish)};
}
/** What is left after the exchange: the selection, the figures, the hall round the craft. */
let rest: {work: Iterator<void>; frame: number} | null = null;
function finish() {
  const last = rest;
  rest = null;
  if (last && !state.flight && !state.atCenter) while (!last.work.next().done);
}
/** The pulled meshes go back to what they were made with: the parts are drawn anew at once. */
export function dropSettling(): void {
  if (rest) cancelAnimationFrame(rest.frame);
  rest = null;
  if (!settling) return;
  cancelAnimationFrame(settling.frame);
  endPull(settling.pulled);
  settling = null;
}
/** Everything that is still to be made after a pull, at once: for whoever needs the finished craft. */
export function settleNow(): void {
  if (settling || rest) hooks.rebuild();
}
/** Ends the edit and puts the craft back. */
export function cancelShape(): boolean {
  const done = session;
  if (!done) return false;
  session = null;
  endPull(done);
  draftSkins(false);
  cancelAnimationFrame(figures);
  state.parts = done.base;
  hooks.rebuild();
  return true;
}
/** A change made in one go (a button, a typed number). */
export function applyShape(id: string, shape: PartShape, options: EditOptions = {}): void {
  commitShape();
  try {
    if (previewShape(id, shape, options)) commitShape();
    else {
      cancelShape();
      notify('この形にはできません');
    }
  } catch (e) {
    cancelShape();
    notify(errorMessage(e));
  }
}
/** Takes a control surface off: its cut closes, on the counterparts too. */
export function closeCut(id: string): boolean {
  const surface = state.parts.find(p => p.id === id),
    wing = state.parts.find(p => p.id === surface?.parent),
    key = surface?.shape?.kind === 'cut' ? surface.shape.key : null;
  if (!surface || !key || wing?.shape?.kind !== 'wing') return false;
  if (descendants(state.parts, id).size > 1) return false;
  applyShape(wing.id, {...wing.shape, cuts: wing.shape.cuts.filter(c => c.key !== key)});
  return true;
}
