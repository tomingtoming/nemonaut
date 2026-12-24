import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIE_DISTANCE,
  fitCard,
  pickVessels,
  clickSlop,
  isDrag,
  cycleSelection,
  vesselSituation,
  vesselActions
} from '../dist/map-select.js';
import {CONTROL_REFUSAL, selectVessel} from '../dist/fleet.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {mapVessels} from '../dist/map-vessels.js';
import {hitRadius} from '../dist/touch-map.js';

test('a press selects the nearest vessel marker within the hit radius, and nothing outside it', () => {
  const markers = [
    {id: 'a', x: 100, y: 100},
    {id: 'b', x: 140, y: 100},
    {id: 'c', x: 400, y: 300}
  ];
  assert.deepEqual(pickVessels(markers, 104, 100, 22), ['a']);
  assert.deepEqual(pickVessels(markers, 135, 104, 22), ['b']);
  assert.deepEqual(pickVessels(markers, 250, 200, 22), []);
  assert.deepEqual(pickVessels([], 0, 0, 22), []);
  assert.deepEqual(pickVessels(markers, 100, 122, 22), [], 'the radius itself is outside');
});
test('markers about as near as the nearest one are offered together, nearest first', () => {
  const docked = [
    {id: 'far', x: 115, y: 100},
    {id: 'near', x: 101, y: 100},
    {id: 'same', x: 102, y: 100}
  ];
  assert.deepEqual(pickVessels(docked, 100, 100, 22), ['near', 'same']);
  assert.deepEqual(pickVessels(docked, 100, 100, 22, 20), ['near', 'same', 'far']);
  // A clearly nearer marker wins alone although another is inside the radius.
  assert.ok(15 - 1 > TIE_DISTANCE);
  // A finger reaches further (44 px) but the tie rule is the same.
  const spread = [
    {id: 'a', x: 100, y: 100},
    {id: 'b', x: 130, y: 100}
  ];
  assert.deepEqual(pickVessels(spread, 100, 100, hitRadius(22, 'mouse')), ['a']);
  assert.deepEqual(pickVessels(spread, 100, 100, hitRadius(22, 'touch')), ['a']);
  assert.deepEqual(pickVessels(spread, 113, 100, hitRadius(22, 'touch')), ['a', 'b']);
  assert.ok(hitRadius(22, 'touch') >= 44);
});
test('a press is a click until it leaves the slop; a finger gets a wider one', () => {
  assert.equal(isDrag(0, 0, 'mouse'), false);
  assert.equal(isDrag(1, -1, 'mouse'), false);
  assert.equal(isDrag(2, 1, 'mouse'), true);
  assert.equal(isDrag(-3, 0, 'pen'), true);
  assert.equal(isDrag(4, -5, 'touch'), false);
  assert.equal(isDrag(6, -5, 'touch'), true);
  assert.ok(clickSlop('touch') > clickSlop('mouse'));
});
test('[ and ] walk the list of other vessels and wrap around', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(cycleSelection(ids, null, 1), 'a');
  assert.equal(cycleSelection(ids, null, -1), 'c');
  assert.equal(cycleSelection(ids, 'a', 1), 'b');
  assert.equal(cycleSelection(ids, 'c', 1), 'a');
  assert.equal(cycleSelection(ids, 'a', -1), 'c');
  assert.equal(cycleSelection(ids, 'gone', 1), 'a');
  assert.equal(cycleSelection([], null, 1), null);
  assert.equal(cycleSelection(['only'], 'only', 1), 'only');
});
test('the card offers the switch only for a vessel that can be piloted, with the flight`s own reason', () => {
  assert.deepEqual(vesselActions({controllable: true, target: false}), {
    switchTo: {enabled: true, reason: ''},
    target: 'set'
  });
  assert.deepEqual(vesselActions({controllable: false, target: true}), {
    switchTo: {enabled: false, reason: CONTROL_REFUSAL},
    target: 'clear'
  });
});
test('map rows say whether a vessel can be piloted exactly as the switch itself decides', () => {
  const a = new Flight(preset('rocket'), 'orbit'),
    b = new Flight(preset('rocket'), 'orbit'),
    debris = new Flight(preset('rocket'), 'orbit');
  b.pos.x += 100;
  debris.pos.x -= 100;
  debris.crashed = true;
  a.detached.push(b, debris);
  const [rowB, rowDebris] = mapVessels(a);
  assert.equal(rowB.controllable, true);
  assert.equal(vesselActions(rowB).switchTo.enabled, true);
  assert.equal(rowDebris.controllable, false);
  assert.equal(rowDebris.crashed, true);
  assert.throws(() => selectVessel(a, debris), {message: vesselActions(rowDebris).switchTo.reason});
  assert.match(vesselSituation(rowB), /周回軌道 · 高度 80\.0 km · 軌道速度 \d+ m\/s$/);
  assert.match(vesselSituation(rowDebris), / · 損傷 · /);
  b.landed = true;
  assert.match(vesselSituation(mapVessels(a)[0]), / · 着地 · /);
  assert.equal(selectVessel(a, b), b);
  b.dispose();
});
test('the situation line gives body, status, altitude and orbital speed', () => {
  const orbit = {body: {name: '母星'}, altitude: 81234, speed: 2301.4, stable: true};
  const row = {name: 'x', controllable: true, landed: false, crashed: false, target: false, orbit};
  assert.equal(vesselSituation(row), '母星 · 周回軌道 · 高度 81.2 km · 軌道速度 2301 m/s');
  assert.equal(
    vesselSituation({...row, orbit: {...orbit, stable: false}}),
    '母星 · 飛行中 · 高度 81.2 km · 軌道速度 2301 m/s'
  );
  assert.match(vesselSituation({...row, landed: true, crashed: true}), / · 損傷 · /);
});
test('A card on a phone map covers nothing that is taken, and gets lower where it does not fit', () => {
  const bounds = {left: 8, top: 8, right: 732, bottom: 352},
    // A phone on its side: view buttons, warp panel with the throttle under it, panel chips.
    taken = [
      {left: 8, top: 8, right: 732, bottom: 62},
      {left: 8, top: 68, right: 330, bottom: 294},
      {left: 8, top: 304, right: 712, bottom: 350}
    ],
    clear = p =>
      taken.every(
        t => p.left >= t.right || p.left + 380 <= t.left || p.top >= t.bottom || p.top + p.height <= t.top
      ) &&
      p.left >= bounds.left &&
      p.left + 380 <= bounds.right &&
      p.top + p.height <= bounds.bottom;
  const whole = fitCard({left: 100, top: 90, width: 380, height: 210}, bounds, taken, {x: 420, y: 180}, 96);
  assert.ok(clear(whole), JSON.stringify(whole));
  assert.equal(whole.height, 210);
  const low = fitCard({left: 100, top: 90, width: 380, height: 300}, bounds, taken, {x: 420, y: 180}, 96);
  assert.ok(clear(low) && low.height < 300 && low.height >= 96, JSON.stringify(low));
  assert.equal(
    fitCard({left: 100, top: 90, width: 500, height: 210}, bounds, taken, {x: 420, y: 180}, 96),
    null
  );
  // With room the marker stays in sight and the card where it wanted to be.
  assert.deepEqual(fitCard({left: 100, top: 100, width: 200, height: 100}, bounds, [], {x: 60, y: 150}, 96), {
    left: 100,
    top: 100,
    height: 100
  });
});
