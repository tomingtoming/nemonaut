import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AZUKI_PLACES, placeAt} from '../dist/azuki-places.js';
import {AZUKI} from '../dist/bodies.js';
import {pointUnit, pointDistance, pointPosition, standsIn} from '../dist/surface-point.js';
import {steepness} from '../dist/terrain.js';
import {placeText} from '../dist/landing-readout.js';
import {milestonesNow, milestoneNews, deedText, greatest, atMoon} from '../dist/flight-milestones.js';
import {withBodyNames} from '../dist/body-names.js';

test('Each named place of Azuki has level ground to land on, and that ground is in it', () => {
  for (const p of AZUKI_PLACES) {
    const u = pointUnit(p.landing);
    assert.equal(placeAt('azuki', u)?.id, p.id, p.name);
    assert.equal(placeAt('moon', u), null, 'on no other body');
    for (let k = 0; k < 8; k++)
      for (const r of [0, 150, 400]) {
        const deg = (r / AZUKI.radius) * (180 / Math.PI),
          near = {
            ...p.landing,
            latitude: p.landing.latitude + deg * Math.cos((k * Math.PI) / 4),
            longitude:
              p.landing.longitude +
              (deg * Math.sin((k * Math.PI) / 4)) / Math.cos((p.landing.latitude * Math.PI) / 180)
          },
          slope = (Math.atan(steepness(pointUnit(near), AZUKI)) * 180) / Math.PI;
        assert.ok(slope < 3, `${p.name}: ${slope.toFixed(1)} degrees ${r} m off`);
      }
    assert.ok(p.labels.every(l => placeAt('azuki', pointUnit(l))?.id === p.id));
    assert.ok(p.labels.some(l => pointDistance(l, p.landing) < 80000));
  }
  for (const [latitude, longitude] of [
    [30, 0],
    [-40, -120],
    [45, 100]
  ])
    assert.equal(placeAt('azuki', pointUnit({latitude, longitude})), null, 'the plains have no name');
});
test('A craft that stands there says so: its line, its landing, its deed, in both languages', () => {
  const sands = AZUKI_PLACES.find(p => p.id === 'dunes'),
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
});
