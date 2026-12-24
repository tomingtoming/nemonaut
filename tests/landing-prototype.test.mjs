import test from 'node:test';
import assert from 'node:assert/strict';
import {runLandingProfile} from '../tools/landing-profile.mjs';
import {readFile} from 'node:fs/promises';
import {loadCraft} from '../dist/craft-save.js';
import {RUNWAY} from '../dist/runway-navigation.js';
test('centered cargo landing and the retained-integral counterexample remain distinct outcomes', () => {
  const center = runLandingProfile({kind: 'transport-cargo', offset: 0});
  assert.equal(center.result, 'stopped');
  assert.equal(center.landed, true);
  assert.equal(center.crashed, false);
  assert.ok(center.track.maxCross < RUNWAY.width / 2);
  const offset = runLandingProfile({
    kind: 'transport-cargo',
    offset: 200,
    rollIntegral: true,
    lateralMode: 'heading',
    rollGain: 4,
    useTrimPlan: false
  });
  assert.equal(offset.result, 'go-around');
  assert.equal(offset.touch, null);
  assert.equal(offset.crashed, false);
  assert.ok(offset.final.agl > 300);
  assert.ok(offset.final.vs > 0);
});
for (const kind of ['plane', 'plane-large', 'transport-cargo'])
  for (const fuelLoad of [0.25, 0.5, 1])
    for (const sign of [-1, 1])
      test(`${kind} fuel ${fuelLoad} captures ${sign * 200}m and ${sign * 10}deg before stopping inside the runway`, () => {
        const r = runLandingProfile({kind, fuelLoad, offset: sign * 200, headingOffset: sign * 10});
        assert.equal(r.result, 'stopped');
        assert.equal(r.crashed, false);
        assert.equal(r.landed, true);
        assert.ok(r.touch.impact > -3);
        assert.ok(r.track.minAlong >= 0 && r.track.maxAlong < RUNWAY.length);
        assert.ok(r.track.maxCross < RUNWAY.width / 2);
        assert.ok(r.final.speed < 0.5);
        assert.ok(Math.abs(r.final.heading - 90) < 5, 'rollout must not spin the aircraft');
      });
test('a fast jet put together by hand touches down early enough to stop, at its first approach', async () => {
  const file = new URL('./fixtures/jet-by-hand.json', import.meta.url),
    craft = loadCraft(JSON.parse(await readFile(file, 'utf8'))),
    r = runLandingProfile({craft, offset: 0, speed: 122, behind: 9500, guided: true, seconds: 240});
  assert.ok(r.touch?.speed > 110, 'it lands fast: ' + r.touch?.speed);
  assert.equal(r.result, 'stopped');
  assert.equal(r.crashed, false);
  assert.ok(r.track.minAlong >= 0 && r.track.maxAlong < RUNWAY.length - 100, JSON.stringify(r.track));
});
for (const kind of ['plane', 'plane-large'])
  test(`${kind} full-fuel lateral counterexample is isolated from speed and flare`, () => {
    const options = {kind, offset: 200, headingOffset: 10, fuelLoad: 1, useTrimPlan: false};
    const baseline = runLandingProfile({...options, lateralMode: 'heading', rollGain: 4});
    const candidate = runLandingProfile({...options, lateralMode: 'acceleration', rollGain: 4});
    // The lateral capture is what this pair isolates: both touch down at the same speed, and only the
    // candidate meets the runway on its centreline. With one wing panel a side (before 2026-12-08) the
    // baseline went around for wheel clearance; with two panels a side both land, the baseline about
    // 1.9 m off the centreline and the candidate within 0.2 m.
    assert.equal(baseline.crashed, false);
    assert.ok(Math.abs(baseline.touch.cross) > 1, 'baseline ' + baseline.touch.cross);
    assert.ok(Math.abs(baseline.touch.speed - candidate.touch.speed) < 1);
    assert.ok(Math.abs(candidate.touch.cross) < 0.5 && Math.abs(candidate.touch.heading - 90) < 2);
    assert.equal(candidate.result, 'stopped');
    assert.equal(candidate.landed, true);
    assert.equal(candidate.crashed, false);
    assert.ok(candidate.track.minAlong >= 0 && candidate.track.maxAlong < RUNWAY.length);
    assert.ok(candidate.track.maxCross < RUNWAY.width / 2);
    assert.ok(candidate.touch.impact > -3);
    assert.ok(Math.abs(candidate.final.heading - 90) < 5);
  });
// The game flies the pilot through assemblyAttitude, which the angle-of-attack protection limits. An
// approach planned at the lowest trimmed speed flew the main wing past the protection's limit, and the
// protection then left too little elevator to stop the sink: both craft struck short of the runway.
for (const kind of ['plane', 'plane-large'])
  test(`${kind} lands through the angle-of-attack protection as the game flies it`, () => {
    const r = runLandingProfile({kind, offset: 0, guided: true});
    assert.equal(r.result, 'stopped');
    assert.equal(r.crashed, false);
    assert.ok(r.touch.impact > -3);
    assert.ok(r.track.minAlong >= 0 && r.track.maxAlong < RUNWAY.length);
  });
// Roll gain 6, not 4: at 4 the capture is underdamped and whether this start met the wheel clearance turned on
// a knife edge (neighbouring starts always failed, and this one with the body drag through the centre of mass
// of 2026-12-09). 6, 8 and 12, the game's, all land with margin.
test('acceleration guidance at roll gain 6 captures the cargo final it used to miss', () => {
  const r = runLandingProfile({
    kind: 'transport-cargo',
    offset: 200,
    headingOffset: 10,
    lateralMode: 'acceleration',
    rollGain: 6,
    useTrimPlan: false
  });
  assert.equal(r.result, 'stopped');
  assert.equal(r.crashed, false);
  assert.ok(r.touch.impact > -3);
  assert.ok(Math.abs(r.final.heading - 90) < 5);
});
// The light cargo transport once ran out of elevator at its lift-only speed; its trimmable stabilizer now
// trims it there and it lands. The plane at a lift-only angle of 16° sinks: with one wing panel a side its
// elevators ran out (more than 2 s at full deflection) and it went around over 100 m up and 2 km out. With
// two panels a side (2026-12-08) the elevators keep a margin (the same flight for any angle from 16° to
// 22°), the pitch falls 6° short and it sinks at 8 m/s at 44 m/s; it goes around 81 m up and 1.75 km out.
test('sustained sink before the final corridor triggers recovery without contact', () => {
  const r = runLandingProfile({
    kind: 'plane',
    fuelLoad: 0.25,
    speedFloor: 0,
    approachAlpha: 16,
    useTrimPlan: false
  });
  assert.equal(r.result, 'go-around');
  assert.deepEqual(r.abort.reasons, ['sink-rate']);
  assert.ok(r.abort.remaining > 1500);
  assert.ok(r.abort.agl > 60);
  assert.ok(r.abort.pitchShortfall > 3);
  assert.equal(r.crashed, false);
  assert.equal(r.touch, null);
  assert.equal(r.track, null);
  assert.ok(r.final.agl > 500 && r.final.vs > 0);
});
