// A phone stands still for an eighth of a second with every program it links: what differs in paint alone is one program.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {recipeBy, sceneryContext, sceneryMaterial} from '../dist/scenery-materials.js';

const NAMES = [
  'Weathered warm concrete',
  'Service road',
  'Scorched graphite',
  'Oxidised blue steel',
  'Warm white paint',
  'Safety ochre',
  'Warm floodlight',
  'Warm limestone concrete',
  'Asphalt',
  'Blue grey steel',
  'Ivory cladding',
  'Blue glazing',
  'Signal vermilion',
  'Coastal scrub',
  'Airfield lamps',
  'Warning beacon',
  'Rubber'
];
/** The paint a material asks for, as its program would find it. */
function paintOf(material) {
  const shader = {
    uniforms: {},
    vertexShader: '',
    fragmentShader: '#include <color_fragment>'
  };
  material.onBeforeCompile(shader, null);
  const {scPaint, scLampLevels} = shader.uniforms,
    branches = [...shader.fragmentShader.matchAll(/if \(scPaint == (\d+)\) \{/g)].map(m => Number(m[1]));
  return {
    chosen: scPaint.value,
    lamp: scLampLevels.value.toArray(),
    last: branches.length,
    glsl: shader.fragmentShader
  };
}
test('all paints of the pad are one program, all others of a place another', () => {
  const context = sceneryContext('test', new T.Vector3(), 0),
    dressed = NAMES.map(name => sceneryMaterial(new T.MeshStandardMaterial({name}), context)),
    keys = new Set(dressed.map(m => m.customProgramCacheKey()));
  assert.equal(keys.size, 2);
  const paints = new Map(dressed.map(m => [m.name, paintOf(m)]));
  for (const [name, {chosen, last}] of paints) assert.ok(chosen >= 0 && chosen <= last, name);
  // Every one has its own: of equal names' recipes one, of others another.
  const elsewhere = [
    'Warm limestone concrete',
    'Asphalt',
    'Blue grey steel',
    'Ivory cladding',
    'Blue glazing',
    'Signal vermilion',
    'Coastal scrub',
    'Airfield lamps',
    'Warning beacon',
    'Rubber'
  ];
  assert.equal(new Set(elsewhere.map(name => paints.get(name).chosen)).size, elsewhere.length);
  assert.deepEqual(paints.get('Airfield lamps').lamp, [0.4, 8]);
  assert.deepEqual(paints.get('Warm floodlight').lamp, [0.3, 11]);
  // (Two of one key must have one text, or the second would be drawn in the first one's.)
  assert.equal(new Set(elsewhere.map(name => paints.get(name).glsl)).size, 1);
});
test('a chosen recipe stands in its own branch', () => {
  assert.equal(recipeBy('k', ['a;', 'b;', 'c;']), 'if (k == 0) {a;}\nelse if (k == 1) {b;}\nelse {c;}');
});
