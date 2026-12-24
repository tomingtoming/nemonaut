import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {chooseStation, stationWay, stationsOf} from '../dist/stations.js';

const ahead = new T.Vector3(0, 0, 1),
  up = new T.Vector3(0, 1, 0),
  stock = type => ({type, shape: undefined}),
  at = degrees => stationWay(degrees, ahead);
test('the angles run from the top over the right side to the belly', () => {
  assert.ok(at(0).distanceTo(new T.Vector3(0, 1, 0)) < 1e-9);
  assert.ok(at(90).distanceTo(new T.Vector3(1, 0, 0)) < 1e-9);
  assert.ok(at(180).distanceTo(new T.Vector3(0, -1, 0)) < 1e-9);
});
test('landing gear goes under the fuselage wherever it is pointed at', () => {
  const main = stationsOf(stock('maingear'), true),
    nose = stationsOf(stock('nosegear'), true),
    choose = (s, degrees) => chooseStation(s, at(degrees), ahead, 12, 6)?.angle;
  // From the side, from above on either side, and on the crest or the belly's middle.
  assert.equal(choose(main, 90), 148);
  assert.equal(choose(main, 25), 148);
  assert.equal(choose(main, -25), -148);
  assert.equal(choose(main, 2), 180);
  assert.equal(choose(main, 178), 180);
  for (const degrees of [0, 40, 90, -120]) assert.equal(choose(nose, degrees), 180);
});
test('an intake is drawn to the side only from near it; a separator of a rocket to the axes', () => {
  const intake = stationsOf(stock('intake'), true);
  assert.equal(chooseStation(intake, at(80), ahead, 12, 6)?.angle, 90);
  assert.equal(chooseStation(intake, at(45), ahead, 12, 6), null);
  const side = stationsOf(stock('radialDecoupler'), false);
  assert.equal(chooseStation(side, stationWay(97, up), up, 12, 6)?.angle, 90);
  assert.equal(chooseStation(side, stationWay(45, up), up, 12, 6), null);
});
test('what has no place of its own is left alone', () => {
  for (const type of ['wheel', 'roverWheel', 'battery', 'floodlight', 'wing'])
    assert.equal(stationsOf(stock(type), true), null, type);
});
