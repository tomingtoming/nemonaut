// How the history of a part (flown.ts) looks: the GLSL that every material of a craft shares. Two rows per mesh, from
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
#else
attribute vec4 flownA;
attribute vec4 flownB;
#endif
varying vec3 vFlown; // how far it faces the hot air, height over the waterline (m), how far it faces up
flat varying vec4 vFlownOf; // scorch, soot, dust, salt + 2 x ground
`;
export const FLOWN_VERTEX = /* glsl */ `
{
  vec4 fa = flownA, fb = flownB;
  int pack = int(fa.w + 0.5) - 1;
  float hot = length(fa.xyz);
  vFlownOf = pack > 0 || hot > 0.0
    ? vec4(hot, float((pack >> 4) & 15) / 15.0, float(pack & 15) / 15.0, float((pack >> 8) & 15) / 15.0 + 2.0 * float(pack >> 12))
    : vec4(0.0);
  vFlown = vec3(hot > 0.0 ? dot(fa.xyz, normal) / hot : 0.0, dot(fb.xyz, position) + fb.w, dot(fb.xyz, normal));
}
`;
/** `at`: a place on the surface (m); needs the texture partNoise. */
export const FLOWN_FRAGMENT_PARS = /* glsl */ `
varying vec3 vFlown;
flat varying vec4 vFlownOf;
void flownOn(vec2 at, inout vec3 color, inout float rough, inout float metal, inout float coat) {
  if (vFlownOf.x + vFlownOf.z + vFlownOf.w <= 0.0) return;
  vec4 n = texture2D(partNoise, at * vec2(0.83, 0.37));
  float ground = floor(vFlownOf.w * 0.5), salt = vFlownOf.w - 2.0 * ground;
  if (vFlownOf.x > 0.0) {
    // The side that met the air is charred, brown at the edges; tongues of it reach round to the lee.
    // (Long licks the way the air ran along it, never patches.)
    float lick = texture2D(partNoise, at * vec2(1.3, 0.07)).g * 0.65 + texture2D(partNoise, at * vec2(3.7, 0.16)).r * 0.35;
    float burnt = smoothstep(-0.3, 0.85, vFlown.x + (lick - 0.5) * 0.75) * vFlownOf.x, black = smoothstep(0.4, 1.0, burnt);
    color *= mix(vec3(1.0), vec3(0.56, 0.42, 0.3), min(1.0, 1.4 * burnt));
    color = mix(color, vec3(0.035, 0.031, 0.028), 0.86 * black);
    rough = mix(rough, 0.86, min(1.0, 1.3 * burnt)); metal *= 1.0 - 0.75 * burnt; coat *= 1.0 - min(1.0, 1.6 * burnt);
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
