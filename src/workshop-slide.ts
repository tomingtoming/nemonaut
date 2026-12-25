// A short pull on what stands on a skin (a wing, a wheel, a fin) slides it there, with its counterparts, as the hand goes:
// the grip keeps its place on the part, wherever that was taken. Only when the hand has gone clearly away from where the part
// can follow does it come off, and workshop-place.ts carries it. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {spec} from './catalog.js';
import {descendants, type FlightPart} from './core.js';
import {partRotation} from './part-frame.js';
import {hideGuides, showGuides} from './placement-guide.js';
import {objects, sceneCore, selectionOverlays} from './scene.js';
import {partName} from './shape-names.js';
import {definitionMount} from './surface-mount.js';
import {slideWay, slides, steady, type Flat} from './slide-way.js';
import {linkedBranch, moveLinkedBranch} from './symmetric-branch.js';
import {notify} from './ui-common.js';
import {hitPart} from './workshop-pick.js';
import {checkpoint} from './workshop-undo.js';

/** Pixels the hand may be away from the place it holds before the part comes off. */
const AWAY = 80,
  /** From how far outside (m) the skin is looked for, and how much a wheel's ground may change on the way. */
  OUT = 1.6,
  GROUND = 0.65;
interface Slide {
  part: FlightPart;
  base: FlightPart[];
  linked: boolean;
  /** Parts that move: the skin is looked for under the others. */
  ids: ReadonlySet<string>;
  /** Where it touches, the way out of the skin there, along the body and round it. */
  touch: T.Vector3;
  out: T.Vector3;
  length: T.Vector3;
  round: T.Vector3;
  /** The body's axis, where it is round about one. */
  axis: {at: T.Vector3; way: T.Vector3} | null;
  /** The skin's own way out where it stood, and how deep it stood in it. */
  normal: T.Vector3;
  deep: number;
  /** The place the hand holds, in the scene and on the screen. */
  grip: T.Vector3;
  from: Flat;
  parts: FlightPart[] | null;
  said: string;
}
let slide: Slide | null = null;
export const sliding = (): boolean => !!slide;
const onPage = (v: T.Vector3): Flat => {
  const {camera, canvas} = sceneCore(),
    r = canvas.getBoundingClientRect(),
    q = v.clone().project(camera);
  return {x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height};
};
type Skin = {id: string; point: T.Vector3; normal: T.Vector3};
/** The skin met on the way in to a place, of the part it stands on or of one that goes on from that. */
function skinAt(place: T.Vector3, out: T.Vector3, ids: ReadonlySet<string>, parent: FlightPart): Skin | null {
  const ray = new T.Raycaster(place.clone().addScaledVector(out, OUT), out.clone().negate(), 0, 3 * OUT),
    wing = !!spec(parent).wing;
  let from = 0;
  // (Past what stands in between: another wing, a lamp.)
  for (let i = 0; i < 12; i++) {
    ray.near = from;
    const hit = hitPart(true, ray),
      local = hit?.normal ?? hit?.face?.normal;
    if (!hit || !local) return null;
    const p = state.parts.find(q => q.id === hit.id),
      d = p && spec(p);
    if (
      p &&
      !ids.has(p.id) &&
      (p.id === parent.id ||
        (!wing && !d?.wing && !d?.thrust && (!!d?.stackDiameters || p.shape?.kind === 'body')))
    )
      return {
        id: p.id,
        point: hit.point.clone(),
        normal: local.clone().transformDirection(hit.object.matrixWorld)
      };
    from = hit.distance + 1e-3;
  }
  return null;
}
/** Begins to slide a part held at `grip`; false: a pull takes it off as it is. */
export function beginSlide(id: string, from: Flat, grip: T.Vector3): boolean {
  const part = state.parts.find(p => p.id === id),
    parent = state.parts.find(p => p.id === part?.parent);
  if (!part || !parent || !slides(part)) return false;
  const {ids} = linkedBranch(state.parts, id, state.linkSymmetry),
    d = spec(part),
    q = partRotation(part),
    mount = definitionMount(d),
    touch = new T.Vector3(...part.p).add(mount.point.clone().applyQuaternion(q)),
    way = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(parent)),
    at = new T.Vector3(...parent.p),
    foot = at.clone().addScaledVector(way, touch.clone().sub(at).dot(way)),
    beside = touch.clone().sub(foot),
    // Out of the skin: against the way the part's own mount looks in.
    out = mount.normal.clone().applyQuaternion(q).negate().normalize(),
    skin = skinAt(touch, out, ids, parent);
  if (!skin) return false;
  const length = way.clone().projectOnPlane(out);
  if (length.lengthSq() < 0.1)
    length.set(1, 0, 0).applyQuaternion(sceneCore().camera.quaternion).projectOnPlane(out);
  if (length.lengthSq() < 1e-4) return false;
  length.normalize();
  slide = {
    part,
    base: state.parts,
    linked: state.linkSymmetry,
    ids,
    touch,
    out,
    length,
    round: out.clone().cross(length),
    axis: !spec(parent).wing && Math.abs(out.dot(way)) < 0.5 && beside.length() > 0.1 ? {at, way} : null,
    normal: skin.normal,
    deep: touch.clone().sub(skin.point).dot(out),
    grip: grip.clone(),
    from,
    parts: null,
    said: ''
  };
  return true;
}
/** The craft with the part so far along and round, or null where it finds no skin or its counterparts none. */
function slidTo(s: Slide, along: number, about: number): FlightPart[] | null {
  const parent = s.base.find(p => p.id === s.part.parent);
  if (!parent) return null;
  const place = s.touch.clone().addScaledVector(s.length, along).addScaledVector(s.round, about);
  let {out} = s;
  if (s.axis && about) {
    const {at, way} = s.axis,
      radius = s.touch.clone().sub(at).projectOnPlane(way).length();
    // Round the body by the length of the way on it.
    out = s.out
      .clone()
      .applyAxisAngle(way, (about / radius) * Math.sign(way.clone().cross(s.out).dot(s.round)));
    place.copy(s.touch).addScaledVector(s.length, along).sub(at);
    const up = place.dot(way),
      beside = s.touch.clone().sub(at).projectOnPlane(way);
    beside.applyAxisAngle(way, (about / radius) * Math.sign(way.clone().cross(s.out).dot(s.round)));
    place.copy(at).addScaledVector(way, up).add(beside);
  }
  const skin = skinAt(place, out, s.ids, parent);
  if (!skin) return null;
  const lies = !!s.axis && Math.abs(s.axis.way.y) < 0.5,
    d = spec(s.part),
    lean = s.normal.angleTo(skin.normal),
    // An aircraft's wing keeps its chord along the flight; what else stands on a skin leans as that does.
    turn =
      lean < 0.01 || (lies && d.wing)
        ? new T.Quaternion()
        : new T.Quaternion().setFromUnitVectors(s.normal, skin.normal),
    touch = skin.point.clone().addScaledVector(out, s.deep),
    pos = new T.Vector3(...s.part.p).sub(s.touch).applyQuaternion(turn).add(touch);
  // All wheels stay on one ground.
  if (d.wheel && s.out.y < -0.5 && Math.abs(pos.y - s.part.p[1]) < GROUND) pos.y = s.part.p[1];
  const e = new T.Euler().setFromQuaternion(turn.multiply(partRotation(s.part)));
  try {
    const made = moveLinkedBranch(
      s.base,
      s.part.id,
      {position: pos.toArray(), rotation: [e.x, e.y, e.z], parent: skin.id, attachment: {mode: 'surface'}},
      s.linked
    );
    // (It never leaves its counterparts behind by a slip.)
    return made.alone ? null : made.parts;
  } catch {
    return null;
  }
}
/** Puts the objects where a state of the craft has them. */
function stand(parts: readonly FlightPart[], ids: ReadonlySet<string>) {
  for (const p of parts) {
    const o = ids.has(p.id) ? objects.get(p.id) : undefined;
    o?.position.fromArray(p.p);
    o?.rotation.set(...p.r);
  }
  const {highlight} = selectionOverlays();
  if (highlight.visible) highlight.update();
}
const wayOf = (s: Slide, now: FlightPart): string => {
  const by = new T.Vector3(...now.p).sub(new T.Vector3(...s.part.p)),
    along = by.dot(s.length),
    up = Math.abs(s.length.y) > 0.7,
    ahead = up ? Math.sign(s.length.y) * along : Math.sign(s.length.z || 1) * along;
  if (Math.abs(along) < 0.005) return by.length() < 0.005 ? 'もとの所' : '胴のまわりへ';
  return (
    (up ? (ahead > 0 ? '上へ ' : '下へ ') : ahead > 0 ? '前へ ' : 'うしろへ ') +
    Math.abs(along).toFixed(2) +
    ' m'
  );
};
/** The hand has moved; 'off': it has gone away from where the part can follow. */
export function stepSlide(e: {
  clientX: number;
  clientY: number;
  altKey: boolean;
  shiftKey: boolean;
}): 'on' | 'off' {
  const s = slide;
  if (!s) return 'off';
  const by = {x: e.clientX - s.from.x, y: e.clientY - s.from.y},
    here = onPage(s.grip),
    seen = (way: T.Vector3): Flat => {
      const there = onPage(s.grip.clone().addScaledVector(way, 0.1));
      return {x: (there.x - here.x) * 10, y: (there.y - here.y) * 10};
    },
    [length, round] = [seen(s.length), seen(s.round)],
    want = slideWay(by, length, round),
    keys = {free: e.altKey, fine: e.shiftKey},
    along = steady(want.along, Math.hypot(length.x, length.y), keys),
    about = steady(want.about, Math.hypot(round.x, round.y), keys),
    made = along || about ? slidTo(s, along, about) : s.base;
  if (made) {
    s.parts = made === s.base ? null : made;
    stand(made, s.ids);
  }
  const now = (s.parts ?? s.base).find(p => p.id === s.part.id) ?? s.part,
    moved = s.grip.clone().add(new T.Vector3(...now.p).sub(new T.Vector3(...s.part.p))),
    held = onPage(moved);
  if (Math.hypot(e.clientX - held.x, e.clientY - held.y) > AWAY) return 'off';
  s.said = wayOf(s, now);
  const at = new T.Vector3(...now.p).add(s.touch.clone().sub(new T.Vector3(...s.part.p)));
  showGuides(
    [
      {
        label: s.said + (s.ids.size > descendants(s.base, s.part.id).size ? ' · 対称もいっしょ' : ''),
        from: at.clone().addScaledVector(s.length, -1.2),
        to: at.clone().addScaledVector(s.length, 1.2)
      }
    ],
    e
  );
  return 'on';
}
/** The hand lets go: the part stays where it slid to, as one step for the undo. */
export function endSlide(): void {
  const s = slide;
  if (!s) return;
  slide = null;
  hideGuides();
  if (!s.parts || state.parts !== s.base) {
    stand(state.parts, s.ids);
    hooks.select(s.part.id);
    return;
  }
  checkpoint();
  state.parts = s.parts;
  state.selected = s.part.id;
  hooks.rebuild();
  notify('「' + partName(s.part) + '」を動かしました：' + s.said + '（外すには、もっと離します）');
}
/** Puts everything back; false: nothing was sliding. */
export function cancelSlide(): boolean {
  const s = slide;
  if (!s) return false;
  slide = null;
  hideGuides();
  stand(s.base, s.ids);
  return true;
}
