// What a part is to another vessel that touches it: the boxes and balls of its colliders, but for the shells. An
// interstage, an engine skirt and a fairing are drawn and flown as one block; to a neighbour that has let go of them
// they are the walls they are, with room for the engine or the payload that stands inside. Pure.
import * as T from 'three';
import type {Part} from './catalog.js';
import {spec} from './catalog.js';
import {partRotation} from './part-frame.js';
import {shellAxis} from './shape-skin.js';
import type {BodyShape, ShellShape} from './shape.js';

/** Kind (0 box, 1 ball), half extents, place and turn in the vessel's frame, as the pair query takes them. */
export type ContactArgs = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
];
/** Slabs round a full wall, and how thick (m) they stand. */
const SLABS = 12,
  THICK = 0.06;
/** The wall of a shell as flat slabs, in the part's own axes. */
function wall(shape: ShellShape): {at: T.Vector3; half: T.Vector3; turn: T.Quaternion}[] {
  const halved = shape.form === 'fairing',
    count = halved ? SLABS / 2 : SLABS,
    front = halved ? shape.front : shape.front,
    rear = halved ? shape.front : shape.rear,
    axis = shellAxis(shape),
    out: {at: T.Vector3; half: T.Vector3; turn: T.Quaternion}[] = [],
    nose = shape.nose?.length ?? 0,
    // A fairing's nose is left out: it closes over nothing that could be struck.
    length = shape.length - nose,
    slant = Math.atan2((rear.w - front.w) / 2, length),
    middle = (front.w + rear.w) / 4;
  for (let i = 0; i < count; i++) {
    const a = halved ? -Math.PI / 2 + ((i + 0.5) * Math.PI) / count : ((i + 0.5) * 2 * Math.PI) / count,
      outward = new T.Vector3(Math.cos(a), 0, Math.sin(a)),
      r = middle * Math.cos(Math.PI / SLABS) - THICK / 2,
      turn = new T.Quaternion()
        .setFromAxisAngle(new T.Vector3(0, 1, 0), -a)
        .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), slant));
    out.push({
      at: outward.multiplyScalar(r).add(new T.Vector3(axis, -nose / 2, 0)),
      half: new T.Vector3(
        THICK / 2,
        length / 2 / Math.cos(slant),
        (Math.min(front.w, rear.w) / 2) * Math.sin(Math.PI / SLABS)
      ),
      turn
    });
  }
  if (shape.form === 'skirt') {
    const across = 0.35 * Math.min(front.w, rear.w);
    out.push({
      at: new T.Vector3(0, -shape.length / 2 + shape.inset, 0),
      half: new T.Vector3(across, THICK / 2, across),
      turn: new T.Quaternion()
    });
  }
  return out;
}
/** Boxes turned against each other that together make a round body: six flat sides. */
const TURNS = 3;
function barrel(shape: BodyShape): {at: T.Vector3; half: T.Vector3; turn: T.Quaternion}[] | null {
  const {front, rear, sections, caps, intake} = shape,
    all = [front, rear, ...(sections ?? [])];
  // Straight and round all the way: anything else is the box of its colliders.
  if (
    intake ||
    all.some(s => s.n > 2.3 || Math.abs(s.w - s.h) > 0.02 * s.w || Math.abs(s.w - front.w) > 0.1 * front.w)
  )
    return null;
  const r = Math.max(front.w, rear.w) / 2,
    // What rounds off an end is left out where it is slim.
    nose = caps?.front ? 0.5 * caps.front.length : 0,
    tail = caps?.rear ? 0.5 * caps.rear.length : 0;
  if (nose + tail > 0.6 * shape.length) return null;
  return Array.from({length: TURNS}, (_, i) => ({
    at: new T.Vector3(0, (tail - nose) / 2, 0),
    half: new T.Vector3(r * Math.cos(Math.PI / 6), (shape.length - nose - tail) / 2, r / 2),
    turn: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), (i * Math.PI) / TURNS)
  }));
}
/** What a shaped part is made of in a contact, in the vessel's frame; null where its colliders tell it well enough. */
export function contactShapes(p: Part): ContactArgs[] | null {
  const {shape, cargoBay} = spec(p),
    pieces =
      shape?.kind === 'shell' ? wall(shape) : shape?.kind === 'body' && !cargoBay ? barrel(shape) : null;
  if (!pieces) return null;
  const own = partRotation(p);
  return pieces.map(({at, half, turn}) => {
    const c = at.applyQuaternion(own).add(new T.Vector3(...p.p)),
      q = own.clone().multiply(turn);
    return [0, half.x, half.y, half.z, c.x, c.y, c.z, q.x, q.y, q.z, q.w];
  });
}
