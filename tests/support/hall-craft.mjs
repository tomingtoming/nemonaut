// A craft put together as the hall proposes it, part by part at the places it marks.
import assert from 'node:assert/strict';
import * as T from 'three';
import {spec} from '../../dist/catalog.js';
import '../../dist/sample-craft.js';
import {bayRotation} from '../../dist/bay-pose.js';
import {launchIntoFleet} from '../../dist/launch-fleet.js';
import {hallOf, kindOf, nextPart} from '../../dist/first-craft.js';
import {isStackEnd} from '../../dist/node-pick.js';
import {nodeAvailable, nodePose, occupiedNodes} from '../../dist/attachment-nodes.js';
import {partRotation} from '../../dist/part-frame.js';
import {skinPose} from '../../dist/smart-snap.js';
import {symmetricParts} from '../../dist/symmetry-placement.js';
import {completeShapes} from '../../dist/reshape.js';
import {placementStages} from '../../dist/stage-defaults.js';
import {CraftBuilder} from '../../dist/craft-builder.js';
import {readyToDrive, steerByFront} from '../../dist/wheel-steer.js';

/** Puts one part on as a click on the mark does: on the free end there, or on the skin. */
export function putOn(parts, next, hall) {
  const held = {type: next.type, shape: next.shape},
    q = bayRotation(held, hall),
    e = new T.Euler().setFromQuaternion(q);
  let made;
  if (!parts.length)
    made = [
      {
        id: 'root',
        ...held,
        p: [0, 5, 0],
        r: [e.x, e.y, e.z],
        parent: null,
        stage: 0,
        attachment: {mode: 'free'}
      }
    ];
  else {
    assert.ok(next.at, next.id + ' has a place');
    const used = occupiedNodes(parts),
      end = parts
        .flatMap(p => [0, 1].map(n => ({p, n})))
        .find(
          ({p, n}) =>
            isStackEnd(p, n) &&
            nodeAvailable(used, p.id, n) &&
            nodePose(p, n).position.distanceTo(next.at) < 0.01
        ),
      c = new CraftBuilder(hall);
    c.parts.push(...structuredClone(parts));
    if (end) {
      const parent = c.parts.find(p => p.id === end.p.id);
      c.join(parent, next.shape ?? next.type, {}, end.n, isStackEnd(held, 1 - end.n) ? 1 - end.n : end.n);
    } else if (/^gear/.test(next.type)) {
      const under = c.parts
        .filter(p => p.shape?.kind === 'body' || spec(p).control)
        .find(p => Math.abs(p.p[2] - next.at.z) <= spec(p).size[1] / 2);
      c.place(under, next.type, [next.at.x, next.at.y - spec(held).surfaceMount[1], next.at.z], {
        copies: next.copies
      });
    } else {
      const on = c.parts
          .filter(p => p.shape?.kind === 'body' || spec(p).control || spec(p).thrust)
          .sort(
            (a, b) => new T.Vector3(...a.p).distanceTo(next.at) - new T.Vector3(...b.p).distanceTo(next.at)
          )
          .find(p => {
            const local = next.at
              .clone()
              .sub(new T.Vector3(...p.p))
              .applyQuaternion(partRotation(p).invert());
            return Math.abs(local.y) <= spec(p).size[1] / 2 + 1e-6;
          }),
        axis = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(on)),
        normal = next.at
          .clone()
          .sub(new T.Vector3(...on.p))
          .projectOnPlane(axis)
          .normalize();
      if (next.id === 'screw' || next.id === 'rudder' || next.id === 'house') {
        const y = next.at.y,
          rear = on.p[2] - spec(on).size[1] / 2;
        if (next.id === 'house')
          c.place(on, next.type, [0, y + spec(held).size[2] / 2 - 0.05, next.at.z], {lying: true});
        else if (next.id === 'screw') c.place(on, next.type, [0, y + 0.1, rear - 0.4], {lying: true});
        else {
          c.mount(on, next.type, [0, y, rear + 0.1], [0, -1, 0]);
          c.parts.at(-1).p[2] = rear - 1.4;
        }
      } else {
        const level = Math.abs(normal.x) > 0.8 ? new T.Vector3(Math.sign(normal.x), 0, 0) : normal,
          pose = skinPose(
            held,
            {part: on, position: new T.Vector3(...on.p), rotation: partRotation(on)},
            {point: next.at, normal: level},
            hall === 'sph' && next.id !== 'fin' ? new T.Vector3(0, 1, 0) : undefined
          );
        c.parts.push(
          ...symmetricParts(
            c.parts,
            held,
            {...pose, parent: on.id, attachment: {mode: 'surface'}},
            next.copies,
            hall
          )
        );
      }
    }
    made = c.parts.slice(parts.length);
  }
  const staged = placementStages(parts, made);
  let whole = completeShapes([
    ...parts.map((p, k) => ({...p, stage: staged.parts[k].stage})),
    ...staged.created
  ]);
  whole =
    steerByFront(
      whole,
      made.map(p => p.id)
    ) ?? whole;
  return whole;
}
/** Everything that is proposed for a kind of craft, one after the other, on what stands there already. */
export function follow(kind, start = []) {
  const hall = hallOf(kind);
  let parts = [...start];
  const said = [];
  for (let i = 0; i < 20; i++) {
    const next = nextPart(kind, parts);
    if (!next) break;
    assert.ok(!said.includes(next.id), next.id + ' is asked for once');
    said.push(next.id);
    parts = putOn(parts, next, hall);
  }
  assert.equal(nextPart(kind, parts), null);
  assert.equal(kindOf(parts, hall), kind);
  return parts;
}
export const fly = (parts, environment, steps) => {
  const f = launchIntoFleet(null, {parts: [...readyToDrive(parts)], environment, name: 'First'});
  try {
    return steps(f);
  } finally {
    f.dispose();
  }
};
