import test from 'node:test';
import assert from 'node:assert/strict';
import {renderQuality, defaultTier, tierOverride, TOUCH_PIXEL_RATIO_CAP} from '../dist/render-quality.js';

test('the low tier on the desktop keeps the earlier renderer settings for every pixel ratio and renderer', () => {
  for (const role of ['main', 'center', undefined])
    for (const dpr of [0.5, 1, 1.25, 1.5, 2, 2.625, 3, 4])
      assert.deepEqual(renderQuality(false, dpr, role, 'low'), {
        tier: 'low',
        touch: false,
        pixelRatio: Math.min(dpr, 2),
        shadowMapSize: 2048,
        shadowType: 'pcf-soft',
        antialias: true,
        releaseUnusedContexts: false,
        hdr: false,
        msaaSamples: 0,
        bloom: false,
        bloomLevels: 0,
        ao: false,
        aoSamples: 0,
        minRenderScale: 1
      });
});

test('touch caps the pixel ratio per renderer and uses smaller, cheaper shadows', () => {
  assert.deepEqual(TOUCH_PIXEL_RATIO_CAP, {main: 1.5, center: 1.25});
  const phone = renderQuality(true, 2.625, 'main', 'low');
  assert.deepEqual(phone, {
    tier: 'low',
    touch: true,
    pixelRatio: 1.5,
    shadowMapSize: 1024,
    shadowType: 'pcf',
    antialias: true,
    releaseUnusedContexts: true,
    hdr: false,
    msaaSamples: 0,
    bloom: false,
    bloomLevels: 0,
    ao: false,
    aoSamples: 0,
    minRenderScale: 0.5
  });
  assert.equal(renderQuality(true, 2.625, 'center').pixelRatio, 1.25);
  assert.equal(renderQuality(true, 3, 'main').pixelRatio, 1.5);
  // A low-density screen is never raised to the cap.
  assert.equal(renderQuality(true, 1).pixelRatio, 1);
  assert.equal(renderQuality(true, 1.25, 'main').pixelRatio, 1.25);
  for (const dpr of [1, 1.5, 2, 3])
    assert.ok(renderQuality(true, dpr).pixelRatio <= renderQuality(false, dpr).pixelRatio);
});

test('an unusable device pixel ratio falls back to 1', () => {
  for (const dpr of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(renderQuality(true, dpr).pixelRatio, 1);
    assert.equal(renderQuality(false, dpr).pixelRatio, 1);
  }
});

test('the desktop defaults to high and touch to medium; HDR tiers multisample the target, not the canvas', () => {
  assert.equal(defaultTier(false), 'high');
  assert.equal(defaultTier(true), 'medium');
  assert.equal(renderQuality(false, 1).tier, 'high');
  assert.equal(renderQuality(true, 3).tier, 'medium');
  for (const touch of [false, true]) {
    const low = renderQuality(touch, 3, 'main', 'low');
    for (const tier of ['medium', 'high']) {
      const q = renderQuality(touch, 3, 'main', tier);
      assert.equal(q.hdr, true);
      assert.equal(q.antialias, false);
      assert.ok(q.msaaSamples > 0 && q.bloom && q.bloomLevels > 0 && q.minRenderScale < 1);
      // The tier never changes what the device decides: pixel ratio and shadows.
      for (const key of ['pixelRatio', 'shadowMapSize', 'shadowType', 'releaseUnusedContexts'])
        assert.equal(q[key], low[key]);
    }
    const medium = renderQuality(touch, 3, 'main', 'medium'),
      high = renderQuality(touch, 3, 'main', 'high');
    assert.ok(medium.msaaSamples < high.msaaSamples && medium.bloomLevels < high.bloomLevels);
    // Ambient occlusion is the high tier's alone.
    assert.ok(high.ao && high.aoSamples > 0 && !medium.ao && medium.aoSamples === 0);
  }
});

test('the quality override is read from the query string', () => {
  assert.equal(tierOverride('?quality=low'), 'low');
  assert.equal(tierOverride('?metrics=off&quality=MEDIUM'), 'medium');
  assert.equal(tierOverride('?quality=high'), 'high');
  for (const search of ['', '?quality=', '?quality=ultra', '?qualityx=low'])
    assert.equal(tierOverride(search), null);
});
