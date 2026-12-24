import test from 'node:test';
import assert from 'node:assert/strict';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {limitShape, withEnd, withSection} from '../dist/shape-fit.js';
import {withStation} from '../dist/shape.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {bodySkin, stationAt, wingSkin} from '../dist/shape-skin.js';
import {canWarp, warpFrom} from '../dist/shape-warp.js';

const card = id => SHAPE_CARDS.find(c => c.id === id).shape,
  mesh = shape => {
    const [{geometry}] = buildSkin(shape, {}, 1);
    return {position: geometry.getAttribute('position').array, normal: geometry.getAttribute('normal').array};
  },
  pulled = (from, to) => {
    const {position, normal} = mesh(from),
      out = {position: new Float32Array(position.length), normal: new Float32Array(normal.length)};
    warpFrom(from, position, normal).to(to, out.position, out.normal);
    return out;
  },
  far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);
test('a skin that is not pulled stays where it is, to the tenth of a millimetre', () => {
  for (const {shape, id} of SHAPE_CARDS) {
    const {position, normal} = mesh(shape),
      out = pulled(shape, shape);
    assert.ok(far(position, out.position) < 3e-4, id + ' ' + far(position, out.position));
    assert.ok(far(normal, out.normal) < 1e-3, id + ' normals ' + far(normal, out.normal));
  }
});
test('a pulled point keeps its place on the shape: as far out, as far along', () => {
  const tank = card('tank'),
    tail = card('tail'),
    point = (p, i) => ({x: p[i], y: p[i + 1], z: p[i + 2]});
  for (const [from, raw] of [
    [tank, {...tank, length: 3.4}],
    [tank, withEnd(tank, 'front', {w: 2, h: 1.5, n: 4})],
    [tail, {...tail, shift: [0, -0.1], length: 4}]
  ]) {
    const to = limitShape(raw),
      {position, normal} = pulled(from, to),
      base = mesh(from).position,
      a = bodySkin(from),
      b = bodySkin(to);
    for (let i = 0; i < position.length; i += 3) {
      if (a.at(base[i + 1]).w < 0.05) continue;
      assert.ok(Math.abs(a.implicit(point(base, i)) - b.implicit(point(position, i))) < 5e-3);
      assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-3);
    }
  }
  const wing = card('wing'),
    wide = limitShape({...wing, span: 5, sweep: 0.6, root: 2.6, tip: 0.7}),
    out = pulled(wing, wide).position,
    was = mesh(wing).position;
  for (let i = 0; i < out.length; i += 3) {
    const a = wingSkin(wing).locate(point(was, i)),
      b = wingSkin(wide).locate(point(out, i));
    if (a.s < 0 || a.s > 1) continue;
    assert.ok(Math.abs(a.s - b.s) < 1e-3 && Math.abs(a.x - b.x) < 1e-3);
  }
});
test('what changes the make of a skin is not pulled', () => {
  const wing = card('wing'),
    tank = card('tank');
  assert.ok(canWarp(tank, {...tank, length: 9}));
  assert.ok(!canWarp(tank, {...tank, caps: {front: {length: 1, blunt: 0, droop: 0}}}));
  assert.ok(!canWarp(wing, {...wing, cuts: []}));
  assert.ok(!canWarp(wing, {...wing, camber: 0.04}));
});
test('a body with sections between its ends is pulled by them', () => {
  const tank = card('tank'),
    base = limitShape(withStation(tank, {...stationAt(tank, 0.5), w: 0.8, h: 0.9})),
    to = limitShape(withSection(base, 0, {at: 0.62, w: 1.7, h: 1.6, shift: [0, 0.2]})),
    {position} = pulled(base, to),
    was = mesh(base).position,
    [a, b] = [bodySkin(base), bodySkin(to)];
  assert.ok(canWarp(base, to));
  for (let i = 0; i < position.length; i += 3) {
    const v = p => ({x: p[i], y: p[i + 1], z: p[i + 2]});
    assert.ok(Math.abs(a.implicit(v(was)) - b.implicit(v(position))) < 5e-3);
  }
  assert.ok(!canWarp(base, tank), 'another number of sections is another mesh');
});
