import test from 'node:test';
import assert from 'node:assert/strict';
import {flightPrompt, flightAlerts} from '../dist/flight-prompt.js';

const pad = {
  started: false,
  landed: true,
  crashed: false,
  controllable: true,
  throttle: 0,
  thrust: true,
  braked: false,
  touch: false
};
test('on the pad the prompt walks through throttle, ignition, brakes', () => {
  assert.deepEqual(flightPrompt(pad), {key: 'Z', text: 'スロットル全開'});
  assert.deepEqual(flightPrompt({...pad, throttle: 1}), {key: 'Space', text: 'エンジン点火'});
  assert.equal(flightPrompt({...pad, throttle: 1, started: true}), null, 'a rocket that has ignited');
  assert.deepEqual(flightPrompt({...pad, throttle: 1, started: true, braked: true}), {
    key: 'B',
    text: 'ブレーキ解除'
  });
  assert.equal(flightPrompt({...pad, started: true, braked: true}), null, 'parked with the brake on');
});
test('on touch the prompt names the on-screen buttons', () => {
  assert.equal(flightPrompt({...pad, touch: true})?.key, '全推力');
  assert.equal(flightPrompt({...pad, touch: true, throttle: 0.5})?.key, '次段');
});
test('no prompt off the ground, without an engine, when damaged or when only observing', () => {
  assert.equal(
    flightPrompt({...pad, landed: false}),
    null,
    'an orbital start must not be told to throttle up'
  );
  assert.equal(flightPrompt({...pad, thrust: false}), null);
  assert.equal(flightPrompt({...pad, crashed: true}), null);
  assert.equal(flightPrompt({...pad, controllable: false}), null);
});
const cruise = {
  started: true,
  landed: false,
  crashed: false,
  thrust: true,
  fuelRatio: 0.6,
  heat: 'ok',
  stalled: false
};
test('alerts: fuel low and out, cabin heat, stall; most severe first', () => {
  assert.deepEqual(flightAlerts(cruise), []);
  assert.deepEqual(flightAlerts({...cruise, fuelRatio: 0.07}), [{level: 'warn', text: '全段の燃料 残り 7%'}]);
  assert.deepEqual(flightAlerts({...cruise, fuelRatio: 0}), [{level: 'danger', text: '燃料切れ'}]);
  assert.deepEqual(
    flightAlerts({...cruise, fuelRatio: 0.05, heat: 'warning', stalled: true}).map(a => a.level),
    ['danger', 'warn', 'warn']
  );
  assert.equal(flightAlerts({...cruise, heat: 'over'})[0].level, 'danger');
});
test('no fuel alert before ignition or without an engine, none on a damaged vessel', () => {
  assert.deepEqual(flightAlerts({...cruise, started: false, fuelRatio: 0}), []);
  assert.deepEqual(flightAlerts({...cruise, thrust: false, fuelRatio: 0}), []);
  assert.deepEqual(flightAlerts({...cruise, crashed: true, fuelRatio: 0, heat: 'over'}), []);
});
