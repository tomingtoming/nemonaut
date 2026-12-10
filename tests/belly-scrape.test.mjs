import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {PRIMARY, bodyUp, bodyAltitude} from '../dist/celestial.js';
import {fixedToInertial, launchSiteOrientation, surfaceVelocity} from '../dist/surface-frame.js';
import {setGear} from '../dist/landing-gear.js';
import {SCRAPE, scrapes, scrapeStep} from '../dist/belly-scrape.js';
import {failureCaption, validateFailureEvents} from '../dist/failure-events.js';

test('only hull parts wear: wheels and landing legs are made to touch the ground', () => {
  for (const [type, d] of Object.entries(PARTS)) assert.equal(scrapes(type), !d.wheel && !d.landingLeg, type);
  assert.equal(scrapes('maingear'), false);
  assert.equal(scrapes('landingLeg'), false);
  assert.equal(scrapes('cockpit'), true);
});

test('wear grows with load and with the sliding speed over the threshold, and fails a part once', () => {
  const wear = new Map();
  assert.deepEqual(scrapeStep(wear, [{id: 'a', load: 1e5, slide: SCRAPE.speed, mass: 100}], 1), []);
  assert.equal(wear.size, 0, 'a slide at the threshold speed does not wear');
  scrapeStep(wear, [{id: 'a', load: 1000, slide: SCRAPE.speed + 10, mass: 100}], 1);
  assert.equal(wear.get('a'), (SCRAPE.friction * 1000 * 10) / 100);
  const big = [{id: 'a', load: 1e6, slide: 100, mass: 100}];
  assert.deepEqual(scrapeStep(wear, big, 1), ['a']);
  assert.deepEqual(scrapeStep(wear, big, 1), [], 'a worn-through part is reported once');
});

test('a scrape failure has a caption and survives save validation', () => {
  assert.equal(
    failureCaption({type: 'cockpit', cause: 'scrape', effect: 'fragments'}).endsWith('地面で擦り切れ'),
    true
  );
  const event = {
    id: 'e',
    partId: 'p',
    type: 'cockpit',
    cause: 'scrape',
    time: 1,
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    speed: 80,
    fuel: 0,
    temperature: 288,
    effect: 'fragments'
  };
  assert.equal(validateFailureEvents([event])[0].cause, 'scrape');
});

// The Swift put down gear-up on the runway at a given ground speed, engine idle, flown hands-off.
function bellySlide(speed, seconds) {
  const parts = preset('plane');
  for (const p of parts) if (PARTS[p.type].fuel) p.fuelLoad = 0.5;
  const f = new Flight(parts, 'runway', 161700);
  f.stageNext();
  f.throttle = 0;
  const local = new T.Vector3(0, PRIMARY.radius, -6150)
    .normalize()
    .multiplyScalar(PRIMARY.radius + 40)
    .applyQuaternion(launchSiteOrientation('runway'));
  const center = fixedToInertial(local, f.universalTime);
  const up = bodyUp(center, f.universalTime),
    east = new T.Vector3(1, 0, 0).cross(up).normalize(),
    right = up.clone().cross(east).normalize();
  f.q.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, east));
  f.pos.copy(center).sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(surfaceVelocity(center, f.universalTime));
  f.step(1 / 60, {});
  assert.equal(setGear(f, false), 'retracted');
  f.pos.addScaledVector(up, 1 - (bodyAltitude(f.pos, f.universalTime) - f.floor));
  f.vel.addScaledVector(east, speed);
  f.holdQ = null;
  let distance = 0;
  for (let i = 0; i < seconds * 60; i++) {
    f.step(1 / 60, {});
    distance += f.telemetry.surfaceSpeed / 60;
    if (f.telemetry.surfaceSpeed < 0.5 && i > 60) break;
  }
  return {f, distance};
}

test('a gear-up landing at approach speed grinds to a stop on its belly, intact', () => {
  const {f, distance} = bellySlide(70, 40);
  assert.ok(f.telemetry.surfaceSpeed < 0.5, 'stopped: ' + f.telemetry.surfaceSpeed);
  assert.ok(distance > 500 && distance < 1100, 'slide ' + distance.toFixed(0) + ' m');
  assert.deepEqual(f.failureEvents, []);
  const worn = Math.max(...f.scrapeWear.values());
  assert.ok(worn > 0 && worn < SCRAPE.budget, 'worn but not through: ' + worn);
});

test('sliding on the belly at take-off speed wears the touching parts through', () => {
  // 30 s: the wing still carries much of the weight, so the jet wears through over a longer slide rather
  // than within 12 s. 110 m/s is just past the Swift's lift-off speed with its two-panel wing (2026-12-08):
  // at 135 m/s that wing lifts it as much as 18 m off the runway and the jet wears only part way
  // (4600 J/kg of its 6000); from 100 m/s it wears through.
  const {f} = bellySlide(110, 30);
  const scraped = f.failureEvents.filter(e => e.cause === 'scrape');
  assert.ok(scraped.length >= 1, 'scraped: ' + f.failureEvents.map(e => e.type + ':' + e.cause));
  assert.ok(scraped[0].speed > SCRAPE.speed);
});
