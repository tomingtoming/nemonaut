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
      gl = Object.create({
        linkProgram: () => (now += 400),
        drawArrays: () => (now += 1),
        bufferSubData: () => (now += 700),
        useProgram: () => {},
        getExtension: () => null
      }),
      loop = {render: () => (now += 30), shadows: () => (now += 50)},
      watch = watchStops(gl, [
        {of: loop, key: 'render', name: 'render'},
        {of: loop, key: 'shadows', name: 'shadows'}
      ]),
      picture = at => {
        now = at;
        waiting(now);
      };
    picture(16);
    gl.linkProgram();
    gl.drawArrays();
    picture(600);
    picture(616);
    // A frame in its parts, with a call that has no short name.
    const {frameParts} = await import('../dist/frame-parts.js');
    frameParts.mark('levels');
    now += 200;
    frameParts.mark('picture');
    gl.useProgram();
    gl.bufferSubData();
    loop.shadows();
    frameParts.mark('');
    picture(1700);
    assert.equal(
      watch.end(),
      '0.0s 584 link1/400 draw1/1\n  0.6s 1084 [picture 700 levels 200] bufferSubData1/700'
    );
    assert.equal(frameParts.mark, null);
    assert.deepEqual(Object.keys(gl), [], 'nothing left on the context');
  } finally {
    performance.now = real;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});
test('a long frame names whose turn it was, and the layout in it', async () => {
  const {turnsOf} = await import('../dist/perf-stops.js'),
    turns = turnsOf({
      startTime: 100,
      duration: 900,
      styleAndLayoutStart: 800,
      scripts: [
        {
          startTime: 110,
          duration: 600,
          forcedStyleAndLayoutDuration: 240,
          sourceURL: 'https://x/craft-ahead.js?v=1',
          sourceFunctionName: 'turn',
          invokerType: 'user-callback'
        },
        {startTime: 710, duration: 40, sourceURL: '', sourceFunctionName: '', invokerType: 'event-listener'}
      ]
    });
  assert.deepEqual(
    turns.map(t => [t.who, t.ms]),
    [
      ['craft-ahead.turn(layout 240)', 600],
      ['.event-listener', 40],
      ['page layout', 200]
    ]
  );
  assert.deepEqual(turnsOf({startTime: 0, duration: 80}), []);
});
