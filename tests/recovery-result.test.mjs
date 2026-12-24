// The result of a recovered flight: what it did and when, from what is kept already; nothing for a craft that
// did nothing worth a word.
import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryResult} from '../dist/recovery-result.js';
import {keepMilestone, milestoneTimes} from '../dist/flight-milestones.js';
import {MOON, bodyState} from '../dist/celestial.js';
import {pointPosition} from '../dist/surface-point.js';

const now = 61009,
  store = () => {
    const data = new Map();
    return {getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v)};
  },
  capsule = {
    vesselId: 'long-one',
    vesselName: 'ながいやつ1号',
    environment: 'land',
    parts: [{id: 'pod'}, {id: 'chute'}],
    pos: pointPosition({body: 'planet', latitude: -1.44, longitude: 80.69}, now, 1).toArray(),
    state: {time: 60290, maxAltitude: 12591000}
  };
test('the player’s flight round the Moon comes home with its steps and its figures', () => {
  const storage = store(),
    start = now - capsule.state.time;
  for (const [reached, at] of [
    ['space', 120],
    ['orbit', 380],
    ['moon-arrival', 25500]
  ])
    keepMilestone('long-one', start + at, reached, storage);
  keepMilestone('other', start + 50, 'moon-landing', storage);
  const result = recoveryResult(capsule, now, [], storage);
  assert.equal(result.name, 'ながいやつ1号');
  assert.equal(result.deed, 'モナカのそばまで行って、ぶじに帰ってきました！');
  assert.deepEqual(result.steps, [
    ['宇宙に到達', 'T+ 2分0秒'],
    ['母星を回る軌道', 'T+ 6分20秒'],
    ['モナカの重力圏', 'T+ 7時間 5分 0秒']
  ]);
  assert.deepEqual(result.figures.slice(0, 3), [
    ['最高高度', '12,591 km'],
    ['飛行時間', '16時間 44分 50秒'],
    ['着地点', '南緯 1.44° / 東経 80.69°']
  ]);
  assert.match(result.figures[3].join(' '), /発射台からの距離 84\d\.\d km/);
  assert.deepEqual(
    recoveryResult({...capsule, environment: 'orbit'}, now, [], storage).figures.length,
    3,
    'no distance from a pad it never stood on'
  );
});
test('a hop gets no result; the records speak where the browser forgot, and only for this craft', () => {
  assert.equal(recoveryResult(capsule, now, [], store()), null);
  const event = (type, partIds, universalTime, more = {}) => ({
      ...{id: type, type, vesselId: 'x', name: 'x', universalTime, missionTime: 400, parts: 1, partIds},
      ...more
    }),
    orbit = {orbit: {bodyId: 'planet', periapsis: 80000, apoapsis: 90000}};
  const kept = recoveryResult(capsule, now, [event('orbit', ['pod'], 1200, orbit)], store());
  assert.deepEqual(kept.steps, [['母星を回る軌道', 'T+ 6分40秒']]);
  assert.equal(recoveryResult(capsule, now, [event('orbit', ['another'], 1200, orbit)], store()), null);
  const stand = bodyState(MOON, now).position.toArray();
  stand[1] += MOON.radius;
  assert.equal(
    recoveryResult({...capsule, pos: stand}, now, [event('orbit', ['pod'], 1200, orbit)], store()),
    null,
    'left on the Moon it has not come home'
  );
});
test('the time of a milestone is that of the first time, and not of a flight taken back', () => {
  const storage = store();
  keepMilestone('a', 500, 'orbit', storage);
  keepMilestone('a', 900, 'orbit', storage);
  keepMilestone('a', 300, 'space', storage);
  assert.deepEqual(milestoneTimes('a', 1000, storage), [
    ['space', 300],
    ['orbit', 500]
  ]);
  assert.deepEqual(milestoneTimes('a', 400, storage), [['space', 300]]);
});
