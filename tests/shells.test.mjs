import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {nodes, nodePoint, nodeAxis, part, spec} from '../dist/catalog.js';
import {nodePose} from '../dist/attachment-nodes.js';
import {cargoShellBoxes} from '../dist/cargo-geometry.js';
import {Flight, validateCraft} from '../dist/core.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {fleet} from '../dist/fleet.js';
import {isStackEnd} from '../dist/node-pick.js';
import {surfaceHitPose} from '../dist/placement-poses.js';
import {SHELL_FORMS} from '../dist/shape-spec.js';
import {bodySkin, shellAxis, shellSkin} from '../dist/shape-skin.js';
import {isShape, mirrorShape, normalizeShape, sameShape} from '../dist/shape.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {catalogContractErrors} from '../tools/catalog-contract.mjs';

const round = d => ({w: d, h: d, n: 2}),
  {interstage, skirt, fairing} = SHELL_FORMS,
  shell = shape => ({...part('shapedShell'), shape}),
  hold = (o = {}) => ({
    kind: 'body',
    length: 8,
    front: {w: 3.2, h: 3.4, n: 2.4},
    rear: {w: 3.2, h: 3.4, n: 2.4},
    use: 'bay',
    bay: {from: 0.15, to: 0.85, half: 1.2},
    ...o
  }),
  bay = (o = {}) => ({...part('shapedBody'), shape: hold(o)});
/** Hangs a part by its first node on a node of the parent, in line. */
const under = (parts, parent, child, node = 1) => {
  const at = nodePose(parent, node).position;
  child.p = at.sub(new T.Vector3(...nodePoint(nodes(child)[0]))).toArray();
  child.parent = parent.id;
  child.attachment = {mode: 'node', parentNode: node, ownNode: 0};
  parts.push(child);
  return child;
};
/** Two stages round an engine that stands inside the interstage, five engines in a skirt under them. */
function twoStages() {
  const parts = [{...part('probe'), p: [0, 20, 0]}],
    upper = under(parts, parts[0], {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 3, front: round(2.5), rear: round(2.5), use: 'tank'}
    }),
    engine = under(parts, upper, {...part('engineVacLarge'), stage: 1}),
    reach = spec(engine).size[1],
    ring = under(parts, engine, {
      ...shell({...interstage, length: reach + 0.6, inset: reach}),
      stage: 1
    }),
    lower = under(parts, ring, {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 8, front: round(2.5), rear: round(2.5), use: 'tank'}
    }),
    base = under(parts, lower, shell({...skirt, rear: round(2.5)}));
  for (const [x, z] of [
    [0.55, 0.55],
    [-0.55, 0.55],
    [0.55, -0.55],
    [-0.55, -0.55]
  ]) {
    const e = part('engineSeaMedium');
    e.p = nodePose(base, 1).position.toArray();
    e.p = [e.p[0] + x, e.p[1] - spec(e).size[1] / 2, e.p[2] + z];
    e.parent = base.id;
    e.attachment = {mode: 'surface'};
    parts.push(e);
  }
  return {parts: validateCraft({version: 1, parts}), upper, engine, ring, lower, base};
}

test('shells and holds are checked like every shape, and their figures keep the catalogue contract', () => {
  for (const s of [interstage, skirt, fairing, hold()]) {
    assert.ok(isShape(s));
    assert.ok(sameShape(normalizeShape(normalizeShape(s)), s));
    assert.ok(sameShape(mirrorShape(s), s));
  }
  const {nose: _, ...open} = fairing;
  for (const bad of [
    open,
    {...interstage, nose: fairing.nose},
    {...interstage, inset: 5},
    {...interstage, form: 'tube'},
    {...fairing, front: round(2)},
    {...fairing, nose: {...fairing.nose, droop: 0.3}},
    {...fairing, inset: 4},
    hold({bay: undefined}),
    hold({use: 'tank'}),
    hold({bay: {from: 0.5, to: 0.6, half: 1}}),
    hold({bay: {from: 0.1, to: 0.9, half: 3}})
  ])
    assert.equal(isShape(bad), false, JSON.stringify(bad));
  assert.deepEqual(
    catalogContractErrors({
      a: {...spec(shell(interstage)), code: 'A-1'},
      b: {...spec(shell(skirt)), code: 'B-1'},
      c: {...spec(shell(fairing)), code: 'C-1'},
      d: {...spec(bay()), code: 'D-1'}
    }),
    []
  );
});
test('a fairing weighs, stands and parts like the stock one of its size', () => {
  const own = spec(shell(fairing)),
    stock = spec(part('fairingHalfMedium'));
  assert.ok(Math.abs(own.mass / own.size[1] / (stock.mass / stock.size[1]) - 1) < 0.35);
  // Thrown clear faster than the stock halves: under thrust they would strike the fins behind.
  assert.deepEqual(own.separation, {...stock.separation, speed: 5});
  // Put round a tank's end from its side and mirrored, the two halves close about the stack's axis.
  const tank = {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 2, front: round(2.5), rear: round(2.5), use: 'tank'}
    },
    pose = surfaceHitPose(
      shell(fairing),
      {...tank, position: new T.Vector3(), rotation: new T.Quaternion()},
      new T.Vector3(1.25, 1, 0.1),
      new T.Vector3(0, 1, 0)
    ),
    halves = symmetricParts(
      [tank],
      shell(fairing),
      {...pose, parent: tank.id, attachment: {mode: 'surface'}},
      '2',
      'vab'
    );
  for (const p of halves) {
    const axis = new T.Vector3(shellAxis(p.shape), 0, 0)
      .applyEuler(new T.Euler(...p.r))
      .add(new T.Vector3(...p.p));
    assert.ok(Math.hypot(axis.x, axis.z) < 1e-6);
    assert.ok(Math.abs(p.p[1] - (1 + fairing.length / 2)) < 1e-6);
  }
  assert.ok(halves[0].p[0] * halves[1].p[0] < 0);
});
test('an interstage reaches up round the engine it hangs under, and a skirt’s plate lies inside', () => {
  const {parts, upper, ring, base} = twoStages(),
    top = p => p.p[1] + p.shape.length / 2,
    bottom = p => p.p[1] - p.shape.length / 2;
  assert.ok(Math.abs(top(ring) - bottom(upper)) < 1e-6, 'wall to wall with the stage above');
  assert.ok([0, 1].every(i => isStackEnd(ring, i)) && !isStackEnd(ring, 2));
  assert.deepEqual(nodeAxis(nodes(ring)[0]), [0, 1, 0]);
  const plate = nodePose(base, 1).position.y;
  assert.ok(plate > bottom(base) + 0.4);
  const boots = parts.filter(p => p.parent === base.id).map(p => ({x: p.p[0], z: p.p[2], radius: 0.6})),
    count = m => buildSkin(base.shape, {mounts: m})[0].geometry.index.count;
  assert.ok(count(boots) > count([]));
});
test('two stages fly: the lower one leaves with the interstage round it', () => {
  const {parts, ring, lower, engine} = twoStages();
  const f = new Flight(parts, 'land');
  let g;
  try {
    f.throttle = 0.6;
    f.stageNext();
    for (let i = 0; i < 6 * 120; i++) f.step(1 / 120, {});
    assert.ok(f.orbit.vertical > 5);
    // Shut down before it is let go: a stage that still pushes runs into the one above (stage-ram.test.mjs).
    f.throttle = 0;
    for (let i = 0; i < 60; i++) f.step(1 / 120, {});
    f.stageNext();
    for (let i = 0; i < 2 * 120; i++) f.step(1 / 120, {});
    f.throttle = 0.6;
    for (let i = 0; i < 2 * 120; i++) f.step(1 / 120, {});
    const spent = fleet(f).find(v => v.parts.some(p => p.id === ring.id));
    assert.ok(spent !== f && spent.parts.some(p => p.id === lower.id));
    assert.ok(f.parts.some(p => p.id === engine.id) && f.active.has(engine.id));
    assert.equal(f.crashed, false);
    assert.equal(f.failureEvents.length, 0);
    g = loadFlight(saveFlight(f));
    assert.deepEqual(
      fleet(g).map(v => v.parts.length),
      fleet(f).map(v => v.parts.length)
    );
  } finally {
    f.dispose();
    g?.dispose();
  }
});
test('a hold’s walls follow its skin; its doors open without moving its centre of mass', () => {
  const p = bay(),
    d = spec(p),
    skin = bodySkin(p.shape),
    volume = open => cargoShellBoxes(d, open).reduce((sum, b) => sum + b.size[0] * b.size[1] * b.size[2], 0);
  assert.ok(Math.abs(volume(true) - volume(false)) < 1e-9);
  for (const b of cargoShellBoxes(d).slice(0, -1))
    if (b.size[1] < 7) assert.ok(skin.implicit(new T.Vector3(...b.center)) < 0.02);
  // Something on the floor sees the sky once they are open.
  const [seat] = nodes(p).slice(6);
  assert.deepEqual(nodeAxis(seat), [0, 0, 1]);
  const over = cargoShellBoxes(d, true).filter(
    b => b.center[2] > 0.5 && Math.abs(b.center[0]) < 0.8 && Math.abs(b.center[1] - seat[1]) < b.size[1] / 2
  );
  assert.equal(over.length, 0);
  const f = new Flight(
    [
      {...part('probe'), p: [0, 6, 0]},
      {...p, parent: null, p: [0, 1.7, 0]}
    ].slice(1),
    'land'
  );
  try {
    for (const open of [true, false]) {
      f.parts[0].cargoOpen = open;
      f.buildColliders();
      for (let i = 0; i < 60; i++) f.step(1 / 120, {});
      assert.ok(Number.isFinite(f.pos.y));
    }
  } finally {
    f.dispose();
  }
});
test('a hold has a real opening: no skin over it but the doors', () => {
  const shape = hold(),
    [skin, ...doors] = buildSkin(shape),
    own = bodySkin(shape),
    over = geometry => {
      const p = geometry.getAttribute('position');
      let n = 0;
      for (let i = 0; i < p.count; i++) {
        const v = new T.Vector3().fromBufferAttribute(p, i);
        if (Math.abs(v.y) < 2.5 && v.z > 0.9 && own.locate(v).out > -0.02) n++;
      }
      return n;
    };
  assert.equal(over(skin.geometry), 0);
  assert.deepEqual(
    doors.map(d => d.side),
    [1, -1]
  );
  for (const d of doors) assert.ok(over(d.geometry) > 4);
  assert.ok(shellSkin(interstage).size[1] === interstage.length);
});
test('the boot of an engine beside the wall of a skirt stays inside it', () => {
  const [{geometry}] = buildSkin(skirt, {
      mounts: [{x: 0.3 * skirt.rear.w, z: 0, radius: 0.24 * skirt.rear.w}]
    }),
    skin = shellSkin(skirt),
    p = geometry.getAttribute('position'),
    tone = geometry.getAttribute('tone');
  let seen = 0;
  for (let i = 0; i < p.count; i++)
    if (tone.getX(i) === 15 && ++seen)
      assert.ok(skin.locate(new T.Vector3().fromBufferAttribute(p, i)).out < -0.01);
  assert.ok(seen > 50);
});
test('two that meet share the points of their joint, whatever their lengths and tapers', () => {
  const ring = (shape, end) => {
      const p = buildSkin(shape)[0].geometry.getAttribute('position'),
        y = (end * shape.length) / 2,
        out = shape[end > 0 ? 'front' : 'rear'].w / 2,
        set = new Set();
      for (let i = 0; i < p.count; i++)
        if (Math.abs(p.getY(i) - y) < 1e-5 && Math.abs(Math.hypot(p.getX(i), p.getZ(i)) - out) < 1e-3)
          set.add([p.getX(i), p.getZ(i)].map(v => (Math.round(v * 500) || 0) / 500).join());
      return set;
    },
    tank = {kind: 'body', length: 9, front: round(1.4), rear: skirt.front, use: 'empty'},
    a = ring(tank, -1),
    b = ring(skirt, 1);
  assert.equal(a.size, 80);
  assert.ok([...b].filter(v => a.has(v)).length > 70);
});
test('what is bolted on a shell looks outward', () => {
  for (const shape of [interstage, skirt]) {
    const [{geometry}] = buildSkin(shape),
      skin = shellSkin(shape),
      p = geometry.getAttribute('position'),
      n = geometry.getAttribute('normal'),
      tone = geometry.getAttribute('tone');
    let out = 0,
      inward = 0;
    for (let i = 0; i < p.count; i++) {
      const at = new T.Vector3().fromBufferAttribute(p, i);
      // Fittings of bare metal, away from the wall's own edges.
      if (tone.getX(i) !== 17 || Math.abs(at.y) > shape.length / 2 - 0.01 || skin.locate(at).out < 0.004)
        continue;
      const d = at.setY(0).normalize().dot(new T.Vector3().fromBufferAttribute(n, i));
      if (d > 0.5) out++;
      if (d < -0.5) inward++;
    }
    assert.ok(out > 12 && !inward, `${shape.form}: ${out} out, ${inward} in`);
  }
});
