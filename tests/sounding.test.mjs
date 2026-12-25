// What a probe measures in the air of another planet and sends home while it lives.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {OBORO, satelliteById} from '../dist/bodies.js';
import {part} from '../dist/catalog.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {duration, flightOutcome} from '../dist/flight-result.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {keepWork, longestWork, readSounding, soundingReport, soundingStep} from '../dist/sounding.js';
import {soundingLines, soundingNews, soundingOf} from '../dist/sounding-text.js';
const store = () => {
  const m = new Map();
  return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v)};
};
const probe = () => {
  const c = part('probeDeep', [0, 0, 0]);
  return [c, part('parachute', [0, 0.75, 0], [0, 0, 0], c.id)];
};
test('On the way down it measures every 5 km; on the ground eight views go home, each in two minutes', () => {
  let s;
  for (let h = 94000; h > 400; h -= 100) s = soundingStep(s, 'oboro', h, false, 1, 1);
  let r = soundingReport(s);
  assert.equal(r.levels, 18);
  assert.equal(r.readingsHome, 18);
  assert.equal(r.viewsTaken, 0);
  for (let t = 0; t < 280; t++) s = soundingStep(s, 'oboro', 400, true, 1, 1);
  assert.equal(soundingReport(s).viewsHome, 2, 'a plain probe gets two home');
  for (let t = 0; t < 900; t++) s = soundingStep(s, 'oboro', 400, true, 1, 1);
  assert.equal(soundingReport(s).viewsHome, 8);
  // Where pictures are really drawn, one that was not taken is not sent, however long it waits.
  let few;
  for (let t = 0; t < 1200; t++) {
    few = soundingStep(few, 'oboro', 400, true, 1, 1);
    few.shots = 4;
  }
  assert.deepEqual([soundingReport(few).viewsHome, soundingReport(few).viewsDue], [4, 8]);
  few.shots = 5;
  assert.equal(soundingReport(soundingStep(few, 'oboro', 400, true, 1, 130)).viewsHome, 5);
  assert.deepEqual(readSounding(few), few);
  assert.equal(readSounding({...few, shots: 9}), null);
  const all = soundingReport(s);
  s = soundingStep(s, 'oboro', 400, true, 0, 600);
  assert.deepEqual(soundingReport(s), all, 'nothing without electricity');
  // Up again measures nothing twice, and another planet begins anew.
  s = soundingStep(s, 'oboro', 60000, false, 1, 1);
  assert.equal(soundingReport(s).levels, 18);
  assert.equal(soundingStep(s, 'azuki', 30000, false, 1, 1).stood, 0);
});
test('A probe on Oboro does it by itself, in steps and on rails, and a save keeps it', () => {
  const f = new Flight(probe(), 'oboro-surface', 1000),
    id = f.parts[0].id;
  for (let i = 0; i < 240; i++) f.step(1 / 120, {});
  assert.equal(f.observations.get(id).enabled, false);
  assert.ok(soundingOf(f).stood > 0);
  advanceCoastFleet(f, 1200, {maxSteps: 10000});
  const s = soundingOf(f);
  assert.ok(s.stood > 1190 && soundingReport(s).viewsHome === 8, JSON.stringify(s));
  assert.ok(soundingLines(f, id).some(l => l.includes('8/8')));
  const saved = JSON.parse(JSON.stringify(saveFlight(f)));
  assert.deepEqual(loadFlight(structuredClone(saved)).observations.get(id).sounding, s);
  for (const bad of [{...s, stood: -1}, {...s, bodyId: 'moon'}, {...s, views: 1e9}, {...s, lowest: 9e4}, 3])
    assert.equal(readSounding(bad), null);
  assert.deepEqual(readSounding(s), s);
});
test('At home and where there is no air nothing is added', () => {
  for (const place of ['launchpad', 'moon-surface']) {
    const f = new Flight(probe(), place, 1000);
    f.step(1 / 60, {});
    assert.ok(![...f.observations.values()].some(s => 'sounding' in s), place);
  }
});
test('Its end is told as the end of its work, with the longest one before', () => {
  const s = store(),
    moon = satelliteById(OBORO.id),
    report = soundingReport({
      bodyId: 'oboro',
      from: 9e4,
      lowest: 400,
      stood: 2232,
      readings: 1e4,
      views: 960
    });
  keepWork('oboro', 300, s);
  keepWork('oboro', 200, s);
  assert.equal(longestWork('oboro', s), 300);
  const o = flightOutcome({
    crashed: true,
    failure: {type: 'probeDeep', cause: 'thermal', speed: 0},
    settled: null,
    flew: true,
    reached: new Set(),
    maxAltitude: 1e5,
    time: 9000,
    chute: true,
    chuteUsed: true,
    hotAir: true,
    worked: {moon, stood: 2232, report, longest: longestWork('oboro', s)}
  });
  assert.equal(o.title, 'オボロの観測が終わりました');
  assert.ok(o.lines[0].includes('37分12秒') && o.lines[1].includes('8/8') && o.lines[2].includes('5分0秒'));
  assert.ok(soundingNews(null, report, moon));
  assert.equal(soundingNews(report, report, moon), null);
});
test('A time never reads 21 minutes 60 seconds', () => {
  assert.equal(duration(1319.8), '22分0秒');
  assert.equal(duration(59.7), '1分0秒');
});
test('A shield that breaks at touchdown is told on the card of the landing: the craft stands and works', () => {
  const moon = satelliteById(OBORO.id),
    base = {
      crashed: false,
      failure: null,
      settled: 'land',
      flew: true,
      reached: new Set(),
      onMoon: moon,
      maxAltitude: 1.1e5,
      time: 1133,
      chute: false,
      chuteUsed: false
    },
    shed = {type: 'heatShieldSmall', speed: 39.2},
    o = flightOutcome({...base, shed});
  assert.equal(o.kind, 'landed');
  assert.ok(
    o.lines.some(l => l.includes('秒速 39 m') && l.includes('本体は動いています')),
    o.lines.join()
  );
  assert.equal(flightOutcome({...base, failure: {type: 'wing', cause: 'impact', speed: 12}}).kind, 'crashed');
});
test('A probe whose electricity ran out is not told that the heat ended its work', () => {
  const moon = satelliteById(OBORO.id),
    report = soundingReport({bodyId: 'oboro', from: 9e4, lowest: 400, stood: 737, readings: 1e4, views: 600}),
    ends = starved =>
      flightOutcome({
        ...{crashed: true, settled: null, flew: true, reached: new Set(), maxAltitude: 1e5, time: 9000},
        ...{chute: true, chuteUsed: true, hotAir: true},
        failure: {type: 'probeDeep', cause: 'thermal', speed: 0},
        worked: {moon, stood: 737, report, longest: 0, starved}
      }).lines.at(-1);
  assert.match(ends(true), /電力が切れて/);
  assert.match(ends(false), /400 K/);
});
