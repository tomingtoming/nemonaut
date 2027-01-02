// The game starts with the models of the craft in the hall and brings the others beside it (asset-loader.ts). Whatever is
// opened or taken into the hand before its models have come stands there without them, and is in the end what it would
// have been.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import * as T from 'three';
import {
  assets,
  assetBounds,
  lateModel,
  loadRest,
  loadStart,
  modelHere,
  modelsHere,
  wantModels,
  whenLateComes
} from '../dist/asset-loader.js';
import {PARTS, part, preset} from '../dist/catalog.js';
import {craftDress} from '../dist/craft-livery.js';
import {craftDresser} from '../dist/dress.js';
import {examples} from '../dist/examples.js';
import {partModelUrl} from '../dist/hero-parts.js';
import {MODEL_FILES} from '../dist/model-files.js';
import {loadModel, unpacked} from '../dist/model-fetch.js';
import {carriedModel, ghostOf, partModels} from '../dist/part-ghost.js';
import {renderQuality} from '../dist/render-quality.js';
import {assumeQuality} from '../dist/scene.js';
import {Hall} from './support/drawn.mjs';

T.DefaultLoadingManager.setURLModifier(url => new URL(url, 'http://site/').href);
globalThis.ProgressEvent ??= class extends Event {};
/** What was asked for, and what is answered: the rest waits. */
const asked = [],
  waiting = [];
let answers = () => true,
  gone = () => false,
  rest = Promise.resolve();
const answer = async pathname =>
  gone(pathname)
    ? new Response(null, {status: 404})
    : new Response(await readFile(new URL('../dist' + pathname, import.meta.url)));
globalThis.fetch = (url, {signal} = {}) => {
  const {pathname} = new URL(url);
  asked.push(pathname);
  return new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    if (answers(pathname)) resolve(answer(pathname));
    else waiting.push({pathname, go: () => resolve(answer(pathname))});
  });
};
const release = may => {
  answers = may;
  for (const one of waiting.splice(0))
    if (may(one.pathname)) one.go();
    else waiting.push(one);
};
const fileOf = type => '/' + MODEL_FILES[partModelUrl(PARTS[type].model || type).replace(/^\.\//, '')],
  crafts = Object.entries(examples).map(([id, [title]]) => ({
    id,
    name: title.split(' / ')[0],
    parts: preset(id),
    hall: new Hall()
  })),
  again = parts => JSON.parse(JSON.stringify(parts)),
  stock = Object.keys(PARTS).filter(type => !PARTS[type].shape);
assumeQuality(renderQuality(false, 1, 'main', 'medium'));

test('a packed model is unpacked, one that came unpacked stays as it is', async () => {
  const bytes = new TextEncoder().encode('glTF and so on'),
    text = async packed =>
      new TextDecoder().decode(await unpacked(new Uint8Array(packed).buffer.slice(0, packed.length)));
  assert.equal(await text(gzipSync(bytes)), 'glTF and so on');
  assert.equal(await text(bytes), 'glTF and so on');
  assert.equal((await unpacked(new ArrayBuffer(0))).byteLength, 0);
});
test('where the packed file is not there any more, the model itself is taken', async () => {
  gone = pathname => pathname.startsWith('/packed/');
  const {scene} = await loadModel('./assets/parts/gear-strut.glb');
  gone = () => false;
  assert.ok(scene.children.length);
  assert.match(asked.at(-2), /^\/packed\/gear-strut-/);
  assert.equal(asked.at(-1), '/assets/parts/gear-strut.glb');
});
test('before the start a model that is missing is a mistake', () => {
  assert.equal(lateModel('tank'), null);
  assert.throws(() => carriedModel({type: 'rcs'}), /部品モデルが見つかりません/);
});
test('the start asks for the models of its craft and for what all need, and for no others', async () => {
  asked.length = 0;
  const steps = [],
    craft = preset('first-rocket'),
    types = [...new Set(craft.filter(p => !p.shape).map(p => p.type))];
  await loadStart(craft, (done, total) => steps.push([done, total]));
  const total = types.length + 8;
  assert.deepEqual(
    steps,
    Array.from({length: total}, (_, i) => [i + 1, total])
  );
  assert.ok(modelsHere(craft));
  assert.ok(types.every(type => asked.includes(fileOf(type)) && assetBounds.has(type)));
  // (And the space centre's, which is on its way.)
  assert.equal(new Set(asked).size, total + 1);
  assert.ok(asked.every(pathname => pathname.startsWith('/packed/')));
  assert.equal(modelsHere(null), false);
});
test('one that cannot be had is asked for again when it is needed again, but not at every frame', async () => {
  const needs = [part('rcs')];
  gone = () => true;
  asked.length = 0;
  await assert.rejects(wantModels(needs));
  await assert.rejects(wantModels(needs));
  assert.equal(asked.length, 2, 'the packed file and the plain one');
  gone = () => false;
  await new Promise(resolve => setTimeout(resolve, 4200));
  await wantModels(needs);
  assert.ok(modelsHere(needs));
});
test('a craft is shown before its models are here, and is brought up to date as they come', async () => {
  const come = [];
  whenLateComes(type => come.push(type));
  answers = () => false;
  // (Meanwhile all are on their way by themselves, a few at a time.)
  rest = loadRest(preset('sport-jet'));
  assert.equal(waiting.length, 6);
  const show = when => {
    for (const {id, name, parts, hall} of crafts) hall.show(again(parts), name, `${id}, ${when}`);
  };
  show('none here');
  // Taken into the hand, singly and as a whole.
  const dresser = craftDresser(
    stock.map(type => part(type)),
    craftDress([part('tank')], true, ''),
    'medium'
  );
  for (const type of stock) ghostOf(partModels([part(type)], undefined, dresser));
  for (const {parts} of crafts) ghostOf(partModels(again(parts), undefined, null));
  const missing = stock.filter(type => !modelHere(type));
  assert.ok(missing.length > 100, String(missing.length));
  // In four lots, as they may come.
  for (let lot = 0; lot < 4; lot++) {
    const now = missing.filter((_, i) => i % 4 <= lot),
      files = new Set(now.map(fileOf));
    release(pathname => files.has(pathname));
    await wantModels(now.map(type => ({type})));
    show(`lot ${lot}`);
  }
  assert.deepEqual([...come].sort(), [...missing].sort());
  for (const {hall} of crafts)
    hall.root.traverse(o => assert.equal(o.userData.late, undefined, String(o.userData.late)));
  show('all here');
  // (What stands behind the panes was asked for as well.)
  release(() => true);
});
test('the others come without being asked for, and who waits for some is told how many are here', async () => {
  await rest;
  assert.ok(modelsHere(null));
  assert.ok(stock.every(type => assets.has(type) && assetBounds.has(type)));
  // (Nothing is waited for where nothing is missing.)
  const told = [];
  await wantModels([part('tank')], (...step) => told.push(step));
  assert.deepEqual(told, []);
});
