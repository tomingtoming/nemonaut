import test from 'node:test';
import assert from 'node:assert/strict';
import {FailureAudioCursor, failureHistory, failureDetail, meetFleet} from '../dist/failure-feedback.js';
const event = (id, time = 5) => ({id, time, type: 'tank', cause: 'impact', speed: 20, effect: 'fuel-burst'});
test('new damage sounds once, while restored, rewound and paused events stay silent', () => {
  const c = new FailureAudioCursor(),
    f = {universalTime: 5, failureEvents: [event('old')], detached: []};
  assert.deepEqual(c.update(f), []);
  f.universalTime = 5.1;
  f.failureEvents.push(event('new', 5.1));
  assert.equal(c.update(f).length, 1);
  assert.equal(c.update(f).length, 0);
  assert.equal(c.update(structuredClone(f)).length, 0);
  assert.equal(c.update(f).length, 0);
  f.universalTime = 4;
  assert.equal(c.update(f).length, 0);
  f.universalTime = 6;
  f.failureEvents.push(event('paused', 6));
  assert.equal(c.update(f, true).length, 0);
  assert.equal(c.update(f).length, 0);
});
test('split histories deduplicate by event identity, newest first, and bound sound bursts', () => {
  const c = new FailureAudioCursor(),
    f = {universalTime: 4, failureEvents: [], detached: []};
  c.update(f);
  f.universalTime = 5;
  f.failureEvents = Array.from({length: 8}, (_, i) => event(String(i)));
  f.detached.push({failureEvents: structuredClone(f.failureEvents), detached: []});
  assert.equal(failureHistory(f).length, 8);
  assert.equal(c.update(f).length, 4);
  assert.equal(c.update(f).length, 0);
  assert.match(failureDetail(event('a')), /衝突.*推進剤破裂.*20.0 m\/s/);
});
test('the record names the craft that was damaged when it is not the one being flown', () => {
  const stage = {failureEvents: [event('dropped')], detached: [], parts: [{type: 'engine'}]},
    other = {failureEvents: [event('ship')], detached: [], parts: [{type: 'capsule'}]},
    f = {
      universalTime: 6,
      failureEvents: [event('own')],
      detached: [stage, other],
      parts: [{type: 'capsule'}]
    };
  stage.failureEvents.push(event('own'));
  const told = Object.fromEntries(failureHistory(f).map(e => [e.id, failureDetail(e)]));
  assert.match(told.dropped, /^UT 5\.0 · 切り離した段：/);
  assert.match(told.ship, /ほかの機体：/);
  assert.doesNotMatch(told.own, /切り離した段|ほかの機体/);
});
test('a new craft does not list the damage of the flight before it, its own stages it does', () => {
  const old = {failureEvents: [event('rocket', 290)], detached: [], parts: [{type: 'capsule'}]},
    f = {universalTime: 713, time: 0, failureEvents: [], detached: [old], parts: [{type: 'capsule'}]};
  meetFleet(f);
  assert.deepEqual(failureHistory(f), []);
  f.universalTime = 935;
  f.time = 222;
  // What is left of the earlier flight falls while this one is on its way.
  old.failureEvents.push(event('late', 800));
  f.detached.push({failureEvents: [event('stage', 900)], detached: [], parts: [{type: 'engine'}]});
  assert.deepEqual(
    failureHistory(f).map(e => e.id),
    ['stage']
  );
  // After a load all are strangers alike: the time tells.
  const loaded = structuredClone(f);
  meetFleet(loaded);
  assert.ok(!failureHistory(loaded).some(e => e.id === 'rocket'));
  assert.ok(failureHistory(loaded).some(e => e.id === 'stage'));
});
