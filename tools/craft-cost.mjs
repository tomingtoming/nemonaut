// What craft cost to draw, in the built game (dist/) in headless Chromium on the GPU: triangles and draw calls of the
// craft alone (the frame with it less the frame without it: every pass, shadows and occlusion included), what of that
// the shadow passes take, the bytes of its buffers, and with --times how long building, departure and staging take on
// a processor slowed four times (a stand-in for a phone).
// Usage: node tools/craft-cost.mjs [--dist dir] [--tiers high,medium,low] [--craft key,key…] [--times] [--from craft.json] [--json file]
//   --from: craft by key ({key: parts}) that are not among the samples of that build.
//   NODE_PATH must reach a `playwright` package (see shots-common.mjs).
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {allModels, launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({
    options: {
      dist: {type: 'string', default: path.join(root, 'dist')},
      tiers: {type: 'string', default: 'high,medium,low'},
      craft: {type: 'string', default: ''},
      times: {type: 'boolean', default: false},
      from: {type: 'string'},
      json: {type: 'string'}
    }
  }),
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser({uncapped: true}),
  given = options.from ? JSON.parse(readFileSync(options.from, 'utf8')) : {},
  rows = [];
/** In the page: puts a sample craft in its hall and frames it whole, three quarters from the front. */
async function show({key, given}) {
  const {preset} = await import(new URL('catalog.js', location.href).href),
    {examples} = await import(new URL('examples.js', location.href).href),
    {state} = await import(new URL('app-state.js', location.href).href),
    {hooks} = await import(new URL('app-hooks.js', location.href).href),
    {updateWorkshop} = await import(new URL('workshop-bay.js', location.href).href),
    {sceneCore} = await import(new URL('scene.js', location.href).href),
    T = await import('three');
  void examples;
  const parts = given ?? preset(key),
    lying = parts.some(p => Math.abs(Math.abs(p.r[0]) - Math.PI / 2) < 1e-3);
  hooks.enterWorkshop(lying ? 'sph' : 'vab');
  state.flight = null;
  state.parts = parts;
  const from = performance.now();
  hooks.rebuild();
  const built = performance.now() - from;
  updateWorkshop();
  const {craftRoot, camera, controls} = sceneCore(),
    ball = new T.Box3().setFromObject(craftRoot).getBoundingSphere(new T.Sphere()),
    distance = (1.25 * ball.radius) / Math.sin(((camera.fov / 2) * Math.PI) / 180);
  controls.enableDamping = false;
  controls.minDistance = 0.1;
  controls.maxDistance = 1e5;
  controls.target.copy(ball.center);
  camera.position.copy(ball.center).add(new T.Vector3(0.55, 0.14, 0.82).setLength(distance));
  controls.update();
  return {parts: parts.length, built};
}
/** In the page: calls and triangles of a frame, the least of several. */
async function frame({craft, shadows}) {
  const {sceneCore} = await import(new URL('scene.js', location.href).href),
    {craftRoot, renderer, sun, scene} = sceneCore(),
    next = () => new Promise(resolve => requestAnimationFrame(resolve)),
    drawn = [craftRoot, ...scene.children.filter(o => o.userData.craftBatches)],
    before = drawn.map(o => o.visible),
    cast = sun.castShadow;
  // The renderer forgets what a pass drew when the next one begins, the shadows' before the picture's: add them up.
  const {info} = renderer,
    sum = (renderer.userSum ??= {calls: 0, triangles: 0});
  if (!sum.wired) {
    sum.wired = true;
    const reset = info.reset.bind(info);
    info.reset = () => {
      sum.calls += info.render.calls;
      sum.triangles += info.render.triangles;
      reset();
    };
  }
  for (const o of drawn) o.visible &&= craft;
  renderer.shadowMap.autoUpdate = shadows;
  let calls = Infinity,
    triangles = Infinity;
  for (let i = 0; i < 8; i++) {
    info.reset();
    sum.calls = sum.triangles = 0;
    await next();
    info.reset();
    if (i < 2) continue;
    calls = Math.min(calls, sum.calls);
    triangles = Math.min(triangles, sum.triangles);
  }
  for (const [i, o] of drawn.entries()) o.visible = before[i];
  renderer.shadowMap.autoUpdate = true;
  sun.castShadow = cast;
  return {calls, triangles};
}
/** In the page: bytes of the distinct buffers that are drawn for the craft. */
async function bytes() {
  const {sceneCore} = await import(new URL('scene.js', location.href).href),
    {craftRoot, scene, camera} = sceneCore(),
    seen = new Set();
  let sum = 0;
  for (const top of [craftRoot, ...scene.children.filter(o => o.userData.craftBatches)])
    top.traverse(o => {
      if (!o.isMesh || !o.layers.test(camera.layers)) return;
      for (const a of [o.geometry.index, ...Object.values(o.geometry.attributes)]) {
        const array = a?.array ?? a?.data?.array;
        if (!array || seen.has(array)) continue;
        seen.add(array);
        sum += array.byteLength;
      }
    });
  return sum;
}
const KEYS = options.craft
  ? options.craft.split(',')
  : [
      'sport-jet',
      'regional-twin',
      'heavy-lifter',
      'crew-launcher',
      'first-rocket',
      'moon-expedition',
      'moon-lander',
      'scout-rover'
    ];
for (const tier of options.tiers.split(',')) {
  const page = await browser.newPage({viewport: {width: 1600, height: 900}, locale: 'ja-JP'});
  page.on('pageerror', e => console.error('page: ' + e));
  for (let i = 0; i < 4; i++) {
    await page.goto(`http://127.0.0.1:${site.address().port}/?quality=${tier}`);
    const up = page.waitForFunction(() => document.getElementById('boot')?.hidden, null, {timeout: 120000});
    if (
      await up.then(
        () => true,
        () => false
      )
    )
      break;
  }
  await allModels(page);
  const slow = await page.context().newCDPSession(page);
  for (const key of KEYS) {
    const known = await page.evaluate(async k => {
      const {examples} = await import(new URL('examples.js', location.href).href);
      return Object.hasOwn(examples, k);
    }, key);
    if (!known && !given[key]) continue;
    const {parts, built} = await page.evaluate(show, {key, given: given[key]});
    // The detailed models come, the skins find their level.
    await page.waitForTimeout(tier === 'high' ? 6000 : 2500);
    const all = await page.evaluate(frame, {craft: true, shadows: true}),
      none = await page.evaluate(frame, {craft: false, shadows: true}),
      unlit = await page.evaluate(frame, {craft: true, shadows: false}),
      bare = await page.evaluate(frame, {craft: false, shadows: false}),
      row = {
        tier,
        craft: key,
        parts,
        triangles: all.triangles - none.triangles,
        calls: all.calls - none.calls,
        shadowTriangles: all.triangles - none.triangles - (unlit.triangles - bare.triangles),
        shadowCalls: all.calls - none.calls - (unlit.calls - bare.calls),
        megabytes: (await page.evaluate(bytes)) / 1e6,
        built
      };
    if (options.times) {
      await slow.send('Emulation.setCPUThrottlingRate', {rate: 4});
      Object.assign(row, await page.evaluate(times, key));
      await slow.send('Emulation.setCPUThrottlingRate', {rate: 1});
    }
    rows.push(row);
    console.log(
      `${tier.padEnd(7)}${key.padEnd(15)}${String(parts).padStart(4)} parts ${(row.triangles / 1e3).toFixed(0).padStart(5)}k tri ${String(row.calls).padStart(4)} calls  (shadows ${(row.shadowTriangles / 1e3).toFixed(0)}k / ${row.shadowCalls})  ${row.megabytes.toFixed(1)} MB  built ${built.toFixed(0)} ms` +
        (options.times
          ? `  | 4x slower: again ${row.again.toFixed(0)} ms, edit ${row.edit.toFixed(0)} ms, longest frame at departure ${row.departure.toFixed(0)} ms, staging ${row.staging.map(v => v.toFixed(0)).join('/')} ms`
          : '')
    );
  }
  await page.close();
}
/** In the page: building once more, the longest of the first frames in flight and after each stage. */
async function times(key) {
  const {state} = await import(new URL('app-state.js', location.href).href),
    {hooks} = await import(new URL('app-hooks.js', location.href).href),
    longest = async n => {
      let worst = 0,
        last = performance.now();
      for (let i = 0; i < n; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const now = performance.now();
        worst = Math.max(worst, now - last);
        last = now;
      }
      return worst;
    },
    timed = async work => {
      const from = performance.now();
      work();
      return performance.now() - from;
    };
  const again = await timed(() => hooks.rebuild()),
    // The first frames after an edit bring what was built to the GPU.
    edit = again + (await longest(3));
  await longest(20);
  const select = document.getElementById('environment');
  select.value = state.parts.some(p => Math.abs(Math.abs(p.r[0]) - Math.PI / 2) < 1e-3) ? 'runway' : 'land';
  select.dispatchEvent(new Event('change', {bubbles: true}));
  document.getElementById('launch').click();
  for (let i = 0; i < 1200 && !state.flight; i++) await new Promise(r => setTimeout(r, 100));
  if (!state.flight) return {again, edit, departure: NaN, staging: []};
  const departure = await longest(90),
    staging = [];
  if (!select.value.includes('runway'))
    for (let i = 0; i < 3; i++) {
      state.flight.throttle = 0.7;
      state.flight.stageNext();
      staging.push(await longest(30));
    }
  void key;
  return {again, edit, departure, staging};
}
if (options.json) writeFileSync(options.json, JSON.stringify(rows, null, 1));
await browser.close();
process.exit(0);
