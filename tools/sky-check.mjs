// Looks whether there is a sky, flight after flight in one page, by the game's own path: a practice start, the landing pilot
// to a place where it is day, its own time warp, down to the ground; then the next flight, elsewhere, and back again. Each
// time the light of the sky a little over the horizon is read, and the domes that are drawn are counted. Ends with 1 where
// there is no sky or two, where one that should be bright is black, or where the ground was not reached.
// Usage: node tools/sky-check.mjs [--dist dir] [--shots dir] [--quality high] [--quick]
//   --quick: no landings, only the starts (half a minute; the whole takes about ten).
//   NODE_PATH must reach a `playwright` package (see shots-common.mjs).
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({
    options: {
      dist: {type: 'string', default: path.join(root, 'dist')},
      shots: {type: 'string'},
      quality: {type: 'string', default: ''},
      quick: {type: 'boolean', default: false}
    }
  }),
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser();
if (options.shots) mkdirSync(options.shots, {recursive: true});
/** In the page: a sample craft at a start, by the buttons a player presses. The flight before is ended first. */
async function begin({craft, start}) {
  const load = name => import(new URL(name + '.js', location.href).href),
    {hooks} = await load('app-hooks'),
    {state} = await load('app-state'),
    {preset} = await load('catalog'),
    {leaveFlight} = await load('launch-ui'),
    settled = async () => {
      // (A change of screen runs behind a veil, and takes no clicks meanwhile.)
      do await new Promise(done => setTimeout(done, 400));
      while (document.body.dataset.transit);
    };
  if (state.flight) leaveFlight();
  await settled();
  hooks.enterWorkshop('vab');
  await settled();
  state.parts = preset(craft);
  hooks.rebuild();
  const place = document.getElementById('environment');
  place.value = start;
  place.dispatchEvent(new Event('change', {bubbles: true}));
  document.getElementById('launch').click();
  await settled();
}
/** In the page: where the craft is, and the light of the sky eight degrees over the horizon, all round (linear). */
async function look() {
  const load = name => import(new URL(name + '.js', location.href).href),
    T = await import('three'),
    {sceneCore} = await load('scene'),
    {state} = await load('app-state'),
    {groundHeight} = await load('terrain'),
    {bodyState, referenceBody} = await load('celestial'),
    {SUNLIGHT} = await load('sunlight'),
    {scene, camera, renderer} = sceneCore(),
    flight = state.flight;
  if (!flight || document.body.dataset.transit) return null;
  const time = flight.universalTime,
    body = referenceBody(flight.pos, time),
    middle = bodyState(body, time).position,
    up = flight.pos.clone().sub(middle).normalize(),
    size = 24,
    target = new T.WebGLRenderTarget(size, size, {type: T.FloatType}),
    pixels = new Float32Array(size * size * 4),
    eye = camera.clone(),
    was = {target: renderer.getRenderTarget(), tone: renderer.toneMapping},
    lights = [];
  eye.clearViewOffset?.();
  eye.aspect = 1;
  eye.fov = 4;
  eye.up.copy(up);
  renderer.toneMapping = T.NoToneMapping;
  const side = new T.Vector3(0.31, 1, 0.17).cross(up).normalize();
  for (let k = 0; k < 6; k++) {
    const way = side
      .clone()
      .applyAxisAngle(up, (k * Math.PI) / 3)
      .multiplyScalar(Math.cos(0.14))
      .addScaledVector(up, Math.sin(0.14));
    eye.lookAt(eye.position.clone().add(way));
    eye.updateProjectionMatrix();
    eye.updateMatrixWorld();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, eye);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4)
      sum += 0.21 * pixels[i] + 0.72 * pixels[i + 1] + 0.07 * pixels[i + 2];
    lights.push(sum / (size * size));
  }
  renderer.setRenderTarget(was.target);
  renderer.toneMapping = was.tone;
  target.dispose();
  // The domes of sky that are drawn: this planet's cloud or the other, and never none (a black or a flat sky).
  let domes = 0;
  scene.traverseVisible(o => {
    const uniforms = o.material?.uniforms;
    if (uniforms?.cloudHigh || uniforms?.redAir) domes++;
  });
  // (The middle one: a craft or a cloud may stand in one of them.)
  lights.sort((a, b) => a - b);
  return {
    body: body.id,
    time: Math.round(time),
    height: Math.round(flight.pos.distanceTo(middle) - body.radius - groundHeight(flight.pos, time, body)),
    sun: Math.round((Math.asin(up.dot(SUNLIGHT)) * 180) / Math.PI),
    light: lights[2],
    domes,
    landed: flight.landed,
    crashed: flight.crashed
  };
}
/** In the page: the landing pilot to a place `aside` degrees from where the sun stands highest, with its own warp. */
async function descend({latitude, aside}) {
  const load = name => import(new URL(name + '.js', location.href).href),
    {state} = await load('app-state'),
    {landingSettings, setLanding} = await load('lander-settings'),
    {bodyState, referenceBody, sunward} = await load('celestial'),
    {inertialToFixed} = await load('surface-frame'),
    flight = state.flight,
    time = flight.universalTime,
    body = referenceBody(flight.pos, time),
    {position} = bodyState(body, time),
    noon = inertialToFixed(
      position.clone().addScaledVector(sunward(position, time), body.radius),
      time,
      body
    ),
    longitude = ((((Math.atan2(noon.z, noon.y) * 180) / Math.PI + aside + 540) % 360) + 360) % 360,
    pause = ms => new Promise(done => setTimeout(done, ms)),
    shown = [...document.querySelectorAll('button')];
  setLanding(flight, {
    ...landingSettings(flight),
    target: {body: body.id, latitude, longitude: longitude - 180}
  });
  shown.find(b => b.id === 'openLanding')?.click();
  // The way down is worked out first: until then the button is shut.
  const button = () =>
    [...document.querySelectorAll('button')].find(
      b => b.offsetParent && b.textContent.trim() === '目標地点に着陸'
    );
  for (let k = 0; k < 120 && (!button() || button().disabled); k++) await pause(500);
  const go = button();
  if (!go || go.disabled)
    return `the landing pilot does not start: ${go ? document.querySelector('.landingWindow')?.innerText : 'no button'}`;
  go.click();
  await pause(1500);
  for (const box of document.querySelectorAll('input[type=checkbox]'))
    if (box.offsetParent && !box.checked && /自動で時間加速/.test(box.closest('label')?.textContent ?? ''))
      box.click();
  return '';
}
const page = await (
    await browser.newContext({viewport: {width: 1600, height: 900}, locale: 'ja-JP'})
  ).newPage(),
  faults = [],
  query = options.quality ? `?quality=${options.quality}` : '';
page.setDefaultTimeout(120000);
page.on('pageerror', e => faults.push(String(e)));
await page.goto(`http://127.0.0.1:${site.address().port}/${query}`);
await page.waitForFunction(() => document.getElementById('boot')?.hidden !== false);
await page.waitForTimeout(2000);
/** Below this height the sky of a body is bright by day (m), and how bright at least. */
const BRIGHT = {oboro: [36000, 0.05], azuki: [12000, 0.01], planet: [12000, 0.05]};
let pictures = 0;
async function see(flight) {
  const now = await page.evaluate(look);
  if (!now) return null;
  const [under, least] = BRIGHT[now.body] ?? [0, 0],
    dark = now.sun > 12 && now.height < under && !(now.light > least);
  if (dark) faults.push(`${flight}: black sky by day, ${now.body} at ${now.height} m, light ${now.light}`);
  if (now.domes !== 1) faults.push(`${flight}: ${now.domes} skies drawn, ${now.body}`);
  return {...now, dark: dark || now.domes !== 1};
}
async function show(flight, now) {
  console.log(
    `${now.dark ? 'FAIL' : 'ok  '} ${flight}: ${now.body} ${now.height} m, sun ${now.sun} deg, sky ${now.light.toExponential(1)}`
  );
  if (options.shots)
    await page.screenshot({
      path: path.join(options.shots, `${String(++pictures).padStart(2, '0')}-${flight}-${now.height}.jpg`),
      type: 'jpeg',
      quality: 85
    });
}
/** One flight: its start, and with `land` the way down by the landing pilot. */
async function fly(flight, craft, start, land) {
  await page.evaluate(begin, {craft, start});
  await page.waitForTimeout(8000);
  let now = await see(flight);
  if (!now) return void faults.push(`${flight}: no flight`);
  await show(flight, now);
  if (!land || options.quick) return;
  const pilot = await page.evaluate(descend, land),
    marks = [90000, 55000, 40000, 33000, 25000, 12000, 4000, 800],
    began = Date.now();
  if (pilot) return void faults.push(`${flight}: ${pilot}`);
  while (Date.now() - began < 720000) {
    await page.waitForTimeout(1500);
    now = await see(flight);
    if (!now) continue;
    if (now.height < marks[0]) {
      while (now.height < marks[0]) marks.shift();
      await show(flight, now);
    }
    if (now.landed || now.crashed) return void (await show(flight, now));
  }
  faults.push(`${flight}: not down after twelve minutes`);
}
const day = {latitude: 13, aside: -25};
// The second flight to a body is the one that lost its sky; and what it had hidden stayed hidden for the others.
await fly('1-oboro', 'oboro-probe', 'oboro-orbit');
await fly('2-oboro', 'oboro-probe', 'oboro-orbit', day);
await fly('3-home', 'first-rocket', 'land');
await fly('4-azuki', 'moonlander', 'azuki-orbit', {latitude: 5, aside: -25});
await fly('5-oboro', 'oboro-probe', 'oboro-orbit');
await browser.close();
site.close();
const all = [...new Set(faults)];
console.log(all.length ? `${all.length} faults\n` + all.slice(0, 12).join('\n') : 'A sky every time');
process.exit(all.length ? 1 : 0);
