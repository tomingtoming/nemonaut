// How the history of a part (flown.ts) looks: the GLSL that every material of a craft shares. Four rows per mesh, from
// the pools' texture or, outside a pool, as attributes; a mesh that has none reads (0, 0, 0, 1) and is clean.
import {PAINT_ROWS} from './craft-pool.js';

export const FLOWN_VERTEX_PARS = /* glsl */ `
#ifdef USE_BATCHING
vec4 flownRow(int row) {
  int width = textureSize(batchingTexture, 0).x, at = int(getIndirectIndex(gl_DrawID)) * ${PAINT_ROWS} + row;
  return texelFetch(batchingTexture, ivec2(at % width, width + at / width), 0);
}
#define flownA flownRow(5)
#define flownB flownRow(6)
#define flownC flownRow(7)
#define flownD flownRow(8)
#else
attribute vec4 flownA;
attribute vec4 flownB;
attribute vec4 flownC;
// (A mesh has room for sixteen attributes and no more: the wakes wait until a pool draws it.)
#define flownD vec4(0.0)
#endif
varying vec4 vFlown; // faces the hot air, height over the waterline (m), faces up, behind the craft's front over its half width
flat varying vec4 vFlownOf; // scorch, soot, dust, salt + 2 x ground
flat varying vec4 vFlownSnag; // what stands on the skin; its sign: the air ran toward -Y
`;
export const FLOWN_VERTEX = /* glsl */ `
{
  vec4 fa = flownA, fb = flownB;
  int pack = int(fa.w + 0.5) - 1;
  float hot = length(fa.xyz);
  vFlownOf = pack > 0 || hot > 0.0
    ? vec4(hot, float((pack >> 4) & 15) / 15.0, float(pack & 15) / 15.0, float((pack >> 8) & 15) / 15.0 + 2.0 * float(pack >> 12))
    : vec4(0.0);
  vFlown = vec4(0.0, dot(fb.xyz, position) + fb.w, dot(fb.xyz, normal), 0.0);
  vFlownSnag = vec4(0.0);
  if (hot > 0.0) {
    vec4 fc = flownC;
    vFlown.x = dot(fa.xyz, normal) / hot;
    vFlown.w = (fc.x - dot(fa.xyz, position) / hot) / max(fc.y, 0.3);
    vFlownSnag = flownD * (fc.z < 0.0 ? -1.0 : 1.0);
  }
}
`;
/**
 * `at`: a place on the surface (m), its y the way the craft is long; `round_`: direction round the part's Y axis
 * (radians), the radius there (0: not round) and the height on it. Needs the texture partNoise.
 */
export const FLOWN_FRAGMENT_PARS = /* glsl */ `
varying vec4 vFlown;
flat varying vec4 vFlownOf;
flat varying vec4 vFlownSnag;
/** The wake of a thing that stands on the skin: begins at it, widens and thins out downstream. */
float flownWake(float code, vec3 round_, float sway) {
  float c = abs(code) - 1.0;
  if (c < 0.0) return 0.0;
  float turn = mod(c, 256.0) / 256.0 * 6.2832, down = (round_.z - (floor(c / 256.0) * 0.1 - 12.8)) * sign(code);
  float aside = mod(round_.x - turn + 3.1416, 6.2832) - 3.1416, wide = 0.1 + 0.17 * max(down, 0.0);
  aside = aside * round_.y + (sway - 0.5) * 0.35 * max(down, 0.0);
  return smoothstep(-0.05, 0.12, down) * exp(-max(down, 0.0) / 1.3) * exp(-aside * aside / (wide * wide));
}
void flownOn(vec2 at, vec3 round_, inout vec3 color, inout float rough, inout float metal, inout float coat) {
  if (vFlownOf.x + vFlownOf.z + vFlownOf.w <= 0.0) return;
  vec4 n = texture2D(partNoise, at * vec2(0.83, 0.37));
  float ground = floor(vFlownOf.w * 0.5), salt = vFlownOf.w - 2.0 * ground;
  if (vFlownOf.x > 0.0) {
    // Charred where it met the air and at the edge behind it, from there fading away over the craft in broad soft
    // tongues; wakes of soot behind what stands on the skin; where it was hottest the paint has come off in places.
    float hot = pow(vFlownOf.x, 0.72), lobe = texture2D(partNoise, at * vec2(0.17, 0.06)).g, haze = texture2D(partNoise, at * vec2(0.31, 0.12) + 0.37).r;
    float face = smoothstep(-0.05, 0.75, vFlown.x + (lobe - 0.5) * 0.4);
    float far = max(vFlown.w, 0.0) / (0.45 + 1.9 * hot * (0.35 + 1.3 * lobe)), edge = exp(-far * far * 0.9);
    float wake = 0.0;
    if (round_.y > 0.0) for (int i = 0; i < 4; i++) wake = max(wake, flownWake(vFlownSnag[i], round_, haze));
    float b = hot * min(1.0, max(face, edge * (1.0 - 0.75 * smoothstep(0.1, 0.8, -vFlown.x))) * (0.86 + 0.28 * haze) + wake * (0.22 + 0.5 * exp(-far)) + 0.16 * smoothstep(0.35, 0.7, haze) * exp(-0.5 * far));
    float brown = smoothstep(0.02, 0.5, b), dark_ = smoothstep(0.26, 0.8, b), black = smoothstep(0.55, 0.92, b);
    color *= mix(vec3(1.0), vec3(0.72, 0.57, 0.4), brown);
    color = mix(color, vec3(0.08, 0.05, 0.033), 0.9 * dark_);
    // (Char is not one black: paler ash lies in it the way the air went.)
    color = mix(color, mix(vec3(0.02, 0.018, 0.017), vec3(0.07, 0.061, 0.053), smoothstep(0.45, 0.75, 0.65 * haze + 0.35 * n.r)), 0.88 * black);
    float flake = texture2D(partNoise, at * vec2(1.9, 1.5) + 0.61).g * 0.75 + n.g * 0.25;
    float bare = smoothstep(0.55, 0.95, hot) * smoothstep(0.35, 0.55, b) * smoothstep(0.98, 0.8, b) * smoothstep(0.5, 0.62, lobe) * smoothstep(0.6, 0.625, flake);
    color = mix(color, vec3(0.27, 0.225, 0.175) * (0.8 + 0.4 * n.g), 0.75 * bare);
    rough = mix(rough, 0.88, min(1.0, 1.5 * b)); metal *= 1.0 - 0.8 * dark_; coat *= 1.0 - min(1.0, 1.8 * b);
  }
  if (vFlownOf.z > 0.0) {
    float lies = vFlownOf.z * (0.4 + 0.6 * smoothstep(-0.2, 0.9, vFlown.z)) * smoothstep(0.62 - 0.5 * vFlownOf.z, 0.95 - 0.4 * vFlownOf.z, 0.6 * n.r + 0.4 * n.g + 0.12);
    vec3 of_ = ground < 0.5 ? vec3(0.3, 0.215, 0.14) : ground < 1.5 ? vec3(0.2, 0.195, 0.185) : vec3(0.6, 0.66, 0.71);
    color = mix(color, of_, 0.85 * lies); rough = mix(rough, 0.93, lies); metal *= 1.0 - 0.8 * lies; coat *= 1.0 - lies;
  }
  if (salt > 0.0) {
    // Dried brine: a broken white line where the water stood, a dull bloom under it.
    float h = vFlown.y + (n.g - 0.5) * 0.16;
    float line_ = exp(-abs(h) / 0.035) * smoothstep(0.3, 0.55, n.r), film = smoothstep(0.03, -0.06, h) * (0.34 + 0.24 * smoothstep(0.2, 0.8, n.g));
    float white = salt * min(1.0, 0.75 * line_ + 0.42 * film);
    color = mix(color, vec3(0.6, 0.62, 0.62), white); rough = mix(rough, 0.9, min(1.0, 1.6 * white)); metal *= 1.0 - 0.7 * white; coat *= 1.0 - min(1.0, 2.0 * white);
  }
}
`;
