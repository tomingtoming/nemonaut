import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS} from '../dist/catalog.js';
import {bayRotation} from '../dist/bay-pose.js';
import {instrumentForward, instrumentRotation, usesAxialControls} from '../dist/command-frame.js';

const turned = (type, bay, v) => new T.Vector3(...v).applyQuaternion(bayRotation({type}, bay));
test('the first part of an aircraft or a ship lies nose ahead with its top up', () => {
  const lying = Object.keys(PARTS).filter(
    type =>
      PARTS[type].commandFrame === 'forward' ||
      /^hull|^pontoon|^float|^cargoBay|^light(Cabin|Tail)/.test(type)
  );
  assert.ok(lying.length > 12);
  for (const type of lying) {
    assert.ok(turned(type, 'sph', [0, 1, 0]).z > 0.999, type + ' nose');
    assert.ok(turned(type, 'sph', [0, 0, 1]).y > 0.999, type + ' top');
    assert.ok(turned(type, 'vab', [0, 1, 0]).y > 0.999, type + ' upright in the vertical bay');
  }
});
test('every command part placed first flies ahead, not up or down', () => {
  for (const [type, d] of Object.entries(PARTS)) {
    if (!d.commandFrame) continue;
    const e = new T.Euler().setFromQuaternion(bayRotation({type}, 'sph')),
      parts = [{id: 'a', type, p: [0, 0, 0], r: [e.x, e.y, e.z]}],
      axial = usesAxialControls(parts, PARTS);
    assert.ok(instrumentForward(axial, instrumentRotation(parts, axial, PARTS)).z > 0.999, type);
  }
});
test('gear, masts and dishes stand on their foot in the horizontal bay', () => {
  for (const type of ['nosegear', 'maingearLarge', 'whipAntenna', 'dishLarge', 'parachute', 'probe'])
    assert.ok(turned(type, 'sph', [0, 1, 0]).y > 0.999, type);
  for (const type of ['tank', 'jet', 'decoupler', 'wing'])
    assert.ok(turned(type, 'sph', [0, 1, 0]).z > 0.999, type);
});
