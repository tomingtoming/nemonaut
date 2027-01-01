import test from 'node:test';
import assert from 'node:assert/strict';
import {renderQuality} from '../dist/render-quality.js';
import {RenderGovernor, renderLadder, TOUCH_GOVERNOR} from '../dist/render-governor.js';
import {RenderPipeline} from '../dist/render-pipeline.js';

// A device without HDR. Track actual changes to the drawing buffer, including the first
// one after a regression to direct rendering. No WebGL or browser clock is needed.
function direct(tier = 'low', role = 'main', touch = true) {
  const ratios = [],
    quality = renderQuality(touch, 2, role, tier);
  const renderer = {
    capabilities: {isWebGL2: false},
    domElement: new EventTarget(),
    render() {},
    getContext: () => ({isContextLost: () => false}),
    setPixelRatio: value => ratios.push(value)
  };
  const pipeline = new RenderPipeline(renderer, quality, role === 'main');
  let now = 0;
  function run(seconds, interval) {
    const end = now + seconds * 1000;
    while (now < end) pipeline.render(null, null, (now += interval(pipeline.renderScale)));
    return now;
  }
  return {pipeline, ratios, run};
}

test('direct touch rendering on both screens can reach a quarter of the pixels, then recover without compounding DPR', () => {
  for (const role of ['main', 'center'])
    for (const tier of ['low', 'medium']) {
      const {pipeline, ratios, run} = direct(tier, role);
      assert.equal(pipeline.hdr, false);
      const cap = role === 'main' ? 1.5 : 1.25;
      run(20, scale => 6 + 106 * scale ** 2);
      assert.deepEqual(
        ratios,
        [0.85, 0.72, 0.6, 0.5].map(scale => scale * cap)
      );
      assert.equal(pipeline.lightEffects, true);
      assert.equal(pipeline.shadowMapSize, 512);
      run(70, () => 16.7);
      assert.equal(ratios.at(-1), cap);
      assert.equal(pipeline.renderScale, 1);
      assert.equal(pipeline.lightEffects, false);
      assert.equal(pipeline.shadowMapSize, 1024);
      pipeline.dispose();
    }
});

test('30 Hz, faster screens and a single load hitch stay sharp. A stalled scene does not freeze the next one', () => {
  const {pipeline, ratios, run} = direct();
  run(30, () => 1000 / 30);
  run(0.5, () => 500);
  run(12, () => 16.7);
  assert.deepEqual(ratios, []);
  const time = run(20, () => 50);
  assert.equal(pipeline.renderScale, 1);
  assert.ok(ratios.length > 1);
  pipeline.settle(time);
  const at = run(10, scale => (scale === 1 ? 50 : 33));
  assert.equal(pipeline.renderScale, 0.85);
  pipeline.adaptive = false;
  pipeline.restart(at);
  run(20, () => 50);
  assert.equal(pipeline.renderScale, 1);
  assert.equal(ratios.at(-1), 1.5);
  pipeline.dispose();
});

test('touch HDR combines cuts to bloom with resolution, even behind a vsync boundary', () => {
  const levels = renderLadder(4, 0.5, false, true);
  assert.deepEqual(
    levels.map(l => [l.scale, l.bloomLevels]),
    [
      [1, 4],
      [0.85, 4],
      [0.85, 4],
      [0.72, 4],
      [0.6, 3],
      [0.5, 0]
    ]
  );
  const g = new RenderGovernor(levels.length, TOUCH_GOVERNOR);
  for (let t = 0; t < 20000;) g.frame((t += [66.7, 50, 50, 50, 33.3, 33.3][g.level]));
  assert.equal(levels[g.level].scale, 0.6);
});

test('a touch screen stuck at 20 Hz tries the shadow and bloom cuts before reverting', () => {
  const levels = renderLadder(4, 0.5, false, true);
  for (const threshold of [0.6, 0.5, 0]) {
    const g = new RenderGovernor(levels.length, TOUCH_GOVERNOR);
    for (let t = 0; t < 30000;) g.frame((t += levels[g.level].scale <= threshold ? 1000 / 30 : 50));
    // With no gain even at the floor, the original picture is restored.
    assert.equal(levels[g.level].scale, threshold || 1);
  }
});

test('desktop direct rendering stays at the requested ratio', () => {
  const {pipeline, ratios, run} = direct('low', 'main', false);
  run(30, () => 70);
  assert.deepEqual(ratios, []);
  assert.equal(pipeline.shadowMapSize, 2048);
  pipeline.dispose();
});
