import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {NAMED_PLACES, placeAt} from '../dist/named-places.js';
import '../dist/examples.js';
import {OBORO, bodyById} from '../dist/bodies.js';
import {CapsuleLanding} from '../dist/capsule-landing.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {groundTime, heatClock} from '../dist/heat-clock.js';
import {
  pointBelow,
  pointUnit,
  pointDistance,
  pointPosition,
  placeUnder,
  standsIn
} from '../dist/surface-point.js';
import {reliefAt, steepness} from '../dist/terrain.js';
import {flyLanding, orbit} from './fixtures/landing.mjs';
import {placeText} from '../dist/landing-readout.js';
import {milestonesNow, milestoneNews, deedText, greatest, atMoon} from '../dist/flight-milestones.js';
import {withBodyNames} from '../dist/body-names.js';

test('Each named place has level ground to land on, and that ground is in it', () => {
  for (const p of NAMED_PLACES) {
    const u = pointUnit(p.landing),
      body = bodyById(p.landing.body);
    assert.equal(placeAt(body.id, u)?.id, p.id, p.name);
    assert.equal(placeAt('moon', u), null, 'on no other body');
    for (let k = 0; k < 8; k++)
      for (const r of [0, 150, 400]) {
        const deg = (r / body.radius) * (180 / Math.PI),
          near = {
            ...p.landing,
            latitude: p.landing.latitude + deg * Math.cos((k * Math.PI) / 4),
            longitude:
              p.landing.longitude +
              (deg * Math.sin((k * Math.PI) / 4)) / Math.cos((p.landing.latitude * Math.PI) / 180)
          },
          slope = (Math.atan(steepness(pointUnit(near), body)) * 180) / Math.PI;
        assert.ok(slope < 3, `${p.name}: ${slope.toFixed(1)} degrees ${r} m off`);
      }
    assert.ok(p.labels.every(l => placeAt(body.id, pointUnit(l))?.id === p.id));
    assert.ok(p.labels.some(l => pointDistance(l, p.landing) < 80000));
  }
  for (const [latitude, longitude] of [
    [30, 0],
    [-40, -120],
    [45, 100]
  ])
    assert.equal(placeAt('azuki', pointUnit({latitude, longitude})), null, 'the plains have no name');
  // Oboro's plains, and the other families of domes.
  for (const [latitude, longitude] of [
    [0, 180],
    [-24, 62],
    [6, 141],
    [31, -70],
    [-12, -128],
    [0, 0]
  ])
    assert.equal(placeAt('oboro', pointUnit({latitude, longitude})), null, latitude + ' ' + longitude);
});
test('A craft that stands there says so: its line, its landing, its deed, in both languages', () => {
  const sands = NAMED_PLACES.find(p => p.id === 'dunes'),
    f = {pos: pointPosition(sands.landing, 5000, 4025), universalTime: 5000};
  assert.equal(standsIn(f), 'シルコ砂海 · ');
  assert.match(placeText({place: sands.landing, miss: NaN}), /^シルコ砂海 · 南緯 4\.05° \/ 東経 123\.44°$/);
  const here = {
      bodyId: 'azuki',
      altitude: 4025,
      periapsis: -3e5,
      apoapsis: 4e3,
      surfaceSpeed: 0,
      crashed: false
    },
    reached = milestonesNow({...here, landed: true, place: 'dunes'});
  assert.deepEqual(reached, ['space', 'azuki-arrival', 'azuki-landing', 'azuki-landing-dunes']);
  const best = greatest(new Set(reached));
  assert.equal(milestoneNews(best), 'シルコ砂海に着陸しました！');
  assert.equal(deedText(new Set(reached)), 'シルコ砂海に着陸して、ぶじに帰ってきました！');
  assert.equal(atMoon(best)?.moon.id, 'azuki');
  assert.equal(
    milestoneNews(greatest(new Set(milestonesNow({...here, landed: true})))),
    'アズキに着陸しました！'
  );
  const english = withBodyNames(
    JSON.parse(readFileSync(new URL('../dist/i18n/en.json', import.meta.url), 'utf8'))
  );
  assert.equal(english['シルコ砂海に着陸しました！'], 'You landed in the Shiruko Sands!');
  assert.equal(english['ダイフク山に着陸'], 'Land on Mount Daifuku');
  assert.equal(english['シルコ砂海'], 'Shiruko Sands');
  assert.equal(english['マンジュウ丘に着陸しました！'], 'You landed on the Manju Hills!');
  assert.equal(english['ウイロウ高原に着陸'], 'Land on the Uiro Highlands');
  const hills = milestonesNow({...here, bodyId: 'oboro', landed: true, place: 'domes'});
  assert.deepEqual(hills, ['space', 'oboro-arrival', 'oboro-landing', 'oboro-landing-domes']);
  assert.equal(milestoneNews(greatest(new Set(hills))), 'マンジュウ丘に着陸しました！');
  assert.deepEqual(
    milestonesNow({...here, bodyId: 'oboro', landed: true, place: 'dunes'}).length,
    3,
    'no place of another planet'
  );
});
test('The deep probe comes down whole at both places of Oboro, by itself, and has its time there', () => {
  for (const [id, least] of [
    ['highland', 3000],
    ['domes', 2300]
  ]) {
    const f = new Flight(preset('oboro-probe'), 'orbit', 2000),
      target = NAMED_PLACES.find(p => p.id === id).landing,
      pilot = new CapsuleLanding();
    orbit(f, OBORO, 110000);
    pilot.start(f, {target, touchdown: 0.7});
    const {state, broken} = flyLanding(f, pilot, {most: 200000});
    assert.equal(state, 'complete', id);
    assert.ok(!broken && f.parts.some(p => p.type === 'probeDeep'));
    const off = pointDistance(pointBelow(f.pos, f.universalTime, 'oboro'), target);
    assert.ok(off < 400, off + ' m off');
    assert.equal(placeUnder(f)?.id, id);
    const {left} = heatClock(f);
    assert.ok(left > least, left + ' s');
    // Told before, for the height of the place.
    const told = groundTime(f.parts, OBORO, undefined, reliefAt(pointUnit(target), OBORO));
    assert.ok(Math.abs(told / left - 1) < 0.12, told + ' for ' + left);
    f.dispose();
  }
});
