// Looks for pixels that burn a hole into the picture: every sample craft in its hall, seen from many sides, and in each
// picture the scene as it is before bloom and tone mapping (on low, which has neither, drawn once more into floats). A value that is no number, infinite, less than none or above the limit is
// reported with its place and with what stands there (part, mesh, zone of a skin). Ends with 1 when there is one.
// Usage: node tools/burnt-pixels.mjs [--dist dir] [--tiers high,medium] [--craft key,key…] [--limit 40] [--step 30] [--shots dir]
//   NODE_PATH must reach a `playwright` package (see shots-common.mjs).
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {allModels, launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({
    options: {
      dist: {type: 'string', default: path.join(root, 'dist')},
      tiers: {type: 'string', default: 'high,medium'},
      craft: {type: 'string', default: ''},
      limit: {type: 'string', default: '40'},
      step: {type: 'string', default: '30'},
      shots: {type: 'string'}
    }
  }),
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser({uncapped: true});
if (options.shots) mkdirSync(options.shots, {recursive: true});
/** In the page: puts a sample craft in its hall. */
async function show(key) {
  const {preset} = await import(new URL('catalog.js', location.href).href),
    {examples} = await import(new URL('examples.js', location.href).href),
    {state} = await import(new URL('app-state.js', location.href).href),
    {hooks} = await import(new URL('app-hooks.js', location.href).href),
    {updateWorkshop} = await import(new URL('workshop-bay.js', location.href).href);
  if (!Object.hasOwn(examples, key)) return false;
  const parts = preset(key);
  hooks.enterWorkshop(parts.some(p => Math.abs(Math.abs(p.r[0]) - Math.PI / 2) < 1e-3) ? 'sph' : 'vab');
  state.flight = null;
  state.parts = parts;
  document.getElementById('craftName').value = examples[key][0].split(' / ')[0];
  hooks.rebuild();
  updateWorkshop();
  return true;
}
/** In the page: a view of the craft and what burns in it. */
async function look({azimuth, elevation, near, limit}) {
  const {sceneCore} = await import(new URL('scene.js', location.href).href),
    {state} = await import(new URL('app-state.js', location.href).href),
    T = await import('three'),
    {craftRoot, camera, controls, pipeline, renderer, scene} = sceneCore(),
    ball = new T.Box3().setFromObject(craftRoot).getBoundingSphere(new T.Sphere()),
    [a, e] = [azimuth, elevation].map(v => (v * Math.PI) / 180),
    away = near * ball.radius + 1.2;
  pipeline.adaptive = false;
  // From well below the floor is taken away and other lamps burn.
  (await import(new URL('workshop-bay.js', location.href).href)).showUnderside(elevation < -20);
  controls.enableDamping = false;
  controls.minDistance = 0.1;
  controls.maxDistance = 1e5;
  controls.target.copy(ball.center);
  camera.position.set(
    ball.center.x + away * Math.sin(a) * Math.cos(e),
    elevation < -20 ? ball.center.y + away * Math.sin(e) : Math.max(0.4, ball.center.y + away * Math.sin(e)),
    ball.center.z + away * Math.cos(a) * Math.cos(e)
  );
  controls.update();
  for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
  let target = pipeline.scene;
  if (!target) {
    // On low it is drawn straight to the canvas, whose bytes hide what is no number: once more into floats.
    const size = renderer.getDrawingBufferSize(new T.Vector2());
    target = new T.WebGLRenderTarget(size.x, size.y, {type: T.HalfFloatType, samples: 4});
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }
  const {width, height} = target,
    data = new Uint16Array(width * height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, width, height, data);
  renderer.setRenderTarget(null);
  if (target !== pipeline.scene) target.dispose();
  const most = T.DataUtils.toHalfFloat(limit),
    least = T.DataUtils.toHalfFloat(0.001),
    found = [];
  let count = 0;
  for (let i = 0; i < data.length; i += 4)
    for (let k = 0; k < 3; k++) {
      // (Above infinity in this order of bits: no number.)
      const v = data[i + k] & 0x7fff,
        negative = data[i + k] > 0x8000 && v > least;
      if (v <= most && !negative) continue;
      count++;
      if (found.length < 3) {
        const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)],
          ray = new T.Raycaster();
        camera.updateMatrixWorld();
        ray.setFromCamera(new T.Vector2(((x + 0.5) / width) * 2 - 1, ((y + 0.5) / height) * 2 - 1), camera);
        const hit = ray.intersectObject(craftRoot, true).find(h => h.object.visible),
          tone = hit?.object.geometry.attributes.tone;
        let o = hit?.object;
        while (o && o.parent !== craftRoot) o = o.parent;
        const part = state.parts.find(p => p.id === o?.userData.partId);
        found.push(
          `${v > 0x7c00 ? 'NaN' : v === 0x7c00 ? 'infinite' : (negative ? '-' : '') + T.DataUtils.fromHalfFloat(v).toFixed(negative ? 3 : 0)} at ${x},${height - 1 - y}: ` +
            (hit
              ? `${part?.type} ${part?.shape?.kind ?? ''} mesh "${hit.object.name}" ${hit.object.material.name}${tone ? ' zone ' + tone.getX(hit.face.a) : ''} at ${hit.point
                  .toArray()
                  .map(c => c.toFixed(2))
                  .join()}`
              : 'no part')
        );
      }
      break;
    }
  return {count, found};
}
const KEYS = options.craft
  ? options.craft.split(',')
  : Object.keys((await import(path.join(path.resolve(options.dist), 'examples.js'))).examples);
let burnt = 0,
  views = 0;
for (const tier of options.tiers.split(',')) {
  const page = await browser.newPage({viewport: {width: 1600, height: 900}, locale: 'ja-JP'});
  page.on('pageerror', e => console.error('page: ' + e));
  for (let i = 0; i < 4; i++) {
    await page.goto(`http://127.0.0.1:${site.address().port}/?quality=${tier}`);
    const up = await page
      .waitForFunction(() => document.getElementById('boot')?.hidden, null, {timeout: 120000})
      .then(
        () => true,
        () => false
      );
    if (up) break;
  }
  await allModels(page);
  for (const key of KEYS) {
    if (!(await page.evaluate(show, key))) continue;
    await page.waitForTimeout(tier === 'high' ? 6000 : 2500);
    for (const near of [2.6, 1.3])
      for (const elevation of [-50, -4, 14, 40])
        for (let azimuth = 5; azimuth < 360; azimuth += +options.step) {
          const {count, found} = await page.evaluate(look, {azimuth, elevation, near, limit: +options.limit});
          views++;
          if (!count) continue;
          burnt++;
          console.log(
            `${tier} ${key} ${azimuth}/${elevation} at ${near}: ${count} pixels; ${found.join(' | ')}`
          );
          if (options.shots)
            await page.screenshot({
              path: path.join(options.shots, `${tier}-${key}-${azimuth}_${elevation}_${near}.png`)
            });
        }
  }
  await page.close();
}
console.log(`${burnt} of ${views} views with burnt pixels`);
await browser.close();
process.exit(burnt ? 1 : 0);
