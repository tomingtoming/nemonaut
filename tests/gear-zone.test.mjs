import test from 'node:test';
import assert from 'node:assert/strict';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {gearRole, gearZone, tooShort} from '../dist/gear-zone.js';
import {stanceOf, weightOf} from '../dist/craft-figures.js';

const partsOf = id => {
  const made = preset(id);
  return made.parts ?? made;
};
const isGear = p => !!spec(p).wheel;
test('the strip of the main gear lies behind the centre of mass, and a craft stands on it', () => {
  for (const id of ['sport-jet', 'regional-twin', 'heavy-lifter']) {
    const parts = partsOf(id),
      bare = parts.filter(p => !isGear(p)),
      {com} = weightOf(bare),
      main = parts.find(p => isGear(p) && /Main|Bogie/.test(p.type)),
      nose = parts.find(p => isGear(p) && /Nose/.test(p.type)),
      zone = gearZone(main, bare);
    assert.equal(zone.role, 'main', id);
    assert.ok(zone.rear < zone.best && zone.best <= zone.front && zone.front < com.z, id);
    // At its best place and at either end it stands on its three points.
    for (const z of [zone.rear, zone.best, zone.front]) {
      const wheel = x => ({...main, id: 'w' + x, p: [x, zone.ground + spec(main).size[1] / 2, z]}),
        craft = [
          ...bare,
          {...nose, p: [0, zone.ground + spec(nose).size[1] / 2, nose.p[2]]},
          wheel(zone.aside),
          wheel(-zone.aside)
        ],
        stance = stanceOf(craft, weightOf(craft));
      assert.ok(stance.back > (3 * Math.PI) / 180 && stance.side > (16 * Math.PI) / 180, `${id} ${z}`);
    }
  }
});
test('the nose wheel goes on the middle, ahead of the mass; the gear of the sample jet lies in its strips', () => {
  const parts = partsOf('sport-jet'),
    nose = parts.find(p => p.type === 'gearNoseLight'),
    main = parts.find(p => p.type === 'gearMainLight'),
    forward = gearZone(
      nose,
      parts.filter(p => p !== nose)
    ),
    back = gearZone(
      main,
      parts.filter(p => p.type !== 'gearMainLight')
    );
  assert.deepEqual([forward.role, forward.aside], ['nose', 0]);
  assert.ok(nose.p[2] > forward.rear && nose.p[2] < forward.front);
  assert.ok(main.p[2] > back.rear && main.p[2] < back.front);
});
test('no strip for what is no wheel, or for a craft without wings', () => {
  const parts = partsOf('sport-jet');
  assert.equal(gearRole({type: 'battery', shape: undefined}, parts), null);
  assert.equal(gearZone({type: 'gearMainLight', shape: undefined}, partsOf('scout-rover')), null);
});

test('legs that leave the belly on the ground are called short', () => {
  const parts = partsOf('sport-jet'),
    belly = Math.min(
      ...parts
        .filter(p => p.shape?.kind === 'body')
        .map(p => p.p[1] - Math.max(...spec(p).size.filter((_, i) => i !== 1)) / 2)
    );
  assert.equal(tooShort(parts, 0), false);
  assert.equal(tooShort(parts, belly), true);
});
