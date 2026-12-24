// The ground of Azuki: one height for a place on the turning planet, for the physics and for the eye. Heights are
// metres over the body's radius, which is the floor of its great canyon: nothing lies lower. The plains stand at
// about PLAIN; the volcano ends some eleven kilometres over them.
//  - Shapes, not noise: a sum of waves for the plains, a canyon along a winding line with walls in steps, a shield
//    volcano with a cliff round its foot, a sea of dunes at the canyon's mouth, frost over the poles, old craters.
//  - Nothing is shorter than about 300 m, so a plane is a fair picture of the ground under a craft. What is smaller
//    (stones, ripples, the bands in the walls) is only drawn, in the shader.
//  - Written twice, here and in GLSL below, from the same tables and line by line alike: tests/azuki-ground.test.mjs
//    runs the GLSL against this one. A change belongs in both.
// Pure: no three.js, no allocation per call.

/** The body's radius (m), as bodies.ts has it (a test compares). */
export const GROUND_RADIUS = 330000;
/** Metres of the plains over the canyon's floor. */
export const PLAIN = 4500;
/** No ground is higher (m). */
export const HIGHEST = 17000;
const R = GROUND_RADIUS,
  f32 = Math.fround;

interface Wave {
  x: number;
  y: number;
  z: number;
  phase: number;
  /** Metres. */
  amplitude: number;
}
/** Waves of the plains: two to a size, from a third of the globe down to 330 m, each half as long as the last. */
const WAVES: readonly Wave[] = (() => {
  let state = 4177;
  const random = () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    },
    list: Wave[] = [];
  for (let octave = 0; octave < 12; octave++) {
    const length = 680000 / 2 ** octave,
      k = (2 * Math.PI * R) / length,
      amplitude = 0.0021 * length ** 0.94;
    for (let n = 0; n < 2; n++) {
      const y = random() * 2 - 1,
        a = random() * 2 * Math.PI,
        r = Math.sqrt(1 - y * y);
      // Every constant is a float32, so the shader's literals are the very same numbers.
      list.push({
        x: f32(k * r * Math.cos(a)),
        y: f32(k * y),
        z: f32(k * r * Math.sin(a)),
        phase: f32(random() * 2 * Math.PI),
        amplitude: f32(amplitude)
      });
    }
  }
  return list;
})();
/** The waves from this one on are too short to bend a canyon's wall or a dune's crest. */
const SHORT = 14;
type Axis = readonly [number, number, number];
const unit = (x: number, y: number, z: number): Axis => {
  const l = Math.hypot(x, y, z);
  return [f32(x / l), f32(y / l), f32(z / l)];
};
/** A place by degrees of latitude (the axis is +X) and of longitude (from +Y toward +Z). */
const at = (latitude: number, longitude: number): Axis => {
  const p = (latitude * Math.PI) / 180,
    l = (longitude * Math.PI) / 180;
  return unit(Math.sin(p), Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l));
};
/** The canyon's own equator: its middle, the way it runs, and the pole across it. A little south, a little aslant. */
export const CANYON = (() => {
  const middle = at(-9, 40),
    north = unit(0.985, 0.12, -0.12),
    d = middle[0] * north[0] + middle[1] * north[1] + middle[2] * north[2],
    pole = unit(north[0] - d * middle[0], north[1] - d * middle[1], north[2] - d * middle[2]);
  return {
    middle,
    pole,
    along: unit(
      pole[1] * middle[2] - pole[2] * middle[1],
      pole[2] * middle[0] - pole[0] * middle[2],
      pole[0] * middle[1] - pole[1] * middle[0]
    )
  };
})();
export const VOLCANO = at(16, -78);
export const DUNES = at(-6, 122);
/** Old craters: place, radius (m) and depth (m). The large ones are placed, the others strewn. */
export const CRATERS: readonly {at: Axis; radius: number; deep: number; reach: number}[] = (() => {
  /** Square of the distance (in radii of the body) to which one is felt. */
  const felt = (radius: number) => ((1.7 * radius) / R) ** 2;
  const large: [number, number, number][] = [
      [-38, 10, 62000],
      [41, 60, 48000],
      [-52, 150, 40000],
      [28, 170, 36000],
      [-26, -150, 44000],
      [50, -140, 27000],
      [-45, -70, 31000],
      [12, 95, 19000]
    ],
    list = large.map(([latitude, longitude, radius]) => ({
      at: at(latitude, longitude),
      radius,
      deep: f32(500 + 0.016 * radius),
      reach: felt(radius)
    }));
  let state = 90121;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  while (list.length < 60) {
    const latitude = (Math.asin(random() * 1.9 - 0.95) * 180) / Math.PI,
      longitude = random() * 360,
      radius = Math.round(4000 + 17000 * random() ** 3),
      place = at(latitude, longitude),
      off = (b: Axis) => Math.hypot(place[0] - b[0], place[1] - b[1], place[2] - b[2]) * R;
    // Not on the volcano, whose lava is young, nor in the canyon, which cut through them.
    if (
      off(VOLCANO) < 150000 ||
      Math.abs(place[0] + 0.13) < 0.2 ||
      list.some(c => off(c.at) < 1.4 * (c.radius + radius))
    )
      continue;
    list.push({at: place, radius, deep: f32(150 + 0.055 * radius), reach: felt(radius)});
  }
  return list;
})();
/** A place by its angle along the canyon and its height over the canyon's own equator. */
const inCanyon = (u: number, v: number): Axis => {
  const c = Math.cos(u),
    s = Math.sin(u);
  return unit(
    c * CANYON.middle[0] + s * CANYON.along[0] + v * CANYON.pole[0],
    c * CANYON.middle[1] + s * CANYON.along[1] + v * CANYON.pole[1],
    c * CANYON.middle[2] + s * CANYON.along[2] + v * CANYON.pole[2]
  );
};
/** Side canyons: from the great one out into the plain, where they run out narrow and shallow. */
const ARMS = (
  [
    [-0.62, 0.0, -1.12, 0.36],
    [-0.18, 0.06, 0.12, 0.46],
    [0.3, 0.0, 0.74, -0.38],
    [0.72, 0.03, 0.9, 0.34],
    [-0.35, 0.0, -0.62, -0.34]
  ] as const
).map(([u, v, w, x]) => {
  const a = inCanyon(u, v),
    b = inCanyon(w, x),
    way = [f32(b[0] - a[0]), f32(b[1] - a[1]), f32(b[2] - a[2])] as const;
  return {a, way, square: f32(way[0] ** 2 + way[1] ** 2 + way[2] ** 2)};
});

const step = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const LAYERS = f32(2 * Math.PI * 5),
  LEDGE = f32(0.72 / (2 * Math.PI * 5));
/** Metres of the ground over the radius at the unit direction (x, y, z) in the body's turning frame. */
export function groundHeight(x: number, y: number, z: number): number {
  let broad = 0,
    fine = 0,
    // Each wave is bent by the one of twice its length that runs across it: else they weave a cloth.
    a = 0,
    b = 0;
  for (let i = 0; i < WAVES.length; i += 2) {
    const w = WAVES[i],
      q = WAVES[i + 1],
      v = Math.sin(x * w.x + y * w.y + z * w.z + w.phase + 1.7 * b),
      o = Math.sin(x * q.x + y * q.y + z * q.z + q.phase + 1.7 * a),
      sum = w.amplitude * (v + o + 0.6 * v * o);
    a = v;
    b = o;
    if (i < SHORT) broad += sum;
    else fine += sum;
  }
  let h = PLAIN + broad;
  // Craters: a bowl with a level floor, a raised lip, a skirt that falls away.
  for (const c of CRATERS) {
    const dx = x - c.at[0],
      dy = y - c.at[1],
      dz = z - c.at[2],
      square = dx * dx + dy * dy + dz * dz;
    if (square < c.reach) {
      const s = (Math.sqrt(square) * R) / c.radius;
      const lip = Math.exp(-(s - 1) * (s - 1) * 28);
      h +=
        c.deep * (0.32 * lip * step(1.7, 1.2, s) - step(1, 0.62, s)) + 0.1 * broad * lip * step(1.7, 1.5, s);
    }
  }
  // The volcano: a shield with a cliff round its foot and a caldera in its top.
  const vx = x - VOLCANO[0],
    vy = y - VOLCANO[1],
    vz = z - VOLCANO[2],
    vs = (Math.sqrt(vx * vx + vy * vy + vz * vz) * R) / 1000 + broad * 0.012;
  if (vs < 118) {
    h += 8900 * Math.pow(Math.max(0, 1 - Math.sqrt(vs * vs + 4) / 118), 1.15) + 2300 * step(112, 104, vs);
    h -= 2300 * step(18, 13.5, vs) + 500 * step(8, 6, vs);
  }
  // The canyon: how far a place lies from its winding middle line, against the width of its floor and its rim.
  const ca = x * CANYON.along[0] + y * CANYON.along[1] + z * CANYON.along[2],
    cm = x * CANYON.middle[0] + y * CANYON.middle[1] + z * CANYON.middle[2],
    cp = x * CANYON.pole[0] + y * CANYON.pole[1] + z * CANYON.pole[2];
  let floor = 0;
  if (cm > -0.2 && cp < 0.55 && cp > -0.55) {
    const u = Math.atan2(ca, cm),
      wind =
        0.04 * Math.sin(2.7 * u + 0.6) + 0.017 * Math.sin(7.3 * u + 2.1) + 0.007 * Math.sin(17.9 * u + 4.4),
      open = step(-1.42, -0.75, u) * step(1.5, 1.05, u),
      // Side valleys: the rim runs back where long ridges of the ragged field fall together.
      rag =
        5600 * Math.sin(41 * u + 2.6 * Math.sin(23 * cp + 1.3)) * Math.sin(15.7 * u + 0.8) +
        1500 * Math.sin(113 * u + 60 * cp + 2.6) +
        420 * Math.sin(259 * u - 170 * cp),
      away = Math.abs(cp - wind) * R,
      off = away + (rag + 2 * broad) * step(3000, 16000, away),
      half = 4000 + open * (13000 + 9000 * Math.sin(2.1 * u + 1.9)),
      main = open * step(half + 17000, half, off);
    // Its side arms, bent by the same ragged field.
    let whole = 1 - main;
    for (const {a: from, way, square} of ARMS) {
      const px = x - from[0],
        py = y - from[1],
        pz = z - from[2],
        t = Math.max(0, Math.min(1, (px * way[0] + py * way[1] + pz * way[2]) / square)),
        dx = px - t * way[0],
        dy = py - t * way[1],
        dz = pz - t * way[2],
        d = Math.sqrt(dx * dx + dy * dy + dz * dz) * R + 0.75 * rag + 2.5 * broad * t;
      whole *= 1 - (1 - t * t * t * t) * step(16500 - 7000 * t, 4500 - 4000 * t, d);
    }
    const cut = 1 - whole;
    // Walls in steps: five layers, each with a steep face and a ledge.
    floor = cut;
    h += (90 - h) * (cut - LEDGE * Math.sin(LAYERS * cut));
  }
  // The dune sea: long crests, steeper on the lee side, bent by the broad waves; low ones on the canyon's floor.
  const dx = x - DUNES[0],
    dy = y - DUNES[1],
    dz = z - DUNES[2],
    ds = (Math.sqrt(dx * dx + dy * dy + dz * dz) * R) / 1000,
    // (metres from trough to crest)
    sand = Math.max(115 * step(95, 60, ds + broad * 0.03), 31 * step(0.97, 1, floor));
  if (sand > 0) {
    const swing =
        942 * (0.86 * y + 0.51 * z) + 2.2 * Math.sin(151 * x + 64 * y) + 1.1 * Math.sin(377 * z - 118 * x),
      crest = Math.sin(swing + 0.55 * Math.sin(swing));
    h += sand * (0.5 + 0.5 * crest) * (0.72 + 0.28 * Math.sin(214 * x - 97 * z));
  }
  // Frost: a layered dome over each pole, larger in the north, its edge ragged, cut by winding troughs.
  const north = Math.sqrt(Math.max(0, 2 - 2 * x)) * R + 14 * broad,
    south = Math.sqrt(Math.max(0, 2 + 2 * x)) * R + 14 * broad,
    rim = Math.min(north / 78000, south / 46000);
  if (rim < 1) {
    const turn = Math.atan2(z, y),
      trough = Math.max(0, Math.sin(2 * turn + 19 * rim)) * step(0.12, 0.35, rim) * step(1, 0.8, rim);
    h += 1300 * step(1, 0.55, rim) - 260 * trough * trough;
  }
  return h + fine * (1 - 0.6 * floor);
}
/**
 * The height, and in `slope` its gradient along the ground: metres up per metre of way, in the same frame. `span`:
 * metres over which it is taken.
 */
export function groundSlope(x: number, y: number, z: number, slope: number[], span = 2): number {
  const e = span / R,
    // Two directions along the ground.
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
      (groundHeight(x + e * tx, y + e * ty, z + e * tz) - groundHeight(x - e * tx, y - e * ty, z - e * tz)) /
      (2 * span),
    b =
      (groundHeight(x + e * bx, y + e * by, z + e * bz) - groundHeight(x - e * bx, y - e * by, z - e * bz)) /
      (2 * span);
  slope[0] = a * tx + b * bx;
  slope[1] = a * ty + b * by;
  slope[2] = a * tz + b * bz;
  return groundHeight(x, y, z);
}

const n = (v: number): string => {
    const s = String(v);
    return /[.e]/.test(s) ? s : s + '.';
  },
  wave = (w: Wave) => `x*${n(w.x)}+y*${n(w.y)}+z*${n(w.z)}+${n(w.phase)}`,
  dot = ([a, b, c]: Axis) => `x*${n(a)}+y*${n(b)}+z*${n(c)}`,
  far = ([a, b, c]: Axis) =>
    `sqrt((x-${n(a)})*(x-${n(a)})+(y-${n(b)})*(y-${n(b)})+(z-${n(c)})*(z-${n(c)}))*${n(R)}`.replace(
      /--/g,
      '+'
    );
/** The same in GLSL: `float azukiHeight(float x, float y, float z)`. Scalars only: the test reads it as JavaScript. */
export const azukiGroundGLSL = `
float azukiStep(float a,float b,float v){float t=clamp((v-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float azukiHeight(float x,float y,float z){
  float broad=0.,fine=0.;
  float a=0.,b=0.,v=0.,o=0.;
${Array.from({length: WAVES.length / 2}, (_, k) => {
  const w = WAVES[2 * k],
    q = WAVES[2 * k + 1];
  return `  v=sin(${wave(w)}+1.7*b);o=sin(${wave(q)}+1.7*a);a=v;b=o;${2 * k < SHORT ? 'broad' : 'fine'}+=${n(w.amplitude)}*(v+o+.6*v*o);`;
}).join('\n')}
  float h=${n(PLAIN)}+broad,s=0.,lip=0.;
${CRATERS.map(
  c =>
    `  s=${far(c.at)}/${n(c.radius)};if(s<1.7){lip=exp(-(s-1.)*(s-1.)*28.);h+=${n(c.deep)}*(.32*lip*azukiStep(1.7,1.2,s)-azukiStep(1.,.62,s))+.1*broad*lip*azukiStep(1.7,1.5,s);}`
).join('\n')}
  float vs=${far(VOLCANO)}/1000.+broad*.012;
  if(vs<118.){
    h+=8900.*pow(max(0.,1.-sqrt(vs*vs+4.)/118.),1.15)+2300.*azukiStep(112.,104.,vs);
    h-=2300.*azukiStep(18.,13.5,vs)+500.*azukiStep(8.,6.,vs);
  }
  float ca=${dot(CANYON.along)},cm=${dot(CANYON.middle)},cp=${dot(CANYON.pole)},bed=0.;
  if(cm>-.2&&cp<.55&&cp>-.55){
    float u=atan(ca,cm);
    float wind=.04*sin(2.7*u+.6)+.017*sin(7.3*u+2.1)+.007*sin(17.9*u+4.4);
    float open=azukiStep(-1.42,-.75,u)*azukiStep(1.5,1.05,u);
    float rag=5600.*sin(41.*u+2.6*sin(23.*cp+1.3))*sin(15.7*u+.8)+1500.*sin(113.*u+60.*cp+2.6)+420.*sin(259.*u-170.*cp);
    float away=abs(cp-wind)*${n(R)};
    float off=away+(rag+2.*broad)*azukiStep(3000.,16000.,away);
    float wide=4000.+open*(13000.+9000.*sin(2.1*u+1.9));
    float whole=1.-open*azukiStep(wide+17000.,wide,off),t=0.,ex=0.,ey=0.,ez=0.;
${ARMS.map(
  ({a, way, square}) =>
    `    ex=x-(${n(a[0])});ey=y-(${n(a[1])});ez=z-(${n(a[2])});t=clamp((ex*${n(way[0])}+ey*${n(way[1])}+ez*${n(way[2])})/${n(square)},0.,1.);ex-=t*${n(way[0])};ey-=t*${n(way[1])};ez-=t*${n(way[2])};whole*=1.-(1.-t*t*t*t)*azukiStep(16500.-7000.*t,4500.-4000.*t,sqrt(ex*ex+ey*ey+ez*ez)*${n(R)}+.75*rag+2.5*broad*t);`
).join('\n')}
    bed=1.-whole;
    h+=(90.-h)*(bed-${n(LEDGE)}*sin(${n(LAYERS)}*bed));
  }
  float ds=${far(DUNES)}/1000.;
  float sand=max(115.*azukiStep(95.,60.,ds+broad*.03),31.*azukiStep(.97,1.,bed));
  if(sand>0.){
    float swing=942.*(.86*y+.51*z)+2.2*sin(151.*x+64.*y)+1.1*sin(377.*z-118.*x);
    float crest=sin(swing+.55*sin(swing));
    h+=sand*(.5+.5*crest)*(.72+.28*sin(214.*x-97.*z));
  }
  float north=sqrt(max(0.,2.-2.*x))*${n(R)}+14.*broad;
  float south=sqrt(max(0.,2.+2.*x))*${n(R)}+14.*broad;
  float rim=min(north/78000.,south/46000.);
  if(rim<1.){
    float turn=atan(z,y);
    float trough=max(0.,sin(2.*turn+19.*rim))*azukiStep(.12,.35,rim)*azukiStep(1.,.8,rim);
    h+=1300.*azukiStep(1.,.55,rim)-260.*trough*trough;
  }
  return h+fine*(1.-.6*bed);
}
`;
