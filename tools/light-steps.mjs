// Lights an engine and puts it out, at places of every kind, and looks picture by picture whether the light on the craft or
// on the ground beside it makes a leap: more than so many per cent from one picture to the next, but for what the flame
// itself gives. Also how long the flame takes to go out. Ends with 1 where something leaps.
// Usage: node tools/light-steps.mjs [--dist dir] [--tiers high,medium,low] [--places moon-day,…] [--table] [--out dir for a picture of each place]
//   NODE_PATH must reach a `playwright` package (see shots-common.mjs).
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {allModels, launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({
    options: {
      dist: {type: 'string', default: path.join(root, 'dist')},
      tiers: {type: 'string', default: 'high,medium,low'},
      places: {type: 'string', default: ''},
      table: {type: 'boolean', default: false},
      out: {type: 'string', default: ''}
    }
  }),
  /** Body, height over its ground (m), height of the sun (degrees), and whether the camera looks into the sun. */
  PLACES = {
    'moon-day': ['moon', 9, 30, false],
    'moon-day-against': ['moon', 9, 20, true],
    'moon-night': ['moon', 9, -30, false],
    'moon-orbit-day': ['moon', 60000, 40, false],
    'moon-orbit-against': ['moon', 60000, 10, true],
    'moon-orbit-night': ['moon', 60000, -50, false],
    'ice-day-against': ['icemoon', 9, 20, true],
    'azuki-day-against': ['azuki', 9, 20, true],
    'azuki-night': ['azuki', 9, -30, false],
    'goma-against': ['goma', 9, 20, true],
    'oboro-day': ['oboro', 9, 30, false],
    'oboro-orbit-against': ['oboro', 110000, 10, true],
    'home-orbit-day': ['planet', 120000, 40, false],
    'home-orbit-against': ['planet', 120000, 10, true],
    'home-orbit-night': ['planet', 120000, -50, false],
    'home-ground-day': ['planet', 9, 30, false],
    'home-ground-night': ['planet', 9, -30, false]
  },
  /** The greatest leap from one picture to the next, against the light there is. */
  LEAP = 0.06,
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser();
let failed = 0;
async function begin() {
  const load = name => import(new URL(name + '.js', location.href).href),
    T = await import('three'),
    {hooks} = await load('app-hooks'),
    {state} = await load('app-state'),
    {preset} = await load('catalog'),
    {sceneCore} = await load('scene'),
    {satelliteById, PRIMARY} = await load('bodies'),
    {bodyOrbitState, bodyState, sunward} = await load('celestial'),
    {surfaceVelocity, surfaceAngularVelocity} = await load('surface-frame'),
    {groundUnder} = await load('terrain'),
    {centerOfMass} = await load('center-of-mass'),
    {exhaust} = await load('flight-visuals'),
    pause = ms => new Promise(done => setTimeout(done, ms));
  sceneCore().pipeline.adaptive = false;
  hooks.enterWorkshop('vab');
  await pause(1500);
  state.parts = preset('moon-lander');
  hooks.rebuild();
  const start = document.getElementById('environment');
  start.value = 'moon-orbit';
  start.dispatchEvent(new Event('change', {bubbles: true}));
  document.getElementById('launch').click();
  while (!state.flight || document.body.dataset.transit) await pause(200);
  await pause(5000);
  state.flight.stageNext();
  let held = [],
    clock = performance.now();
  window.requestAnimationFrame = f => held.push(f);
  performance.now = () => clock;
  const small = document.createElement('canvas'),
    pen = small.getContext('2d', {willReadFrequently: true});
  small.width = small.height = 32;
  const tick = () => {
    clock += 1000 / 60;
    const all = held;
    held = [];
    for (const f of all) f(clock);
  };
  /** Pictures of a craft that is held in its place: engine out, lit, out again. */
  window.series = async ([id, high, height, into]) => {
    const body = id === 'planet' ? PRIMARY : satelliteById(id),
      {camera, controls, pipeline, scene, renderer} = sceneCore(),
      f = state.flight,
      began = f.universalTime,
      put = () => {
        const time = f.universalTime,
          {position} = bodyState(body, time),
          sun = sunward(position, time).clone().normalize(),
          across = new T.Vector3(0.3, -0.2, 0.93).cross(sun).normalize(),
          e = (height * Math.PI) / 180,
          spin = surfaceAngularVelocity(body),
          // Near the ground it stands over one place of it, and turns with it.
          up = sun
            .clone()
            .multiplyScalar(Math.sin(e))
            .addScaledVector(across, Math.cos(e))
            .normalize()
            .applyAxisAngle(spin.clone().normalize(), high > 1000 ? 0 : spin.length() * (time - began)),
          ground = groundUnder(position.clone().addScaledVector(up, body.radius * 1.01), time, body);
        f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), up);
        f.pos.copy(position).addScaledVector(up, body.radius + (ground?.height ?? 0) + high);
        f.vel.copy(surfaceVelocity(f.pos, time, body));
        f.omega.copy(surfaceAngularVelocity(body));
        f.landed = f.crashed = false;
        f.orbit = high > 1000 ? bodyOrbitState(centerOfMass(f), f.vel, time) : null;
        f.holdQ = null;
        return {up, sun};
      },
      /** Looks at the craft where it was drawn. */
      look = ({up, sun}) => {
        const flat = sun.clone().addScaledVector(up, -sun.dot(up)).normalize(),
          side = up.clone().cross(flat),
          // Into the sun, or across its light.
          way = into ? flat : flat.multiplyScalar(-0.5).addScaledVector(side, 0.87);
        controls.minDistance = 0.1;
        controls.enableDamping = false;
        controls.target.copy(f.pos).addScaledVector(up, 1.5);
        camera.up.copy(up);
        camera.position.copy(controls.target).addScaledVector(way, -11).addScaledVector(up, 2.5);
        camera.lookAt(controls.target);
        camera.updateMatrixWorld();
      },
      canvas = renderer.domElement,
      // The upper part of the craft; the flame is well below, and hidden for the picture.
      read = (x, y, w, h) => {
        pen.drawImage(
          canvas,
          x * canvas.width,
          y * canvas.height,
          w * canvas.width,
          h * canvas.height,
          0,
          0,
          32,
          32
        );
        const {data} = pen.getImageData(0, 0, 32, 32);
        let sum = 0;
        for (let i = 0; i < data.length; i += 4)
          for (const [k, share] of [0.21, 0.72, 0.07].entries())
            sum += share * ((data[i + k] / 255 + 0.055) / 1.055) ** 2.4;
        return sum / 1024;
      },
      rows = [];
    window.seen = {};
    f.throttle = 0;
    f.started = true;
    for (let i = 0; i < 560; i++) {
      look(put());
      tick();
      if (i % 10 === 0) await pause(4);
    }
    for (let i = 0; i < 210; i++) {
      f.throttle = i >= 15 && i < 105 ? 1 : 0;
      const there = put();
      look(there);
      tick();
      look(there);
      const flames = exhaust.filter(e => e.mesh.visible),
        power = Math.max(
          0,
          ...flames.map(
            ({
              mesh: {
                material: {uniforms: u}
              }
            }) => u.uPower.value * (u.uShare?.value ?? 1)
          )
        );
      for (const e of flames) e.mesh.visible = false;
      pipeline.render(scene, camera, clock);
      for (const e of flames) e.mesh.visible = true;
      const lamp = scene.children.find(o => o.isPointLight);
      rows.push([read(0.46, 0.3, 0.07, 0.16), read(0.05, 0.75, 0.2, 0.2), power, lamp?.intensity ?? 0]);
      if (i % 10 === 0) await pause(3);
      if ([5, 14, 15, 104, 105].includes(i)) window.seen[i] = canvas.toDataURL('image/jpeg', 0.95);
    }
    return rows;
  };
}
for (const tier of options.tiers.split(',')) {
  const page = await (await browser.newContext({viewport: {width: 800, height: 600}})).newPage();
  page.setDefaultTimeout(120000);
  page.on('pageerror', e => console.log('page error', String(e).slice(0, 200)));
  await page.goto(`http://127.0.0.1:${site.address().port}/?quality=${tier}`);
  await page.waitForFunction(() => document.getElementById('boot')?.hidden !== false);
  await allModels(page);
  await page.waitForTimeout(1500);
  await page.evaluate(begin);
  for (const [name, place] of Object.entries(PLACES)) {
    if (options.places && !options.places.split(',').some(p => name.startsWith(p))) continue;
    const rows = await page.evaluate(p => window.series(p), place),
      worst = {hull: [0, 0], ground: [0, 0]};
    // (Not while it burns steadily: a flame flickers, and by night so does all it lights.)
    for (let i = 1; i < rows.length; i = i === 45 ? 106 : i + 1)
      for (const [k, what] of ['hull', 'ground'].entries()) {
        const a = rows[i - 1][k],
          b = rows[i][k],
          leap = Math.abs(b - a) / Math.max(a, b, 0.02);
        if (leap > worst[what][0]) worst[what] = [leap, i];
      }
    if (options.out)
      for (const [i, picture] of Object.entries(await page.evaluate(() => window.seen)))
        await writeFile(
          path.join(options.out, `${tier}-${name}-${i}.jpg`),
          Buffer.from(picture.split(',')[1], 'base64')
        );
    const out = rows.findIndex((r, i) => i > 105 && !(r[2] > 0)),
      mean = (from, to, k) => rows.slice(from, to).reduce((s, r) => s + r[k], 0) / (to - from),
      bad = worst.hull[0] > LEAP || worst.ground[0] > LEAP;
    if (bad) failed++;
    console.log(
      `${bad ? 'FAIL' : 'ok  '} ${tier} ${name}: hull before ${mean(0, 14, 0).toFixed(3)} burning ${mean(60, 104, 0).toFixed(3)} after ${mean(190, 210, 0).toFixed(3)}, greatest leap ${(100 * worst.hull[0]).toFixed(1)} % at ${worst.hull[1]}; ground ${(100 * worst.ground[0]).toFixed(1)} % at ${worst.ground[1]}; flame gone after ${out < 0 ? '-' : ((out - 105) / 60).toFixed(2)} s`
    );
    if (options.table)
      console.log(
        rows
          .map((r, i) =>
            i % 5 === 0 || (i > 13 && i < 24) || (i > 103 && i < 130)
              ? `${i}:${r[0].toFixed(3)}/${r[1].toFixed(3)}/${r[2].toFixed(2)}/${r[3].toFixed(0)}`
              : ''
          )
          .filter(Boolean)
          .join(' ')
      );
  }
  await page.close();
}
await browser.close();
site.close();
console.log(failed ? `${failed} places where the light leaps` : 'No light leaps');
process.exit(failed ? 1 : 0);
