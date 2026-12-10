import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, preset, PARTS} from '../dist/catalog.js';
import {
  createBodyAerodynamics,
  bodyDrag,
  baseDragCoefficients,
  MACH_DRAG_MAX,
  MACH_DRAG_ONSET,
  CROSSFLOW_DRAG
} from '../dist/body-drag.js';
import {surfaceForce} from '../dist/aero.js';
import {wingThickness} from '../dist/wing-aspect.js';
import {atmosphere, soundSpeed, VACUUM} from '../dist/planet.js';
import physics, {sharedPhysics} from '../dist/physics.js';
import * as reference from '../tools/golden/mach-reference.mjs';
import {createBodyAerodynamics as referenceBody} from '../tools/golden/body-drag-reference.mjs';
await physics.init();
const kernel = sharedPhysics(),
  curve = (kind, m) => kernel.drag_mach_curve(kind, m),
  [BLUFF, FAIRED, DISC, WING, STAGNATION, LIFT, BASE] = [0, 1, 2, 3, 4, 5, 6],
  y = new T.Vector3(0, 1, 0),
  near = (a, b, e, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} != ${b} ± ${e}`);

test('the kernel curves equal the JavaScript reference exactly', () => {
  for (const [kind, f] of reference.curves.entries())
    for (let i = 0; i <= 12000; i++) {
      const m = i / 1000;
      assert.equal(curve(kind, m), f(m), `curve ${kind} at Mach ${m}`);
    }
});

test('below the onset Mach number every factor is exactly that at rest', () => {
  for (let m = 0; m <= MACH_DRAG_ONSET; m += 0.01) {
    assert.equal(curve(BLUFF, m), 1);
    assert.equal(curve(DISC, m), 1);
    assert.equal(curve(FAIRED, m), 1);
    assert.equal(curve(WING, m), 0);
    assert.equal(curve(LIFT, m), 0);
  }
  // Faired faces and wings keep their subsonic drag up to their drag-divergence Mach numbers.
  assert.equal(curve(FAIRED, 0.8), 1);
  assert.equal(curve(WING, 0.77), 0);
  assert.equal(curve(LIFT, 1), 0);
});

test('the stagnation pressure coefficient follows the isentropic and Rayleigh pitot relations', () => {
  // (p0 - p) / q of air, gamma 1.4: closed forms evaluated independently of the kernel's arrangement.
  const isentropic = m => ((1 + 0.2 * m * m) ** 3.5 - 1) / (0.7 * m * m),
    pitot = m => ((1.2 * m * m) ** 3.5 * (2.4 / (2.8 * m * m - 0.4)) ** 2.5 - 1) / (0.7 * m * m);
  for (const m of [0.3, 0.6, 0.9, 0.999]) near(curve(STAGNATION, m), isentropic(m), 1e-12, `M ${m}`);
  for (const m of [1, 1.5, 2, 3, 6]) near(curve(STAGNATION, m), pitot(m), 1e-12, `M ${m}`);
  near(curve(STAGNATION, 1), 1.2756, 1e-4);
  near(curve(STAGNATION, 2), 1.6573, 1e-4);
  near(curve(STAGNATION, 50), 1.8394, 1e-3);
  assert.ok(curve(BLUFF, 1e6) <= MACH_DRAG_MAX);
  // From Mach 1 the bluff factor is the full stagnation pressure rise.
  for (const m of [1, 1.3, 2, 4]) assert.equal(curve(BLUFF, m), curve(STAGNATION, m));
  // The disc keeps its base suction: 1 + 0.68 of the rise, 1.57 in the hypersonic limit.
  near(curve(DISC, 50), 1 + 0.68 * (curve(STAGNATION, 50) - 1), 1e-12);
});

test('faired faces peak near Mach 1.1 and fall to 0.6–0.75 of the peak by Mach 2–3', () => {
  let peak = {m: 0, v: 0};
  for (let i = 0; i <= 5000; i++) {
    const m = i / 1000,
      v = curve(FAIRED, m);
    if (v > peak.v) peak = {m, v};
  }
  near(peak.m, 1.1, 1e-9);
  near(peak.v, 2.8, 1e-12);
  const at2 = curve(FAIRED, 2) / peak.v,
    at3 = curve(FAIRED, 3) / peak.v;
  assert.ok(at2 > 0.6 && at2 < 0.75, `Mach 2: ${at2}`);
  assert.ok(at3 > 0.55 && at3 < 0.7, `Mach 3: ${at3}`);
  assert.ok(curve(FAIRED, 3) > curve(FAIRED, 10) && curve(FAIRED, 10) > 1.5);
  // A thick unswept wing: wave drag 0.07 at Mach 1.15, near Ackeret's 16/3 (t/c)² / sqrt(M² - 1)
  // for a 10% section beyond.
  near(curve(WING, 1.15), 0.07, 1e-12);
  for (const m of [2, 3])
    near(curve(WING, m), ((16 / 3) * 0.01) / Math.sqrt(m * m - 1), 0.006, `wing M ${m}`);
  near(curve(LIFT, 2), Math.sqrt(3) / 4, 1e-12);
});

test("wing wave drag scales with the section thickness squared from Korn's drag-divergence Mach", () => {
  // Wave drag 7 (t/c)² at its peak, none below Mach 0.87 - t/c.
  for (const t of [0.04, 0.05, 0.075, 0.1, 0.12]) {
    assert.equal(reference.wingWave(0.87 - t, t), 0);
    assert.ok(reference.wingWave(0.88 - t, t) > 0);
    near(reference.wingWave(1.15, t), 7 * t * t, 1e-15, `t/c ${t}`);
    for (const m of [1.5, 2, 3])
      near(reference.wingWave(m, t) / reference.wingWave(m, 0.1), (t / 0.1) ** 2, 1e-12);
  }
  // The catalogue's sections: the box's thickness over its chord; a hinged surface is the aft quarter
  // of its section; 4–12%.
  near(wingThickness('wing'), 0.075, 1e-12);
  near(wingThickness('fin'), 0.075, 1e-12);
  near(wingThickness('wingDelta'), 0.05, 1e-12);
  near(wingThickness('lightWing'), 0.12, 1e-12);
  near(wingThickness('elevator'), 0.05, 1e-12);
  near(wingThickness('aileron'), 0.07 / 1.2, 1e-12);
  for (const [type, d] of Object.entries(PARTS))
    if (d.wing) assert.ok(wingThickness(type) >= 0.04 && wingThickness(type) <= 0.12, type);
  // The kernel uses each part's thickness: a delta panel pays (5/7.5)² of a standard wing's wave drag
  // at Mach 1.5 at zero lift.
  const flow = new T.Vector3(0, 1.5 * 300, 0),
    q = new T.Quaternion(),
    drag = type =>
      -surfaceForce({type}, q, flow, 1, 300).force.y / PARTS[type].wing - 0.5 * 1 * flow.lengthSq() * 0.01;
  near(drag('wingDelta') / drag('wing'), (0.05 / 0.075) ** 2, 1e-9);
});

test('every curve is continuous with a continuous slope', () => {
  const h = 1e-6;
  for (const kind of [BLUFF, FAIRED, DISC, WING, STAGNATION])
    for (let i = 1; i < 6000; i++) {
      const m = i / 1000,
        left = (curve(kind, m) - curve(kind, m - h)) / h,
        right = (curve(kind, m + h) - curve(kind, m)) / h;
      assert.ok(Math.abs(curve(kind, m + h) - curve(kind, m)) < 1e-4, `jump in ${kind} at ${m}`);
      assert.ok(
        Math.abs(left - right) < 1e-2 * Math.max(1, Math.abs(left)),
        `kink in ${kind} at ${m}: ${left} ${right}`
      );
    }
  // The supersonic drag due to lift starts from zero at Mach 1 (a kink there is the Ackeret square root).
  assert.ok(curve(LIFT, 1 + 1e-9) < 1e-4);
});

test('a nose cone on a tank lands in the range of real slender bodies', () => {
  // Real slender rockets (from memory, unverified): about 0.25-0.4 subsonic, the lower figure under
  // power (the plume fills the base), 0.5-0.6 near Mach 1-1.2 under power and more without, falling
  // supersonic. The nose (0.15 on its circle) with skin friction and a blunt base behind the tank.
  const model = createBodyAerodynamics([part('nose', [0, 1.5, 0]), part('tank')]),
    circle = (Math.PI / 4) * 1.25 ** 2,
    cd = m => model.dragArea(y, m) / circle;
  near(cd(0.5), 0.15 + 0.12 + (0.003 * model.wettedArea) / circle, 0.001);
  near(cd(0.8), cd(0.5), 1e-12);
  assert.ok(cd(0.5) > 0.3 && cd(0.5) < 0.4, `Mach 0.5: ${cd(0.5)}`);
  assert.ok(cd(1.1) > 0.7 && cd(1.1) < 0.95, `Mach 1.1: ${cd(1.1)}`);
  assert.ok(cd(2) > 0.55 && cd(2) < 0.7, `Mach 2: ${cd(2)}`);
  assert.ok(cd(3) > 0.45 && cd(3) < 0.6, `Mach 3: ${cd(3)}`);
  // With an engine firing under two tanks the base is gone: about 0.22 subsonic, 0.5 at Mach 1.1.
  const engine = part('engine', [0, -2.6, 0]),
    stack = createBodyAerodynamics([
      part('nose', [0, 2.5, 0]),
      part('tank', [0, 1, 0]),
      part('tank', [0, -1, 0]),
      engine
    ]);
  stack.burning(new Map([[engine.id, 1]]));
  const powered = m => stack.dragArea(y, m) / circle;
  assert.ok(powered(0.5) > 0.2 && powered(0.5) < 0.3, `powered Mach 0.5: ${powered(0.5)}`);
  assert.ok(powered(1.1) > 0.45 && powered(1.1) < 0.65, `powered Mach 1.1: ${powered(1.1)}`);
  // A blunt face is worse at every Mach number and keeps rising with the stagnation pressure.
  const blunt = createBodyAerodynamics([part('tank')]),
    bluntCd = m => blunt.dragArea(y, m) / circle;
  for (const m of [0, 0.9, 1.1, 2, 3, 6]) assert.ok(bluntCd(m) > cd(m));
  const front = m => blunt.dragArea(y, m) - 0.003 * blunt.wettedArea - 0.12 * circle * curve(BASE, m);
  near(front(2) / front(0), curve(BLUFF, 2), 1e-12);
});

test('a blended nose has little subsonic pressure drag but the wave drag of its shape', () => {
  // The cockpit's front is 0.02 subsonic; its transonic rise is that of a 0.08 face. Without the
  // wave basis the rise would be that of the 0.02 face.
  const saved = PARTS.cockpit,
    circle = (Math.PI / 4) * 1.25 ** 2,
    craft = () => createBodyAerodynamics([part('cockpit', [0, 2, 0]), part('tank')]);
  try {
    const shaped = craft();
    PARTS.cockpit = {...saved, axialWaveDrag: undefined};
    const plain = craft();
    near(shaped.dragArea(y, 0.5), plain.dragArea(y, 0.5), 1e-12);
    near(
      shaped.dragArea(y, 1.1) - plain.dragArea(y, 1.1),
      circle * (0.08 - 0.02) * (curve(FAIRED, 1.1) - 1),
      1e-9
    );
  } finally {
    PARTS.cockpit = saved;
  }
});

test('each face sees the Mach number along its normal, and faired faces never exceed bluff ones', () => {
  const tank = createBodyAerodynamics([part('tank')]),
    side = new T.Vector3(1, 0, 0),
    friction = 0.003 * tank.wettedArea,
    circle = (Math.PI / 4) * 1.25 ** 2;
  // Broadside, the side sees the full Mach number; at 60° from the axis the front end sees its
  // cosine, the crossflow on the sides (sin³ of the angle along the wind) the Mach number across the
  // axis, and the base behind its aft end (half of it facing aft) the free-stream Mach number. The
  // potential body lift on the windward end, sin 2α·cos(α/2), has its sin α share along the wind at any
  // Mach number; the blunt aft end gives none of it back.
  near(tank.dragArea(side, 2) - friction, (tank.dragArea(side, 0) - friction) * curve(BLUFF, 2), 1e-12);
  const across = Math.sin(Math.PI / 3),
    slant = new T.Vector3(across, Math.cos(Math.PI / 3), 0),
    expected =
      0.4 * circle * 0.5 * curve(BLUFF, 2 * 0.5) +
      CROSSFLOW_DRAG * 1.25 * 2 * across ** 3 * curve(BLUFF, 2 * across) +
      circle * 2 * across * 0.5 * Math.cos(Math.PI / 6) * across;
  near(tank.dragArea(slant, 2), expected + 0.12 * circle * 0.5 * curve(BASE, 2) + friction, 1e-12);
  // A capsule (0.28, faired) would pass a flat face near its peak without the cap.
  const capsule = createBodyAerodynamics([part('capsule')]),
    front = PARTS.capsule.size[0] * PARTS.capsule.size[2];
  const capsuleFront = m =>
    capsule.dragArea(y, m) -
    0.003 * capsule.wettedArea -
    baseDragCoefficients(PARTS.capsule)[1] * front * curve(BASE, m);
  for (const m of [1, 1.1, 1.5, 3]) assert.ok(capsuleFront(m) <= front * 0.4 * curve(BLUFF, m) + 1e-12);
  // The heat shield (disc) at Mach 6.
  const shield = createBodyAerodynamics([part('heatShield')]);
  near(shield.dragArea(y, 6) - 0.003 * shield.wettedArea, Math.PI * 1.1 * curve(DISC, 6), 1e-9);
});

test('the kernel and the JavaScript reference agree on whole craft at every Mach number', () => {
  for (const kind of ['atlas', 'launcher', 'plane', 'plane-large', 'transport', 'returner', 'tug-launcher']) {
    const parts = preset(kind),
      a = createBodyAerodynamics(parts),
      b = referenceBody(parts);
    for (const direction of [
      y,
      new T.Vector3(0.1, 1, 0.05),
      new T.Vector3(0, 0.2, 1),
      new T.Vector3(1, -0.3, 0.4)
    ])
      for (const m of [0, 0.7, 0.95, 1.1, 1.6, 3, 7]) {
        const expected = b.dragArea(direction, m);
        near(a.dragArea(direction, m), expected, 1e-9 + 1e-12 * expected, `${kind} M ${m}`);
        // The whole force with the body's lift, and its moment.
        const mine = a.forceArea(direction, m),
          theirs = b.forceArea(direction, m);
        for (const key of ['force', 'moment', 'normal'])
          for (const axis of ['x', 'y', 'z'])
            near(
              mine[key][axis],
              theirs[key][axis],
              1e-9 + 1e-12 * Math.abs(theirs[key][axis]),
              `${kind} M ${m} ${key}`
            );
      }
    a.dispose();
  }
});

test('body drag takes its Mach number from the speed of sound, and refuses a missing one', () => {
  const model = createBodyAerodynamics([part('nose', [0, 1.5, 0]), part('tank')]),
    q = new T.Quaternion(),
    v = new T.Vector3(0, 680, 0),
    {cdArea, force} = bodyDrag(model, q, v, 0.4, 340);
  near(cdArea, model.dragArea(y, 2), 1e-12);
  near(force.length(), 0.5 * 0.4 * 680 * 680 * cdArea, 1e-6);
  assert.ok(Number.isNaN(bodyDrag(model, q, v, 0.4, undefined).force.y));
  assert.ok(Number.isNaN(model.dragArea(y, NaN)));
  for (const m of [0, 1.1, 3, 30])
    assert.ok(model.dragArea(new T.Vector3(1, 2, 0.5), m) <= model.maxCdArea * MACH_DRAG_MAX);
});

test('the speed of sound follows the temperature of the air; space has no drag', () => {
  near(atmosphere(0).soundSpeed, 340.29, 0.01);
  near(soundSpeed(216.65), 295.07, 0.01);
  near(atmosphere(12000).soundSpeed, soundSpeed(atmosphere(12000).temperature), 1e-12);
  assert.ok(Number.isFinite(VACUUM.soundSpeed) && VACUUM.density === 0);
  const model = createBodyAerodynamics([part('tank')]);
  assert.equal(
    bodyDrag(model, new T.Quaternion(), new T.Vector3(0, 2000, 0), 0, VACUUM.soundSpeed).force.length(),
    0
  );
});

test('wings gain wave drag past their drag-divergence Mach number with the same lift', () => {
  const wing = part('wing'),
    q = new T.Quaternion(),
    sound = 300,
    alpha = 0.04,
    at = speed =>
      surfaceForce(
        wing,
        q,
        new T.Vector3(0, Math.cos(alpha), -Math.sin(alpha)).multiplyScalar(speed),
        0.5,
        sound
      ),
    coefficient = (speed, r) =>
      -r.force.dot(new T.Vector3(0, Math.cos(alpha), -Math.sin(alpha))) /
      (0.5 * 0.5 * speed * speed * PARTS.wing.wing);
  const slow = at(200),
    transonic = at(1.15 * sound),
    fast = at(2 * sound);
  near(slow.cl, transonic.cl, 1e-12);
  near(slow.cl, fast.cl, 1e-12);
  const base = coefficient(200, slow);
  // Profile 0.01 and the induced drag below; past Mach 1 the drag due to lift is at least Ackeret's.
  // The standard wing's section is 7.5% thick: wave drag 7·0.075² at Mach 1.15.
  const induced = base - 0.01;
  near(
    coefficient(1.15 * sound, transonic),
    0.01 + 7 * 0.075 ** 2 + Math.max(induced, slow.cl ** 2 * curve(LIFT, 1.15)),
    1e-9
  );
  assert.ok(coefficient(2 * sound, fast) > base + reference.wingWave(2, 0.075));
  // In water there is no compressibility.
  const water = surfaceForce(wing, q, new T.Vector3(0, 400, -16), 1000, Infinity),
    still = surfaceForce(wing, q, new T.Vector3(0, 400, -16), 1000, 1e12);
  assert.ok(water.force.distanceTo(still.force) < 1e-6 * water.force.length());
});
