// The one snap of the workshop: what the carried part itself asks for, in place of a mode the player sets.
//  - seatOf: a part belongs on the ends of a stack, on a skin, or on either.
//  - skinContact: where a skin part touches: beside a joint's rim it is the body's side that is meant, on a
//    flat-sided body the face, whatever triangle lies under the pointer.
//  - snapSkin / snapLength: the craft's centre plane, the horizontal plane, every 45 degrees around a round
//    body, and ends that line up attract within a few pixels, and say so with a line and a word.
//  - trailingEdge: where along a wing's trailing edge a control surface goes.
//  - turnStep: the turn of one key press while a part is carried.
// Pure: poses in the scene's frame, distances in metres (the caller turns pixels into metres).
import * as T from 'three';
import {spec, nodes, type PartDefinition} from './catalog.js';
import type {Shaped} from './shape.js';
import {isStackEnd} from './node-pick.js';
import {bodyHitPose, type PlacementPose} from './surface-mount.js';

export type Seat = 'ends' | 'skin' | 'both';
const isRound = (d: PartDefinition) => !!d.stackDiameters || !!d.skinProfile || d.surfaceRound === true;

/**
 * Where a part belongs. Bodies of a stack (tanks, engines, cabins, hull sections, cones) and the rings
 * between them go on ends; what declares a sideways mount goes on a skin; frames, struts and equipment with
 * a flat foot go on either.
 */
export function seatOf(p: Shaped): Seat {
  const d = spec(p),
    ends = nodes(p).some((_, i) => isStackEnd(p, i));
  if (!ends || d.placementNode !== undefined || d.surfaceCentred) return 'skin';
  if (d.surfaceMount) {
    if (d.decoupler || d.heatShield || d.stackDiameters) return 'ends';
    return d.wing || d.surfaceUpright || Math.abs(d.surfaceMount[4]) < 0.9 ? 'skin' : 'both';
  }
  // The trunk of an air intake lies along a side; it may stand on an end too.
  if (p.shape?.kind === 'body' && p.shape.intake) return 'both';
  return isRound(d) || d.control || d.volume || d.streamlinedNose || d.cargoBay ? 'ends' : 'both';
}
/** A control surface that hinges on a wing's trailing edge. */
export const isHinged = (p: Shaped): boolean => !!spec(p).bodyMount;
/** A wing, fin or tailplane that can carry one. */
export const carriesHinges = (p: Shaped): boolean => !!spec(p).wing && !isHinged(p);
/** A part that is nothing but a seat for another: a side separator, an engine pylon. */
export const isSeat = (p: Shaped): boolean =>
  !!spec(p).attachmentNodes && !spec(p).wing && !nodes(p).some((_, i) => isStackEnd(p, i));

/** A posed part a skin part is put on. */
export interface SkinBody {
  part: Shaped;
  position: T.Vector3;
  rotation: T.Quaternion;
}
export interface SkinPoint {
  point: T.Vector3;
  normal: T.Vector3;
}
/** A line of the scene that shows what the part is lined up with, and the word for it. */
export interface SnapMark {
  label: string;
  from: T.Vector3;
  to: T.Vector3;
  /** Another place it could go, or the way from the pointer to where it is: drawn thinner. */
  faint?: boolean;
}
const axisOf = (body: SkinBody) => new T.Vector3(0, 1, 0).applyQuaternion(body.rotation);
/** The hold a skin part needs on a face for the face to count as flat under it (m). */
const LARGE_FOOT = 0.9,
  FACE_LEAN = Math.cos((52 * Math.PI) / 180);

/**
 * The contact a skin part means by a hit on a body. A wing, a wheel or a side separator goes on the side of
 * a round body, never on its end face or on the edge of a flange; small equipment does so only at the rim.
 * On a flat-sided body a part with a wide foot takes the face as a whole: a chamfer or a rib under the
 * pointer does not lean it.
 */
export function skinContact(held: Shaped, body: SkinBody, hit: SkinPoint, view: T.Vector3): SkinPoint {
  const d = spec(body.part),
    h = spec(held),
    sideways = !h.surfaceMount || Math.abs(h.surfaceMount[4]) < 0.9 || !!h.surfaceUpright || !!h.wing,
    axis = axisOf(body),
    normal = hit.normal.clone().normalize();
  if (isRound(d)) {
    const lean = Math.abs(normal.dot(axis)),
      radial = hit.point.clone().sub(body.position);
    radial.addScaledVector(axis, -radial.dot(axis));
    const out = radial.length(),
      rim = out > 0.42 * Math.min(d.size[0], d.size[2]);
    if (lean > 0.5 && (sideways ? seatOf(held) === 'skin' : rim)) {
      if (out < 1e-3) radial.copy(view).addScaledVector(axis, -view.dot(axis)).negate();
      return {point: hit.point.clone(), normal: radial.normalize()};
    }
    return {point: hit.point.clone(), normal};
  }
  const foot = h.wing
    ? h.size[1]
    : [...h.size]
        .filter((_, i) => !h.surfaceMount || Math.abs(h.surfaceMount[3 + i]) < 0.5)
        .reduce((a, b) => Math.max(a, b), 0);
  if (foot >= LARGE_FOOT && !d.wing) {
    const local = normal.clone().applyQuaternion(body.rotation.clone().invert()),
      across = [Math.abs(local.x), Math.abs(local.y), Math.abs(local.z)],
      most = across.indexOf(Math.max(...across));
    if (across[most] >= FACE_LEAN) {
      const face = new T.Vector3().setComponent(most, Math.sign(local.getComponent(most)));
      normal.copy(face.applyQuaternion(body.rotation));
    }
  }
  return {point: hit.point.clone(), normal};
}

const STEP = Math.PI / 4;
export interface SkinSnap extends SkinPoint {
  marks: SnapMark[];
}
/**
 * Draws a contact on a body to the nearest line that means something, when it lies within `reach` metres:
 * around a round body every 45 degrees from the horizontal, on a flat face the craft's centre plane and the
 * body's own. `onSkin` gives the true skin under a moved point of a body that is not round.
 */
export function snapSkin(
  body: SkinBody,
  at: SkinPoint,
  reach: number,
  bay: string,
  onSkin: (p: SkinPoint) => SkinPoint | null = p => p
): SkinSnap {
  const d = spec(body.part),
    axis = axisOf(body),
    half = d.size[1] / 2 + 1.5,
    free: SkinSnap = {point: at.point.clone(), normal: at.normal.clone(), marks: []};
  if (isRound(d) && Math.abs(at.normal.dot(axis)) < 0.9) {
    const offset = at.point.clone().sub(body.position),
      along = offset.dot(axis),
      radial = offset.addScaledVector(axis, -along),
      radius = radial.length();
    if (radius < 1e-6) return free;
    const zero = new T.Vector3(1, 0, 0).addScaledVector(axis, -axis.x);
    if (zero.lengthSq() < 0.01) zero.set(0, 0, 1).addScaledVector(axis, -axis.z);
    zero.normalize();
    const quarter = axis.clone().cross(zero),
      angle = Math.atan2(radial.dot(quarter), radial.dot(zero)),
      k = Math.round(angle / STEP),
      off = k * STEP - angle;
    if (radius * Math.abs(off) > reach) return free;
    const turn = new T.Quaternion().setFromAxisAngle(axis, off),
      on = radial.applyQuaternion(turn),
      lying = bay === 'sph' && Math.abs(axis.y) < 0.5,
      point = body.position.clone().add(on).addScaledVector(axis, along),
      middle = body.position.clone().addScaledVector(on, 1.02);
    return {
      point,
      normal: free.normal.applyQuaternion(turn),
      marks: [
        {
          label: k % 2 ? '45°' : !lying ? ((k * 45 + 360) % 360) + '°' : k % 4 ? '中央' : '水平',
          from: middle.clone().addScaledVector(axis, -half),
          to: middle.addScaledVector(axis, half)
        }
      ]
    };
  }
  // A flat or curved face: across it to the centre plane of the craft (x = 0) or of the body.
  const slide = new T.Vector3(1, 0, 0).addScaledVector(at.normal, -at.normal.x);
  if (slide.lengthSq() < 0.25) return free;
  const planes = [...new Set([0, Math.abs(body.position.x) < 1e-3 ? 0 : body.position.x])],
    plane = planes.reduce((a, b) => (Math.abs(b - at.point.x) < Math.abs(a - at.point.x) ? b : a));
  slide.multiplyScalar((plane - at.point.x) / slide.x);
  if (slide.length() > reach) return free;
  const moved = onSkin({point: at.point.clone().add(slide), normal: at.normal.clone()});
  if (!moved || Math.abs(moved.point.x - plane) > 1e-3) return free;
  const line = axis.clone();
  if (Math.abs(line.x) > 0.5) line.set(0, 0, 1).applyQuaternion(body.rotation);
  return {
    point: moved.point.clone().setX(plane),
    normal: moved.normal.clone(),
    marks: [
      {
        label: '中央',
        from: moved.point.clone().setX(plane).addScaledVector(line, -half),
        to: moved.point.clone().setX(plane).addScaledVector(line, half)
      }
    ]
  };
}
/**
 * How far along the body's axis a shown pose has to move for an end of the carried part to be level with an
 * end of the body, or the two middles; null when none lies within `reach`.
 */
export function snapLength(
  body: SkinBody,
  held: Shaped,
  pose: PlacementPose,
  reach: number
): {shift: number; label: string} | null {
  const axis = axisOf(body),
    [x, y, z] = spec(held).size,
    extent = [new T.Vector3(x, 0, 0), new T.Vector3(0, y, 0), new T.Vector3(0, 0, z)].reduce(
      (sum, v) => sum + Math.abs(v.applyQuaternion(pose.q).dot(axis)) / 2,
      0
    ),
    middle = pose.pos.clone().sub(body.position).dot(axis),
    half = spec(body.part).size[1] / 2,
    options = [
      {shift: half - extent - middle, label: '端ぞろえ'},
      {shift: -half + extent - middle, label: '端ぞろえ'},
      {shift: -middle, label: 'まん中'}
    ].sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift));
  return Math.abs(options[0].shift) <= reach ? options[0] : null;
}
/** The half span a control surface keeps from a wing's middle, and the places along the edge that attract it. */
export function trailingEdge(
  wing: Shaped,
  held: Shaped,
  x: number,
  reach: number
): {x: number; label: string} {
  const span = spec(wing).size[0] / 2,
    room = Math.max(0, span - spec(held).size[0] / 2),
    at = T.MathUtils.clamp(x, -room, room);
  // The tip and the root: a surface pushed near an end stands flush with it.
  if (room - Math.abs(at) <= reach) return {x: (at < 0 ? -1 : 1) * room, label: '端ぞろえ'};
  return Math.abs(at) <= reach ? {x: 0, label: 'まん中'} : {x: at, label: ''};
}
/**
 * The pose of a skin part on a contact. A part that declares only sideways nodes and no mount (the engine
 * pylon) hangs by the last of them, its length along the parent's.
 */
export function skinPose(held: Shaped, body: SkinBody, at: SkinPoint, vertical?: T.Vector3): PlacementPose {
  const d = spec(held),
    own = d.surfaceMount || d.stackDiameters ? undefined : d.attachmentNodes?.at(-1),
    definition =
      own && !isStackEnd(held, nodes(held).length - 1)
        ? {...d, surfaceMount: own, surfaceUp: [0, 1, 0] as const}
        : d;
  return bodyHitPose(
    definition,
    {definition: spec(body.part), position: body.position, rotation: body.rotation},
    at.point,
    at.normal,
    vertical
  );
}
/** Up to this far (°) from the top of the body a fin stands up; further down the side it sticks out. */
const FIN_STANDS = 65,
  /** The most a standing fin leans outward (°), as the twin fins of a fighter do. */
  FIN_LEAN = 18;
/**
 * The turn that stands a fin up on a lying body where the skin already slopes away, or on the tip of a wing (a
 * winglet); null to leave it square to the skin.
 */
export function standing(normal: T.Vector3, axis: T.Vector3, onWing = false): T.Quaternion | null {
  if (Math.abs(axis.y) > 0.5) return null;
  const pole = new T.Vector3(0, normal.y < -0.3 ? -1 : 1, 0).projectOnPlane(axis).normalize(),
    out = normal.clone().projectOnPlane(axis).normalize(),
    slope = T.MathUtils.radToDeg(pole.angleTo(out));
  if (slope <= FIN_LEAN || (slope > FIN_STANDS && !onWing)) return null;
  const about = new T.Vector3().crossVectors(out, pole).normalize();
  return new T.Quaternion().setFromAxisAngle(about, T.MathUtils.degToRad(slope - FIN_LEAN));
}
const KEYS: Record<string, readonly [axis: 0 | 1 | 2, sign: 1 | -1]> = {
  KeyW: [0, 1],
  KeyS: [0, -1],
  KeyA: [1, 1],
  KeyD: [1, -1],
  KeyQ: [2, 1],
  KeyE: [2, -1]
};
export const isTurnKey = (code: string): boolean => code in KEYS;
/**
 * The turn of one key press on a carried part, about the hall's own axes: W/S tip it forwards and back, A/D
 * turn it on the spot, Q/E lean it sideways. A stack body goes by quarters, anything else by 15 degrees;
 * with Shift by 15 and 5.
 */
export function turnStep(held: Shaped, code: string, fine: boolean): T.Quaternion {
  const {axis, degrees} = turnOf(held, code, fine);
  return new T.Quaternion().setFromAxisAngle(
    new T.Vector3().setComponent(axis, 1),
    (degrees * Math.PI) / 180
  );
}
/** The same press in numbers: the axis of the hall it goes about, and the degrees with their sign. */
export function turnOf(held: Shaped, code: string, fine: boolean): {axis: 0 | 1 | 2; degrees: number} {
  const [axis, sign] = KEYS[code];
  return {axis, degrees: sign * (seatOf(held) === 'ends' ? (fine ? 15 : 90) : fine ? 5 : 15)};
}
const TURNED = ['前後に', 'その場で', '横に'] as const;
/** How far something has been turned by the keys: 「前後に 15° · 横に −5°」; '' where it stands as before. */
export const turnedWords = (degrees: readonly number[]): string =>
  degrees
    .flatMap((d, axis) => {
      const left = ((((d + 180) % 360) + 360) % 360) - 180;
      return left ? [TURNED[axis] + ' ' + String(left === -180 ? 180 : left).replace('-', '−') + '°'] : [];
    })
    .join(' · ');
