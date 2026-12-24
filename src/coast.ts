// Where the planet's water is: one field over the planet-fixed unit direction, positive in water, in
// (roughly) metres from the shore. The single source of truth for physics (surface-frame.ts) and for the
// surface shader, which is generated from the same table so both draw the same coast.
//  - Globally a sum of sinusoids of dot(p, direction): oceans, continents, bays and islands down to
//    half-kilometre capes. No hash noise: sines of the same single-precision constants agree between
//    float64 on the CPU and float32 on the GPU to well under a metre.
//  - Around the space centre the field is a lagoon: a basin 12 km south of the pad, pushed about by
//    kilometre-scale terms of its own and by the fine octaves into bays, spits and islets. Only one point
//    of its shore is pinned (the bank due south of the pad, where the perturbation fades to nothing);
//    smooth masks keep land under the pad, the campus, the runway corridor and the delivery sites and open
//    water around the sea launch site, so the coast bends round them. Farther out the lagoon blends into
//    the global field.
// Pure: no three.js, no allocation per call.
import {PLANET} from './planet.js';

const R = PLANET.radius;
/** Octaves from this index on are the "fine" ones laid over the launch basin. */
const FINE_FROM = 7,
  OCTAVES = 14;
/** Offset of the global field: about 45 % of the globe is water. */
export const COAST_BIAS = Math.fround(41000);
export interface CoastTerm {
  /** Direction times angular frequency (radians per unit of p). */
  x: number;
  y: number;
  z: number;
  phase: number;
  /** Metres. */
  amplitude: number;
  octave: number;
  frequency: number;
}
function terms(): CoastTerm[] {
  let state = 863;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const list: CoastTerm[] = [];
  for (let octave = 0; octave < OCTAVES; octave++) {
    const frequency = 2.2 * 1.85 ** octave,
      amplitude = (0.5 * R) / frequency ** 1.15;
    for (let k = 0; k < (octave < 4 ? 3 : 2); k++) {
      const y = random() * 2 - 1,
        a = random() * 2 * Math.PI,
        r = Math.sqrt(1 - y * y);
      // Every constant is a float32, so the shader's literals are the very same numbers.
      list.push({
        x: Math.fround(frequency * r * Math.cos(a)),
        y: Math.fround(frequency * y),
        z: Math.fround(frequency * r * Math.sin(a)),
        phase: Math.fround(random() * 2 * Math.PI),
        amplitude: Math.fround(amplitude),
        octave,
        frequency
      });
    }
  }
  return list;
}
export const COAST_TERMS: readonly CoastTerm[] = terms();
const COARSE = COAST_TERMS.filter(t => t.octave < FINE_FROM),
  FINE = COAST_TERMS.filter(t => t.octave >= FINE_FROM);
/** Largest magnitude the terms from index i on can add (for early decisions). */
const REMAINING = COAST_TERMS.map((_, i) => COAST_TERMS.slice(i).reduce((sum, t) => sum + t.amplitude, 0));

/** The lagoon: its basin (centre, chord of its 10 km radius) and the pinned bank due south of the pad. */
export const BASIN = {
  x: Math.fround(-Math.sin(12000 / R)),
  y: Math.fround(Math.cos(12000 / R)),
  z: 0,
  chord: Math.fround(2 * R * Math.sin(10000 / (2 * R))),
  bankX: Math.fround(-Math.sin(2000 / R)),
  bankY: Math.fround(Math.cos(2000 / R)),
  /** The lagoon's own shape fades in between these distances (m) from the bank. */
  calm: 120,
  wild: 1100,
  /** The lagoon gives way to the global field between these distances (m) from its centre. */
  inner: 16000,
  outer: 45000
} as const;
/** Kilometre-scale terms of the lagoon alone: wavelengths 2 to 14 km, amplitude an eighth of each. */
export const LAGOON_TERMS: readonly CoastTerm[] = (() => {
  let state = 7741;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return [14000, 10000, 7500, 5500, 4000, 3000, 2200].map(wavelength => {
    const frequency = (2 * Math.PI * R) / wavelength,
      y = random() * 0.2 + 0.1,
      a = random() * 2 * Math.PI,
      r = Math.sqrt(1 - y * y);
    return {
      x: Math.fround(frequency * r * Math.cos(a)),
      y: Math.fround(frequency * y),
      z: Math.fround(frequency * r * Math.sin(a)),
      phase: Math.fround(random() * 2 * Math.PI),
      amplitude: Math.fround(0.125 * wavelength),
      octave: -1,
      frequency
    };
  });
})();
/**
 * A place the game needs dry or wet: a segment (a point when both ends coincide). Within `inner` metres of
 * it the lagoon keeps its plain basin shape, which is dry or wet there as `water` says; the lagoon's own
 * terms return between `inner` and `outer`.
 */
export interface CoastSite {
  name: string;
  water: boolean;
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  inner: number;
  outer: number;
}
const unit = (x: number, y: number, z: number): [number, number, number] => {
  const l = Math.hypot(x, y, z);
  return [Math.fround(x / l), Math.fround(y / l), Math.fround(z / l)];
};
const pad = unit(0, 1, 0),
  east = unit(0, Math.cos(3000 / R), Math.sin(3000 / R)),
  sea = unit(-Math.sin(4000 / R), Math.cos(4000 / R), 0);
/** The runway lies 2 km north of the pad along +z from -150 m to 1450 m; 1.5 km is kept clear beyond each end. */
export const COAST_SITES: readonly CoastSite[] = [
  {name: 'pad and campus', water: false, a: pad, b: pad, inner: 1000, outer: 2600},
  {
    name: 'runway',
    water: false,
    a: unit(Math.sin(2000 / R), Math.cos(2000 / R), -1650 / R),
    b: unit(Math.sin(2000 / R), Math.cos(2000 / R), 2950 / R),
    inner: 1100,
    outer: 2600
  },
  {name: 'east delivery site', water: false, a: east, b: east, inner: 500, outer: 1500},
  // Seaplanes leave the sea site eastward: 2.5 km of open water for the take-off run.
  {
    name: 'sea launch site',
    water: true,
    a: sea,
    b: unit(-Math.sin(4000 / R), Math.cos(4000 / R), 2500 / R),
    inner: 1500,
    outer: 2600
  }
];
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const ramp = (a: number, b: number, v: number): [number, number] => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return [t * t * (3 - 2 * t), (6 * t * (1 - t)) / (b - a)];
};
const scratch = [0, 0, 0, 0];
/** Distance (m) from the unit point to a site's segment and, in scratch[0..2], its gradient per unit of p. */
function siteDistance(site: CoastSite, x: number, y: number, z: number): number {
  const ex = site.b[0] - site.a[0],
    ey = site.b[1] - site.a[1],
    ez = site.b[2] - site.a[2],
    length = ex * ex + ey * ey + ez * ez,
    t =
      length > 0
        ? Math.max(
            0,
            Math.min(1, ((x - site.a[0]) * ex + (y - site.a[1]) * ey + (z - site.a[2]) * ez) / length)
          )
        : 0,
    dx = x - site.a[0] - t * ex,
    dy = y - site.a[1] - t * ey,
    dz = z - site.a[2] - t * ez,
    d = Math.sqrt(dx * dx + dy * dy + dz * dz),
    k = R / Math.max(d, 1e-9);
  scratch[0] = k * dx;
  scratch[1] = k * dy;
  scratch[2] = k * dz;
  return d * R;
}

/**
 * The field at the unit direction (x, y, z) in the planet-fixed frame: positive in water. With
 * `gradient`, also its gradient per unit of p, from which field * R / |tangential gradient| estimates the
 * distance to the shore in metres.
 */
export function coastField(x: number, y: number, z: number, gradient: number[] | null = null): number {
  let coarse = COAST_BIAS,
    fine = 0,
    cx = 0,
    cy = 0,
    cz = 0,
    fx = 0,
    fy = 0,
    fz = 0;
  for (const t of COARSE) {
    const a = x * t.x + y * t.y + z * t.z + t.phase;
    coarse += t.amplitude * Math.sin(a);
    if (gradient) {
      const c = t.amplitude * Math.cos(a);
      cx += c * t.x;
      cy += c * t.y;
      cz += c * t.z;
    }
  }
  for (const t of FINE) {
    const a = x * t.x + y * t.y + z * t.z + t.phase;
    fine += t.amplitude * Math.sin(a);
    if (gradient) {
      const c = t.amplitude * Math.cos(a);
      fx += c * t.x;
      fy += c * t.y;
      fz += c * t.z;
    }
  }
  const dx = x - BASIN.x,
    dy = y - BASIN.y,
    dz = z - BASIN.z,
    chord = Math.sqrt(dx * dx + dy * dy + dz * dz),
    w = 1 - smooth(BASIN.inner, BASIN.outer, chord * R),
    global = coarse + fine;
  if (w <= 0) {
    if (gradient) {
      gradient[0] = cx + fx;
      gradient[1] = cy + fy;
      gradient[2] = cz + fz;
    }
    return global;
  }
  // The lagoon's own shape: its terms and the fine octaves, nothing at the pinned bank.
  let shape = fine,
    sx = fx,
    sy = fy,
    sz = fz;
  for (const t of LAGOON_TERMS) {
    const a = x * t.x + y * t.y + z * t.z + t.phase;
    shape += t.amplitude * Math.sin(a);
    if (gradient) {
      const c = t.amplitude * Math.cos(a);
      sx += c * t.x;
      sy += c * t.y;
      sz += c * t.z;
    }
  }
  const bx = x - BASIN.bankX,
    by = y - BASIN.bankY,
    bank = Math.sqrt(bx * bx + by * by + z * z),
    [wild, wildSlope] = ramp(BASIN.calm, BASIN.wild, bank * R),
    basin = -R / Math.max(chord, 1e-9);
  // Sites calm the shape around them; the strongest one counts.
  let free = 1,
    qx = 0,
    qy = 0,
    qz = 0;
  for (const site of COAST_SITES) {
    const d = siteDistance(site, x, y, z);
    if (d >= site.outer) continue;
    const [m, slope] = ramp(site.inner, site.outer, d);
    if (m >= free) continue;
    free = m;
    qx = slope * scratch[0];
    qy = slope * scratch[1];
    qz = slope * scratch[2];
  }
  const turn = (free * shape * wildSlope * R) / Math.max(bank, 1e-9),
    local = BASIN.chord - chord * R + wild * free * shape,
    lx = basin * dx + wild * free * sx + turn * bx + wild * shape * qx,
    ly = basin * dy + wild * free * sy + turn * by + wild * shape * qy,
    lz = basin * dz + wild * free * sz + turn * z + wild * shape * qz;
  if (gradient) {
    gradient[0] = cx + fx + w * (lx - cx - fx);
    gradient[1] = cy + fy + w * (ly - cy - fy);
    gradient[2] = cz + fz + w * (lz - cz - fz);
  }
  return global + w * (local - global);
}
/** Whether the unit direction is over water; stops summing as soon as the rest cannot change the sign. */
export function coastWater(x: number, y: number, z: number): boolean {
  const dx = x - BASIN.x,
    dy = y - BASIN.y,
    dz = z - BASIN.z;
  if ((dx * dx + dy * dy + dz * dz) * R * R < BASIN.outer * BASIN.outer) return coastField(x, y, z) > 0;
  let sum = COAST_BIAS;
  for (let i = 0; i < COAST_TERMS.length; i++) {
    if (Math.abs(sum) > REMAINING[i]) break;
    const t = COAST_TERMS[i];
    sum += t.amplitude * Math.sin(x * t.x + y * t.y + z * t.z + t.phase);
  }
  return sum > 0;
}

const n = (v: number): string => {
  const s = String(v);
  return /[.e]/.test(s) ? s : s + '.';
};
const v3 = (v: readonly number[]): string => `vec3(${v.map(n).join(',')})`;
const term = (t: CoastTerm, weight: string, sum: string, slope: string): string =>
  `  d=${v3([t.x, t.y, t.z])};a=dot(p,d)+${n(t.phase)};c=${weight}${n(t.amplitude)};${sum}+=c*sin(a);${slope}+=c*cos(a)*d;`;
/** What the fine octaves can add to the field (metres): from far enough beyond it they tell nothing apart. */
const FINE_REACH = FINE.reduce((sum, t) => sum + t.amplitude, 0);
const octaves = (from: number, to: number): string =>
  Array.from({length: to - from}, (_, i) => {
    const list = COAST_TERMS.filter(t => t.octave === from + i),
      sum = from < FINE_FROM ? ['coarse', 'gc'] : ['fine', 'gf'];
    return (
      `  keep=clamp(${n(Math.fround((2 * Math.PI) / list[0].frequency / 1.5))}/max(pixel,1e-12)-1.,0.,1.);if(keep>0.){\n` +
      list.map(t => term(t, 'keep*', sum[0], sum[1])).join('\n') +
      '\n  }'
    );
  }).join('\n');
/**
 * The same field in GLSL: `float coastField(vec3 p, float pixel, out vec3 gradient)` with p the
 * planet-fixed unit direction and `pixel` a pixel's size in units of p. Octaves whose wavelength is
 * under about two pixels fade out (the coast would crawl), which only the far view ever sees.
 * Every pixel of the ground asks for it, and a sine is dear on a phone, so what cannot count is not summed:
 * the global field inside the basin, the lagoon's shape where the sites hold it plain, and the fine
 * octaves where the coarse ones are far from changing sign (there the shader's field is not quite the CPU's:
 * the sign is the same and the shore more than four kilometres off, how many more is a rougher guess).
 */
export const coastGLSL = `
float coastRamp(float a,float b,float v,out float slope){
  float t=clamp((v-a)/(b-a),0.,1.);slope=6.*t*(1.-t)/(b-a);return t*t*(3.-2.*t);
}
float coastField(vec3 p,float pixel,out vec3 gradient){
  float coarse=${n(COAST_BIAS)},fine=0.,a,c,keep;vec3 gc=vec3(0.),gf=vec3(0.),d;
  vec3 b=p-${v3([BASIN.x, BASIN.y, 0])};
  float chord=length(b),w=1.-smoothstep(${n(BASIN.inner)},${n(BASIN.outer)},chord*${n(R)}),near=1.;
  if(w<1.){
${octaves(0, FINE_FROM)}
  near=1.-smoothstep(${n(Math.ceil(12 * FINE_REACH))},${n(Math.ceil(18 * FINE_REACH))},abs(coarse));
  if(w<=0.&&near<=0.){gradient=gc;return coarse;}
  }
  vec3 k=p-${v3([BASIN.bankX, BASIN.bankY, 0])};
  float bank=length(k),wildSlope,wild=coastRamp(${n(BASIN.calm)},${n(BASIN.wild)},bank*${n(R)},wildSlope);
  float free=1.,m,slope,dist;vec3 gq=vec3(0.),e,q;
  if(w>0.){
${COAST_SITES.map(site => {
  const e = [site.b[0] - site.a[0], site.b[1] - site.a[1], site.b[2] - site.a[2]],
    length = e[0] ** 2 + e[1] ** 2 + e[2] ** 2;
  return (
    (length > 0
      ? `  e=${v3(e)};q=p-${v3(site.a)};q-=e*clamp(dot(q,e)/${n(length)},0.,1.);`
      : `  q=p-${v3(site.a)};`) +
    `dist=length(q);m=coastRamp(${n(site.inner)},${n(site.outer)},dist*${n(R)},slope);` +
    `if(m<free){free=m;gq=q*(slope*${n(R)}/max(dist,1e-9));}`
  );
}).join('\n')}
  }
  float loose=wild*free;
  if(w<1.||loose>0.){
${octaves(FINE_FROM, OCTAVES)}
  }
  float global=coarse+fine*near;vec3 gg=gc+gf*near;
  gradient=gg;
  if(w<=0.)return global;
  float shape=fine;vec3 gs=gf;
  if(loose>0.){
${LAGOON_TERMS.map(t => term(t, '', 'shape', 'gs')).join('\n')}
  }
  float local=${n(BASIN.chord)}-chord*${n(R)}+wild*free*shape;
  vec3 gl=b*(-${n(R)}/max(chord,1e-9))+wild*free*gs+k*(free*shape*wildSlope*${n(R)}/max(bank,1e-9))+gq*(wild*shape);
  gradient+=w*(gl-gradient);
  return global+w*(local-global);
}
`;
