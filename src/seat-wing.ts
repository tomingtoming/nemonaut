// The tail or the fin of the guide (first-craft.ts) put on a craft at the place it is offered for, as a click there does.
// Pure.
import * as T from 'three';
import type {FlightPart} from './core.js';
import {spec} from './catalog.js';
import {partOf} from './first-craft.js';
import {partRotation} from './part-frame.js';
import {completeShapes} from './reshape.js';
import {skinPose} from './smart-snap.js';
import {symmetricParts} from './symmetry-placement.js';

export function seatWing(parts: readonly FlightPart[], what: 'tail' | 'fin'): FlightPart[] | null {
  const next = partOf('plane', what, parts),
    at = next?.at,
    out = next?.out;
  if (!next || !at || !out) return null;
  const on = parts.find(
    p =>
      !spec(p).wing &&
      !spec(p).wheel &&
      Math.abs(p.p[0]) < 0.2 &&
      Math.abs(p.p[2] - at.z) <= spec(p).size[1] / 2 + 1e-6 &&
      (p.shape?.kind === 'body' || !!spec(p).control || !!spec(p).thrust)
  );
  if (!on) return null;
  try {
    const held = {type: next.type, shape: next.shape},
      pose = skinPose(
        held,
        {part: on, position: new T.Vector3(...on.p), rotation: partRotation(on)},
        {point: at, normal: out},
        what === 'tail' ? new T.Vector3(0, 1, 0) : undefined
      );
    return completeShapes([
      ...parts,
      ...symmetricParts(
        [...parts],
        held,
        {...pose, parent: on.id, attachment: {mode: 'surface'}},
        next.copies,
        'sph'
      )
    ]);
  } catch {
    return null;
  }
}
