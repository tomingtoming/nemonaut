// Azuki's air as one sees it: thin, full of fine rust dust. Shared by its ground (what stands far off fades into
// it), the sky dome and the light on a craft, so that all three agree.
/** Metres over which the dusty air thins to a third, and its haze on the canyon's floor (1/m). */
export const HAZE = {height: 6000, dense: 1 / 36000};
/** The dust's light against the sun's. */
const DUST_LIGHT = 0.58;
const NIGHT = [0.014, 0.015, 0.019] as const;
const vec = (v: readonly number[]): string => `vec3(${v.join(',')})`;
const H = HAZE.height.toFixed(1);
/** The sun's light through the dust at a height, by the sine of the sun's height: as dustSun() in the shader. */
export function dustSun(mu: number, high: number): [number, number, number] {
  const thick = (0.2 * Math.exp(-high / HAZE.height)) / Math.max(mu + 0.06, 0.06);
  return [Math.exp(-0.55 * thick), Math.exp(-0.95 * thick), Math.exp(-1.5 * thick)];
}
const ramp = (v: number, from: number, to: number): number => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/**
 * What the dust puts before a body far beyond it, seen from the height `high` at the sine `m` over the level: its
 * light, and the share of the body's own that comes through (dustGlow() and dustSky() of the shader, for one
 * direction above the level). `mu`: the sine of the sun's height, `toward`: how near to the sun it is looked at (cosine).
 */
export function dustBefore(
  m: number,
  high: number,
  mu: number,
  toward: number
): {light: [number, number, number]; through: number} {
  const a = Math.max(high, 0),
    up = Math.max(m, 0),
    path = (2 * HAZE.height * Math.exp(-a / HAZE.height)) / (up + Math.sqrt(up * up + 0.0464)),
    through = Math.exp(-path * (1 + 3 * Math.exp(-a / 20000)) * HAZE.dense),
    near = Math.max(toward, 0),
    low = 1 - ramp(mu, 0, 0.35),
    cool = near ** 18 * (0.35 + 0.9 * low) + near ** 90 * 0.6,
    by = ramp(mu, -0.2, 0.12),
    of = (day: number, dusk: number, blue: number, night: number) =>
      DUST_LIGHT *
      (1 - through) *
      (by * ((day + (dusk - day) * low) * (0.75 + 0.35 * near) + blue * cool) + (1 - by) * night);
  return {
    light: [of(0.74, 0.56, 0.42, NIGHT[0]), of(0.46, 0.31, 0.56, NIGHT[1]), of(0.26, 0.18, 0.78, NIGHT[2])],
    through
  };
}
/** Needs `sunDir`. */
export const redAirGLSL = `
#define DUST_LIGHT ${DUST_LIGHT}
// The light that dust in the air sends to the eye along rd (unit), and the sun's own through it.
vec3 dustGlow(vec3 rd,vec3 up){
  float mu=dot(up,sunDir),toward=max(dot(rd,sunDir),0.),low=1.-smoothstep(.0,.35,mu),day=smoothstep(-.2,.12,mu);
  vec3 tan_=mix(vec3(.74,.46,.26),vec3(.56,.31,.18),low);
  // Fine dust sends blue light straight on: a cool glow round the sun, wide and plain when it is low.
  vec3 cool=vec3(.42,.56,.78)*(pow(toward,18.)*(.35+.9*low)+pow(toward,90.)*.6);
  // By night a trace of light stays in it: the land stands dark against the sky.
  return (tan_*(.75+.35*toward)+cool)*day+${vec(NIGHT)}*(1.-day);
}
vec3 dustSun(float mu,float high){
  float thick=.2*exp(-high/${H})/max(mu+.06,.06);
  return exp(-thick*vec3(.55,.95,1.5));
}
// Share of haze between the eye at the height a and a place at the height b, dist metres off.
float dustVeil(float a,float b,float dist){
  a=max(a,0.)/${H};b=max(b,0.)/${H};
  float d=b-a,mean=abs(d)<.01?exp(-.5*(a+b)):(exp(-a)-exp(-b))/d;
  return 1.-exp(-dist*mean*${HAZE.dense.toFixed(9)});
}
`;
/** For the dome: needs redAirGLSL. How much of the sky along d (m: its sine over the level) is dust. */
export const redSkyGLSL = `
float dustDepth(float m,float a){return 2.*${H}*exp(-a/${H})/(m+sqrt(m*m+.0464));}
float dustSky(float m,float a,float r){
  float path;
  if(m>=0.)path=dustDepth(m,a);
  else{
    // Looking down past the edge: in to the lowest point and out again, less what lies behind the eye.
    float lowest=max((r+a)*sqrt(max(1.-m*m,0.))-r,0.);
    path=max(2.*dustDepth(0.,lowest)-dustDepth(-m,a),0.);
  }
  // From the ground four times the haze that lies between things there: a sky no fuller would be nearly black.
  float full=mix(1.,4.,exp(-max(a,0.)/20000.));
  return 1.-exp(-path*full*${HAZE.dense.toFixed(9)});
}
`;
