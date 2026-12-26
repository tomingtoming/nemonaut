// Programs that are linked ahead of their need must not be felt (link-pace.ts, link-ahead.ts): one at a time, only while pictures come
// in time, and none at all on a driver that shows no pictures while it links.
import test from 'node:test';
import assert from 'node:assert/strict';
import {LinkPace} from '../dist/link-pace.js';

const IDLE = 1e6;
/** Plays pictures of a screen of 60 a second; `held(k)`: how long (ms) the k-th link holds the pictures up, `takes`: until it is ready. */
function play({seconds, held = () => 0, takes = 30, input = () => IDLE, pace = new LinkPace()}) {
  const began = [],
    late = [];
  let now = 0,
    ready = Infinity;
  while (now < seconds * 1000) {
    const before = now;
    now += 16.7;
    if (ready < Infinity && began.at(-1) === before) now = before + Math.max(16.7, held(began.length - 1));
    if (now - before > 60) late.push(now - before);
    if (now >= ready) {
      pace.ready(now);
      ready = Infinity;
    }
    pace.picture(now);
    if (pace.may(now, input(now))) {
      assert.equal(ready, Infinity, 'two under way');
      pace.begun();
      began.push(now);
      ready = now + takes;
    }
  }
  return {began, late, pace};
}
test('where links are not felt they go on one after another, with pictures between them', () => {
  const {began, late, pace} = play({seconds: 10});
  assert.ok(began.length >= 10, String(began.length));
  assert.equal(late.length, 0);
  assert.ok(began.every((t, i) => !i || t - began[i - 1] > 100));
  assert.equal(pace.blocks, false);
});
test('a driver that stands still while it links gets no more than two', () => {
  const {began, late, pace} = play({seconds: 60, held: () => 130});
  assert.equal(began.length, 2);
  assert.equal(late.length, 2);
  assert.equal(pace.blocks, true);
  assert.ok(began[1] - began[0] > 3000, 'a long rest after the first');
});
test('one that is slow to answer is waited for, and only a held picture counts', () => {
  const {began, pace} = play({seconds: 10, takes: 700});
  assert.ok(began.length >= 5 && began.length < 9, String(began.length));
  assert.equal(pace.stops, 0);
});
test('one stop among many is no driver that blocks: it goes on after a rest', () => {
  const {began, pace} = play({seconds: 30, held: k => (k === 5 ? 200 : 0)});
  assert.equal(pace.stops, 1);
  assert.equal(pace.blocks, false);
  assert.ok(began[6] - began[5] > 4500);
  assert.ok(began.length > 25);
});
test('nothing begins while the player acts, nor for a while after', () => {
  const {began} = play({seconds: 10, input: now => (now < 5000 ? 0 : now - 5000)});
  assert.ok(began[0] > 7400);
});
test('after a pause the pictures are judged anew', () => {
  const pace = new LinkPace();
  for (let i = 1; i < 20; i++) pace.picture(i * 16);
  assert.ok(pace.may(400, IDLE));
  pace.begun();
  pace.pause();
  pace.picture(9000);
  assert.equal(pace.stops, 0);
  assert.equal(pace.may(9000, IDLE), false);
});

test('a driver that puts the link off is found out some pictures later', () => {
  const pace = new LinkPace();
  let now = 0;
  const pictures = (n, own = 0) => {
    for (let i = 0; i < n; i++) pace.picture((now += 16.7), own);
  };
  pictures(20);
  pace.begun();
  pictures(1);
  pace.ready(now);
  pictures(20);
  assert.equal(pace.watching, true, 'still judged a third of a second later');
  assert.equal(pace.alone, false, 'but other work may go on');
  now += 500;
  pace.picture(now);
  assert.equal(pace.stops, 1);
  assert.equal(pace.may(now + 9000, IDLE), false);
});
test('what the page itself did meanwhile is not laid to the driver', () => {
  const pace = new LinkPace();
  let now = 0;
  for (let i = 0; i < 20; i++) pace.picture((now += 16.7));
  pace.begun();
  pace.ready(now);
  pace.picture((now += 200), 190);
  for (let i = 0; i < 60; i++) pace.picture((now += 16.7));
  assert.equal(pace.stops, 0);
  assert.equal(pace.watching, false);
});
test('large programs come after small ones that went by unnoticed, and never where one was felt', () => {
  const smooth = play({seconds: 1}).pace;
  assert.equal(smooth.large, 'later');
  assert.equal(play({seconds: 6}).pace.large, 'yes');
  assert.equal(play({seconds: 6, held: () => 80}).pace.large, 'no');
  assert.equal(play({seconds: 30, held: k => (k === 1 ? 90 : 0)}).pace.large, 'no');
});
