// The skins of whole craft: fairings and fillets lie clear of the hull they stand on (two skins closer than the
// facets of either show through one another in torn patches), and no wing's root is left open.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {CraftBuilder, body, oval, panel, round} from '../dist/craft-builder.js';
import {skinSurroundings} from '../dist/part-visuals.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {ZONE} from '../dist/skin-grid.js';
import {bodySkin} from '../dist/shape-skin.js';

const SAMPLES = ['sport-jet', 'regional-twin', 'crew-launcher', 'first-rocket'];
/** Aircraft of chance: a tube of three bodies, a wing at any height, a fin and tail planes. */
function aircraft(seed) {
  let s = seed * 7919 + 1;
  const dice = (a, b) => a + (((s = (s * 16807) % 2147483647) - 1) / 2147483646) * (b - a),
    c = new CraftBuilder('sph'),
    w = dice(1, 5),
    h = w * dice(0.8, 1.25),
    n = dice(2, 4),
    main = oval(w, h, n),
    front = c.root(body(2 * w, round(0.7 * w), main), [0, 6, 2.5 * w]),
    middle = c.join(front, body(3 * w, main, main)),
    rear = c.join(middle, body(2.5 * w, main, oval(0.5 * w, 0.6 * h), {shift: [0, 0.1 * h]})),
    rootChord = dice(0.8, 1.9) * w;
  c.mount(
    middle,
    panel(
      {
        span: dice(1.5, 4) * w,
        root: rootChord,
        tip: rootChord * dice(0.25, 0.8),
        lead: dice(0, 45),
        thick: [dice(0.06, 0.16), 0.08],
        fillet: rootChord * dice(0.04, 0.12)
      },
      {f: ['flap', 0.08, 0.5, 0.26]}
    ),
    c.flank(middle, middle.p[2] + dice(-0.4, 0.4) * w, dice(-0.4, 0.4) * h),
    [1, 0, 0],
    {copies: 'mirror', sink: 0.05 * w, dihedral: dice(-4, 6)}
  );
  c.mount(
    rear,
    panel({span: 1.1 * w, root: 1.2 * w, tip: 0.6 * w, lead: 40, thick: [0.1, 0.09], fillet: 0.08 * w}),
    [0, 6 + 0.45 * h, rear.p[2]],
    [0, 1, 0],
    {sink: 0.08 * w}
  );
  c.mount(
    rear,
    panel({span: w, root: 0.8 * w, tip: 0.4 * w, lead: 30, thick: [0.1, 0.09], fillet: 0.05 * w}),
    c.flank(rear, rear.p[2] - 0.4 * w, 0.1 * h),
    [1, 0, 0],
    {copies: 'mirror', sink: 0.05 * w}
  );
  return c.done();
}
const CRAFT = [
    ...SAMPLES.map(kind => [kind, preset(kind)]),
    ...Array.from({length: 10}, (_, i) => ['aircraft ' + i, aircraft(i + 1)])
  ],
  mesh = (geometry, matrix) => {
    const m = new T.Mesh(geometry, new T.MeshBasicMaterial({side: T.DoubleSide}));
    m.applyMatrix4(matrix);
    m.updateMatrixWorld();
    return m;
  };
test('fairings lie clear of the hull under them, on sample craft and on craft of chance', () => {
  const ray = new T.Raycaster();
  let looked = 0;
  for (const [name, parts] of CRAFT)
    for (const p of parts) {
      if (p.shape?.kind !== 'wing') continue;
      const around = skinSurroundings(p, parts);
      if (!around.bodies || around.bullet) continue;
      const hulls = around.bodies.map(b =>
          mesh(buildSkin(b.shape).find(q => q.role === 'skin').geometry, b.toBody.clone().invert())
        ),
        fillet = buildSkin(p.shape, around).find(q => q.role === 'fillet')?.geometry;
      if (!fillet) continue;
      const at = fillet.getAttribute('position'),
        seam = fillet.getAttribute('seam'),
        tone = fillet.getAttribute('tone'),
        index = fillet.getIndex();
      let area = 0,
        bad = 0;
      for (let i = 0; i < index.count; i += 21) {
        const ids = [0, 1, 2].map(k => index.getX(i + k));
        // (The rim turned down into the hull has its edge at nought.)
        if (ids.some(v => seam.getX(v) === 0 || seam.getY(v) === 0 || tone.getX(v) !== ZONE.fillet)) continue;
        const [a, b, c] = ids.map(v => new T.Vector3().fromBufferAttribute(at, v)),
          n = b.clone().sub(a).cross(c.clone().sub(a)),
          size = n.length() / 2;
        if (size < 1e-6) continue;
        n.normalize();
        const middle = a.clone().add(b).add(c).divideScalar(3);
        area += size;
        looked++;
        // Nothing of the hull just outside it, nor closer than a millimetre under it.
        ray.set(middle.clone().addScaledVector(n, -0.001), n);
        ray.far = 0.03;
        // (A wall may well look at a body beside it: only what faces the same way shows through.)
        if (
          ray
            .intersectObjects(hulls)
            .some(h => h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(n) > 0.7)
        )
          bad += size;
      }
      assert.ok(bad <= 0.01 * area, `${name} ${p.id}: ${bad.toFixed(3)} of ${area.toFixed(2)} m² torn`);
    }
  assert.ok(looked > 2000);
});
test('no wing of a sample craft or of a craft of chance has an open root', () => {
  for (const [name, parts] of CRAFT)
    for (const p of parts) {
      if (p.shape?.kind !== 'wing' || p.shape.moves) continue;
      const around = skinSurroundings(p, parts);
      if (around.bend) continue;
      assert.ok(around.bodies?.length, `${name}: a wing that stands on nothing`);
      const pieces = buildSkin(p.shape, around);
      assert.ok(
        pieces.some(q => q.role === 'fillet'),
        `${name}: a root without its fairing`
      );
      // A root that was not found shows a flat rib at the wing's first station.
      if (around.behind) continue;
      const skin = pieces[0].geometry,
        at = skin.getAttribute('position'),
        tone = skin.getAttribute('tone'),
        least = -p.shape.span / 2 + 1e-4;
      for (let i = 0; i < at.count; i++)
        assert.ok(tone.getX(i) !== ZONE.rib || at.getX(i) > least, `${name}: a root closed by a rib`);
    }
});
test('the halves of a belly fairing meet in the middle of the hull, whatever the dihedral', () => {
  let pairs = 0;
  for (const [name, parts] of CRAFT)
    for (const p of parts) {
      const around = p.shape?.kind === 'wing' ? skinSurroundings(p, parts) : {};
      if (!around.paired || !around.bodies) continue;
      const fillet = buildSkin(p.shape, around).find(q => q.role === 'fillet').geometry,
        hull = parts.find(q => q.id === p.parent),
        at = fillet.getAttribute('position'),
        seam = fillet.getAttribute('seam'),
        toHull = around.bodies[0].toBody;
      let nearest = Infinity,
        sheet = false;
      for (let i = 0; i < at.count; i++) {
        if (seam.getY(i) === 9) continue;
        sheet = true;
        nearest = Math.min(
          nearest,
          Math.abs(new T.Vector3().fromBufferAttribute(at, i).applyMatrix4(toHull).x)
        );
      }
      if (!sheet) continue;
      pairs++;
      assert.ok(nearest < 2e-3, `${name}: ${nearest} m from the middle of ${hull.type}`);
    }
  assert.ok(pairs >= 4, pairs + ' fairings');
});
test('a body mounted on the side of another grows out of it in a fillet that stands clear of both', () => {
  const identity = new T.Matrix4(),
    hull = {kind: 'body', length: 12, front: oval(4, 4.2, 2.4), rear: oval(4, 4.2, 2.4), use: 'empty'},
    trunk = (o = {}) => ({
      kind: 'body',
      length: 6,
      front: oval(1.4, 1.6, 3),
      rear: oval(1.2, 1.4, 2.5),
      caps: {front: {length: 1.6, blunt: 0.7, droop: 0}, rear: {length: 1.6, blunt: 0.4, droop: 0}},
      use: 'empty',
      ...o
    });
  // From barely touching to three quarters sunk, on the side, low and on top.
  for (const [x, z] of [
    [2.5, 0],
    [2.1, 0],
    [1.7, -1.1],
    [0.2, 2.2]
  ]) {
    const shape = trunk(),
      toBody = identity.clone().makeTranslation(x, 0, z),
      pieces = buildSkin(shape, {bodies: [{shape: hull, toBody}]}),
      weld = pieces.find(q => q.role === 'fillet');
    assert.ok(weld, `a fillet at ${x}, ${z}`);
    const own = bodySkin(shape),
      other = bodySkin(hull),
      at = weld.geometry.getAttribute('position'),
      n = weld.geometry.getAttribute('normal'),
      seam = weld.geometry.getAttribute('seam');
    let open = 0;
    for (let i = 0; i < at.count; i++) {
      if (seam.getX(i) === 0 || seam.getX(i) === 9) continue;
      const p = new T.Vector3().fromBufferAttribute(at, i);
      // (Toward a nose the distance across the section says little of the distance from the skin.)
      if (Math.abs(p.y) > 1.5) continue;
      assert.ok(own.locate(p).out > -5e-3, 'outside the body');
      assert.ok(other.locate(p.clone().applyMatrix4(toBody)).out > -5e-3, 'outside the hull');
      // Its open side looks away from both.
      const away = p.addScaledVector(new T.Vector3().fromBufferAttribute(n, i), 0.05);
      if (own.locate(away).out > 0.01 && other.locate(away.clone().applyMatrix4(toBody)).out > 0.01) open++;
    }
    assert.ok(open > 100, `${open} open at ${x}, ${z}`);
    assert.equal(buildSkin({...shape, fillet: 0}, {bodies: [{shape: hull, toBody}]}).length, 1);
  }
});
test('a strake ends in the very skin and fillet of the wing behind it', () => {
  const parts = preset('sport-jet'),
    strakes = parts
      .map(p => ({p, around: skinSurroundings(p, parts)}))
      .filter(s => s.around.behind && !s.around.bend);
  assert.ok(strakes.length >= 2);
  for (const {p, around} of strakes) {
    const {shape, toOwn} = around.behind,
      wing = parts.find(q => q.shape === shape),
      skins = buildSkin(shape, skinSurroundings(wing, parts)).map(s => mesh(s.geometry, toOwn)),
      own = buildSkin(p.shape, around).find(s => s.role === 'fillet').geometry,
      {position} = own.attributes,
      ray = new T.Raycaster();
    // Two sheets of 21 rows from the toe aft, one a side: the last row of each.
    const side = position.count / 2,
      row = side / 21;
    let met = 0;
    for (let i = 0; i < position.count; i++) {
      if (i % side < side - row) continue;
      const at = new T.Vector3().fromBufferAttribute(position, i);
      const [over, under, out, back] = [
        [0, 0, 1],
        [0, 0, -1],
        [1, 0, 0],
        [-1, 0, 0]
      ].map(way => {
        ray.set(at, new T.Vector3(...way));
        return Math.min(...ray.intersectObjects(skins).map(h => h.distance));
      });
      const near = Math.min(over, under, out, back);
      if (near < 0.03) met++;
      // The crest dives into the wing, where nobody sees it; nothing else leaves its skin.
      else assert.ok(over < 1 && under < 1, `${p.id}: ${near.toFixed(3)} m apart`);
    }
    assert.ok(met > row, `${p.id}: ${met}`);
  }
});
test('an intake beside a hull has a splitter plate ahead of its mouth, and one in the open has none', () => {
  const hull = {
      kind: 'body',
      length: 12,
      front: oval(1.6, 1.7, 2.2),
      rear: oval(1.6, 1.7, 2.2),
      use: 'empty'
    },
    trunk = {
      kind: 'body',
      length: 5,
      front: oval(0.6, 0.9, 4),
      rear: oval(0.6, 0.9, 3),
      intake: {rake: 0.3},
      use: 'empty'
    },
    ahead = bodies => {
      const all = buildSkin(trunk, {bodies}).map(({geometry}) => {
        geometry.computeBoundingBox();
        return geometry.boundingBox.max.y;
      });
      return Math.max(...all) - trunk.length / 2;
    };
  assert.ok(ahead([{shape: hull, toBody: new T.Matrix4().makeTranslation(1.2, 0, 0)}]) > 0.1);
  assert.ok(ahead([]) < 0.02);
});
test('an edge along a body is sharp where it stands, stays within the body and is gone where it ends', () => {
  const plain = {kind: 'body', length: 8, front: oval(2, 2.2, 2.4), rear: oval(2, 2.2, 2.4), use: 'empty'},
    lined = {...plain, edges: [{angle: 1, from: 0.2, to: 0.8, depth: 0.05}]},
    [a, b] = [bodySkin(plain), bodySkin(lined)],
    turn = (skin, y) => skin.normal(y, 0.99).angleTo(skin.normal(y, 1.01));
  assert.ok(turn(b, 0) > 0.3 && turn(a, 0) < 0.05 && turn(b, 3.5) < 0.05);
  for (let k = 0; k < 200; k++) {
    const y = -3.9 + (7.8 * k) / 199,
      at = b.point(y, k);
    assert.ok(a.locate(at).out < 1e-6 && a.locate(at).out > -0.08);
    assert.ok(Math.abs(b.locate(at).out) < 1e-6);
    if (Math.abs(y) > 2.41) assert.ok(at.distanceTo(a.point(y, k)) < 1e-9);
  }
  // Drawn as an edge: two normals a hair apart.
  const [{geometry}] = buildSkin(lined),
    {position, normal} = geometry.attributes,
    seen = new Map();
  let sharp = 0;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getY(i)) > 1.5) continue;
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(v => Math.round(v * 60)).join(),
      n = new T.Vector3().fromBufferAttribute(normal, i),
      other = seen.get(key);
    if (other && other.angleTo(n) > 0.2) sharp++;
    seen.set(key, n);
  }
  assert.ok(sharp >= 2, `${sharp}`);
});
test('a box: flat ends inside a narrow round, and corners that have their share of points', () => {
  const edge = {length: 0.03, blunt: 0, droop: 0, face: true},
    box = {
      kind: 'body',
      length: 2,
      front: oval(1.2, 0.4, 20),
      rear: oval(1.2, 0.4, 20),
      caps: {front: edge, rear: edge},
      use: 'empty'
    },
    [{geometry}] = buildSkin(box),
    {position, normal} = geometry.attributes;
  geometry.computeBoundingBox();
  assert.ok(Math.abs(geometry.boundingBox.max.y - 1) < 1e-6 && geometry.boundingBox.max.x > 0.595);
  let face = 0,
    corner = 0;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 0.9999 && normal.getY(i) > 0.99) face++;
    const [x, z] = [Math.abs(normal.getX(i)), Math.abs(normal.getZ(i))];
    if (Math.abs(position.getY(i) - 0.97) < 1e-6 && x > 0.3 && z > 0.3) corner++;
  }
  assert.ok(face > 40 && corner >= 8, `${face} ${corner}`);
});
test('a strap lies over each joint of a stage, clear of both skins, and the raceway runs over short tanks too', () => {
  for (const kind of ['crew-launcher', 'first-rocket', 'moon-expedition']) {
    const parts = preset(kind);
    let straps = 0;
    for (const p of parts) {
      const around = p.shape ? skinSurroundings(p, parts) : {};
      if (around.runs && p.shape.length > 0.7) {
        const skin = buildSkin(p.shape, around).find(s => s.role === 'skin').geometry,
          {tone, position} = skin.attributes,
          ys = Array.from({length: tone.count}, (_, i) => i)
            .filter(i => tone.getX(i) === ZONE.raceway)
            .map(i => position.getY(i));
        if (around.runs.front && around.runs.rear)
          assert.ok(Math.max(...ys) - Math.min(...ys) > p.shape.length - 1e-3, `${kind} ${p.id}`);
      }
      if (!around.above) continue;
      straps++;
      const strap = buildSkin(p.shape, around)
          .filter(s => s.role === 'fillet')
          .at(-1).geometry,
        {position, seam} = strap.attributes,
        own = p.shape.kind === 'body' ? bodySkin(p.shape) : null;
      if (!own) continue;
      for (let i = 0; i < position.count; i++) {
        const at = new T.Vector3().fromBufferAttribute(position, i);
        if (seam.getX(i) > 0.02 && at.y < p.shape.length / 2) assert.ok(own.locate(at).out > 0.004, kind);
      }
    }
    if (kind !== 'moon-expedition') assert.ok(straps > 0, kind);
  }
});
