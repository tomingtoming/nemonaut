// One atmosphere model for the sky dome, the planet surface, the clouds and the Moon seen through the
// air, plus the same numbers on the CPU for the craft's sun and ambient light. Single scattering
// (Rayleigh + Mie + an ozone-like absorber) marched with a few samples; the optical depth toward the sun
// is closed form (Schüler's approximation of the Chapman function), which is what makes sunsets, the
// planet's shadow in twilight and the limb from orbit come out of the same few lines.
// Radiometry: surfaces take the sun as three.js does (irradiance SUN_LIGHT, so a white Lambert surface
// facing it returns SUN_LIGHT / pi = 1.53, the sunlit white the HDR convention expects) and `scatter`
// returns radiance for that same sun. Callers multiply it by skyGain(): single scattering in thin air
// alone leaves the sky a tenth of sunlit white, which is physical but reads as dusk on a display; seen
// from orbit the same boost would bury the ground in haze, so it falls off with the eye's altitude.
import * as T from 'three';
import {PLANET} from './planet.js';

/** Combined intensity of the directional sunlight on the craft. */
export const SUN_LIGHT = 4.8;
/** Display boost of in-scattered light for an eye at `altitude` metres (see the note on radiometry above). */
export const skyGain = (altitude: number): number => 1.25 + 2.75 * Math.exp(-Math.max(altitude, 0) / 8000);
const SUN_IRRADIANCE = SUN_LIGHT;
export const ATMOSPHERE = {
  top: PLANET.radius + 60000,
  rayleighHeight: 7500,
  mieHeight: 1300,
  // Earth's Rayleigh coefficients times 1.3: the planet is a tenth of Earth's radius, so a grazing sun
  // ray crosses far less air; the denser air restores red sunsets and a readable limb.
  rayleigh: [7.5e-6, 17.6e-6, 43.0e-6],
  absorption: [2.2e-6, 5.0e-6, 0.2e-6],
  mie: 1.2e-5,
  mieExtinction: 1.32e-5,
  mieG: 0.78,
  cloudRadius: PLANET.radius + 3000
} as const;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const vec3 = (v: readonly number[]): string => `vec3(${v.map(f).join(',')})`;

/**
 * GLSL shared by every shader that sees the air. Positions are relative to the planet's centre in
 * metres; `ATMO_STEPS` must be defined by the including shader.
 */
export const atmosphereGLSL = `
const float RP=${f(PLANET.radius)},RA=${f(ATMOSPHERE.top)},RC=${f(ATMOSPHERE.cloudRadius)};
const float HR=${f(ATMOSPHERE.rayleighHeight)},HM=${f(ATMOSPHERE.mieHeight)};
const vec3 BR=${vec3(ATMOSPHERE.rayleigh)},BX=${vec3(ATMOSPHERE.rayleigh.map((v, i) => v + ATMOSPHERE.absorption[i]))};
const float BM=${f(ATMOSPHERE.mie)},BME=${f(ATMOSPHERE.mieExtinction)},MIE_G=${f(ATMOSPHERE.mieG)};
const float SUN_E=${SUN_IRRADIANCE.toFixed(4)},SUN_L=${(SUN_LIGHT / Math.PI).toFixed(4)};
// Optical depth to infinity from scaled altitude h (in scale heights) along a ray with zenith cosine mu,
// in scale heights; X is the planet radius in scale heights. Below the horizon the ray is the mirror of
// the one leaving its lowest point, and a ray through the ground comes out opaque.
float chapman(float X,float h,float mu){
  float c=sqrt(1.5707963*(X+h));
  if(mu>=0.)return c/((c-1.)*mu+1.)*exp(-h);
  float x0=sqrt(max(1.-mu*mu,0.))*(X+h);
  return 2.*sqrt(1.5707963*x0)*exp(min(X-x0,30.))-c/((c-1.)*(-mu)+1.)*exp(-h);
}
// (Rayleigh, Mie) density columns in metres from radius r toward zenith cosine mu.
vec2 airColumn(float r,float mu){
  return vec2(HR*chapman(RP/HR,(r-RP)/HR,mu),HM*chapman(RP/HM,(r-RP)/HM,mu));
}
vec3 extinction(vec2 column){return exp(-(BX*column.x+BME*column.y));}
vec3 sunTransmittance(float r,float mu){return extinction(max(airColumn(r,mu),0.));}
// Transmittance of the segment from o along d to distance t (d unit). Looking down, the columns are
// taken backwards so that both ends use the stable, upward-looking branch.
vec3 segmentTransmittance(vec3 o,vec3 d,float t){
  vec3 p=o+d*t;float ro=length(o),rp=length(p),mo=dot(o,d)/ro,mp=dot(p,d)/rp;
  vec2 column=mo>=0.?airColumn(ro,mo)-airColumn(rp,mp):airColumn(rp,-mp)-airColumn(ro,-mo);
  return extinction(max(column,0.));
}
float miePhase(float c){
  float g=MIE_G;return .1193662*((1.-g*g)*(1.+c*c))/((2.+g*g)*pow(1.+g*g-2.*g*c,1.5));
}
// In-scattered radiance along o + d*t for t in [0, tmax], and the transmittance of that path. The
// samples crowd toward the dense end of the path: near a low eye, near the ground from high up.
vec3 scatter(vec3 o,vec3 d,float tmax,vec3 sun,out vec3 trans){
  trans=vec3(1.);
  float b=dot(o,d);vec3 perp=o-d*b;float i2=dot(perp,perp);
  if(i2>=RA*RA)return vec3(0.);
  float s=sqrt(RA*RA-i2),t0=max(-b-s,0.),t1=min(-b+s,tmax);
  if(t1<=t0)return vec3(0.);
  float len=t1-t0,ro=length(o);
  float mode=tmax<-b+s?(ro-RP>15000.?2.:0.):(ro<RA?1.:0.);
  float c=dot(d,sun),phaseR=.0596831*(1.+c*c),phaseM=miePhase(c);
  vec3 sumR=vec3(0.),sumM=vec3(0.),sumA=vec3(0.);vec2 column=vec2(0.);
  float u0=0.;
  // Over a dozen kilometres of ground the light hardly changes: half the samples come within half a level of 255.
  int steps=len<12000.?(ATMO_STEPS+1)/2:ATMO_STEPS;
  for(int i=1;i<=steps;i++){
    float a=float(i)/float(steps);
    float u1=mode<.5?a:mode<1.5?a*a:1.-(1.-a)*(1.-a);
    float dt=(u1-u0)*len;
    vec3 p=o+d*(t0+.5*(u0+u1)*len);float r=length(p);
    vec2 density=exp(-max(r-RP,0.)/vec2(HR,HM));
    vec3 view=extinction(column+density*(.5*dt));
    vec3 lit=extinction(max(airColumn(r,dot(p,sun)/r),0.));
    sumR+=view*lit*(density.x*dt);sumM+=view*lit*(density.y*dt);
    // Multiple scattering stand-in (a soft, isotropic share of the sun) and the night sky's own glow.
    sumA+=view*(sqrt(lit.g)*(.03*SUN_E)+vec3(.007,.009,.013))*(density.x*dt);
    column+=density*dt;u0=u1;
  }
  trans=extinction(column);
  return SUN_E*(BR*phaseR*sumR+BM*phaseM*sumM)+BR*sumA;
}
`;

type Vec = readonly [number, number, number];
const A = ATMOSPHERE,
  RP = PLANET.radius,
  BX: Vec = [
    A.rayleigh[0] + A.absorption[0],
    A.rayleigh[1] + A.absorption[1],
    A.rayleigh[2] + A.absorption[2]
  ];
function chapman(X: number, h: number, mu: number): number {
  const c = Math.sqrt((Math.PI / 2) * (X + h));
  if (mu >= 0) return (c / ((c - 1) * mu + 1)) * Math.exp(-h);
  const x0 = Math.sqrt(Math.max(1 - mu * mu, 0)) * (X + h);
  return (
    2 * Math.sqrt((Math.PI / 2) * x0) * Math.exp(Math.min(X - x0, 30)) -
    (c / ((c - 1) * -mu + 1)) * Math.exp(-h)
  );
}
function airColumn(r: number, mu: number): [number, number] {
  return [
    Math.max(0, A.rayleighHeight * chapman(RP / A.rayleighHeight, (r - RP) / A.rayleighHeight, mu)),
    Math.max(0, A.mieHeight * chapman(RP / A.mieHeight, (r - RP) / A.mieHeight, mu))
  ];
}
const extinction = (rayleigh: number, mie: number): Vec => [
  Math.exp(-(BX[0] * rayleigh + A.mieExtinction * mie)),
  Math.exp(-(BX[1] * rayleigh + A.mieExtinction * mie)),
  Math.exp(-(BX[2] * rayleigh + A.mieExtinction * mie))
];
/** Fraction of sunlight (RGB) reaching altitude `alt` when the sun's zenith cosine there is `mu`. */
export function sunTransmittance(alt: number, mu: number): Vec {
  const [rayleigh, mie] = airColumn(RP + Math.max(alt, 0), mu);
  return extinction(rayleigh, mie);
}
/** CPU twin of the shader's `scatter` for a ray that never meets the ground. */
export function skyRadiance(origin: Vec, direction: Vec, sun: Vec, steps = 10): Vec {
  const [ox, oy, oz] = origin,
    [dx, dy, dz] = direction,
    b = ox * dx + oy * dy + oz * dz,
    i2 = ox * ox + oy * oy + oz * oz - b * b;
  if (i2 >= A.top ** 2) return [0, 0, 0];
  const s = Math.sqrt(A.top ** 2 - i2),
    t0 = Math.max(-b - s, 0),
    len = -b + s - t0;
  if (len <= 0) return [0, 0, 0];
  const inside = ox * ox + oy * oy + oz * oz < A.top ** 2,
    c = dx * sun[0] + dy * sun[1] + dz * sun[2],
    g = A.mieG,
    phaseR = 0.0596831 * (1 + c * c),
    phaseM = (0.1193662 * ((1 - g * g) * (1 + c * c))) / ((2 + g * g) * (1 + g * g - 2 * g * c) ** 1.5);
  const out = [0, 0, 0];
  let columnR = 0,
    columnM = 0,
    u0 = 0;
  for (let i = 1; i <= steps; i++) {
    const a = i / steps,
      u1 = inside ? a * a : a,
      dt = (u1 - u0) * len,
      t = t0 + 0.5 * (u0 + u1) * len,
      px = ox + dx * t,
      py = oy + dy * t,
      pz = oz + dz * t,
      r = Math.hypot(px, py, pz),
      h = Math.max(r - RP, 0),
      densityR = Math.exp(-h / A.rayleighHeight),
      densityM = Math.exp(-h / A.mieHeight),
      view = extinction(columnR + densityR * 0.5 * dt, columnM + densityM * 0.5 * dt),
      column = airColumn(r, (px * sun[0] + py * sun[1] + pz * sun[2]) / r),
      lit = extinction(column[0], column[1]),
      night = [0.007, 0.009, 0.013];
    for (let k = 0; k < 3; k++)
      out[k] +=
        view[k] *
        dt *
        (SUN_IRRADIANCE * lit[k] * (A.rayleigh[k] * phaseR * densityR + A.mie * phaseM * densityM) +
          A.rayleigh[k] * densityR * (Math.sqrt(lit[1]) * 0.03 * SUN_IRRADIANCE + night[k]));
    columnR += densityR * dt;
    columnM += densityM * dt;
    u0 = u1;
  }
  return [out[0], out[1], out[2]];
}

/** Sun zenith cosines covered by the sky-ambient table: deep twilight to overhead. */
const TABLE_MIN = -0.35,
  // The boosted sky would fill shadows to half of sunlight; real skylight is nearer a fifth.
  AMBIENT_SHARE = 0.55,
  TABLE_SIZE = 32;
let table: Float32Array | null = null;
/**
 * Radiance a white, level surface at sea level returns from the sky alone, against the sun's zenith
 * cosine: the sky's irradiance / pi, times AMBIENT_SHARE.
 */
function ambientTable(): Float32Array {
  if (table) return table;
  table = new Float32Array(TABLE_SIZE * 3);
  const rings = 5,
    spokes = 8;
  for (let i = 0; i < TABLE_SIZE; i++) {
    const mu = TABLE_MIN + ((1 - TABLE_MIN) * i) / (TABLE_SIZE - 1),
      sun: Vec = [Math.sqrt(1 - mu * mu), mu, 0];
    // Cosine-weighted directions: equal weights then integrate radiance * cos over the hemisphere to pi * mean.
    for (let a = 0; a < rings; a++)
      for (let k = 0; k < spokes; k++) {
        const sin = Math.sqrt((a + 0.5) / rings),
          phi = (Math.PI * (k + 0.5)) / spokes,
          radiance = skyRadiance(
            [0, RP + 2, 0],
            [sin * Math.cos(phi), Math.sqrt(1 - sin * sin), sin * Math.sin(phi)],
            sun,
            8
          );
        for (let c = 0; c < 3; c++)
          table[i * 3 + c] += (AMBIENT_SHARE * skyGain(0) * radiance[c]) / (rings * spokes);
      }
  }
  return table;
}
/** Sky-lit radiance (RGB) of a white level surface at sea level for a sun zenith cosine. */
export function skyAmbient(mu: number): Vec {
  const data = ambientTable(),
    x = Math.max(0, Math.min(TABLE_SIZE - 1, ((mu - TABLE_MIN) / (1 - TABLE_MIN)) * (TABLE_SIZE - 1))),
    i = Math.min(TABLE_SIZE - 2, Math.floor(x)),
    w = x - i;
  return [
    data[i * 3] + (data[i * 3 + 3] - data[i * 3]) * w,
    data[i * 3 + 1] + (data[i * 3 + 4] - data[i * 3 + 1]) * w,
    data[i * 3 + 2] + (data[i * 3 + 5] - data[i * 3 + 2]) * w
  ];
}
let ambientMap: T.DataTexture | null = null;
/** The ambient table as a 32x1 half-float texture, read by `skyAmbient(mu)` in GLSL. */
export function skyAmbientTexture(): T.DataTexture {
  if (ambientMap) return ambientMap;
  const data = ambientTable(),
    half = new Uint16Array(TABLE_SIZE * 4);
  for (let i = 0; i < TABLE_SIZE; i++) {
    for (let c = 0; c < 3; c++) half[i * 4 + c] = T.DataUtils.toHalfFloat(data[i * 3 + c]);
    half[i * 4 + 3] = T.DataUtils.toHalfFloat(1);
  }
  ambientMap = new T.DataTexture(half, TABLE_SIZE, 1, T.RGBAFormat, T.HalfFloatType);
  ambientMap.minFilter = ambientMap.magFilter = T.LinearFilter;
  ambientMap.wrapS = ambientMap.wrapT = T.ClampToEdgeWrapping;
  ambientMap.needsUpdate = true;
  return ambientMap;
}
/** GLSL lookup of the table (declares `uniform sampler2D skyAmbientMap`). */
export const skyAmbientGLSL = `
uniform sampler2D skyAmbientMap;
vec3 skyAmbient(float mu){return texture2D(skyAmbientMap,vec2((mu-(${f(TABLE_MIN)}))/${f(1 - TABLE_MIN)}*${f((TABLE_SIZE - 1) / TABLE_SIZE)}+${f(0.5 / TABLE_SIZE)},.5)).rgb;}
`;
