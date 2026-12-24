import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, defaultShape, nodes, part, spec, typeOnly} from '../dist/catalog.js';
import {SHAPED_PARTS} from '../dist/shape-spec.js';
import {bodySkin, sectionShare, stationAt} from '../dist/shape-skin.js';
import {
  assertShape,
  cutShape,
  isShape,
  mirrorShape,
  normalizeShape,
  sameShape,
  shapeKey,
  withStation,
  withoutStation
} from '../dist/shape.js';
import {createBodyAerodynamics} from '../dist/body-drag.js';
import {validateCraft} from '../dist/core.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {attachmentFit} from '../dist/attachment-profile.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {surfaceHitPose} from '../dist/placement-poses.js';
import {catalogContractErrors} from '../tools/catalog-contract.mjs';

export const round = (d, n = 2) => ({w: d, h: d, n});
export const body = (o = {}) => ({
  kind: 'body',
  length: 3,
  front: round(1.25),
  rear: round(1.25),
  use: 'tank',
  ...o
});
export const wing = (o = {}) => ({
  kind: 'wing',
  span: 4,
  root: 2,
  tip: 1,
  sweep: 0.35,
  thick: [0.12, 0.1],
  camber: 0,
  hand: 1,
  tipStyle: 'round',
  fillet: 0.1,
  cuts: [],
  ...o
});
const FLAP = {key: 'f', role: 'flap', from: 0.1, to: 0.5, chord: 0.25},
  AILERON = {key: 'a', role: 'aileron', from: 0.55, to: 0.95, chord: 0.25};
const shaped = (type, shape) => ({...part(type), shape});

test('stock parts are read as their own catalogue entries, and a new one has no shape key', () => {
  for (const type of Object.keys(PARTS)) {
    assert.equal(spec(part(type)), PARTS[type]);
    assert.equal('shape' in part(type), false);
  }
  assert.throws(() => validateCraft({version: 1, parts: [{...part('tank'), shape: body()}]}), /形/);
});

test('every shaped type has a valid default, whose figures keep the catalogue contract', () => {
  const parts = Object.fromEntries(
    Object.keys(SHAPED_PARTS).map(type => {
      assert.ok(isShape(defaultShape(type)), type);
      assert.ok(sameShape(part(type).shape, defaultShape(type)));
      return [type, spec(typeOnly(type))];
    })
  );
  assert.deepEqual(catalogContractErrors(parts), []);
});

test('shapes outside the limits, with unknown keys or of the wrong kind are refused', () => {
  const bad = [
    null,
    [],
    {},
    {kind: 'ball'},
    body({length: 0}),
    body({length: 21}),
    body({length: NaN}),
    body({length: '3'}),
    body({front: round(0.1)}),
    body({front: {w: 4, h: 0.5, n: 2}}),
    body({front: round(1, 30)}),
    body({shift: [5, 0]}),
    body({shift: [0]}),
    body({use: 'bomb'}),
    body({fill: 1.2}),
    body({use: 'empty', fill: 0.5}),
    body({extra: 1}),
    body({caps: {front: {length: 3, blunt: 1, droop: 0}}}),
    body({caps: {front: {length: 1, blunt: 1, droop: 2}}}),
    body({slope: {front: {w: 1, h: 1, x: 0}}}),
    wing({span: 40}),
    wing({tip: 0.05}),
    wing({hand: 0}),
    wing({thick: [0.1]}),
    wing({cuts: [FLAP, FLAP]}),
    wing({cuts: [FLAP, {...AILERON, from: 0.4}]}),
    wing({cuts: [{...FLAP, chord: 0.9}]}),
    wing({cuts: [{...FLAP, key: '<b>'}]}),
    wing({cuts: [{...FLAP, role: 'sail'}]})
  ];
  for (const shape of bad) assert.equal(isShape(shape), false, JSON.stringify(shape));
  assert.throws(() => validateCraft({version: 1, parts: [shaped('shapedBody', wing())]}));
  assert.throws(() => validateCraft({version: 1, parts: [shaped('shapedBody', undefined)]}));
});

test('the canonical form is stable, and equal shapes have one key whatever their key order', () => {
  const a = body({fill: 1, shift: [0, 0], caps: {}, crease: undefined}),
    b = {use: 'tank', rear: {n: 2, h: 1.2500001, w: 1.25}, front: round(1.25), length: 3, kind: 'body'};
  assert.equal(shapeKey(a), shapeKey(b));
  assert.deepEqual(normalizeShape(normalizeShape(a)), normalizeShape(a));
  assert.ok(isShape(normalizeShape(a)));
  assert.equal(spec(shaped('shapedBody', a)), spec(shaped('shapedBody', b)), 'one definition');
  for (const s of [
    body({shift: [0.1, 0.2], slope: {front: {w: 0.1, h: 0, x: 0.05, z: 0}}}),
    wing({cuts: [FLAP]})
  ]) {
    assert.ok(sameShape(mirrorShape(mirrorShape(s)), s));
    assert.equal(sameShape(mirrorShape(s), s), false);
  }
});

test('shapes survive a file: saved, parsed and loaded they are the same', () => {
  const w = wing({cuts: [FLAP]}),
    root = shaped('shapedBody', body({caps: {front: {length: 0.8, blunt: 0.4, droop: 0.1}}})),
    panel = {...shaped('shapedWing', w), parent: root.id, attachment: {mode: 'surface'}},
    flap = {...shaped('shapedSurface', cutShape(w, FLAP)), parent: panel.id},
    loaded = loadCraft(JSON.parse(JSON.stringify(saveCraft([root, panel, flap], 'x'))));
  assert.deepEqual(
    loaded.map(p => p.shape),
    [root.shape, w, flap.shape]
  );
  assert.throws(
    () =>
      validateCraft({version: 1, parts: [root, panel, {...flap, shape: cutShape(w, {...FLAP, to: 0.6})}]}),
    /動翼/
  );
  assert.throws(
    () => validateCraft({version: 1, parts: [root, panel, flap, {...flap, id: 'again'}]}),
    /動翼/
  );
  // Broken off, it stands on its own; and a wing keeps the gap of a surface it has lost.
  validateCraft({version: 1, parts: [{...flap, parent: null}]});
  validateCraft({version: 1, parts: [root, panel]});
});

test('a shaped body with the measures of a stock tank weighs, holds and drags as that tank', () => {
  for (const type of ['tankSmall', 'tank', 'tankLarge']) {
    const [d, length] = PARTS[type].size,
      p = shaped('shapedBody', body({length, front: round(d), rear: round(d)})),
      own = spec(p),
      near = (a, b, share) => assert.ok(Math.abs(a - b) <= share * b, `${type}: ${a} for ${b}`);
    near(own.fuel, PARTS[type].fuel, 0.002);
    near(own.mass, PARTS[type].mass, 0.25);
    const drag = [createBodyAerodynamics([p]), createBodyAerodynamics([part(type)])];
    for (const wind of [new T.Vector3(0, 1, 0), new T.Vector3(0, -1, 0), new T.Vector3(1, 0, 0)])
      for (const mach of [0.3, 1.2, 3])
        near(drag[0].dragArea(wind, mach), drag[1].dragArea(wind, mach), 0.03);
    for (const d of drag) d.dispose();
  }
});

test('figures follow the geometry: volume of a cone, area and centre of a trapezoid', () => {
  const cone = spec(shaped('shapedBody', body({length: 3, front: round(1), rear: round(2)}))),
    volume = (Math.PI * 3 * (0.25 + 1 + 0.5)) / 3;
  assert.ok(Math.abs(cone.volume - volume) < 2e-3 * volume);
  assert.ok(cone.massCenter[1] < -0.2, 'heavier end behind');
  assert.ok(Math.abs(sectionShare(2) - Math.PI / 4) < 1e-3);
  assert.ok(sectionShare(8) > 0.95 && sectionShare(8) < 1);
  const w = spec(shaped('shapedWing', wing()));
  assert.ok(Math.abs(w.wing - 6) < 1e-9);
  // Span station of the area's centre: (span / 3) (1 + 2λ) / (1 + λ), from the root at -2.
  assert.ok(Math.abs(w.ac[0] + 2 - ((4 / 3) * (1 + 1)) / 1.5) < 2e-3);
  // The control surfaces take their area out of the wing: nothing is counted twice.
  const cut = wing({cuts: [FLAP, AILERON]}),
    pieces = [
      spec(shaped('shapedWing', cut)),
      ...[FLAP, AILERON].map(c => spec(shaped('shapedSurface', cutShape(cut, c))))
    ];
  assert.ok(Math.abs(pieces.reduce((sum, d) => sum + d.wing, 0) - 6) < 0.05);
  // A slender wing is heavier for its area, never weaker than the least.
  const slender = spec(shaped('shapedWing', wing({span: 14, root: 2, tip: 0.8})));
  assert.ok(slender.mass / slender.wing > 1.5 * (w.mass / w.wing));
  assert.ok(slender.breakPressure >= 30000 - 1e-6);
});

test('collision boxes balance about the mass centre and fill the shape', () => {
  for (const p of [
    shaped('shapedBody', body({front: round(0.6), shift: [0, 0.3]})),
    shaped('shapedWing', wing({cuts: [AILERON]})),
    shaped('shapedSurface', cutShape(wing(), FLAP))
  ]) {
    const d = spec(p),
      sum = new T.Vector3();
    for (const b of d.collisionBoxes)
      sum.addScaledVector(
        new T.Vector3(...b.center),
        b.size.reduce((a, c) => a * c)
      );
    assert.ok(sum.length() < 1e-9);
  }
});

test('a body skin meets its sections exactly, keeps inside its box and closes its caps', () => {
  const s = body({
      length: 4,
      front: {w: 1, h: 1.4, n: 3},
      rear: {w: 2, h: 1.6, n: 2},
      shift: [0.2, 0.3],
      caps: {front: {length: 1.2, blunt: 0.5, droop: 0.2}},
      slope: {front: {w: -9, h: 5, x: 0, z: 0}, rear: {w: 0, h: 0, x: 0, z: 0}}
    }),
    skin = bodySkin(s),
    [w, l, h] = skin.size;
  assert.deepEqual([skin.end('rear').w, skin.end('front').h], [2, 1.4]);
  for (let i = 0; i <= 40; i++)
    for (let j = 0; j < 24; j++) {
      const y = (i / 40 - 0.5) * l,
        p = skin.point(y, (j / 12) * Math.PI);
      assert.ok(Math.abs(p.x) <= w / 2 + 1e-9 && Math.abs(p.z) <= h / 2 + 1e-9, 'inside the box');
      assert.ok(Math.abs(skin.implicit(p)) < 1e-9);
      const n = skin.normal(y, (j / 12) * Math.PI);
      assert.ok(Math.abs(n.length() - 1) < 1e-9);
      if (i > 0 && i < 40) {
        const place = skin.locate(
          p.clone().addScaledVector(new T.Vector3(p.x - skin.at(y).x, 0, p.z - skin.at(y).z).normalize(), 0.1)
        );
        assert.ok(Math.abs(place.out - 0.1) < 1e-9);
      }
    }
  assert.ok(skin.at(l / 2).w < 1e-3);
});

test('ends fit by their section; nodes stand on the skin', () => {
  const p = shaped('shapedBody', body({front: {w: 1, h: 1.4, n: 2}, rear: round(1.25), shift: [0, 0.2]}));
  assert.equal(attachmentFit(p, 1, part('tank'), 0), 'matched');
  assert.equal(attachmentFit(p, 0, part('tank'), 0), 'different-shape');
  assert.equal(attachmentFit(p, 0, p, 0), 'matched');
  const skin = bodySkin(p.shape);
  for (const [x, y, z] of nodes(p).slice(2))
    assert.ok(Math.abs(skin.implicit(new T.Vector3(x, y, z))) < 1e-9);
});

test('a mirrored pair of wings has both upper sides up; a turned set does not change hands', () => {
  const root = {...shaped('shapedBody', body({length: 8})), r: [Math.PI / 2, 0, 0]},
    q = new T.Quaternion().setFromEuler(new T.Euler(...root.r)),
    panel = {type: 'shapedWing', shape: wing({hand: -1})},
    pose = surfaceHitPose(
      panel,
      {...root, position: new T.Vector3(), rotation: q},
      new T.Vector3(0.625, 0, 0),
      new T.Vector3(1, 0, 0),
      new T.Vector3(0, 1, 0)
    ),
    up = p => new T.Vector3(0, 0, p.shape.hand).applyEuler(new T.Euler(...p.r)).y,
    pair = symmetricParts(
      [root],
      panel,
      {...pose, parent: root.id, attachment: {mode: 'surface'}},
      'mirror',
      'sph'
    );
  assert.equal(pair.length, 2);
  assert.ok(pair[0].p[0] * pair[1].p[0] < 0);
  assert.ok(up(pair[0]) > 0.99 && up(pair[1]) > 0.99, pair.map(up).join());
  const set = symmetricParts(
    [root],
    panel,
    {...pose, parent: root.id, attachment: {mode: 'surface'}},
    '4',
    'sph'
  );
  assert.deepEqual(
    set.map(p => p.shape.hand),
    [-1, -1, -1, -1]
  );
});
test('middle sections: the skin runs through each, keeps between its neighbours and inside its box', () => {
  const shape = body({
      length: 8,
      front: {w: 1.2, h: 1.4, n: 2},
      rear: {w: 1, h: 1, n: 2},
      shift: [0, 0.2],
      sections: [
        {at: 0.3, w: 1.5, h: 1.3, n: 3, shift: [0.1, 0]},
        {at: 0.55, w: 1.1, h: 1.6, n: 2.5, crease: true},
        {at: 0.8, w: 1.6, h: 1.6, n: 2, shift: [0, 0.3]}
      ]
    }),
    skin = bodySkin(shape);
  assertShape(shape);
  for (const {y, section} of skin.knots) {
    const s = skin.at(y);
    for (const k of ['w', 'h', 'x', 'z', 'n']) assert.ok(Math.abs(s[k] - section[k]) < 1e-9, k + ' at ' + y);
  }
  for (let i = 0; i + 1 < skin.knots.length; i++) {
    const [a, b] = [skin.knots[i], skin.knots[i + 1]];
    for (let t = 0; t <= 1; t += 0.05) {
      const s = skin.at(a.y + (b.y - a.y) * t);
      for (const [low, high] of [
        [s.x - s.w / 2, s.x + s.w / 2],
        [s.z - s.h / 2, s.z + s.h / 2]
      ].entries()) {
        const half = skin.size[low ? 2 : 0] / 2 + 1e-9;
        assert.ok(high[0] > -half && high[1] < half, 'inside its box');
      }
      assert.ok(s.w > Math.min(a.section.w, b.section.w) - 0.35 && s.w < 1.6 + 1e-9);
    }
  }
  // Smooth at the first, an edge at the second.
  const turn = k => {
    const y = skin.knots[k].y,
      e = 1e-5;
    return Math.abs(skin.at(y + e).w - 2 * skin.at(y).w + skin.at(y - e).w) / e;
  };
  assert.ok(turn(1) < 1e-3 && turn(2) > 0.1);
  assert.equal(skin.widest.w, 1.6);
});
test('a section put in where the body is leaves it as it was; its mirror image is a mirrored body', () => {
  const plain = body({length: 5, front: {w: 1, h: 1, n: 2}, rear: {w: 2, h: 1.6, n: 3}, shift: [0.2, 0.3]}),
    more = withStation(plain, stationAt(plain, 0.4)),
    a = bodySkin(plain),
    b = bodySkin(more);
  assertShape(more);
  for (let y = -2.5; y <= 2.5; y += 0.25)
    for (const theta of [0, 1, 2, 3, 4, 5])
      assert.ok(a.point(y, theta).distanceTo(b.point(y, theta)) < 0.004);
  assert.deepEqual(normalizeShape(withoutStation(more, 0)), normalizeShape(plain));
  const twice = mirrorShape(mirrorShape(more));
  assert.ok(sameShape(twice, more));
  assert.equal(mirrorShape(more).sections[0].shift[0], -normalizeShape(more).sections[0].shift[0]);
  for (const bad of [
    {sections: []},
    {sections: [{at: 0.01, w: 1, h: 1, n: 2}]},
    {
      sections: [
        {at: 0.5, w: 1, h: 1, n: 2},
        {at: 0.51, w: 1, h: 1, n: 2}
      ]
    },
    {sections: [{at: 0.5, w: 1, h: 1, n: 2, crease: false}]},
    {sections: [{at: 0.5, w: 50, h: 1, n: 2}]},
    {fillet: -1}
  ])
    assert.throws(() => assertShape({...plain, ...bad}));
});
