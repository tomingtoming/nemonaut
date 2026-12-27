import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AZUKI, ICE_MOON, MOON, OBORO, PRIMARY} from '../dist/bodies.js';
import {bodyState, sunward} from '../dist/celestial.js';
import {FlightScenery, moonMaterial, surfaceMaterial} from '../dist/flight-scenery.js';
import {
  airlessGLSL,
  craterGLSL,
  DETAIL_PERIOD,
  planetGLSL,
  skyFragmentGLSL
} from '../dist/surface-shaders.js';
import {redGLSL} from '../dist/red-ground.js';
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
test("Flight after flight there is one sky, Oboro's or the other", () => {
  const group = new T.Group(),
    view = new FlightScenery(group),
    known = new Set(group.children),
    camera = new T.PerspectiveCamera(),
    seen = (body, height) => {
      const {position} = bodyState(body, 0);
      camera.position.copy(position).addScaledVector(sunward(position, 0), body.radius + height);
      view.update(camera, 0, new T.DirectionalLight(), new T.HemisphereLight(), []);
      // As a flight begins (flight-world.ts buildTestWorld): what came into the world later goes.
      for (const o of [...group.children]) if (!known.has(o)) group.remove(o);
      const domes = [];
      group.traverseVisible(o => {
        if (o.material?.uniforms?.cloudHigh) domes.push('cloud');
        else if (o === view.sky) domes.push('sky');
      });
      return domes.join();
    };
  for (const [body, height, sky] of [
    [OBORO, 110000, 'cloud'],
    [OBORO, 20000, 'cloud'],
    [PRIMARY, 10, 'sky'],
    [OBORO, 300, 'cloud'],
    [AZUKI, 5000, 'sky'],
    [MOON, 100, 'sky'],
    [OBORO, 60000, 'cloud']
  ])
    assert.equal(seen(body, height), sky, `${body.id} at ${height} m`);
  assert.deepEqual(new Set(group.children), known);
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
      // The fine relief comes from the tiles, on `low` too: one lookup in place of a dearer one of the noise.
      assert.match(
        shader.fragmentShader,
        tier === 'high' && !ice ? /#define GROUND_DETAIL 2/ : /#define GROUND_DETAIL 1/
      );
      assert.ok(shader.uniforms.earthMap);
      material.dispose();
    }
  assert.equal(key.size, 6, 'no two of them share a program');
});
test('The home planet takes the ground tiles on medium and high only', () => {
  for (const tier of ['low', 'medium', 'high']) {
    const material = surfaceMaterial({tier}),
      shader = {
        uniforms: {},
        vertexShader: T.ShaderLib.standard.vertexShader,
        fragmentShader: T.ShaderLib.standard.fragmentShader
      };
    material.onBeforeCompile(shader, null);
    assert.equal(!!shader.uniforms.earthMap, tier !== 'low', tier);
    material.dispose();
  }
});
test('Between day and night the light never falls below that of the night', () => {
  // What the shaders of all bodies without a thick sky take for the light of an eye used to the dark (tools/
  // terminator-check.mjs measures the pictures themselves).
  const body = craterGLSL.match(/float beside\(float night,float sun\)\{return ([^;]+);\}/)?.[1];
  assert.ok(body);
  const beside = new Function(
    'night',
    'sun',
    `return ${body.replaceAll('max(', 'Math.max(').replaceAll('0.)', '0)')};`
  );
  for (const night of [0.055, 0.2, 0.22, 0.85]) {
    let before = night;
    for (let sun = 0; sun < 6; sun += 0.01) {
      const both = sun + beside(night, sun);
      assert.ok(both >= before - 1e-9, `night ${night}, sun ${sun}`);
      before = both;
    }
    assert.ok(Math.abs(beside(night, 0) - night) < 1e-12);
    assert.ok(beside(night, 6) < 0.13 * night, 'and none is left by day');
  }
  for (const [name, source] of Object.entries({airlessGLSL, iceGLSL, redGLSL}))
    assert.match(source, /beside\([^;]*sunned\)/, name);
});
test('No shader raises less than zero to a power', () => {
  // The product of two unit vectors may round to more than 1: straight up, 1 - |dot| was a hair below zero and the
  // zenith's pixel not a number, which blackened whatever mirrored the sky.
  assert.match(skyFragmentGLSL, /float low=max\(1\.-abs\(dot\(d,normalize\(o\)\)\),0\.\);/);
  for (const source of [planetGLSL, skyFragmentGLSL, iceGLSL])
    assert.doesNotMatch(source, /pow\(1\.-(max|abs)\(dot/);
});
