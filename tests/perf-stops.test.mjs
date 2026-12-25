import test from 'node:test';
import assert from 'node:assert/strict';

test('a late picture says when, how long and what was asked of the driver in it; the context is as before afterwards', async () => {
  let now = 0,
    waiting = null;
  const real = performance.now;
  globalThis.requestAnimationFrame = f => ((waiting = f), 1);
  globalThis.cancelAnimationFrame = () => (waiting = null);
  performance.now = () => now;
  try {
    const {watchStops} = await import('../dist/perf-stops.js'),
      gl = Object.create({linkProgram: () => (now += 400), drawArrays: () => (now += 1)}),
      watch = watchStops(gl),
      picture = at => {
        now = at;
        waiting(now);
      };
    picture(16);
    gl.linkProgram();
    gl.drawArrays();
    picture(600);
    picture(616);
    assert.equal(watch.end(), '0.0s 584 link1/400 draw1/1');
    assert.deepEqual(Object.keys(gl), [], 'nothing left on the context');
  } finally {
    performance.now = real;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});
