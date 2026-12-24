// A clean separation never breaks anything: boosters of any length, alone, in pairs and in fours, held low, in the
// middle or high, full or empty, the engines running or not, in space and at the thickest of the ascent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {CraftBuilder, body, cap, panel} from '../dist/craft-builder.js';
import {fleet} from '../dist/fleet.js';
import {VESSEL_COLLISION} from '../dist/vessel-collision.js';

const round = d => ({w: d, h: d, n: 2}),
  wing = (span, root) =>
    panel({span, root, tip: root * 0.45, lead: 40, thick: [0.09, 0.045], section: 'wedge'}),
  DIAGONAL = Math.SQRT1_2;
/** A core of 1.6 m with `count` boosters of 1.25 m, their feet level with its own; `held`: -1 low, 0 middle, 1 high. */
function launcher({part, count, long, held}) {
  const c = new CraftBuilder('vab'),
    high = Math.max(9, long),
    probe = c.root('probe', [0, 20, 0]),
    core = c.join(
      c.join(probe, body(1, round(1), round(1.6))),
      body(high, round(1.6), round(1.6), {use: 'tank'})
    ),
    foot = core.p[1] - high / 2,
    middle = foot + long / 2,
    copies = String(count);
  c.join(core, 'engineSeaMedium', {stage: 0});
  const [link] = c.mount(core, part, [0.8, middle + held * (long / 2 - 0.6), 0], [1, 0, 0], {
      copies,
      stage: 1
    }),
    before = new Set(c.parts);
  c.mount(
    link,
    body(long, round(1.25), round(1.25), {
      use: 'tank',
      caps: {front: cap(Math.min(1.7, long * 0.4), 0.5)}
    }),
    [1.1, middle, 0],
    [1, 0, 0],
    {copies}
  );
  const boosters = c.parts.filter(p => !before.has(p));
  assert.equal(boosters.length, count);
  for (const b of boosters) {
    c.join(b, 'engineSeaMedium', {stage: 0});
    const out = [Math.round(b.p[0] / 1.425), 0, Math.round(b.p[2] / 1.425)];
    c.mount(b, wing(1, 1.4), [b.p[0] + out[0] * 0.625, foot + 0.9, b.p[2] + out[2] * 0.625], out);
  }
  c.mount(core, wing(1.3, 1.8), [0.8 * DIAGONAL, foot + 1.2, 0.8 * DIAGONAL], [DIAGONAL, 0, DIAGONAL], {
    copies: '4'
  });
  return {parts: c.done(), boosters: new Set(boosters.map(b => b.id))};
}
/** Lets the boosters go and looks on for three seconds: what broke first, or ''. */
function dropped(o) {
  const {parts, boosters} = launcher(o),
    f = new Flight(parts, o.air ? 'land' : 'orbit');
  try {
    f.throttle = o.thrust;
    f.stageNext();
    if (o.air) {
      f.pos.y += 8000;
      f.vel.y += 350;
    }
    for (const [id, v] of f.fuel) f.fuel.set(id, v * (boosters.has(id) ? o.fill : 0.6));
    for (let i = 0; i < 30; i++) f.step(1 / 120);
    f.stageNext();
    assert.equal(f.detached.length, o.count);
    const events = () => fleet(f).flatMap(v => v.failureEvents);
    for (let i = 0; i < 3 * 120 && !events().length; i++) f.step(1 / 120);
    const [e] = events();
    return e ? `${JSON.stringify(o)}: ${e.type} by ${e.cause}` : '';
  } finally {
    f.dispose();
  }
}
const table = (part, where) =>
  [1, 2, 4].flatMap(count =>
    [3, 8, 14].flatMap(long =>
      [-1, 0, 1].flatMap(held =>
        [0, 1].flatMap(thrust => where.map(([air, fill]) => ({part, count, long, held, thrust, air, fill})))
      )
    )
  );
for (const [name, part, where] of [
  [
    'motors',
    'radialDecouplerPush',
    [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1]
    ]
  ],
  // Without motors an empty booster is the wind's in thick air, and may be thrown back: what the others are for.
  [
    'no motors',
    'radialDecoupler',
    [
      [0, 0],
      [0, 1],
      [1, 1]
    ]
  ]
])
  test(`boosters on side decouplers with ${name} leave without a scratch`, () => {
    assert.deepEqual(table(part, where).map(dropped).filter(Boolean), []);
  });
test('the tall boosters of a craft leave its engine alone: nothing touches it, and it does not turn', () => {
  for (const throttle of [0, 1]) {
    const f = new Flight(preset('asparagus'), 'orbit');
    let fastest = 0;
    try {
      f.throttle = throttle;
      f.stageNext();
      for (let i = 0; i < 30; i++) f.step(1 / 60);
      VESSEL_COLLISION.onContact = e => (fastest = Math.max(fastest, e.speed));
      f.stageNext();
      const [booster] = f.detached;
      assert.ok(booster.omega.length() > 0.1, 'nose first all the same');
      for (let i = 0; i < 360; i++) f.step(1 / 60);
      assert.ok(fastest < 0.05 && f.omega.length() < 1e-3, `${fastest} m/s, ${f.omega.length()} rad/s`);
      assert.deepEqual(
        fleet(f).flatMap(v => v.failureEvents),
        []
      );
    } finally {
      VESSEL_COLLISION.onContact = null;
      f.dispose();
    }
  }
});
