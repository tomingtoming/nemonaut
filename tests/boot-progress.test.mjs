import test from 'node:test';
import assert from 'node:assert/strict';
import {BootProgress, BOOT_STAGES, MODULE_SHARE} from '../dist/boot-progress.js';
import {preloadModules} from '../tools/build.mjs';

test('the bar runs from 0 to 1 through the stages in order, by their weights', () => {
  const progress = new BootProgress(),
    total = BOOT_STAGES.reduce((sum, s) => sum + s.weight, 0);
  assert.equal(progress.value, 0);
  let before = 0;
  for (const stage of BOOT_STAGES) {
    progress.set(stage.id);
    assert.equal(progress.stage, stage);
    assert.ok(Math.abs(progress.value - before / total) < 1e-12);
    progress.set(stage.id, 0.5);
    assert.ok(Math.abs(progress.value - (before + stage.weight / 2) / total) < 1e-12);
    before += stage.weight;
  }
  progress.set('shaders', 1);
  assert.equal(progress.value, 1);
  assert.equal(MODULE_SHARE, BOOT_STAGES[0].weight / total);
  assert.equal(BOOT_STAGES[0].id, 'modules');
});

test('the bar never moves backward and tolerates bad fractions', () => {
  const progress = new BootProgress();
  progress.set('parts', 0.6);
  const at = progress.value;
  progress.set('parts', 0.2);
  progress.set('physics', 1);
  assert.equal(progress.value, at);
  assert.equal(progress.stage.id, 'parts');
  for (const bad of [Number.NaN, -3, Number.POSITIVE_INFINITY]) progress.set('workshop', bad);
  assert.equal(progress.stage.id, 'workshop');
  progress.set('workshop', 7);
  progress.set('center', 0);
  assert.ok(progress.value > at && progress.value < 1);
});

test('every stage has a name to show', () => {
  for (const stage of BOOT_STAGES) assert.ok(stage.label.length > 3 && stage.weight > 0);
  assert.equal(new Set(BOOT_STAGES.map(s => s.id)).size, BOOT_STAGES.length);
});

test('the built page lists its modules for the loading screen and tells it their number', () => {
  const html =
    '<body><div id="boot" role="status" data-modules="290" data-share="0.25"></div><script id="bootModules" type="application/json">[]</script><script>go()</script></body>';
  const out = preloadModules(html, ['app.js', 'vendor/three/three.module.js']);
  assert.ok(
    out.includes(
      '<script id="bootModules" type="application/json">["app.js","vendor/three/three.module.js"]</script><script>go()'
    )
  );
  assert.match(out, /data-modules="2"/);
  // Nothing is preloaded from the markup itself: the links are made after the first paint.
  assert.equal(out.includes('rel="modulepreload"'), false);
});
