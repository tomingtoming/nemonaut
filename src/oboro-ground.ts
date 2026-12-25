// The ground of Oboro, under its cloud: one height for a place on the turning planet, for the physics and for the eye.
// Heights are metres over the body's radius; nothing lies lower. A hot, old lava plain, hardly ever steeper than a
// degree; low flat-topped domes where thick lava welled up and stood still; and one highland, four kilometres up by
// two long steps, folded on top: there it is a little cooler, and a craft that wants to leave has less air over it.
//  - Nothing is shorter than about 400 m, so a plane is a fair picture of the ground under a craft. What is smaller (the
//    cracked plates, stones) is only drawn.
//  - Written twice, here and in GLSL below, from the same tables and line by line alike: tests/oboro-ground.test.mjs runs
//    the GLSL against this one. A change belongs in both.
// Pure: no three.js, no allocation per call.

/** The body's radius (m), as bodies.ts has it (a test compares). */
export const OBORO_RADIUS = 640000;
/** Metres of the plains over the lowest ground, and of the highland's top over the plains. */
export const OBORO_PLAIN = 400,
  OBORO_HIGHLAND = 4000;
/** No ground is higher (m). */
export const OBORO_HIGHEST = 6000;
const R = OBORO_RADIUS,
  f32 = Math.fround;
type Axis = readonly [number, number, number];
/** A place by degrees of latitude (the axis is +X) and of longitude (from +Y toward +Z). */
const at = (latitude: number, longitude: number): Axis => {
  const p = (latitude * Math.PI) / 180,
    l = (longitude * Math.PI) / 180;
  return [f32(Math.sin(p)), f32(Math.cos(p) * Math.cos(l)), f32(Math.cos(p) * Math.sin(l))];
};
const seeded = (seed: number) => (): number => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
};
interface Wave {
  x: number;
  y: number;
  z: number;
  phase: number;
  /** Metres. */
  amplitude: number;
}
/** Waves of the plains: two to a size, from 900 km down to 440 m, each half as long as the last. */
const WAVES: readonly Wave[] = (() => {
  const random = seeded(7331),
    list: Wave[] = [];
  for (let octave = 0; octave < 12; octave++) {
    const length = 900000 / 2 ** octave,
      k = (2 * Math.PI * R) / length;
    for (let n = 0; n < 2; n++) {
      const y = random() * 2 - 1,
        a = random() * 2 * Math.PI,
        r = Math.sqrt(1 - y * y);
      list.push({
        x: f32(k * r * Math.cos(a)),
        y: f32(k * y),
        z: f32(k * r * Math.sin(a)),
        phase: f32(random() * 2 * Math.PI),
        amplitude: f32(0.00042 * length ** 0.92)
      });
    }
  }
  return list;
})();
/** The highland: its middle, and how far (km) its two steps lie from there. */
export const HIGHLAND = at(12, 25);
const STEPS = [
  [238, 224],
  [182, 168]
] as const;
/** The domes: place, radius and height (m). In families, as such lava comes up along one weak line. */
export const DOMES: readonly {at: Axis; radius: number; high: number}[] = (() => {
  const random = seeded(20261225),
    list: {at: Axis; radius: number; high: number}[] = [];
  for (const [latitude, longitude, count] of [
    [-9, -7, 6],
    [-24, 62, 5],
    [6, 141, 5],
    [31, -70, 5],
    [-12, -128, 5]
  ])
    for (let i = 0, tries = 0; i < count && tries < 200; tries++) {
      const radius = Math.round(6500 + 8500 * random()),
        place = at(latitude + 9 * (random() - 0.5), longitude + 12 * (random() - 0.5));
      if (
        list.some(
          d =>
            Math.hypot(place[0] - d.at[0], place[1] - d.at[1], place[2] - d.at[2]) * R <
            1.15 * (d.radius + radius)
        )
      )
        continue;
      list.push({at: place, radius, high: f32(0.034 * radius + 60)});
      i++;
    }
  return list;
})();

const step = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Metres of the ground over the radius at the unit direction (x, y, z) in the body's turning frame. */
export function oboroHeight(x: number, y: number, z: number): number {
  let h = OBORO_PLAIN,
    // Each wave is bent by the one of twice its length that runs across it: else they weave a cloth.
    a = 0,
    b = 0;
  for (let i = 0; i < WAVES.length; i += 2) {
    const w = WAVES[i],
      q = WAVES[i + 1],
      v = Math.sin(x * w.x + y * w.y + z * w.z + w.phase + 1.7 * b),
      o = Math.sin(x * q.x + y * q.y + z * q.z + q.phase + 1.7 * a);
    a = v;
    b = o;
    h += w.amplitude * (v + o + 0.6 * v * o);
  }
  // Domes: a steep, rounded rim about a flat top that sank a little as it cooled.
  for (const d of DOMES) {
    const dx = x - d.at[0],
      dy = y - d.at[1],
      dz = z - d.at[2],
      s = (Math.sqrt(dx * dx + dy * dy + dz * dz) * R) / d.radius;
    if (s < 1.02) h += d.high * (step(1.02, 0.78, s) - 0.16 * step(0.8, 0.2, s));
  }
  // The highland, its edge ragged; on it long folds, and others across them.
  const hx = x - HIGHLAND[0],
    hy = y - HIGHLAND[1],
    hz = z - HIGHLAND[2],
    far = (Math.sqrt(hx * hx + hy * hy + hz * hz) * R) / 1000;
  if (far < 290) {
    const off =
      far +
      26 * Math.sin(17 * x + 9 * z + 1.3) * Math.sin(23 * z - 11 * x + 0.4) +
      7 * Math.sin(61 * z + 47 * x + 2 * Math.sin(29 * x));
    h += 0.5 * OBORO_HIGHLAND * (step(STEPS[0][0], STEPS[0][1], off) + step(STEPS[1][0], STEPS[1][1], off));
    const top = step(170, 150, off);
    if (top > 0) {
      const fold = 640 * x + 360 * z + 2.4 * Math.sin(53 * z + 0.7) + 1.3 * Math.sin(141 * x - 60 * z);
      h +=
        top *
        (62 * Math.sin(fold) * (0.75 + 0.25 * Math.sin(97 * z)) +
          34 * Math.sin(880 * z - 210 * x + 1.5 * Math.sin(71 * x)));
    }
  }
  return h;
}
/**
 * The height, and in `slope` its gradient along the ground: metres up per metre of way, in the same frame. `span`:
 * metres over which it is taken.
 */
export function oboroSlope(x: number, y: number, z: number, slope: number[], span = 2): number {
  const e = span / R,
    ax = Math.abs(x) < 0.7 ? 1 : 0,
    ay = 1 - ax,
    d = ax * x + ay * y;
  let tx = ax - d * x,
    ty = ay - d * y,
    tz = -d * z;
  const l = Math.sqrt(tx * tx + ty * ty + tz * tz);
  tx /= l;
  ty /= l;
  tz /= l;
  const bx = y * tz - z * ty,
    by = z * tx - x * tz,
    bz = x * ty - y * tx,
    a =
      (oboroHeight(x + e * tx, y + e * ty, z + e * tz) - oboroHeight(x - e * tx, y - e * ty, z - e * tz)) /
      (2 * span),
    b =
      (oboroHeight(x + e * bx, y + e * by, z + e * bz) - oboroHeight(x - e * bx, y - e * by, z - e * bz)) /
      (2 * span);
  slope[0] = a * tx + b * bx;
  slope[1] = a * ty + b * by;
  slope[2] = a * tz + b * bz;
  return oboroHeight(x, y, z);
}

const n = (v: number): string => {
    const s = String(v);
    return /[.e]/.test(s) ? s : s + '.';
  },
  wave = (w: Wave) => `x*${n(w.x)}+y*${n(w.y)}+z*${n(w.z)}+${n(w.phase)}`,
  far = ([a, b, c]: Axis) =>
    `sqrt((x-${n(a)})*(x-${n(a)})+(y-${n(b)})*(y-${n(b)})+(z-${n(c)})*(z-${n(c)}))*${n(R)}`.replace(
      /--/g,
      '+'
    );
/** The same in GLSL: `float oboroHeight(float x, float y, float z)`. Scalars only: the test reads it as JavaScript. */
export const oboroGroundGLSL = `
float oboroStep(float a,float b,float v){float t=clamp((v-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float oboroHeight(float x,float y,float z){
  float h=${n(OBORO_PLAIN)},a=0.,b=0.,v=0.,o=0.,s=0.;
${Array.from({length: WAVES.length / 2}, (_, k) => {
  const w = WAVES[2 * k],
    q = WAVES[2 * k + 1];
  return `  v=sin(${wave(w)}+1.7*b);o=sin(${wave(q)}+1.7*a);a=v;b=o;h+=${n(w.amplitude)}*(v+o+.6*v*o);`;
}).join('\n')}
${DOMES.map(
  d =>
    `  s=${far(d.at)}/${n(d.radius)};if(s<1.02)h+=${n(d.high)}*(oboroStep(1.02,.78,s)-.16*oboroStep(.8,.2,s));`
).join('\n')}
  float far=${far(HIGHLAND)}/1000.;
  if(far<290.){
    float off=far+26.*sin(17.*x+9.*z+1.3)*sin(23.*z-11.*x+.4)+7.*sin(61.*z+47.*x+2.*sin(29.*x));
    h+=${n(0.5 * OBORO_HIGHLAND)}*(oboroStep(${n(STEPS[0][0])},${n(STEPS[0][1])},off)+oboroStep(${n(STEPS[1][0])},${n(STEPS[1][1])},off));
    float top=oboroStep(170.,150.,off);
    if(top>0.){
      float fold=640.*x+360.*z+2.4*sin(53.*z+.7)+1.3*sin(141.*x-60.*z);
      h+=top*(62.*sin(fold)*(.75+.25*sin(97.*z))+34.*sin(880.*z-210.*x+1.5*sin(71.*x)));
    }
  }
  return h;
}
`;
