// Does the ground's small relief agree with the sun? Draws what the bodies' shaders add to the slope of the ground (tiles,
// turned tiles, noise, craters, stones) on planes of known place, and holds it against the height it belongs to: the slope
// must be the height's own gradient, a bowl must rise outward and its wall toward the sun must be the dark one, whatever
// way the sun stands. Also how high a crater's rim stands against its depth. Ends with 1 where something is the wrong way.
// Usage: node tools/relief-probe.mjs [--dist dir]   (NODE_PATH must reach a `playwright` package, see shots-common.mjs)
import path from 'node:path';
import {parseArgs} from 'node:util';
import {launchBrowser, root, serve} from './shots-common.mjs';

const {values: options} = parseArgs({options: {dist: {type: 'string', default: path.join(root, 'dist')}}}),
  site = await serve(path.resolve(options.dist)),
  browser = await launchBrowser(),
  page = await (await browser.newContext({viewport: {width: 400, height: 300}})).newPage();
page.on('pageerror', e => console.log('page error', String(e).slice(0, 300)));
page.on('console', m => m.type() === 'error' && console.log(m.text().slice(0, 1500)));
await page.goto(`http://127.0.0.1:${site.address().port}/?quality=high`);
await page.waitForFunction(() => document.getElementById('boot')?.hidden !== false);
const rows = await page.evaluate(async () => {
  const load = name => import(new URL(name + '.js', location.href).href),
    T = await import('three'),
    glsl = await load('surface-shaders'),
    {noiseTextures, craterTable} = await load('sky-noise'),
    {groundTextures} = await load('ground-texture'),
    noise = noiseTextures(),
    tiles = groundTextures(),
    SIZE = 512,
    renderer = new T.WebGLRenderer(),
    target = new T.WebGLRenderTarget(SIZE, SIZE, {
      type: T.FloatType,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter
    }),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    quad = new T.Mesh(new T.PlaneGeometry(2, 2)),
    scene = new T.Scene().add(quad),
    data = new Float32Array(SIZE * SIZE * 4),
    // The ground faces +y, +x or +z; `a` and `b` run along it.
    PLANES = {
      y: [
        [1, 0, 0],
        [0, 0, 1]
      ],
      x: [
        [0, 1, 0],
        [0, 0, 1]
      ],
      z: [
        [1, 0, 0],
        [0, 1, 0]
      ]
    },
    v3 = v => `vec3(${v.map(n => n.toFixed(5)).join(',')})`;
  /** Runs `code` (sets slope and height from the place P, metres) on a piece of ground `wide` metres across. */
  const draw = (plane, wide, at, code, tile = tiles.regolith) => {
    const [a, b] = PLANES[plane],
      up = {x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1]}[plane],
      material = new T.ShaderMaterial({
        uniforms: {
          noiseA: {value: noise.gradient},
          noiseB: {value: noise.cell},
          craterMap: {value: craterTable()},
          earthMap: {value: tile},
          turfMap: {value: tiles.turf}
        },
        defines: {GROUND_DETAIL: 2, CRATER_SHADOWS: 1},
        vertexShader: 'varying vec2 at;void main(){at=position.xy*.5;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:
          'precision highp sampler3D;varying vec2 at;\n' +
          glsl.noiseGLSL +
          glsl.groundDetailGLSL +
          glsl.craterGLSL +
          `void main(){
            vec3 UP=${v3(up)},P=${v3(at)}+(at.x*${v3(a)}+at.y*${v3(b)})*${wide.toFixed(5)},slope=vec3(0.);float height=0.,light=1.;
            crUp=UP;crSun=${v3(a)};crTan=100.;crEye=1e5;groundDetailAt(UP,P);
            ${code}
            gl_FragColor=vec4(dot(slope,${v3(a)}),dot(slope,${v3(b)}),height,light);
          }`
      });
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, data);
    material.dispose();
    return data;
  };
  /** How well the slope goes with the gradient of the height that is drawn beside it: 1 the same way, -1 the other. */
  const agreement = d => {
    let xy = 0,
      xx = 0,
      yy = 0;
    for (let y = 1; y < SIZE - 1; y++)
      for (let x = 1; x < SIZE - 1; x++) {
        const i = (y * SIZE + x) * 4,
          gx = d[i + 6] - d[i - 2],
          gy = d[i + SIZE * 4 + 2] - d[i - SIZE * 4 + 2];
        xy += gx * d[i] + gy * d[i + 1];
        xx += gx * gx + gy * gy;
        yy += d[i] * d[i] + d[i + 1] * d[i + 1];
      }
    return xy / Math.sqrt(xx * yy);
  };
  const out = [];
  for (const plane of ['y', 'x', 'z']) {
    for (const [name, code, wide] of [
      ['tile', 'height=groundRelief(earthMap,.64,slope).a;', 1.5],
      ['tile turned 3-4-5', 'height=groundReliefTurned(earthMap,.0625,mat2(.6,-.8,.8,.6),slope).a;', 15],
      ['tile turned 4-3-5', 'height=groundReliefTurned(earthMap,.0125,mat2(.8,.6,-.6,.8),slope).a;', 75],
      ['noise', 'vec4 n=NOISE(P,.32,vec3(.2,.5,.9),-4.);height=n.x;slope=n.yzw;', 12]
    ])
      out.push({name, plane, agreement: agreement(draw(plane, wide, [3.3, 7.1, 5.7], code))});
  }
  // Craters: single ones, looked for in the cells, and what a sun from eight sides makes of their walls.
  const craters = {found: 0, right: 0, rim: [], deep: []},
    stones = {found: 0, right: 0};
  for (let k = 0; k < 160; k++) {
    const cell = [k % 16, (k * 7) % 16, (k * 5 + 3) % 16],
      at = craterTable().image.data.slice((cell[2] * 256 + cell[1] * 16 + cell[0]) * 4),
      centre = [0, 1, 2].map(i => cell[i] + at[i] / 255);
    for (const [what, code] of [
      [craters, 'slope=craters(P,1.,.0005,light);'],
      [stones, 'slope=rocks(P,1.,.0005,light);']
    ]) {
      const wide = 0.62,
        d = draw('y', wide, centre, code),
        mid = SIZE / 2,
        read = (r, a) =>
          (Math.round(mid + (r / wide) * SIZE * Math.sin(a)) * SIZE +
            Math.round(mid + (r / wide) * SIZE * Math.cos(a))) *
          4;
      // Height from the slope: in from the rim of the picture to the centre, along eight ways.
      let tallest = 0,
        depth = 0,
        right = 0,
        wrong = 0,
        extent = 0;
      for (let way = 0; way < 8; way++) {
        const a = (way * Math.PI) / 4;
        let h = 0,
          top = 0,
          crest = 0;
        for (let r = 0.3; r > 0; r -= 0.0005) {
          const i = read(r, a),
            along = d[i] * Math.cos(a) + d[i + 1] * Math.sin(a);
          h -= along * 0.0005;
          if (h > top) {
            top = h;
            crest = r;
          }
          // The sun stands on this side, 20 degrees high: a wall that rises toward it is darker than level ground.
          const lit = Math.sin(0.35) - along * Math.cos(0.35);
          if (Math.abs(along) > 0.2 && what === craters && r < crest)
            lit < Math.sin(0.35) ? right++ : wrong++;
          if (Math.abs(along) > 0.2 && what === stones) lit > Math.sin(0.35) ? right++ : wrong++;
        }
        tallest += top / 8;
        depth += (top - h) / 8;
        extent += crest / 8;
      }
      if (right + wrong < 40) continue;
      what.found++;
      if (right > 20 * wrong) what.right++;
      if (what === craters) {
        craters.rim.push(tallest / extent);
        craters.deep.push(depth / extent);
      }
    }
  }
  const mean = list => list.reduce((s, v) => s + v, 0) / list.length;
  return {out, craters: {...craters, rim: mean(craters.rim), deep: mean(craters.deep)}, stones};
});
await browser.close();
site.close();
let wrong = 0;
for (const r of rows.out) {
  const ok = r.agreement > 0.9;
  if (!ok) wrong++;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${r.name}, ground facing ${r.plane}: slope against height ${r.agreement.toFixed(3)}`
  );
}
for (const what of ['craters', 'stones']) {
  const {found, right} = rows[what],
    ok = found > 10 && right === found;
  if (!ok) wrong++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${right} of ${found} lit from the right side`);
}
const {rim, deep} = rows.craters,
  shaped = rim < 0.3 * deep;
if (!shaped) wrong++;
console.log(
  `${shaped ? 'ok  ' : 'FAIL'} craters: rim ${rim.toFixed(3)} and floor ${(deep - rim).toFixed(3)} of a radius above and below the plain`
);
process.exit(wrong ? 1 : 0);
