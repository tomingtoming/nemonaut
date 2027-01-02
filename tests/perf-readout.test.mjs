import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {perfRequested} from '../dist/perf-flag.js';
import {
  RollingSamples,
  agentClass,
  Pictures,
  courseText,
  framesPerSecond,
  quantile,
  snapshotText
} from '../dist/perf-stats.js';
import {graph} from '../tools/module-graph.mjs';
import {ON_REQUEST} from '../tools/build.mjs';

test('the performance readout stays off by default and turns on only with ?perf', () => {
  for (const search of [
    '',
    '?',
    '?metrics=dev',
    '?quality=low',
    '?perfx=1',
    '?perf=0',
    '?perf=off',
    '?perf=false'
  ])
    assert.equal(perfRequested(search), false, search);
  for (const search of ['?perf', '?perf=1', '?perf=on', '?metrics=dev&perf'])
    assert.equal(perfRequested(search), true, search);
});

test('without the flag the readout is neither imported nor preloaded', () => {
  // Only app.ts reads the flag; the readout's modules are reached by a dynamic import alone.
  const edges = graph();
  for (const [from, to] of edges) {
    assert.equal(to.has('perf-overlay'), false, `${from} imports perf-overlay statically`);
    if (!from.startsWith('perf-')) assert.equal(to.has('perf-stats'), false, `${from} imports perf-stats`);
  }
  assert.deepEqual(
    [...edges].filter(([, to]) => to.has('perf-course')).map(([from]) => from),
    ['perf-overlay']
  );
  const app = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
  assert.match(app, /if \(perfRequested\(location\.search\)\)\s*import\('\.\/perf-overlay\.js'\)/);
  // What the one file of the page holds has a list of names in m/; the readout is there by itself.
  const held = name =>
    /^export \{.*\} from '\.\.\/nemonaut-/.test(
      readFileSync(new URL('../dist/m/' + name, import.meta.url), 'utf8')
    );
  for (const name of ON_REQUEST) assert.equal(held(name), false, name + ' is loaded with the page');
  assert.ok(held('perf-flag.js'));
});

test('frame statistics: median and p95 over a rolling window, frame rate from the intervals', () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([3, 1, 2], 0.5), 2);
  const values = Array.from({length: 100}, (_, i) => i + 1);
  assert.equal(quantile(values, 0.95), 95);
  const s = new RollingSamples(2000);
  for (let t = 0; t <= 3000; t += 20) s.add(t, t < 1500 ? 50 : 20);
  // Samples older than 2 s are gone: the window holds 1000..3000 ms, mostly 20 ms frames.
  assert.equal(s.count, 101);
  assert.equal(s.quantile(0.5), 20);
  assert.equal(s.quantile(0.95), 50);
  assert.equal(Math.round(framesPerSecond(s)), 50);
});

test('the snapshot names the device class only, never the user-agent string', () => {
  const pixel =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/AP2A.240805.005) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.39 Mobile Safari/537.36';
  assert.equal(agentClass(pixel, 5), 'Android · Chrome 131 · mobile');
  assert.equal(
    agentClass(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      5
    ),
    'iOS · Safari 17 · mobile'
  );
  // iPadOS asks for the desktop site: a Mac user agent with touch points.
  assert.equal(
    agentClass(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      5
    ),
    'iOS · Safari 17 · mobile'
  );
  assert.equal(
    agentClass(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
    ),
    'Windows · Edge 131'
  );
  assert.equal(
    agentClass('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    'Linux · Firefox 133'
  );
  const text = snapshotText(
    {
      build: 'abc1234',
      view: 'workshop/flight',
      frameMedian: 16.7,
      frameP95: 33.4,
      frameMax: 50.1,
      fps: 58.2,
      frames: 117,
      windowMs: 1990,
      gpuMedian: null,
      gpuP95: null,
      gpuTimer: false,
      drawCalls: 312,
      triangles: 1234567,
      devicePixelRatio: 2.625,
      pixelRatio: 1.5,
      renderScale: 0.85,
      buffer: [1374, 3087],
      tier: 'medium',
      rung: [1, 6],
      adaptive: true,
      screen: [412, 915],
      viewport: [412, 839],
      agent: agentClass(pixel, 5),
      gpu: 'Mali-G710'
    },
    new Date('2026-12-08T09:00:00Z')
  );
  assert.ok(
    !text.includes('Pixel 7') &&
      !text.includes('Android 14') &&
      !text.includes('Mozilla') &&
      !text.includes('Build/'),
    text
  );
  for (const part of [
    'build abc1234',
    'tier medium',
    'rung 1 of 5',
    'median 16.7 ms',
    'p95 33.4 ms',
    'max 50.1 ms',
    '58.2 fps',
    'timer n/a',
    'draw calls 312',
    'triangles 1234567',
    'render scale 0.85',
    'screen 412x915',
    'device Android · Chrome 131 · mobile'
  ])
    assert.ok(text.includes(part), part);
});

test('the measured round fits the width of a phone and a message', () => {
  const row = {
      view: 'hall liner',
      fps: 59.94,
      median: 16.7,
      p95: 133.4,
      rung: 3,
      stood: 6123.4,
      plainSkin: true,
      full: 104.24,
      plain: 9.1,
      empty: null,
      alone: 8.25,
      unshadowed: 13.1,
      half: 9.05,
      cpu: 2,
      build: 812.4
    },
    text = courseText(
      [row, row, ...Array(4).fill({...row, alone: null})],
      {
        build: 'abc1234',
        tier: 'medium',
        agent: 'Android · Chrome 131 · mobile',
        gpu: 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)',
        buffer: [1373, 618],
        devicePixelRatio: 2.625
      },
      new Date('2026-12-24T09:00:00Z'),
      'links ahead 2, late 2, given up; signal yes',
      ['skin', 'livery', 'hero', 'paint', 'planet', 'grass'].map(name => ({name, ms: 612.4}))
    ),
    lines = text.split('\n');
  assert.equal(lines.length, 25);
  assert.ok(
    lines.every(l => l.length <= 45),
    text
  );
  assert.match(lines[1], /mobile \/ Mali-G715$/);
  assert.ok(text.length < 1100);
  for (const part of [
    'hall liner 59.9 16.7  133  3   6123 plain',
    'hall liner  104   9.1    -  2.0',
    'hall liner    8.3   13.1  9.1',
    'skin 612 livery 612',
    '1373x618 dpr 2.63 tier medium'
  ])
    assert.ok(text.includes(part), part + '\n' + text);
});

test('the round forgets no picture that stood still', () => {
  const p = new Pictures();
  for (let i = 0; i < 300; i++) p.add(16.7);
  assert.ok(p.fps > 59 && p.stood === 0);
  for (const gap of [2108, 1800, 90]) p.add(gap);
  assert.equal(p.stood, 3908);
  assert.ok(p.fps < 35);
  assert.equal(p.quantile(1), 2108);
  p.clear();
  assert.equal(p.fps, null);
});
