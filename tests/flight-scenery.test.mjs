import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {ICE_MOON, MOON} from '../dist/bodies.js';
import {sunward} from '../dist/celestial.js';
import {FlightScenery, moonMaterial, surfaceMaterial} from '../dist/flight-scenery.js';
import {DETAIL_PERIOD, planetGLSL, skyFragmentGLSL} from '../dist/surface-shaders.js';
import {ICE_PERIOD, iceGLSL} from '../dist/ice-ground.js';
import {center, PLANET} from '../dist/planet.js';
const SUN_DIRECTION = sunward();
test('Sky follows the camera, fades with altitude and keeps stars on the night side', () => {
  const group = new T.Group(),
    view = new FlightScenery(group),
    camera = new T.PerspectiveCamera(),
    sun = new T.DirectionalLight(),
    ambient = new T.HemisphereLight(),
    material = surfaceMaterial();
  try {
    camera.position.copy(center).addScaledVector(SUN_DIRECTION, PLANET.radius + 10);
    view.update(camera, 0, sun, ambient, [material]);
    assert.ok(view.uniforms.air.value > 0.99);
    assert.ok(view.stars.material.opacity < 0.01);
    assert.equal(sun.intensity, 2.4);
    camera.position.copy(center).addScaledVector(SUN_DIRECTION, PLANET.radius + 80000);
    view.update(camera, 100, sun, ambient, [material]);
    assert.ok(view.stars.material.opacity > 0.99);
    assert.ok(view.sky.position.equals(camera.position));
    camera.position.copy(center).addScaledVector(SUN_DIRECTION, -PLANET.radius - 10);
    view.update(camera, 200, sun, ambient, [material]);
    assert.equal(sun.intensity, 0);
    assert.equal(view.stars.material.opacity, 1);
    assert.ok(
      group.children.some(o => o.isDirectionalLight && o.layers.mask === 2 && o.intensity > 0),
      'planet day-side light remains independent of observer eclipse'
    );
  } finally {
    group.traverse(o => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    material.dispose();
  }
});
test('The ice moon has a ground of its own, and the Moon keeps hers', () => {
  assert.equal(ICE_PERIOD, DETAIL_PERIOD, 'or the cracks jump where the place wraps');
  const key = new Set();
  for (const tier of ['low', 'medium', 'high'])
    for (const moon of [MOON, ICE_MOON]) {
      const material = moonMaterial({tier, moon, relief: true}),
        shader = {
          uniforms: {},
          vertexShader: T.ShaderLib.standard.vertexShader,
          fragmentShader: T.ShaderLib.standard.fragmentShader
        };
      material.onBeforeCompile(shader, null);
      key.add(material.customProgramCacheKey());
      const ice = moon === ICE_MOON;
      assert.equal(shader.fragmentShader.includes('vec3 seams=vec3(0.)'), ice);
      assert.equal(shader.vertexShader.includes('float iceRidge('), ice);
      // The fine relief comes from the tiles wherever the tier has them.
      assert.equal(shader.fragmentShader.includes('#define GROUND_DETAIL'), tier !== 'low');
      assert.equal(!!shader.uniforms.earthMap, tier !== 'low');
      material.dispose();
    }
  assert.equal(key.size, 6, 'no two of them share a program');
});
test('No shader raises less than zero to a power', () => {
  // The product of two unit vectors may round to more than 1: straight up, 1 - |dot| was a hair below zero and the
  // zenith's pixel not a number, which blackened whatever mirrored the sky.
  assert.match(skyFragmentGLSL, /float low=max\(1\.-abs\(dot\(d,normalize\(o\)\)\),0\.\);/);
  for (const source of [planetGLSL, skyFragmentGLSL, iceGLSL])
    assert.doesNotMatch(source, /pow\(1\.-(max|abs)\(dot/);
});
