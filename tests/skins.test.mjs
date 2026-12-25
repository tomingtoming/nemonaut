import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import * as T from 'three';
import {buildSkin} from '../dist/shape-mesh.js';
import {ZONE} from '../dist/skin-grid.js';
import {Hull} from '../dist/skin-hull.js';
import {bodySkin, wingSkin} from '../dist/shape-skin.js';
import {FIN_LOOKS, assertShape, cutShape, isShape, normalizeShape} from '../dist/shape.js';
import {drawnBody, drawnWing} from '../dist/skin-tail.js';
import {contactShapes} from '../dist/contact-shapes.js';
import {bodyDragBoxes} from '../dist/body-drag.js';
import {bodyFeatures} from '../dist/skin-body.js';
import {preset, spec} from '../dist/catalog.js';
import '../dist/examples.js';
import {deckPlace, deckPlan, without} from '../dist/skin-flightdeck.js';
import {SHELL_FORMS} from '../dist/shape-spec.js';

const round = (d, n = 2) => ({w: d, h: d, n}),
  body = (o = {}) => ({kind: 'body', length: 3, front: round(1.25), rear: round(1.25), use: 'tank', ...o}),
  wing = (o = {}) => ({
    kind: 'wing',
    span: 4,
    root: 2,
    tip: 1,
    sweep: 0.35,
    thick: [0.12, 0.1],
    camber: 0.02,
    hand: 1,
    tipStyle: 'round',
    fillet: 0.15,
    cuts: [],
    ...o
  }),
  FLAP = {key: 'f', role: 'flap', from: 0.12, to: 0.5, chord: 0.25},
  AILERON = {key: 'a', role: 'aileron', from: 0.55, to: 0.95, chord: 0.25};
const each = (geometry, name) => {
  const a = geometry.getAttribute(name);
  return Array.from({length: a.count}, (_, i) =>
    Array.from({length: a.itemSize}, (_, k) => a.getComponent(i, k))
  );
};
const vectors = (geometry, name) => each(geometry, name).map(v => new T.Vector3(...v));
/** What every piece of skin must be: finite, unit normals on the side its triangles show, known zones. */
function assertSound(piece, label) {
  const g = piece.geometry,
    p = vectors(g, 'position'),
    n = vectors(g, 'normal'),
    zones = new Set(Object.values(ZONE));
  let against = 0,
    area = 0;
  for (const [i, v] of p.entries()) {
    assert.ok([v.x, v.y, v.z].every(Number.isFinite), label);
    assert.ok(Math.abs(n[i].length() - 1) < 1e-3, label + ' normal ' + n[i].length());
  }
  for (const [zone, ao] of each(g, 'tone')) assert.ok(zones.has(zone) && ao > 0 && ao <= 1, label);
  for (const [a, b] of each(g, 'seam')) assert.ok(a >= 0 && b >= 0, label);
  for (let i = 0; i < g.index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => g.index.getX(i + k)),
      face = p[b].clone().sub(p[a]).cross(p[c].clone().sub(p[a]));
    area += face.length() / 2;
    if (face.length() > 1e-8 && face.normalize().dot(n[a].clone().add(n[b]).add(n[c]).normalize()) < -0.2)
      against += p[b].clone().sub(p[a]).cross(p[c].clone().sub(p[a])).length() / 2;
  }
  assert.ok(against < 0.002 * area, `${label}: ${against} of ${area} m² shows its back`);
}
/** The wing with its root on a body's side, at a direction round it. */
const beside = (shape, on, y = 0, theta = Math.PI / 2, embed = 0.03) => {
  const skin = bodySkin(on),
    at = skin.point(y, theta),
    out = new T.Vector3(Math.sin(theta), 0, Math.cos(theta)),
    w = wingSkin(shape),
    // The span outward, the chord along the body.
    turn = new T.Matrix4().makeBasis(out, new T.Vector3(0, 1, 0), out.clone().cross(new T.Vector3(0, 1, 0))),
    toBody = new T.Matrix4()
      .makeTranslation(at.addScaledVector(out, -embed))
      .multiply(turn)
      .multiply(new T.Matrix4().makeTranslation(w.point(0, 0.5).negate()));
  return {shape: on, toBody};
};

test('skins of every kind are sound at every level of detail, on either hand', () => {
  const big = body({length: 8, front: round(2), rear: round(1.6), use: 'cabin'}),
    shapes = [
      body(),
      body({use: 'empty', front: round(0.7), caps: {rear: {length: 1, blunt: 1, droop: 0}}}),
      body({front: {w: 1, h: 1.5, n: 4}, shift: [0.1, 0.2], slope: {front: {w: 0.1, h: 0, x: 0, z: 0}}}),
      big,
      ...[1, -1].flatMap(hand =>
        ['round', 'cut', 'raked'].flatMap(tipStyle => [
          wing({hand, tipStyle, cuts: [FLAP, AILERON]}),
          cutShape(wing({hand}), FLAP),
          cutShape(wing({hand, camber: -0.02}), {...AILERON, role: 'rudder'})
        ])
      ),
      ...[0, 0.6, -0.8].map(rake =>
        body({use: 'empty', front: {w: 0.7, h: 1, n: 5}, rear: round(0.9), intake: {rake}})
      ),
      wing({moves: 'all'}),
      ...Object.values(SHELL_FORMS),
      body({use: 'bay', length: 7, front: round(3), rear: round(2.6), bay: {from: 0.1, to: 0.8, half: 1.1}})
    ];
  for (const shape of shapes)
    for (const lod of [0, 1, 2]) {
      const pieces = buildSkin(shape, {}, lod);
      assert.ok(pieces.length);
      for (const piece of pieces) assertSound(piece, `${shape.kind} ${shape.tipStyle ?? ''} lod ${lod}`);
    }
});
test('what is drawn beyond a body weighs nothing, meets no air and touches nothing; its skin is sound and clear', () => {
  const plain = body({
      length: 12,
      front: round(2.4),
      rear: round(1.2),
      caps: {rear: {length: 0.9, blunt: 0.8, droop: 0}}
    }),
    figures = s => {
      const part = {id: 'x', type: 'shapedBody', p: [0, 5, 0], r: [0, 0, 0], shape: s},
        {shape: _, ...own} = spec(part);
      return JSON.stringify([
        own,
        contactShapes(part),
        bodyDragBoxes([{...part, parent: null}]).map(({shape: __, ...box}) => box)
      ]);
    };
  for (const more of [
    {look: 'pod'},
    {look: 'dorsal'},
    {tail: {length: 1.8, lift: 0.3, mouth: 0.15}},
    {tail: {length: 0.4, lift: -0.2, mouth: 0}}
  ]) {
    const own = normalizeShape({...plain, ...more});
    assert.ok(isShape(own));
    assert.deepEqual(normalizeShape(own), own);
    assert.equal(figures(own), figures(normalizeShape(plain)));
    for (const lod of [0, 1, 2]) {
      const pieces = buildSkin(own, {}, lod);
      for (const piece of pieces) assertSound(piece, `${Object.keys(more)[0]} lod ${lod}`);
      const low = Math.min(...vectors(pieces[0].geometry, 'position').map(v => v.y));
      assert.ok(Math.abs(low + 6 + (more.tail?.length ?? 0)) < 0.05, `${low}`);
    }
  }
  assert.ok(
    !isShape({...plain, look: 'other'}) && !isShape({...plain, tail: {length: 20, lift: 0, mouth: 0}})
  );
});
test('a control surface fills its cut: its skin runs on in the wing’s, behind a gap', () => {
  const w = wing({cuts: [FLAP]}),
    [flap] = buildSkin(cutShape(w, FLAP));
  assert.equal(flap.role, 'moving');
  const skin = wingSkin(cutShape(w, FLAP)),
    hinge = skin.point((FLAP.from + FLAP.to) / 2, 1 - FLAP.chord);
  assert.ok(flap.pivot.distanceTo(hinge) < 0.05);
  assert.ok(Math.abs(flap.axis.length() - 1) < 1e-9 && flap.axis.x > 0.7);
  // The nose reaches ahead of the hinge line, round, and stays inside the cove of the wing.
  const front = Math.max(...vectors(flap.geometry, 'position').map(p => p.y));
  assert.ok(front > hinge.y && front < hinge.y + 0.5);
});
test('a fillet leaves the body on its skin with its normal, and none of the wing’s root shows', () => {
  for (const [on, y, theta] of [
    [body({length: 6}), 0, Math.PI / 2],
    [body({length: 6, front: round(1.4), rear: round(0.9)}), -0.5, Math.PI / 2 + 0.3],
    [body({length: 6, front: {w: 1.6, h: 1.2, n: 3.5}, rear: {w: 1.6, h: 1.2, n: 3.5}}), 0.3, Math.PI / 2],
    [body({length: 6}), 0, 0]
  ])
    for (const hand of [1, -1]) {
      const w = wing({hand, cuts: [FLAP]}),
        place = beside(w, on, y, theta),
        pieces = buildSkin(w, {bodies: [place], paired: false}),
        fillet = pieces.find(p => p.role === 'fillet');
      assert.ok(fillet, 'has a fillet');
      for (const piece of pieces) assertSound(piece, 'filleted wing');
      const hull = new Hull([place]);
      let near = 0;
      const p = vectors(fillet.geometry, 'position'),
        n = vectors(fillet.geometry, 'normal');
      for (const [i, v] of p.entries()) {
        const out = hull.outside(v);
        assert.ok(out > -0.02, 'inside the body: ' + out);
        // Where it leaves the body, a few millimetres over it, it has the body's normal: no fold is seen.
        // (Except on the thin edge behind the wing, which looks aft.)
        if (n[i].y > -0.99 && Math.abs(out - 0.7 * hull.lip(0)) < 3e-4 && ++near)
          assert.ok(n[i].dot(hull.normal(v)) > 0.99, `${i} of ${p.length}: ${n[i].dot(hull.normal(v))}`);
      }
      assert.ok(near > 20);
      // The wing's own skin begins outside the body.
      for (const v of vectors(pieces[0].geometry, 'position')) assert.ok(hull.outside(v) > -1e-3);
    }
});
test('a low pair of wings gets a fairing over the belly that is one with its mirror image', () => {
  const on = body({length: 9, front: round(2), rear: round(2)}),
    w = wing({root: 2.6, span: 7}),
    skin = bodySkin(on),
    low = 0.75 * Math.PI,
    // Level, though the body's side falls away there.
    at = skin.point(0, low),
    toBody = new T.Matrix4()
      .makeTranslation(at.x - 0.05, 0, at.z)
      .multiply(new T.Matrix4().makeRotationX(0))
      .multiply(new T.Matrix4().makeTranslation(wingSkin(w).point(0, 0.5).negate())),
    alone = buildSkin(w, {bodies: [{shape: on, toBody}]}),
    paired = buildSkin(w, {bodies: [{shape: on, toBody}], paired: true}),
    fillet = paired.find(p => p.role === 'fillet').geometry;
  for (const piece of paired) assertSound(piece, 'paired');
  assert.ok(fillet.index.count > alone.find(p => p.role === 'fillet').geometry.index.count * 1.2);
  // On the centre plane its normal lies in that plane.
  const toCenter = vectors(fillet, 'position').map(p => p.applyMatrix4(toBody)),
    normals = vectors(fillet, 'normal').map(n => n.transformDirection(toBody));
  let there = 0;
  for (const [i, p] of toCenter.entries())
    if (Math.abs(p.x) < 1e-3 && ++there) assert.ok(Math.abs(normals[i].x) < 0.02);
  assert.ok(there > 10);
  assert.ok(Math.min(...toCenter.map(p => p.z)) < -1.01, 'deeper than the belly');
});
test('a wing whose root the body does not hold is closed by a rib, whatever the body', () => {
  const w = wing();
  for (const place of [
    // Beyond the body's end, far above it, and a body thinner than the wing is thick.
    {shape: body(), toBody: new T.Matrix4().makeTranslation(0, 9, 0)},
    {shape: body(), toBody: new T.Matrix4().makeTranslation(3, 0, 3)},
    beside(w, body({length: 1, front: round(0.2), rear: round(0.2)}))
  ]) {
    const pieces = buildSkin(w, {bodies: [place], paired: true});
    for (const piece of pieces) assertSound(piece, 'no hold');
    assert.ok(each(pieces[0].geometry, 'tone').some(([zone]) => zone === ZONE.rib));
  }
});
test('a cabin has windows and a door of human size, whose patches know their middle', () => {
  const cabin = body({length: 6, front: round(2), rear: round(2), use: 'cabin'}),
    features = bodyFeatures(cabin);
  assert.equal(features.filter(f => f.kind === 'door').length, 1);
  assert.ok(features.filter(f => f.kind === 'window').length >= 8);
  const [{geometry}] = buildSkin(cabin),
    zones = each(geometry, 'tone'),
    places = each(geometry, 'feature'),
    skin = each(geometry, 'skin');
  let inside = 0;
  for (const [i, [x, y, w, h]] of places.entries()) {
    if (zones[i][0] !== ZONE.window) continue;
    assert.ok(w > 0 && h > 0);
    assert.ok(Math.abs(x) <= w + 0.0625 && Math.abs(y) <= h + 0.0625);
    assert.ok(
      features.some(f => Math.abs(skin[i][0] - x - f.girth) < 1e-3 && Math.abs(skin[i][1] - y - f.y) < 1e-3)
    );
    inside++;
  }
  assert.ok(inside >= 32);
  assert.deepEqual(bodyFeatures(body({length: 1})), []);
});
test('skins stay within their share of triangles', () => {
  const count = (shape, around, lod) =>
    buildSkin(shape, around, lod).reduce((n, p) => n + p.geometry.index.count / 3, 0);
  const w = wing({cuts: [FLAP, AILERON]}),
    on = beside(w, body({length: 6}));
  for (const [lod, most] of [
    [0, 6000],
    [1, 3200],
    [2, 1600]
  ]) {
    assert.ok(count(w, {bodies: [on]}, lod) < most, 'wing ' + lod);
    assert.ok(
      count(body({length: 8, use: 'cabin', front: round(2.4), rear: round(2.4)}), {}, lod) < most,
      'body'
    );
  }
});
test('the raceway of a stage runs on over a joint at one height and stops in the skin elsewhere', () => {
  const zoneAt = (shape, runs, end) => {
      const [{geometry}] = buildSkin(shape, {runs}),
        p = vectors(geometry, 'position'),
        zones = each(geometry, 'tone'),
        y = (end * shape.length) / 2;
      return p
        .filter((v, i) => zones[i][0] === ZONE.raceway && Math.abs(v.y - y) < 1e-6)
        .map(v => Math.hypot(v.x, v.z));
    },
    upper = body({length: 5, front: round(1.8), rear: round(2.2)}),
    lower = body({length: 6, front: round(2.2), rear: round(2.2)}),
    runs = o => ({front: false, rear: false, feed: {front: false, rear: false}, size: 2.2, ...o}),
    a = zoneAt(upper, runs({rear: true}), -1),
    b = zoneAt(lower, runs({front: true}), 1);
  assert.ok(a.length >= 6 && a.length === b.length);
  for (const [i, r] of a.entries()) assert.ok(Math.abs(r - b[i]) < 2e-3);
  assert.ok(Math.max(...a) > 1.13);
  assert.ok(Math.max(...a) > 1.13, 'stands on the skin');
  assert.equal(zoneAt(lower, runs(), 1).length, 0, 'ends short of a joint it does not cross');
});
test('the mouth of an intake leans by its rake inside the length of the body, and its duct goes back to the dark', () => {
  const at = rake => {
      const shape = body({use: 'empty', front: {w: 0.7, h: 1, n: 5}, rear: round(0.9), intake: {rake}});
      assertShape(shape);
      const [{geometry}] = buildSkin(shape),
        p = vectors(geometry, 'position'),
        lip = p.filter((_, i) => each(geometry, 'tone')[i][0] === ZONE.leading),
        most = keep => Math.max(...lip.filter(keep).map(v => v.y));
      const z = lip.reduce((s, v) => s + v.z, 0) / lip.length;
      return {top: most(v => v.z > z + 0.4), bottom: most(v => v.z < z - 0.4), dark: each(geometry, 'tone')};
    },
    raked = at(0.6);
  assert.ok(raked.top > 1.45 && raked.top <= 1.5 + 1e-6);
  assert.ok(raked.top - raked.bottom > 0.5);
  assert.ok(Math.abs(at(0).top - at(0).bottom) < 1e-6);
  const duct = raked.dark.filter(([zone]) => zone === ZONE.boot).map(([, ao]) => ao);
  assert.ok(Math.max(...duct) > 0.7 && Math.min(...duct) < 0.3, 'lit at the mouth, dark at its end');
  assert.throws(() => assertShape(body({use: 'cabin', intake: {rake: 0}})));
  assert.throws(() =>
    assertShape(body({use: 'tank', intake: {rake: 0}, caps: {front: {length: 0.6, blunt: 1, droop: 0}}}))
  );
});
test('the nose of a cabin has a flight deck: six panes between a level sill and a level head, dark ones where none is looked through', () => {
  const nose = body({
      length: 3.4,
      front: round(1.2),
      rear: round(2),
      use: 'cabin',
      caps: {front: {length: 1.4, blunt: 0.5, droop: 0.1}}
    }),
    [deck, ...others] = bodyFeatures(nose),
    plan = deckPlan(nose),
    skin = bodySkin(nose);
  assert.equal(deck.kind, 'deck');
  assert.equal(others.length, 0, 'no windows in a barrel that closes');
  assert.equal(plan.panes.length, 6);
  assert.equal(deckPlan(body({use: 'cabin'})), null, 'none without a nose');
  for (const {origin, x, y, corners} of plan.panes) {
    const at = corners.map(([u, v]) => origin.clone().addScaledVector(x, u).addScaledVector(y, v)),
      heights = at.map(p => p.z).sort((a, b) => a - b);
    // (A pane is flat: its corners lie near the four places on the skin, not on them.)
    for (const z of heights.slice(0, 2)) assert.ok(Math.abs(z - plan.sill) < 0.05, `sill ${z}`);
    for (const z of heights.slice(2)) assert.ok(Math.abs(z - plan.head) < 0.05, `head ${z}`);
    for (const p of at) {
      assert.ok(Math.abs(skin.locate(p).out) < 0.06);
      assert.ok(Math.abs(p.y - deck.y) < deck.halfH + 0.05);
    }
  }
  const [{geometry}] = buildSkin(nose, {}, 2),
    zones = each(geometry, 'tone'),
    dark = vectors(geometry, 'position').filter((_, i) => zones[i][0] === ZONE.deck);
  assert.ok(dark.length >= 6 * 4);
  for (const p of dark) assert.ok(skin.locate(p).out > 0, 'they lie on the skin');
});
test('the bulkhead behind an open end stays inside a body that is slimmer there', () => {
  for (const shape of [
    body({front: round(1.2), rear: round(2)}),
    body({length: 4, front: round(3.4), rear: {w: 2.6, h: 2.8, n: 2.2}, shift: [0, 0.3]})
  ]) {
    const skin = bodySkin(shape),
      [{geometry}] = buildSkin(shape),
      zones = each(geometry, 'tone');
    for (const [i, p] of vectors(geometry, 'position').entries())
      if ([ZONE.dome, ZONE.inside, ZONE.frame].includes(zones[i][0]))
        assert.ok(skin.locate(p).out < -1e-3, `${zones[i][0]} at ${p.toArray()}: ${skin.locate(p).out}`);
  }
});
test('the panes of a flight deck are flat, lie under the skin, and what is behind them stays inside', () => {
  const area = q =>
    Math.abs(q.reduce((s, [u, v], i) => s + u * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * v, 0)) /
    2;
  const cell = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1]
    ],
    hole = [
      [0.5, 0.25],
      [1.5, 0.25],
      [1.5, 0.75],
      [0.5, 0.75]
    ];
  assert.ok(Math.abs(without(cell, [hole]).reduce((s, q) => s + area(q), 0) - 0.75) < 1e-9);
  assert.ok(
    Math.abs(without(cell, [hole.map(([u, v]) => [u + 2, v])]).reduce((s, q) => s + area(q), 0) - 1) < 1e-9
  );
  for (const {shape} of [...preset('heavy-lifter'), ...preset('regional-twin')]) {
    if (shape?.kind !== 'body' || !bodyFeatures(shape).some(f => f.kind === 'deck')) continue;
    const skin = bodySkin(shape),
      plan = deckPlan(shape);
    for (const lod of [0, 1, 2]) {
      const pieces = buildSkin(shape, {glazed: true}, lod),
        glass = pieces.find(p => p.role === 'glass').geometry,
        p = vectors(glass, 'position'),
        n = vectors(glass, 'normal'),
        index = glass.getIndex().array;
      for (const v of p) assert.ok(skin.locate(v).out < -0.003, `${lod}: glass ${skin.locate(v).out}`);
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [index[i], index[i + 1], index[i + 2]],
          face = p[b].clone().sub(p[a]).cross(p[c].clone().sub(p[a]));
        if (face.length() > 1e-6)
          assert.ok(face.normalize().dot(n[a]) > 0.999, 'flat, and seen from outside');
      }
      const [{geometry}] = pieces,
        zones = each(geometry, 'tone');
      for (const [i, v] of vectors(geometry, 'position').entries())
        if (zones[i][0] === ZONE.inside) assert.ok(skin.locate(v).out < -0.01);
      for (const v of vectors(geometry, 'normal'))
        assert.ok(Math.abs(v.length() - 1) < 0.01, 'a normal everywhere');
      assert.ok(!zones.some(z => z[0] === ZONE.deck), 'nothing painted under it');
    }
    const {at, scale} = deckPlace(shape, plan);
    assert.ok(
      skin.locate(at.clone().add({x: 0.56 * scale, y: 0, z: 0.16 * scale})).out < -0.05,
      'room for a head'
    );
  }
});

test('no source carries the marks of a merge that was not finished: inside a shader nothing else would notice them', () => {
  const src = new URL('../src/', import.meta.url);
  for (const name of readdirSync(src).filter(n => n.endsWith('.ts')))
    assert.ok(!/^(<{7}|>{7}) /m.test(readFileSync(new URL(name, src), 'utf8')), name);
});
test('the families of fins and the lower back are drawn only: figures, contact and datum stay, no fin hangs lower than its panel', () => {
  const figures = (type, s) => {
      const part = {id: 'x', type, p: [0, 5, 0], r: [0, 0, 0], shape: s},
        {shape: _, ...own} = spec(part);
      return JSON.stringify([
        own,
        contactShapes(part),
        bodyDragBoxes([{...part, parent: null}]).map(({shape: __, ...box}) => box)
      ]);
    },
    fin = normalizeShape(wing({section: 'wedge', span: 1, root: 1.5, tip: 0.6, sweep: 0.5, tipStyle: 'cut'})),
    low = s => Math.min(...buildSkin(s).flatMap(q => vectors(q.geometry, 'position').map(v => v.y))),
    outlines = new Set(
      [fin, ...FIN_LOOKS.map(look => normalizeShape({...fin, look}))].map(s => {
        assert.ok(isShape(s));
        assert.equal(figures('shapedWing', s), figures('shapedWing', fin));
        assert.ok(low(s) > low(fin) - 0.12, `${s.look}: ${low(s)} under ${low(fin)}`);
        const drawn = drawnWing(s);
        // The root's own quarter chord is where the panel has it.
        assert.ok(wingSkin(drawn).point(0, 0.25).distanceTo(wingSkin(fin).point(0, 0.25)) < 1e-9);
        for (const lod of [0, 1, 2])
          for (const piece of buildSkin(s, {}, lod)) assertSound(piece, `${s.look} lod ${lod}`);
        return drawn.tip.toFixed(3) + drawn.sweep.toFixed(3);
      })
    );
  assert.equal(outlines.size, 4);
  assert.ok(!isShape({...fin, section: undefined, look: 'plate'}) && !isShape({...fin, look: 'pod'}));
  const oval = (w, h) => ({w, h, n: 2.2}),
    back = normalizeShape(
      body({
        length: 4,
        front: round(1.25),
        rear: oval(1.1, 1.32),
        shift: [0, 0.03],
        sections: [{at: 0.5, ...oval(1.2, 1.36)}]
      })
    ),
    lower = normalizeShape({...back, look: 'spine'}),
    [was, is] = [back, drawnBody(lower)].map(bodySkin);
  assert.equal(figures('shapedBody', lower), figures('shapedBody', back));
  for (const y of [-1.9, -1, 0]) {
    assert.ok(Math.abs(is.point(y, Math.PI).z - was.point(y, Math.PI).z) < 0.02, 'the belly stays');
    assert.ok(is.point(y, 0).z < was.point(y, 0).z - 0.1, 'the back comes down');
  }
  assert.ok(is.point(2, 0).distanceTo(was.point(2, 0)) < 1e-9, 'the end behind the canopy stays');
});
