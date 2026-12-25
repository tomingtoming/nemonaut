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
import {Grid, ZONE} from '../dist/skin-grid.js';
import {builtSheets, sideAt, strakeUnder} from '../dist/skin-structure.js';
import {structureOf} from '../dist/livery-structure.js';
import {isShape, normalizeShape} from '../dist/shape.js';
import {bodySkin, shellSkin, wingSkin} from '../dist/shape-skin.js';
import {partRotation} from '../dist/part-frame.js';
import {standing} from '../dist/skin-root.js';
import {craftDress} from '../dist/craft-livery.js';
import {CraftSurfaces} from '../dist/livery-layout.js';
import {layoutDetails} from '../dist/livery-details.js';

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
        bad = 0,
        lapped = 0;
      for (let i = 0; i < index.count; i += 3) {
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
          // (Where it lies on the hull with its strip, two bodies may cross under it.)
          if (ids.some(v => seam.getX(v) < 0.062)) lapped += size;
          else bad += size;
      }
      assert.ok(
        lapped <= 0.02 * area,
        `${name} ${p.id}: ${lapped.toFixed(3)} of ${area.toFixed(2)} m² torn along its strip`
      );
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
        // (Of the skins that round a wing's root only the fairing's is divided into panels.)
        girth = fillet.getAttribute('girth'),
        toHull = around.bodies[0].toBody;
      let nearest = Infinity,
        sheet = false;
      for (let i = 0; i < at.count; i++) {
        if (girth.getX(i) <= 0) continue;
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
      // (Or its foot ends a hand's breadth under the wing's own fillet, which covers it from outside.)
      else
        assert.ok(
          (over < 1 && under < 1) || (at.z > 0 ? over : under) < 0.15,
          `${p.id}: ${near.toFixed(3)} m apart`
        );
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
        if (seam.getX(i) > 0.02 && at.y < p.shape.length / 2 && at.y > p.shape.length / 2 - 0.12)
          assert.ok(own.locate(at).out > 0.004, kind);
      }
    }
    if (kind !== 'moon-expedition') assert.ok(straps > 0, kind);
  }
});
test('a deckhouse stands on a ship in a coaming, not in a fillet, and the bow has its bulwark', () => {
  const parts = preset('research-ship'),
    house = parts.find(p => p.shape?.use === 'cabin'),
    around = skinSurroundings(house, parts),
    foot = buildSkin(house.shape, around)
      .filter(s => s.role === 'fillet')
      .map(s => s.geometry);
  assert.equal(foot.length, 1);
  // All round: before and behind it as well as at its sides, close to its walls and low.
  const box = new T.Box3().setFromBufferAttribute(foot[0].attributes.position),
    size = bodySkin(house.shape).size;
  assert.ok(box.max.y > size[1] / 2 && box.min.y < -size[1] / 2);
  assert.ok(box.max.x - box.min.x < size[0] + 0.5 && box.max.z < -size[2] / 2 + 0.5);
  const hulls = parts.filter(p => p.shape?.use === 'hull'),
    bow = hulls.find(p => p.shape.caps?.front),
    rail = p =>
      buildSkin(p.shape, {})
        .filter(s => s.role === 'fillet')
        .map(s => new T.Box3().setFromBufferAttribute(s.geometry.attributes.position));
  assert.ok(rail(bow)[0].max.z > bodySkin(bow.shape).size[2] / 2 + 0.3);
  assert.ok(Math.abs(rail(bow)[0].max.x + rail(bow)[0].min.x) < 1e-6);
  // The plate is the side carried on upward: at the edge of the deck both are in one place and face one way, and the
  // deck runs flat out to there. Its top rises in one sweep, about as high over the deck everywhere.
  const skin = bodySkin(bow.shape),
    plate = skin.bow,
    begins = plate.from + plate.slope;
  let last = -9;
  for (let y = begins; y < 4.7; y += 0.1) {
    const deck = skin.at(y).z + skin.at(y).h / 2,
      foot = plate.plate(y, deck),
      corner = plate.toward(y, 1),
      side = plate.toward(y, 1.01),
      top = plate.top(y);
    assert.ok(foot.p.distanceTo(skin.point(y, corner)) < 1e-6, `foot at ${y}`);
    assert.ok(foot.out.dot(skin.normal(y, side)) > 0.9995, `flush at ${y}`);
    assert.ok(skin.normal(y, plate.toward(y, 0.99)).z > 0.98, `flat deck at ${y}`);
    assert.ok(top > last && top - deck > 0.5 && top - deck < 1.1, `top at ${y}: ${top - deck}`);
    last = top;
  }
  for (const lod of [0, 1, 2]) {
    const box = new T.Box3().setFromBufferAttribute(
      buildSkin(bow.shape, {}, lod).find(s => s.role === 'fillet').geometry.attributes.position
    );
    assert.ok(Math.abs(box.max.z - plate.top(bow.shape.length / 2)) < 0.06, `lod ${lod}`);
  }
  for (const other of hulls) if (other !== bow) assert.equal(rail(other).length, 0);
});
test("a ship's deck is cambered, and no other body is", () => {
  for (const use of ['hull', 'empty']) {
    const skin = bodySkin(body(8, oval(6, 3, 7), oval(6, 3, 7), {use})),
      up = skin.point(0, 0).z - skin.point(0, 0.9).z;
    assert.ok(use === 'hull' ? up > 0.04 && up < 0.12 : up < 0.01, `${use} ${up}`);
  }
});
test('a wing goes on where its root fillet ends, at every level of detail', () => {
  let checked = 0;
  for (const kind of ['heavy-lifter', 'regional-twin', 'sport-jet']) {
    const parts = preset(kind);
    for (const p of parts) {
      if (p.shape?.kind !== 'wing' || !p.shape.cuts.length) continue;
      const around = skinSurroundings(p, parts);
      if (around.behind || around.bend) continue;
      for (const lod of [0, 1, 2]) {
        const {root, line} = standing(p.shape, around, lod);
        if (!root || p.shape.fillet <= 0.004) continue;
        const position = buildSkin(p.shape, around, lod).find(s => s.role === 'skin').geometry.attributes
            .position,
          at = new T.Vector3();
        for (const [i, {x, side}] of line.entries()) {
          const end = wingSkin(p.shape).point(root.start[i], x, side);
          let near = Infinity;
          for (let k = 0; k < position.count; k++)
            near = Math.min(near, at.fromBufferAttribute(position, k).distanceTo(end));
          assert.ok(near < 1e-3, `${kind} ${p.id} level ${lod}: ${near} at ${x}`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 100);
});
test('what stands out of a tank follows its wall, keeps to its stretch and stops at the runs', () => {
  for (const d of [1.25, 1.74, 4.2])
    for (const kind of ['ribbed', 'corrugated', 'grid', 'land'])
      for (const lod of [0, 1]) {
        const shape = body(8, round(d), round(d), {use: 'tank'}),
          grid = new Grid(),
          long = kind === 'land' ? 0.08 : 1;
        builtSheets(
          grid,
          shape,
          -1,
          long,
          {kind, gaps: [[2, 0.3]], lugs: [0.8], ...(kind === 'ribbed' && {door: 0.3})},
          lod
        );
        const {position, normal} = grid.geometry().attributes,
          skin = bodySkin(shape),
          p = new T.Vector3(),
          n = new T.Vector3();
        let up = 0;
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          n.fromBufferAttribute(normal, i);
          const {out} = skin.locate(p);
          assert.ok(out > -0.03 && out < 0.2, `${kind} ${d} ${lod}: ${out}`);
          assert.ok(Math.abs(p.y + 1) < long / 2 + 0.15, `${kind}: ${p.y}`);
          assert.ok(Math.abs(n.length() - 1) < 1e-3);
          if (out > 0.002) up++;
        }
        assert.ok(up > position.count / 4, `${kind} ${d} ${lod}`);
      }
});
test('the way a tank is built is a value of its shape, and nothing else is', () => {
  const tank = body(8, round(2), round(2), {use: 'tank', structure: 'grid'});
  assert.ok(isShape(tank));
  assert.equal(normalizeShape(tank).structure, 'grid');
  assert.ok(!isShape({...tank, structure: 'wood'}));
  assert.ok(!isShape({...tank, use: 'empty'}));
  assert.equal(structureOf(tank), 'grid');
  // The ones the samples have are not all alike.
  const ways = [
    [1.74, 8.1],
    [4.2, 6.9],
    [1.25, 3.1],
    [1.74, 8.4]
  ].map(([d, long]) => structureOf(body(long, round(d), round(d), {use: 'tank'})));
  assert.ok(new Set(ways).size >= 3, ways.join());
});
const EVERY = [
  'sport-jet',
  'regional-twin',
  'heavy-lifter',
  'crew-launcher',
  'first-rocket',
  'fairing-launcher',
  'booster-launcher',
  'moon-expedition'
];
test('lines on a wing end on lines: none breaks off where a flap begins, the bare edge stops at the joint of the fillet', () => {
  let wings = 0,
    shared = 0;
  for (const name of EVERY) {
    const parts = preset(name);
    for (const p of parts) {
      if (p.shape?.kind !== 'wing') continue;
      wings++;
      const pieces = buildSkin(p.shape, skinSurroundings(p, parts)),
        fillet = pieces.find(q => q.role === 'fillet')?.geometry;
      if (fillet) {
        const tone = fillet.getAttribute('tone');
        for (let i = 0; i < tone.count; i++)
          assert.notEqual(tone.getX(i), ZONE.leading, `${name}: a bare edge that ends in a fillet`);
      }
      // Where two stretches of the wing's skin meet, the lines along the span stand at one place in the chord.
      const at = pieces[0].geometry.getAttribute('position'),
        seam = pieces[0].geometry.getAttribute('seam'),
        girth = pieces[0].geometry.getAttribute('girth'),
        tone = pieces[0].geometry.getAttribute('tone'),
        places = new Map();
      for (let i = 0; i < at.count; i++) {
        if (![ZONE.skin, ZONE.leading, ZONE.trailing].includes(tone.getX(i)) || seam.getX(i) > 8.9) continue;
        assert.ok(girth.getX(i) > 0.05, `${name}: a wing's skin without its chord`);
        const key = [at.getX(i), at.getY(i), at.getZ(i)].map(v => v.toFixed(4)).join(),
          share = seam.getX(i) / girth.getX(i),
          known = places.get(key);
        if (known !== undefined) {
          shared++;
          assert.ok(
            Math.abs(known - share) < 1e-3,
            `${name}: a line steps by ${Math.abs(known - share)} chords`
          );
        }
        places.set(key, share);
      }
    }
  }
  assert.ok(wings > 30 && shared > 500, `${wings} ${shared}`);
});
test('a rocket’s fin stands on something with all of its root, one that turns on a seat', () => {
  let fins = 0;
  for (const name of EVERY) {
    const parts = preset(name);
    for (const p of parts) {
      if (p.shape?.kind !== 'wing' || p.shape.section !== 'wedge') continue;
      const around = skinSurroundings(p, parts);
      fins++;
      assert.ok(around.shoe, `${name}: a fin without a foot`);
      if (p.shape.moves) {
        const seat = buildSkin(p.shape, around).find(q => q.role === 'fillet')?.geometry;
        assert.ok(seat?.getAttribute('position').count > 100, `${name}: a fin that turns over nothing`);
        const n = seat.getAttribute('normal');
        for (let i = 0; i < n.count; i++)
          assert.ok(
            Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) > 0.5,
            `${name}: a seat with a point that faces nowhere`
          );
      } else assert.ok(standing(p.shape, around, 1).root, `${name}: a root that hangs clear`);
    }
  }
  assert.ok(fins >= 16, String(fins));
});
test('a rubbing strake is one line from stern to bow and runs out at both ends', () => {
  const parts = preset('research-ship'),
    dress = craftDress(parts, true, 'research-ship'),
    hull = new CraftSurfaces(parts, dress.livery),
    details = layoutDetails(hull, dress.frame.marks, 'ship'),
    ends = {1: [], '-1': []};
  for (const p of parts)
    for (const d of details.get(p.id) ?? []) {
      if (d.built?.kind !== 'strake') continue;
      const skin = bodySkin(p.shape);
      for (const [i, y] of [d.y - d.half[1], d.y + d.half[1]].entries())
        ends[d.built.side].push({
          on: d.built.runs[i],
          q: skin
            .point(y, sideAt(skin, y, d.built.side, strakeUnder(d.built.under, i)))
            .applyMatrix4(hull.place(p))
        });
    }
  for (const list of Object.values(ends)) {
    assert.equal(list.filter(e => !e.on).length, 2);
    // Where it goes on, the other piece begins at the very same height.
    for (const e of list.filter(f => f.on)) {
      const [, next] = list.map(f => f.q.distanceTo(e.q)).sort((a, b) => a - b);
      assert.ok(next < 0.03, `a step of ${next} m`);
    }
  }
});
test('the strap over the joint of a tank and its skirt runs down before the foot of a fin, and does not come out of it', () => {
  let joints = 0,
    looked = 0;
  for (const name of [...EVERY, 'space-tug', 'crew-ship']) {
    const parts = preset(name);
    for (const p of parts) {
      const around = p.shape && p.shape.kind !== 'wing' ? skinSurroundings(p, parts) : {};
      if (!around.above) continue;
      const own = p.shape.kind === 'body' ? bodySkin(p.shape) : shellSkin(p.shape),
        top = p.shape.length / 2,
        place = q => new T.Matrix4().compose(new T.Vector3(...q.p), partRotation(q), new T.Vector3(1, 1, 1)),
        toOwn = place(p).invert(),
        /** Of every fin that crosses the joint: the directions its foot takes there. */
        feet = parts.flatMap(q => {
          if (q.shape?.kind !== 'wing') return [];
          const fillet = buildSkin(q.shape, skinSurroundings(q, parts)).find(
            s => s.role === 'fillet'
          )?.geometry;
          if (!fillet) return [];
          const m = toOwn.clone().multiply(place(q)),
            at = fillet.getAttribute('position'),
            middle = new T.Vector3().applyMatrix4(m),
            turn = v => Math.atan2(v.x * middle.z - v.z * middle.x, v.x * middle.x + v.z * middle.z),
            near = [];
          for (let i = 0; i < at.count; i++) {
            const v = new T.Vector3().fromBufferAttribute(at, i).applyMatrix4(m),
              r = Math.hypot(v.x, v.z),
              skin = own.point(Math.min(v.y, top), Math.atan2(v.x, v.z));
            // (What lies on the stage itself: the edge of its foot.)
            if (Math.abs(v.y - top) < 0.12 && Math.abs(r - Math.hypot(skin.x, skin.z)) < 0.03)
              near.push(turn(v));
          }
          return near.length ? [{middle, turn, low: Math.min(...near), high: Math.max(...near)}] : [];
        });
      if (!feet.length) continue;
      joints++;
      for (const lod of [0, 1]) {
        const strap = buildSkin(p.shape, around, lod).find(s => s.role === 'fillet').geometry,
          at = strap.getAttribute('position');
        for (let i = 0; i < at.count; i++) {
          const v = new T.Vector3().fromBufferAttribute(at, i);
          if (Math.abs(v.y - top) > 0.1) continue;
          const a = Math.atan2(v.x, v.z),
            skin = own.point(Math.min(v.y, top), a),
            proud = Math.hypot(v.x, v.z) - Math.hypot(skin.x, skin.z);
          for (const {turn, low, high} of feet) {
            // (Under the flange, which is as broad as a thumb is long, it may still be on its way down.)
            const room = 0.075 / Math.hypot(skin.x, skin.z);
            if (turn(v) < low + room || turn(v) > high - room) continue;
            looked++;
            assert.ok(
              proud < 0.002,
              `${name}: a strap ${(1000 * proud).toFixed(1)} mm out of the stage in the foot of a fin`
            );
          }
        }
      }
    }
  }
  assert.ok(joints >= 4 && looked > 50, `${joints} ${looked}`);
});
