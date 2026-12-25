// Drawing the outline of a whole row of bodies by hand: the state of that mode (key O, or the button in a body's window)
// and its marks: the true outline above and below, and on every section a dot at each edge. shape-handles.ts draws and
// drives them as it does the marks of a single part. No import-time side effects.
import * as T from 'three';
import type {FlightPart} from './core.js';
import type {Handle, Pull} from './handle-layer.js';
import {edgeOf, outlineOf, pullEdge, type Knot, type Outline} from './outline.js';
import {partPointToVessel, partRotation, vesselPointToPart} from './part-frame.js';
import {reshape} from './reshape.js';
import {limitShape} from './shape-fit.js';
import {applyShape, previewShape} from './shape-edit.js';
import {bodySkin, stationAt} from './shape-skin.js';
import {SHAPE_LIMITS, withStation, withoutStation, type BodyShape} from './shape.js';
import type {SnapMark} from './smart-snap.js';
import {state} from './app-state.js';
import {notify} from './ui-common.js';
import {faceView} from './workshop-view.js';

/** What it takes from the marks of a single part. */
export interface Tools {
  /** Metres of the scene one pixel covers at a point. */
  pixel(at: T.Vector3): number;
  along(ray: T.Ray, from: T.Vector3, direction: T.Vector3): number;
  say(text: string, lines?: SnapMark[]): void;
}
/** Pixels within which a line attracts, steps of a pull (m), and how far a soft pull may reach (shares of the row). */
const ATTRACT = 9,
  STEP = 0.05,
  FINE = 0.005,
  SOFT = {least: 0.05, most: 0.9, notch: 1.18};
/** Reach of a pull with Ctrl; the wheel changes it while the pull is under way. */
let soft = 0.18,
  reached: {at: number; reach: number} | null = null;
export function widenPull(notches: number): void {
  soft = T.MathUtils.clamp(soft * SOFT.notch ** notches, SOFT.least, SOFT.most);
}
export const pullDone = (): void => {
  reached = null;
};
type Look = 'side' | 'plan';
let look: Look | null = null;
export const outlining = (): boolean => look !== null;
/** An aircraft's plan is seen from above, a rocket's from the front: its other side. */
const eyeOf = (l: Look): T.Vector3 =>
  l === 'side'
    ? new T.Vector3(1, 0, 0)
    : state.bayMode === 'sph'
      ? new T.Vector3(0, 1, 0)
      : new T.Vector3(0, 0, 1);
const bodyAt = (id: string | null) => {
  const p = state.parts.find(q => q.id === id);
  return p?.shape?.kind === 'body' ? p : null;
};
/** Into the mode, from one side to the other, and with `off` out of it. */
export function outlineMode(off = false): void {
  if (off || !bodyAt(state.selected)) {
    if (!off) notify('輪郭を引くには、まず胴体やタンクを選んでください');
    look = null;
    return;
  }
  const first = look === null;
  look = look === 'side' ? 'plan' : 'side';
  faceView(look === 'side' ? 'side' : state.bayMode === 'sph' ? 'top' : 'front');
  if (first)
    notify(
      'ふちの点を引くと輪郭が変わります · 線をクリックで点を足す · Shift 両側 · Ctrl まわりも（ホイールで広さ） · O 向きを変える · Esc 終わる'
    );
}
/** The section of a mark by its name, to take it away with Delete. */
const keyOf = ({id, which}: Knot, side: 1 | -1) => ['o', which, side > 0 ? 'high' : 'low', id].join(' ');
export function dropKnot(key: string): boolean {
  const [mark, which, , id] = key.split(' '),
    p = mark === 'o' ? bodyAt(id) : null,
    i = Number(which);
  if (p?.shape?.kind !== 'body' || !Number.isInteger(i)) return false;
  applyShape(p.id, withoutStation(p.shape, i));
  return true;
}
let row: {parts: unknown; id: string; look: Look; bodies: readonly string[] | null} | null = null;
/** The bodies whose outline is drawn; null outside the mode. */
export function outlineRow(): readonly string[] | null {
  const p = look && bodyAt(state.selected);
  if (!look || !p) return null;
  if (row?.parts !== state.parts || row.id !== p.id || row.look !== look)
    row = {
      parts: state.parts,
      id: p.id,
      look,
      bodies: outlineOf(state.parts, p.id, eyeOf(look))?.bodies ?? null
    };
  return row.bodies;
}
/** The body under the pointer that is offered another section: any of the row. */
export const inRow = (p: FlightPart, id: string): boolean =>
  !!look && !!outlineOf(state.parts, p.id, eyeOf(look))?.bodies.includes(id);

/** Heights that attract the edge of a section: its neighbours', and the straight line between them. */
function lines(o: Outline, knot: Knot, side: 1 | -1): {at: number; label: string; from: Knot; to: Knot}[] {
  const i = o.knots.indexOf(knot),
    [behind, ahead] = [o.knots[i - 1], o.knots[i + 1]],
    height = (k: Knot) => k.at.dot(o.across) + side * k.half,
    found: {at: number; label: string; from: Knot; to: Knot}[] = [];
  if (behind) found.push({at: height(behind), label: 'となりと同じ高さ', from: behind, to: knot});
  if (ahead) found.push({at: height(ahead), label: 'となりと同じ高さ', from: knot, to: ahead});
  if (behind && ahead && ahead.along - behind.along > 0.05) {
    const t = (knot.along - behind.along) / (ahead.along - behind.along);
    found.unshift({
      at: height(behind) + t * (height(ahead) - height(behind)),
      label: 'まっすぐ',
      from: behind,
      to: ahead
    });
  }
  return found;
}
function pullOne(
  o: Outline,
  knot: Knot,
  side: 1 | -1,
  {pixel, along, say}: Tools,
  /** The craft the outline is of: with a new section in it that is not kept yet. */
  base: readonly FlightPart[] = state.parts
) {
  const start0 = edgeOf(knot, o, side),
    row = o.knots,
    long = row[row.length - 1].along - row[0].along,
    stands = start0.dot(o.across),
    marks = lines(o, knot, side);
  return (from: Pull) => {
    const start = along(from.ray, start0, o.across);
    return (pull: Pull) => {
      const step = pull.free ? FINE : STEP,
        raw = along(pull.ray, start0, o.across) - start,
        near = pull.free
          ? undefined
          : marks
              .map(m => ({...m, by: m.at - stands}))
              .filter(m => Math.abs(m.by - raw) < ATTRACT * pixel(start0))
              .sort((a, b) => Math.abs(a.by - raw) - Math.abs(b.by - raw))[0],
        by = near?.by ?? Math.round(raw / step) * step,
        reach = pull.wide ? soft * long : 0,
        made = pullEdge(base, o, {knot, side, by, both: pull.fine, soft: reach});
      reached = reach ? {at: knot.along, reach} : null;
      if (!made) return;
      previewShape(made.id, made.shape, {also: made.also, hold: made.hold, carried: made.carried});
      const size = 2 * knot.half + (pull.fine ? 2 : 1) * side * by;
      say(
        (look === 'side' && state.bayMode === 'sph' ? '高さ ' : '幅 ') +
          Math.max(0.2, size).toFixed(2) +
          ' m' +
          (reach ? ' · まわりも ' + reach.toFixed(1) + ' m（ホイールで広さ）' : ''),
        near ? [{label: near.label, from: edgeOf(near.from, o, side), to: edgeOf(near.to, o, side)}] : []
      );
    };
  };
}
/** A new section where the outline is taken hold of: a click leaves it there, a pull takes its edge along at once. */
function edgeHandle(
  p: FlightPart,
  shape: BodyShape,
  side: 1 | -1,
  path: readonly T.Vector3[],
  tools: Tools
): Pick<Handle, 'label' | 'grab' | 'tap'> {
  const axis = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)),
    middle = path[path.length >> 1];
  let pressed: number | null = null;
  const placeOf = ({ray}: Pull): number | null => {
    const skin = bodySkin(shape),
      y = vesselPointToPart(p, middle.clone().addScaledVector(axis, tools.along(ray, middle, axis))).y,
      at = (y - skin.y0) / (skin.y1 - skin.y0),
      taken = (shape.sections ?? []).map(s => s.at),
      free = [0, ...taken, 1].every(v => Math.abs(v - at) > 0.06);
    return at > 0 && at < 1 && free && taken.length < SHAPE_LIMITS.station.count ? at : null;
  };
  return {
    label: 'クリックで点を足す · 引くと足して動かす',
    tap: () => {
      if (pressed !== null) applyShape(p.id, withStation(shape, stationAt(shape, pressed)));
      else
        notify(
          (shape.sections?.length ?? 0) >= SHAPE_LIMITS.station.count
            ? 'この胴体には、もう点を足せません'
            : 'ここには点を足せません。ほかの点から少し離れた所を押してください'
        );
    },
    grab: from => {
      const at = (pressed = placeOf(from));
      // (Where none can be, the press is still the outline's: the body stays where it is.)
      if (at === null || !look) return () => {};
      const eye = eyeOf(look);
      let pull: ((pull: Pull) => void) | null = null;
      return to => {
        if (!pull) {
          const base = reshape(state.parts, p.id, limitShape(withStation(shape, stationAt(shape, at))), {
              live: true
            }),
            o = outlineOf(base, p.id, eye),
            near = o?.knots
              .filter(k => k.id === p.id && typeof k.which === 'number')
              .sort((a, b) => offAt(base, a, at) - offAt(base, b, at))[0];
          if (!o || !near) return;
          pull = pullOne(o, near, side, tools, base)(from);
        }
        pull(to);
      };
    }
  };
}
const offAt = (parts: readonly FlightPart[], {id, which}: Knot, at: number): number => {
  const shape = parts.find(p => p.id === id)?.shape,
    s = shape?.kind === 'body' && typeof which === 'number' ? shape.sections?.[which] : undefined;
  return s ? Math.abs(s.at - at) : Infinity;
};
/** The marks of the mode for the row the selected body stands in. */
export function outlineHandles(p: FlightPart, tools: Tools): Handle[] {
  const o = look && outlineOf(state.parts, p.id, eyeOf(look));
  if (!o) return [];
  const handles: Handle[] = [];
  for (const id of o.bodies) {
    const q = bodyAt(id);
    if (q?.shape?.kind !== 'body') continue;
    const skin = bodySkin(q.shape),
      half = q.shape.length / 2,
      ways = o.across.clone().applyQuaternion(new T.Quaternion().setFromEuler(new T.Euler(...q.r)).invert());
    for (const side of [1, -1] as const) {
      const theta = Math.atan2(side * ways.x, side * ways.z),
        path = Array.from({length: 41}, (_, i) =>
          partPointToVessel(q, skin.point(-half + (i / 40) * 2 * half * 0.9999, theta).toArray())
        );
      handles.push({
        key: 'line ' + id + side,
        mark: 'strip',
        at: path[0],
        path,
        ...edgeHandle(q, q.shape, side, path, tools)
      });
    }
  }
  // How far a soft pull reaches, before and behind.
  if (reached)
    for (const way of [-1, 1]) {
      const place = reached.at + way * reached.reach,
        near = o.knots.reduce((a, b) => (Math.abs(b.along - place) < Math.abs(a.along - place) ? b : a)),
        middle = near.at.clone().addScaledVector(o.axis, place - near.along),
        path = [-1.25, 1.25].map(k => middle.clone().addScaledVector(o.across, k * near.half));
      handles.push({
        key: 'line reach' + way,
        mark: 'strip',
        idle: true,
        label: '',
        at: path[0],
        path,
        grab: () => null
      });
    }
  for (const knot of o.knots) {
    if (knot.fixed) continue;
    const cross = [edgeOf(knot, o, -1), edgeOf(knot, o, 1)];
    handles.push({
      key: 'cross ' + knot.id + knot.which,
      mark: 'strip',
      idle: true,
      label: '',
      at: cross[0],
      path: cross,
      grab: () => null
    });
    for (const side of [1, -1] as const)
      handles.push({
        key: keyOf(knot, side),
        mark: 'dot',
        label: 'ふち（Shift 両側 · Ctrl まわりも）',
        at: edgeOf(knot, o, side),
        grab: from => pullOne(o, knot, side, tools)(from)
      });
  }
  return handles;
}
