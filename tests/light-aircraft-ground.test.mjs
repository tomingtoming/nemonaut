import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {PARTS, nodes, nodePoint, nodeAxis} from '../dist/catalog.js';
import {bodyUp} from '../dist/celestial.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {partPointToVessel, partDirectionToVessel, partRotation} from '../dist/part-frame.js';
import {nodePlacementRotation} from '../dist/placement-poses.js';
import {lightAircraft} from './fixtures/light-aircraft.mjs';

test("the light aircraft's nose wheel carries no brake; jet gear, main gear and drive wheels do", () => {
  assert.equal(PARTS.lightNosegear.unbraked, true);
  // The jets' landing planner assumes their present braking (about 0.8 g with the nose wheel braked).
  for (const type of ['nosegear', 'nosegearLarge', 'maingear', 'maingearLarge', 'lightMaingear', 'wheel'])
    assert.ok(!PARTS[type].unbraked, type);
});

test('the light aircraft brakes from touchdown speed on all three wheels without nosing over', () => {
  const f = new Flight(lightAircraft(), 'runway', 161700);
  f.stageNext();
  f.brake = false;
  f.throttle = 0;
  for (let i = 0; i < 120; i++) f.step(1 / 120, {});
  f.vel.addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(f.q), 28);
  for (let i = 0; i < 60; i++) f.step(1 / 120, {});
  f.brake = true;
  const speed = () => surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
    start = speed();
  let lowest = 0,
    fewest = 3,
    time = 0;
  while (speed() > 0.5 && time < 20) {
    f.step(1 / 120, {});
    time += 1 / 120;
    const pitch = Math.asin(new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)));
    lowest = Math.min(lowest, (pitch * 180) / Math.PI);
    fewest = Math.min(fewest, f.telemetry.contacts);
  }
  // Before: the braked nose wheel took the load, the nose dropped 5° and the main wheels lifted.
  assert.equal(fewest, 3, 'all wheels stay on the ground');
  assert.ok(lowest > -3, `nose pitch ${lowest.toFixed(2)}°`);
  const deceleration = (start - speed()) / time;
  assert.ok(deceleration > 2.5 && deceleration < 5, `braking ${deceleration.toFixed(2)} m/s²`);
});

test('the light family snaps node to node into the replica: wings, ailerons, tail surfaces and gear', () => {
  const parts = lightAircraft(),
    byId = new Map(parts.map(p => [p.id, p]));
  const placed = new Set();
  for (const child of parts) {
    const parent = byId.get(child.parent);
    if (!parent) continue;
    const rotation = partRotation(child);
    // Every node of the child that would face a matching parent node: the node placement reproduces the pose.
    const fits = nodes(child.type).some(own => {
      const point = partPointToVessel(child, nodePoint(own)),
        normal = partDirectionToVessel(child, nodeAxis(own));
      return nodes(parent.type).some(n => {
        const at = partPointToVessel(parent, nodePoint(n)),
          facing = partDirectionToVessel(parent, nodeAxis(n));
        if (at.distanceTo(point) > 1e-3 || facing.dot(normal) > -0.999) return false;
        const q = nodePlacementRotation(child.type, facing, partRotation(parent)),
          p = at.clone().sub(new T.Vector3(...nodePoint(own)).applyQuaternion(q));
        return p.distanceTo(new T.Vector3(...child.p)) < 1e-3 && Math.abs(q.dot(rotation)) > 0.9999;
      });
    });
    if (fits) placed.add(child.type + '@' + child.p.join(','));
    else if (child.type !== 'lightNose' && child.type !== 'airscrewSmall' && child.type !== 'lightTail')
      assert.fail(`${child.type} at ${child.p} has no node to snap to on ${parent.type}`);
  }
  assert.ok(placed.size >= 13, [...placed].join(' '));
});
