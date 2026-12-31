// Going round the map with Tab looks and changes nothing: the real map (flight-map.js) with a page that only remembers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';

/** An element that takes everything and answers with more of its kind; what is set on it stays. */
function fake(tag = '') {
  const own = {tag, value: '', hidden: false, disabled: false, open: false, checked: false, textContent: ''},
    found = new Map();
  own.querySelector = selector => {
    if (!found.has(selector)) found.set(selector, fake());
    return found.get(selector);
  };
  own.querySelectorAll = () => [];
  own.getContext = () => fake();
  own.dataset = {};
  own.style = {};
  own.children = new Proxy([], {get: (list, key) => (/^\d+$/.test(String(key)) ? fake() : list[key])});
  own.classList = {add() {}, remove() {}, toggle() {}, contains: () => false};
  return new Proxy(own, {
    get: (o, key) =>
      key in o ? o[key] : key === 'tagName' ? undefined : typeof key === 'symbol' ? undefined : () => fake()
  });
}
const made = [];
globalThis.document = Object.assign(fake(), {
  createElement: tag => {
    const e = fake(tag);
    made.push(e);
    return e;
  },
  createTextNode: () => fake()
});
globalThis.window = {addEventListener() {}};
globalThis.ResizeObserver = class {
  observe() {}
};
globalThis.Option = class {
  constructor(text, value) {
    Object.assign(this, {text, value, dataset: {}});
  }
};
document.querySelector('#orbitOverlay').hidden = true;

const {mountFlightMap} = await import('../dist/flight-map.js'),
  {mapRound, OWN, craftStop} = await import('../dist/map-round.js'),
  {keepWorld, worldTarget} = await import('../dist/world-target.js'),
  {warpingToPoint} = await import('../dist/auto-warp-ui.js'),
  {bodyOrbitState, bodyState} = await import('../dist/celestial.js'),
  {BODIES, ICE_MOON, MOON, SUN} = await import('../dist/bodies.js');

/** A circular orbit about a body, as the map gets it. */
function orbitAt(body) {
  const at = bodyState(body, 0),
    r = body.radius * 1.5 + 100000;
  return bodyOrbitState(
    at.position.clone().add(new T.Vector3(r, 0, 0)),
    at.velocity.clone().add(new T.Vector3(0, 0, Math.sqrt(body.mu / r))),
    0
  );
}
const craft = (id, body, more = {}) => {
  const orbit = orbitAt(body);
  return {
    id,
    name: id,
    position: orbit.r,
    orbit,
    controllable: true,
    target: false,
    distance: 1e5,
    speed: 10,
    ...more
  };
};
/** The map, with a record of everything it asks the plan, the target or the flight to do. */
function map(vessels) {
  const calls = [],
    asks =
      name =>
      (...args) => {
        calls.push(name + ' ' + JSON.stringify(args.filter(a => typeof a !== 'object')));
        return '';
      };
  made.length = 0;
  const worlds = [];
  const flight = {vesselName: '自機', vesselId: 'own', landed: true, universalTime: 0},
    m = mountFlightMap(
      fake('canvas'),
      asks('target'),
      () => flight,
      asks('switch'),
      Object.fromEntries(['change', 'leaveDraft', 'select', 'draftOn', 'fromPresent'].map(k => [k, asks(k)])),
      {step: () => null, home: () => null, make: asks('make'), words: () => ''},
      asks('rename'),
      world => {
        worlds.push(world?.id ?? null);
        keepWorld(flight, world);
      }
    ),
    choice = made.find(e => e.className === 'mapBodyChoice');
  m.update(orbitAt(BODIES.find(b => b.id === 'planet')), null, vessels);
  return {
    m,
    worlds,
    calls,
    choice,
    flight,
    before: JSON.stringify(flight),
    fields: made.filter(e => e !== choice)
  };
}
const settings = ({calls, flight, fields}) => ({
  plane: worldTarget(flight)?.id ?? null,
  warp: !!warpingToPoint(),
  flight: JSON.stringify(flight),
  asked: [...calls],
  fields: fields
    .filter(e => ['select', 'input', 'details'].includes(e.tag))
    .map(e => [e.tag, e.value, e.checked, e.open].join())
});
const VESSELS = {
  'no target': [craft('a', MOON), craft('b', ICE_MOON)],
  'a craft as target': [craft('a', MOON), craft('b', ICE_MOON, {target: true})]
};
for (const [name, vessels] of Object.entries(VESSELS))
  for (const plane of [null, ICE_MOON])
    test(`a whole round changes nothing of the plan: ${name}, plane of ${plane?.id ?? 'none'}`, () => {
      const page = map(vessels),
        stops = mapRound('planet', vessels, null).length;
      keepWorld(page.flight, plane);
      const before = settings(page);
      assert.ok(before.fields.length > 3);
      for (const step of [1, -1])
        for (let i = 0; i <= stops; i++) {
          const at = page.m.goRound(step);
          assert.deepEqual(settings(page), before, 'at ' + at);
        }
    });
test('the round of that test holds every body and both craft', () => {
  const {m} = map(VESSELS['no target']),
    round = mapRound('planet', VESSELS['no target'], null),
    names = new Set(round.map(() => m.goRound(1)));
  assert.equal(names.size, round.length);
  for (const b of BODIES) assert.ok(names.has(b.name), b.name);
  assert.ok(round.includes(OWN) && round.includes(craftStop('a')) && round.includes(SUN.id));
});
test('a card that is open chooses nothing; its button makes the world the target, and clears it', () => {
  const {m, choice, flight, worlds} = map(VESSELS['no target']),
    aim = made[made.findLastIndex(e => e.tag === 'button' && e.textContent === 'ここを中心に表示') - 1];
  assert.equal(aim.tag, 'button');
  m.goRound(1);
  choice.value = ICE_MOON.id;
  choice.onchange();
  assert.deepEqual(worlds, []);
  aim.onclick();
  assert.deepEqual(worlds, [ICE_MOON.id]);
  assert.equal(worldTarget(flight).id, ICE_MOON.id);
  // Tab goes on and leaves it where it is; a plan made from another card does too.
  while (m.goRound(1) !== MOON.name);
  made
    .filter(e => e.tag === 'button' && e.className === 'primary' && e.onclick)
    .at(-1)
    .onclick();
  assert.equal(worldTarget(flight).id, ICE_MOON.id);
  while (m.goRound(1) !== ICE_MOON.name);
  aim.onclick();
  assert.deepEqual(worlds, [ICE_MOON.id, null]);
});
