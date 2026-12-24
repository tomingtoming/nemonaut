import test from 'node:test';
import assert from 'node:assert/strict';
import {dustBefore, dustSun} from '../dist/red-air.js';

test("Azuki's dust hides what hangs over the horizon by day, lets it through overhead from high up, and is dark by night", () => {
  const low = dustBefore(0.02, 100, 0.5, 0),
    overhead = dustBefore(1, 100, 0.5, 0),
    space = dustBefore(1, 60000, 0.5, 0),
    night = dustBefore(0.02, 100, -0.3, 0);
  assert.ok(low.through < 0.05, `over the horizon ${low.through}`);
  assert.ok(overhead.through > 0.4 && overhead.through > low.through);
  assert.ok(space.through > 0.9999 && Math.max(...space.light) < 1e-3);
  assert.ok(Math.max(...night.light) < 0.02, 'a trace of light by night');
  assert.ok(low.light[0] > low.light[1] && low.light[1] > low.light[2], 'tan away from the sun');
  const near = dustBefore(0.05, 4000, 0.05, 1).light;
  assert.ok(near[2] > near[0], 'blue round a low sun');
});

test('The sun reddens in the dust as it sinks', () => {
  const [r, g, b] = dustSun(0.05, 0),
    noon = dustSun(1, 0);
  assert.ok(r > g && g > b && noon[2] > b && noon[2] < 1);
});
