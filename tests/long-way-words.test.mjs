// What the goal line and the hints say on the way to the Moon, past it and back into the air: what the path
// really does, and the next thing to do. The cases are those of a player's flight (12-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {flyby, homeNeed} from '../dist/way-home.js';
import {AirStop, airEntry, AIR_LEAD} from '../dist/air-entry.js';
import {MOON, PRIMARY, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';

const coast = {
    ...{rocket: true, aircraft: false, fromHome: true, backHome: false, started: true, onGround: false},
    ...{
      crashed: false,
      controllable: true,
      piloted: false,
      aborted: false,
      speed: 3000,
      tilt: 90,
      heading: 90
    },
    ...{thrusting: false, throttled: true, engineReady: true, nextStage: ['separate'], chute: 'stowed'},
    ...{planned: false, pending: false, orbited: true, mapSeen: true, touch: false},
    ...{altitude: 128000, vertical: 266, apoapsis: 11694000, periapsis: 122500, maxAltitude: 128000}
  },
  meets = altitude => ({meets: true, altitude});

test('a path toward the Moon is named by what it does there', () => {
  const said = more => flightGoal({...coast, ...more});
  const pass = said({moonward: meets(444100)});
  assert.match(pass.text, /モナカへ向かっています！ 最接近 444\.1 km/);
  assert.equal(pass.done, true);
  // Shot 143: the map alone said it would hit.
  const hit = said({moonward: meets(-133000)});
  assert.match(hit.text, /モナカにぶつかる道すじ.*目標：/);
  // Shot 138: too long a burn, out for good.
  const lost = said({moonward: {meets: false, altitude: 2629000}, apoapsis: Infinity});
  assert.match(lost.text, /母星から離れていく.*逆行/);
  const miss = said({moonward: {meets: false, altitude: 3202000}});
  assert.match(miss.text, /モナカに会いません.*最接近 3202\.0 km/);
  for (const goal of [hit, lost, miss]) {
    assert.equal(goal.done, false);
    assert.doesNotMatch(goal.text, /向かっています/);
  }
  assert.match(said({moonward: null, apoapsis: Infinity}).text, /離れていく/);
  // Still burning toward it: no verdict on a path that sweeps by. Past the end of the plan there is one.
  const burning = {thrusting: true, moonward: {meets: false, altitude: 2629000}, apoapsis: Infinity};
  assert.match(said({...burning, pending: true}).text, /噴射を終える/);
  assert.match(said(burning).text, /離れていく/);
  assert.match(said({pending: true, moonward: meets(-1000)}).text, /マニューバで道すじをなおす/);
  for (const moonward of [meets(444100), meets(-1), null, {meets: false, altitude: 3e6}])
    for (const apoapsis of [11694000, Infinity])
      assert.ok(said({touch: true, moonward, apoapsis}).text.length < 34, 'room on a phone');
});
test('the view of home is offered on the way to the Moon only, with V, until it was looked at', () => {
  const far = {...coast, altitude: 1.5e6, vertical: 900, moonward: meets(444100)},
    hint = guidePrompt(far);
  assert.deepEqual([hint.key, hint.sight], ['V', 'away']);
  assert.match(hint.text, /母星をふりかえれます/);
  assert.equal(guidePrompt({...far, viewed: new Set(['away'])}), null);
  assert.equal(guidePrompt({...far, moonward: {meets: false, altitude: 3e6}}), null, 'not on the way there');
  assert.equal(guidePrompt({...far, moonward: meets(-1)}), null, 'nor with a path to mend');
  const moon = {...far, moon: 'passing', vertical: -330, fromHome: false, reached: new Set(['moon-arrival'])};
  assert.deepEqual([guidePrompt(moon).key, guidePrompt(moon).sight], ['V', 'moon']);
  assert.equal(guidePrompt({...moon, viewed: new Set(['away', 'moon'])}), null);
  const home = {...far, vertical: -900, periapsis: 35000, reached: new Set(['moon-arrival'])};
  assert.equal(guidePrompt(home).sight, 'home');
  assert.equal(guidePrompt({...home, viewed: new Set(['home'])}), null);
});
test('on a pass by the Moon the goal is the way home once an orbit there cannot be paid for', () => {
  const by = {
      ...coast,
      ...{moon: 'passing', fromHome: false, altitude: 2225900, vertical: -330, periapsis: 444100},
      ...{apoapsis: Infinity, reached: new Set(['space', 'orbit', 'moon-arrival'])}
    },
    said = more => flightGoal({...by, ...more});
  assert.match(said({flyby: {affords: true, home: 2652100}}).text, /モナカを回るマニューバを作る/);
  const poor = said({flyby: {affords: false, home: 2652100}});
  assert.match(poor.text, /帰る燃料は残りません。目標：.*マニューバ「母星へ帰る」/);
  // Shot 207 and later: the way home is flown already.
  const homeward = {affords: false, home: 35500};
  assert.match(said({flyby: homeward}).text, /母星へ帰る道すじに乗っています（母星の近点 35\.5 km/);
  // What the goal asks for is on the map, or it says why not.
  const lost = {flyby: {affords: false, home: 2652100}, vertical: 279};
  for (const [homeBurn, words] of [
    ['ready', /軌道マップ（M）でマニューバ「母星へ帰る」/],
    ['later', /モナカの重力圏を出てから、マニューバ「母星へ帰る」/],
    ['stage', /次の段に点火して/],
    ['short', /残りの燃料より大きくなります/],
    ['none', /いまはありません/]
  ]) {
    assert.match(said({...lost, homeBurn}).text, words);
    assert.ok(said({...lost, homeBurn, touch: true}).text.length < 24, 'room on a phone');
  }
  assert.match(said({flyby: {affords: true, home: 35500}}).text, /このまま母星へ帰れる.*モナカを回るなら/);
  // Past the lowest point the orbit about the Moon is over as a goal, whatever the fuel.
  assert.match(said({flyby: {affords: true, home: 2652100}, vertical: 279}).text, /「母星へ帰る」/);
  assert.match(said({flyby: {affords: false, home: null}, pending: true}).text, /マニューバで母星への帰り道/);
  assert.match(
    said({flyby: {affords: false, home: null}, pending: true, capturing: true}).text,
    /マニューバでモナカを回る軌道に乗る/,
    'the player has chosen'
  );
});
test('what a pass affords is reckoned with the fuel aboard and the way back', () => {
  // Past the Moon at 444 km, as the player's craft: some 220 m/s to stay and 200 back.
  const time = 26212,
    moon = bodyState(MOON, time),
    r = MOON.radius + 444100,
    up = new T.Vector3(0, 1, 0),
    speed = Math.sqrt(2 * (320 ** 2 / 2 + MOON.mu / r)),
    f = new Flight(preset('lunar-expedition'), 'orbit');
  try {
    f.stageNext();
    f.universalTime = time;
    f.pos.copy(up).multiplyScalar(r).add(moon.position);
    f.vel.set(0, 0, speed).add(moon.velocity);
    const o = bodyOrbitState(f.pos, f.vel, time);
    assert.equal(o.bodyId, 'moon');
    assert.equal(flyby(f, o).affords, true);
    for (const id of f.fuel.keys()) f.fuel.set(id, f.fuel.get(id) * 0.02);
    assert.equal(flyby(f, o).affords, false);
    assert.equal(flyby(f, {...o, energy: -1}), null, 'an orbit is no pass');
    const {home} = flyby(f, o);
    assert.ok(home === null || Number.isFinite(home));
    assert.ok(homeNeed(o) === null || homeNeed(o) >= 0);
  } finally {
    f.dispose();
  }
});
/** An orbit about home with this periapsis, `down` metres up and falling. */
function falling(periapsis, apoapsis, altitude) {
  const {mu, radius} = PRIMARY,
    centre = bodyState(PRIMARY, 0).position,
    [low, high, r] = [periapsis + radius, apoapsis + radius, altitude + radius],
    energy = -mu / (low + high),
    v = Math.sqrt(2 * (energy + mu / r)),
    h = Math.sqrt((2 * mu * low * high) / (low + high)),
    across = h / r;
  return bodyOrbitState(
    new T.Vector3(0, r, 0).add(centre),
    new T.Vector3(0, -Math.sqrt(Math.max(0, v * v - across * across)), across),
    0
  );
}
test('the air is seen coming, and fast time stops once before it', () => {
  const o = falling(36300, 9785600, 500000),
    entry = airEntry(o);
  assert.ok(entry.wait > 200 && entry.wait < 900, String(entry.wait));
  assert.ok(entry.speed > 3000);
  assert.equal(airEntry(falling(36300, 9785600, 60000)), null, 'in it already');
  assert.equal(airEntry(falling(72000, 200000, 150000)), null, 'an orbit that stays above');
  assert.equal(airEntry(falling(-590000, 98000, 90000)), null, 'a hop comes down slowly');
  assert.equal(airEntry({...o, body: MOON}), null);
  const stop = new AirStop(),
    f = {universalTime: 1000},
    at = wait => ({wait, speed: 3000});
  assert.equal(stop.budget(f, null), Infinity);
  assert.equal(stop.budget(f, at(500)), 500 - AIR_LEAD);
  stop.announce(f, at(500));
  assert.equal(stop.budget(f, at(500)), 500 - AIR_LEAD, 'not due yet');
  f.universalTime = 1410;
  assert.equal(stop.budget(f, at(AIR_LEAD)), 0);
  stop.announce(f, at(AIR_LEAD));
  f.universalTime = 1415;
  assert.equal(stop.budget(f, at(AIR_LEAD - 5)), Infinity, 'the player may warp on');
  // The next pass, a turn later.
  assert.equal(stop.budget(f, at(20000)), 20000 - AIR_LEAD);
});
test('before the air the hint asks for the tail first while there is time to turn', () => {
  const fall = {
    ...coast,
    ...{altitude: 300000, vertical: -900, periapsis: 36300, apoapsis: 9785600, tail: 'engine'},
    reached: new Set(['space', 'orbit', 'moon-arrival'])
  };
  const turn = guidePrompt({...fall, airIn: 200, retroOff: 120});
  assert.equal(turn.key, '逆行');
  assert.match(turn.text, /大気まで 3分 20秒。SAS「逆行」で、エンジンの側を前に.*ずれ 120°/);
  assert.equal(turn.level, undefined);
  assert.equal(guidePrompt({...fall, airIn: 40, retroOff: 120}).level, 'warn');
  assert.match(guidePrompt({...fall, airIn: 40, retroOff: 4}).text, /向きよし/);
  assert.match(guidePrompt({...fall, airIn: 40, retroOff: 50, tail: 'shield'}).text, /熱シールドを前/);
  assert.match(guidePrompt({...fall, airIn: 2000, retroOff: 120, warping: true}).text, /手前で1倍へ戻ります/);
  assert.doesNotMatch(guidePrompt({...fall, airIn: 2000, retroOff: 120})?.text ?? '', /大気まで/);
  assert.equal(guidePrompt({...fall, airIn: 200, retroOff: 120, piloted: true}), null);
  assert.equal(guidePrompt({...fall, airIn: 200, retroOff: 120, touch: true}).key, 'SAS方向');
  // In the air the way home goes on as before.
  assert.match(guidePrompt({...fall, altitude: 60000, periapsis: 30000, chuteStays: true}).text, /切り離す/);
});
test('Between the planets no moon of home is told to be near', () => {
  const far = {...coast, altitude: 13.36e9, apoapsis: 13.37e9, periapsis: 9.6e9, vertical: 164},
    voyage = {to: null, arriveIn: null, underWay: true, mend: false, burns: false};
  assert.match(guidePrompt(far).text, /もうすぐモナカの重力圏/);
  assert.doesNotMatch(guidePrompt({...far, voyage})?.text ?? '', /モナカ/);
});
