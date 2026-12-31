// The two parts that push with light: their figures, that nothing tells of them, and how they look and sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {PARTS, spec} from '../dist/catalog.js';
import {HIDDEN_PARTS} from '../dist/kompeito.js';
import {choicesFor} from '../dist/craft-exchange.js';
import {CraftBuilder} from '../dist/craft-builder.js';
import {
  createEnginePlume,
  enginePlumeKind,
  setPlumeAmbient,
  updateEnginePlume
} from '../dist/engine-plume.js';
import {FACE_RADIUS, WHEEL_PITCH, airPath, airReach} from '../dist/light-beam.js';
import {AIR_TAKES} from '../dist/light-burns.js';
import {fitLightParts, updateLightParts, wheelSpeed} from '../dist/light-parts.js';
import {steadyMix} from '../dist/sound-mix.js';
import {engineKind} from '../dist/sound-ear.js';
import {onShelves} from '../dist/library-plan.js';
import {extract} from '../tools/i18n-extract.mjs';

const {lightDrive: drive, kompeitoTank: tank} = PARTS;
test('what leaves the drive leaves at the speed of light, and a tank lasts a crossing', () => {
  assert.ok(Math.abs(drive.isp * 9.81 - 299792458) < 10);
  assert.equal(drive.ispSeaLevel, drive.isp);
  const flow = drive.thrust / (drive.isp * 9.81),
    hours = tank.fuel / flow / 3600;
  assert.ok(Math.abs(flow - 0.001668) < 1e-5, `${flow} kg/s`);
  assert.ok(hours > 16 && hours < 17, `${hours} h`);
  assert.ok(drive.grains && tank.grains);
  // Heavier for its size than a tank of liquid when empty (its racks), and hardly heavier when full.
  const box = tank.size[0] * tank.size[1] * tank.size[2];
  assert.ok(tank.mass / box > 90 && tank.mass / box < 125, `${tank.mass / box} kg/m³`);
  assert.ok(tank.fuel <= 0.1 * tank.mass);
  for (const [type, d] of Object.entries(PARTS)) assert.ok(!d.grains || HIDDEN_PARTS.has(type), type);
});
test('nobody is told of them: not in the catalogue, not as an exchange, not in a hint', async () => {
  for (const type of HIDDEN_PARTS) assert.equal(PARTS[type].hidden, 'earned', type);
  const c = new CraftBuilder('vab'),
    pod = c.root('capsuleWide', [0, 9, 0]),
    engine = c.join(pod, 'engineVacLarge');
  assert.ok(choicesFor(c.done(), engine.id).every(({type}) => !HIDDEN_PARTS.has(type)));
  // The words stand where the parts are named and nowhere that a player is taught or guided.
  for (const [text, where] of await extract())
    if (/コンペイトウ|光子|つぶ発電/.test(text))
      for (const file of where)
        assert.doesNotMatch(
          file,
          /help|hint|guide|search|lesson|first-|wish|farther|foresight|aims/,
          `${file}: ${text}`
        );
});
test('on the shelf, once earned, each kind has a heading of its own', () => {
  const rows = onShelves([...HIDDEN_PARTS].map(type => [type, PARTS[type]]));
  assert.deepEqual(
    rows.map(r => r.button + ' / ' + r.heading),
    [
      '胴体・タンク / タンク',
      'ロケット / 推力フレーム',
      'ロケット / 光で進む',
      '分離・結合 / 分かれて回る船',
      '電気・熱 / 電源'
    ]
  );
});
test('no flame: a glow at the face, and air that glares as far as it takes the light', () => {
  assert.equal(enginePlumeKind(drive), 'light');
  const beam = createEnginePlume(drive);
  assert.ok(Math.abs(beam.position.y + drive.size[1] / 2) < 0.01);
  assert.equal(beam.scale.x, FACE_RADIUS);
  setPlumeAmbient(1, 101325);
  updateEnginePlume(beam, drive.thrust, false);
  assert.ok(beam.visible);
  assert.ok(Math.abs(airPath(101325) - 8163) < 10, 'about 8 km at the sea');
  assert.equal(beam.scale.y, airReach(101325));
  assert.ok(Math.abs(airPath(101325) * AIR_TAKES * 1.225 - 1) < 1e-9, 'by the rule by which it burns');
  setPlumeAmbient(2, 0);
  assert.equal(beam.material.uniforms.uVacuum.value, 1, 'in space the column is not drawn');
  setPlumeAmbient(9, 0);
  updateEnginePlume(beam, 0, true);
  assert.equal(beam.visible, false);
});
/** The named nodes of a model and where they stand. */
const nodesOf = file => {
  const data = readFileSync(new URL('../src/assets/parts/' + file, import.meta.url));
  return JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12))).nodes;
};
test('nineteen wheels stand where the light is drawn, at both levels', () => {
  for (const file of ['lightDrive.glb', 'lightDrive.lod1.glb']) {
    const wheels = nodesOf(file).filter(n => /^Wheel\d+$/.test(n.name));
    assert.equal(wheels.length, 19, file);
    for (const {translation: [x, , z] = [0, 0, 0]} of wheels) {
      const r = z / ((WHEEL_PITCH * Math.sqrt(3)) / 2),
        q = x / WHEEL_PITCH - r / 2;
      assert.ok(Math.abs(r - Math.round(r)) < 1e-3 && Math.abs(q - Math.round(q)) < 1e-3, `${x} ${z}`);
    }
  }
  for (const file of [
    'kompeitoTank.glb',
    'kompeitoTank.lod1.glb',
    'kompeitoGenerator.glb',
    'kompeitoGenerator.lod1.glb'
  ])
    assert.ok(nodesOf(file).some(n => n.name === 'Grains'));
});
test('the wheels turn while it burns and run down; the grains stand as high as the tank is full', () => {
  const o = new T.Group(),
    visual = new T.Group(),
    wheel = new T.Group(),
    grains = new T.Group();
  wheel.name = 'Wheel0';
  grains.name = 'Grains';
  visual.add(wheel, grains);
  fitLightParts(o, visual, 0.5);
  assert.equal(grains.scale.y, 0.5);
  for (let t = 0; t < 5; t += 0.05) updateLightParts(o, t, 1, 0.25);
  const turned = wheel.rotation.y;
  assert.ok(wheelSpeed(o) > 3 && turned !== 0);
  assert.equal(grains.scale.y, 0.25);
  // A paused flight stands still.
  updateLightParts(o, 4.95, 1, 0.25);
  const paused = wheel.rotation.y;
  updateLightParts(o, 4.95, 1, 0.25);
  assert.equal(wheel.rotation.y, paused);
  for (let t = 5; t < 12; t += 0.05) updateLightParts(o, t, 0, 0);
  assert.ok(wheelSpeed(o) < 0.01);
  assert.equal(grains.visible, false);
  assert.equal(wheelSpeed(new T.Group()), null);
});
test('in space it hums in the hull, in air the air roars; a flame it has not', () => {
  assert.equal(engineKind({type: 'lightDrive'}), 'light');
  assert.equal(spec({type: 'lightDrive'}), drive);
  const heard = density =>
    steadyMix({
      engines: [{kind: 'light', thrust: 500e3, rated: 500e3, own: true, distance: 0}],
      density,
      speed: 0,
      entry: 0,
      chute: 0,
      rolling: 0,
      soft: false,
      jets: 0,
      sailing: null,
      under: false,
      pad: false,
      eye: 20,
      warp: 1
    }).map(s => s.name);
  assert.deepEqual(heard(0), ['engine-hull']);
  assert.ok(heard(1.2).includes('engine-solid') && !heard(1.2).includes('engine-liquid'));
});
