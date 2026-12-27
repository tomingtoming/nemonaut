// Goes from noon to midnight over every body and looks whether the ground grows darker than its own night on the way: a
// belt between day and night that is blacker than the night side reads as a rift round the world. Three places of a body are
// carried through its day by the clock, seen straight down from three heights as the screen shows them, so that nothing
// but the light changes; the mean of the three counts, for a slope of its own may well lie in shade. Ends with 1 where some light on the way is weaker than that of the night after it.
// Usage: node tools/terminator-check.mjs [--dist dir] [--tiers high,medium,low] [--bodies moon,azuki…] [--heights far,80,5] [--table]
//   NODE_PATH must reach a `playwright` package (see shots-common.mjs).
import path from 'node:path';
import {parseArgs} from 'node:util';
import {launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({
    options: {
      dist: {type: 'string', default: path.join(root, 'dist')},
      tiers: {type: 'string', default: 'high,medium,low'},
      bodies: {type: 'string', default: 'icemoon,moon,kinako,goma,azuki,oboro,planet'},
      heights: {type: 'string', default: 'far,80,5'},
      table: {type: 'boolean', default: false}
    }
  }),
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser(),
  /** Heights of the sun (degrees) that are looked at. */
  SUN = [60, 20, 10, 6, 4, 2, 1, 0, -1, -2, -3, -4, -6, -8, -12, -20, -35, -60],
  /** From here on it is night, whatever the air does. */
  NIGHT = -20,
  /** How much weaker than the night the light may be on the way (shadows of craters, clouds that pass). */
  ROOM = 0.93;
let failed = 0;
/** In the page: a flight, the loop held still, and the way to look at a place. */
async function begin() {
  const load = name => import(new URL(name + '.js', location.href).href),
    T = await import('three'),
    {hooks} = await load('app-hooks'),
    {state} = await load('app-state'),
    {preset} = await load('catalog'),
    {sceneCore} = await load('scene'),
    {satelliteById, PRIMARY} = await load('bodies'),
    {bodyOrbitState, bodyState, sunward} = await load('celestial'),
    {surfaceOrientation, surfaceVelocity} = await load('surface-frame'),
    {centerOfMass} = await load('center-of-mass'),
    {updateWorldGeometry, viewMoonGround} = await load('flight-world'),
    pause = ms => new Promise(done => setTimeout(done, ms));
  sceneCore().pipeline.adaptive = false;
  hooks.enterWorkshop('vab');
  await pause(1500);
  state.parts = preset('orbiter');
  hooks.rebuild();
  const start = document.getElementById('environment');
  start.value = 'moon-orbit';
  start.dispatchEvent(new Event('change', {bubbles: true}));
  document.getElementById('launch').click();
  while (!state.flight || document.body.dataset.transit) await pause(200);
  await pause(6000);
  let held = [],
    clock = performance.now();
  window.requestAnimationFrame = f => held.push(f);
  performance.now = () => clock;
  const tick = () => {
      clock += 1000 / 60;
      const all = held;
      held = [];
      for (const f of all) f(clock);
    },
    small = document.createElement('canvas'),
    pen = small.getContext('2d', {willReadFrequently: true});
  small.width = small.height = 24;
  const bodyOf = id => (id === 'planet' ? PRIMARY : satelliteById(id)),
    /** Places away from the poles and from the pad, on the body's own axes. */
    places = [
      [0.12, -0.55, 0.8],
      [-0.18, 0.7, 0.66],
      [0.1, -0.8, -0.6]
    ].map(at => new T.Vector3(...at).normalize()),
    height = (body, place, time) => {
      const {position} = bodyState(body, time);
      return (
        (Math.asin(
          place.clone().applyQuaternion(surfaceOrientation(time, body)).dot(sunward(position, time))
        ) *
          180) /
        Math.PI
      );
    };
  /** For each height of the sun a time at which it sinks through it, within one day of the body. */
  window.timesOf = (id, k, wanted) => {
    const body = bodyOf(id),
      place = places[k],
      from = 1e6;
    let step = 200,
      lastTurn = from;
    // How long its day is: from one sunset to the next.
    const sets = [];
    for (let t = from; sets.length < 2 && t < from + 3e8; t += step) {
      if (height(body, place, t) > 0 && height(body, place, t + step) <= 0) sets.push(t);
      if (sets.length === 1 && t - lastTurn > 1e5) step = 1000;
      lastTurn = t;
    }
    const day = sets.length > 1 ? sets[1] - sets[0] : 2e5,
      found = wanted.map(() => null),
      fine = day / 4000;
    for (let t = sets[0] - day / 2; t < sets[0] + day / 2; t += fine) {
      const a = height(body, place, t),
        b = height(body, place, t + fine);
      for (const [i, h] of wanted.entries())
        if (found[i] === null && a > h && b <= h) found[i] = t + (fine * (a - h)) / (a - b);
    }
    return found;
  };
  /** The light of the ground under a height over the place at a time, 0 to 1 as the screen shows it (linear). */
  window.lightAt = async (id, k, high, time, ticks = 4) => {
    const body = bodyOf(id),
      place = places[k],
      f = state.flight,
      {camera, controls, testWorld, pipeline, scene, renderer} = sceneCore(),
      up = place.clone().applyQuaternion(surfaceOrientation(time, body)),
      {position} = bodyState(body, time);
    f.universalTime = state.universalTime = time;
    f.pos.copy(position).addScaledVector(up, body.radius + high);
    f.vel.copy(surfaceVelocity(f.pos, time, body));
    f.omega.set(0, 0, 0);
    f.landed = f.crashed = false;
    f.orbit = bodyOrbitState(centerOfMass(f), f.vel, time);
    f.holdQ = null;
    f.failureEvents = [];
    controls.minDistance = 0.1;
    controls.maxDistance = 1e12;
    controls.enableDamping = false;
    const look = () => {
      const at = f.pos,
        side = new T.Vector3(0.3, 0.5, 0.2).cross(up).normalize(),
        above = bodyState(body, f.universalTime).position;
      controls.target.copy(at);
      camera.up.copy(side);
      camera.position.copy(at).addScaledVector(at.clone().sub(above).normalize(), 30);
      // (No wider than some degrees of the ball: the belt must fill the picture.)
      camera.fov = Math.min(24, (2 * 180 * Math.atan((0.07 * body.radius) / high)) / Math.PI);
      camera.updateProjectionMatrix();
      camera.lookAt(above);
      camera.updateMatrixWorld();
    };
    for (let i = 0; i < ticks; i++) {
      look();
      tick();
      if (i < 4 || i % 20 === 0) await pause(8);
    }
    look();
    // (The ground is laid out for where the eye looks, and the game may have swung it round just now.)
    updateWorldGeometry();
    viewMoonGround(camera);
    // Without the craft, which stands in the middle of the picture.
    const hidden = scene.children.filter(o => o.visible && o !== testWorld && !o.isLight && !o.isCamera);
    for (const o of hidden) o.visible = false;
    pipeline.render(scene, camera, clock);
    for (const o of hidden) o.visible = true;
    const canvas = renderer.domElement,
      side = Math.min(canvas.width, canvas.height) * 0.6;
    pen.drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) / 2, side, side, 0, 0, 24, 24);
    const {data} = pen.getImageData(0, 0, 24, 24),
      linear = v => ((v / 255 + 0.055) / 1.055) ** 2.4,
      lights = [];
    for (let i = 0; i < data.length; i += 4)
      lights.push(0.21 * linear(data[i]) + 0.72 * linear(data[i + 1]) + 0.07 * linear(data[i + 2]));
    lights.sort((a, b) => a - b);
    // The middle of the picture's lights: a crater's shadow is no belt.
    let sum = 0;
    const from = Math.floor(lights.length / 4),
      to = Math.ceil((3 * lights.length) / 4);
    for (let i = from; i < to; i++) sum += lights[i];
    return sum / (to - from);
  };
  window.radiusOf = id => bodyOf(id).radius;
}
for (const tier of options.tiers.split(',')) {
  const page = await (await browser.newContext({viewport: {width: 640, height: 480}})).newPage();
  page.setDefaultTimeout(120000);
  await page.goto(`http://127.0.0.1:${site.address().port}/?quality=${tier}`);
  await page.waitForFunction(() => document.getElementById('boot')?.hidden !== false);
  await page.waitForTimeout(1500);
  await page.evaluate(begin);
  for (const id of options.bodies.split(',')) {
    const radius = await page.evaluate(id => window.radiusOf(id), id),
      times = [];
    for (let k = 0; k < 3; k++)
      times.push(await page.evaluate(([id, k, sun]) => window.timesOf(id, k, sun), [id, k, SUN]));
    for (const from of options.heights.split(',')) {
      const high = from === 'far' ? 3 * radius : Number(from) * 1000,
        sums = SUN.map(() => ({sum: 0, n: 0}));
      for (const [k, sinks] of times.entries()) {
        // (Once unseen: what a new place loads is not to count, nor the seconds in which the exposure settles.)
        await page.evaluate(
          ([id, k, high, t]) => window.lightAt(id, k, high, t, 400),
          [id, k, high, sinks.find(t => t !== null)]
        );
        for (const [i, t] of sinks.entries()) {
          if (t === null) continue;
          sums[i].sum += await page.evaluate(
            ([id, k, high, t]) => window.lightAt(id, k, high, t),
            [id, k, high, t]
          );
          sums[i].n++;
        }
      }
      const lights = sums.map(({sum, n}) => (n === 3 ? sum / 3 : null));
      const dark = lights.filter((v, i) => v !== null && SUN[i] <= NIGHT),
        // (A moon's night changes with the light of its planet: the darkest of it counts.)
        night = Math.min(...dark);
      let worst = Infinity,
        where = 0;
      for (const [i, v] of lights.entries())
        if (v !== null && SUN[i] > NIGHT && v < worst) [worst, where] = [v, SUN[i]];
      const share = worst / Math.max(night, 1e-6),
        // Light that no screen shows is no belt either.
        bad = share < ROOM && night - worst > 2e-4;
      if (bad) failed++;
      console.log(
        `${bad ? 'FAIL' : 'ok  '} ${tier} ${id} from ${from}: night ${night.toExponential(1)}, darkest on the way ${share.toFixed(2)} of it (sun ${where} deg), day ${(lights[0] ?? 0).toFixed(2)}`
      );
      if (options.table)
        console.log(
          '     ' + lights.map((v, i) => `${SUN[i]}:${v === null ? '-' : (100 * v).toFixed(2)}`).join(' ')
        );
    }
  }
  await page.close();
}
await browser.close();
site.close();
console.log(failed ? `${failed} belts darker than the night` : 'No belt darker than the night');
process.exit(failed ? 1 : 0);
