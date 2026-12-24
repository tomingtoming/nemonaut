import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {Flight, validateCraft} from '../dist/core.js';
import {frozenLivery} from '../dist/craft-livery.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {isPaintId} from '../dist/paint.js';
import {readLivery} from '../dist/livery-plan.js';
import {marksOf, paintWith} from '../dist/marks.js';
import {dividePaint, joinPaint, readSave, saveText} from '../dist/paint-save.js';
import {altitude} from '../dist/planet.js';
import {surfaceVelocity} from '../dist/surface-frame.js';
import {CLEAN, flownCode, flownRows, neverFlown, paintFlown, readFlown} from '../dist/flown.js';
import {watchFlown, wearOn} from '../dist/flown-watch.js';

const burnt = {
    ...CLEAN,
    scorch: 0.8,
    wind: [0, -1, 0],
    behind: 2.3,
    wide: 1.2,
    dust: 0.4,
    ground: 'regolith',
    up: [0, 0, 1],
    salt: 1,
    level: -1.25
  },
  mark = {kind: 'text', text: '星*^|%', at: [0, 0], side: 1, turn: 0, size: 0.2, long: 8, ink: 1},
  livery = frozenLivery(preset('rocket'), 'NEMO')[1].paint;

test('A history comes back from the paint, before marks and livery; what is not one is refused', () => {
  const paint = paintFlown(paintWith(livery, [mark]), burnt),
    f = readFlown(paint);
  assert.ok(isPaintId(paint));
  assert.ok(Math.abs(f.scorch - 0.8) < 0.04 && f.ground === 'regolith' && f.salt === 1 && f.level === -1.25);
  assert.deepEqual(f.wind, [0, -1, 0]);
  assert.ok(f.behind === 2.3 && f.wide === 1.2);
  assert.equal(marksOf({paint})[0].text, '星*^|%');
  assert.deepEqual(readLivery(paint), readLivery(livery));
  assert.equal(flownCode(CLEAN), '');
  assert.equal(paintFlown(paint, CLEAN), paintWith(livery, [mark]));
  assert.ok(flownCode({...burnt, level: -999, wind: [-1, -1, -1]}).length <= 60);
  for (const bad of [
    '^',
    '^^',
    '^x^',
    '^99.0.0.0.0.0.0.0.0.0.0.0^',
    '^1.0.0.0.0.0.7.0.0.0.0.0^',
    '^1^' + livery
  ])
    assert.equal(isPaintId(bad), false, bad);
});
test('A save divides the paint: the build before reads one part, this one both', () => {
  // What r7 (49ce8ede) takes for a paint.
  const old = /^!?L1\|[a-z]{1,16}\|[0-9a-f]{18}\|[0-3]n?u?e?\|\d{1,3}\.\d{1,3}\.\d{1,3}\|/;
  for (const whole of [
    livery,
    livery.replace(/^(L1\|[^|]+\|[^|]+\|\dn?u?e?)/, '$1w90'),
    paintWith(livery, [mark]),
    paintFlown(paintWith(livery.replace(/^(L1\|[^|]+\|[^|]+\|\dn?u?e?)/, '$1w0'), [mark]), burnt),
    paintWith(undefined, [mark]),
    paintFlown(undefined, burnt),
    'atlas-orange'
  ]) {
    assert.ok(isPaintId(whole), whole);
    const {paint, more} = dividePaint(whole);
    assert.ok(paint === '' || paint === 'atlas-orange' || old.test(paint), paint);
    assert.equal(joinPaint(paint || undefined, more), whole);
  }
  const parts = preset('rocket');
  parts[1].paint = paintFlown(paintWith(livery, [mark]), burnt);
  const text = saveText({nested: [{parts}]}),
    raw = JSON.parse(text).nested[0].parts[1];
  assert.match(raw.paint, old);
  assert.ok(raw.paintMore.startsWith('^'));
  assert.deepEqual(readSave(text).nested[0].parts, JSON.parse(JSON.stringify(parts)));
  assert.equal(validateCraft({version: 1, parts: readSave(text).nested[0].parts})[1].paint, parts[1].paint);
});
test('A rest that is damaged is left out; the part and its paint stay', () => {
  for (const more of ['x', '^1^', '*9*', 'w999999', 5, null, '^1.0.0.0.0.0.7.0.0.0.0.0^', 'a'.repeat(5000)])
    assert.deepEqual(readSave(JSON.stringify({type: 'tank', paint: livery, paintMore: more})), {
      type: 'tank',
      paint: livery
    });
  // An older build painted the craft anew and kept what it did not know.
  assert.equal(joinPaint('atlas-orange', 'w90'), 'atlas-orange');
  assert.equal(readSave('{"__proto__": {"a": 1}, "b": 2}').a, undefined);
});
test('What is built anew is clean: designs, craft files and every take-off', () => {
  const parts = frozenLivery(preset('rocket'), 'NEMO').map(p => ({...p, paint: paintFlown(p.paint, burnt)})),
    clean = list => list.every(p => !p.paint?.includes('^'));
  assert.ok(!clean(parts));
  assert.ok(clean(neverFlown(parts)));
  assert.ok(clean(saveCraft(parts, 'x').parts));
  assert.ok(clean(loadCraft({...saveCraft(parts, 'x'), parts})));
  assert.ok(clean(frozenLivery(parts, 'NEMO')));
});
test('A flight keeps its history through its save and through staging', () => {
  const f = new Flight(frozenLivery(preset('returner'), 'NEMO'), 'orbit');
  for (const p of f.parts) p.paint = paintFlown(p.paint, burnt);
  const loaded = loadFlight(readSave(saveText(saveFlight(f))));
  assert.ok(loaded.parts.every(p => readFlown(p.paint)?.salt === 1));
  for (let i = 0; i < 3; i++) loaded.stageNext();
  assert.ok(loaded.detached.length > 0);
  for (const child of loaded.detached) assert.ok(child.parts.every(p => readFlown(p.paint)?.salt === 1));
  loaded.dispose();
  f.dispose();
});
test('A launch from the pad leaves soot, no dust and no scorch', () => {
  const f = new Flight(frozenLivery(preset('rocket'), 'NEMO'), 'land');
  f.throttle = 1;
  f.stageNext();
  for (let i = 0; i < 20 * 60; i++) {
    f.step(1 / 60);
    watchFlown(f);
  }
  const all = f.parts.map(p => readFlown(p.paint) ?? CLEAN);
  assert.ok(
    all.every(h => h.soot > 0.1 && h.soot < 0.4 && h.dust === 0 && h.scorch === 0 && h.salt === 0),
    JSON.stringify(all[0])
  );
  f.dispose();
});
test('A capsule that comes home is scorched on the side it met the air with', () => {
  const f = new Flight(frozenLivery(preset('returner'), 'NEMO'), 'orbit');
  for (let i = 0; i < 3; i++) f.stageNext();
  for (const child of f.detached) child.dispose();
  f.detached = [];
  f.throttle = 0;
  f.sas = true;
  f.sasMode = 'retrograde';
  f.navigationFrame = 'surface';
  // Out of a low orbit (the pad is the origin).
  f.pos.set(0, 70000, 0);
  f.vel
    .copy(surfaceVelocity(f.pos, f.universalTime))
    .setLength(2180)
    .add(new T.Vector3(0, -350, 0));
  f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), f.vel.clone().negate().normalize());
  f.omega.set(0, 0, 0);
  for (let i = 0; i < 400 * 30 && !f.crashed && altitude(f.pos) > 3000; i++) {
    f.step(1 / 30);
    watchFlown(f);
  }
  const scorched = f.parts.map(p => readFlown(p.paint)).filter(h => h?.scorch > 0.2);
  assert.ok(scorched.length > 0, f.parts.map(p => p.type + ' ' + p.paint?.slice(0, 40)).join('\n'));
  assert.ok(
    scorched.every(h => h.wind[1] < -0.8),
    JSON.stringify(scorched)
  );
  // The shield met it first; the capsule stands behind.
  const of = type => readFlown(f.parts.find(p => p.type.startsWith(type)).paint);
  assert.ok(of('heatShield').behind < 0.5 && of('capsule').behind > of('heatShield').behind + 0.3);
  f.dispose();
});
test('Dust comes from open ground near by, salt from the sea; each settles low', () => {
  const p = {...preset('rocket')[1], p: [0, 5, 0], r: [0, 0, 0]},
    now = {
      wind: new T.Vector3(0, 1, 0),
      up: new T.Vector3(0, 1, 0),
      height: 3,
      air: 0,
      thrust: 1,
      speed: 1,
      touching: false,
      afloat: false,
      ground: 'regolith'
    },
    cold = {flux: 0, temperature: 288, ablated: 0},
    low = wearOn(CLEAN, p, now, 1, cold, 0, 2),
    high = wearOn(CLEAN, p, now, 1, cold, 6, 2);
  assert.ok(low.dust > 5 * high.dust && low.ground === 'regolith');
  assert.equal(wearOn(CLEAN, p, {...now, ground: null}, 1, cold, 0, 2).dust, 0, 'not on paving');
  assert.equal(wearOn(CLEAN, p, now, 1, cold, 0, 40).dust, 0, 'not from up there');
  const wet = {...now, thrust: 0, ground: null, afloat: true, height: -5};
  let f = CLEAN;
  for (let i = 0; i < 70; i++) f = wearOn(f, p, wet, 1, cold, 0, 0);
  assert.equal(f.salt, 1);
  assert.ok(Math.abs(f.level) < 0.01, `the water stood at ${f.level}`);
  assert.equal(wearOn(CLEAN, p, {...wet, height: 20}, 1, cold, 0, 0), CLEAN, 'the mast stays dry');
  assert.ok(spec(p).size[1] > 0);
});
test('What stands on a skin is told to the shader by its direction and height', () => {
  const rows = flownRows(burnt, new T.Matrix4().elements, [
      {round: Math.PI / 2, y: 1},
      {round: -Math.PI / 2, y: -12}
    ]),
    read = c => [(((c - 1) % 256) / 256) * 2 * Math.PI, Math.floor((c - 1) / 256) * 0.1 - 12.8];
  assert.equal(rows.length, 16);
  assert.ok(Math.abs(read(rows[12])[0] - Math.PI / 2) < 0.03 && Math.abs(read(rows[12])[1] - 1) < 0.06);
  assert.ok(Math.abs(read(rows[13])[0] - 1.5 * Math.PI) < 0.03 && Math.abs(read(rows[13])[1] + 12) < 0.06);
  assert.deepEqual([...rows.slice(14)], [0, 0]);
});
test('The rows of a mesh that is turned in its part point the same way', () => {
  const m = new T.Matrix4().makeRotationX(0.7).setPosition(1, 2, 3),
    rows = flownRows(burnt, m.elements),
    q = new T.Vector3(0.3, -0.4, 0.8),
    inPart = q.clone().applyMatrix4(m),
    height = inPart.dot(new T.Vector3(...burnt.up)) - burnt.level;
  assert.ok(Math.abs(rows[4] * q.x + rows[5] * q.y + rows[6] * q.z + rows[7] - height) < 1e-5);
  const wind = new T.Vector3(rows[0], rows[1], rows[2]).applyMatrix3(new T.Matrix3().setFromMatrix4(m));
  assert.ok(wind.normalize().distanceTo(new T.Vector3(0, -1, 0)) < 1e-5);
});
