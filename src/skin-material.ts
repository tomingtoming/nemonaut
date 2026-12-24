// The material of generated skins (shape-mesh.ts): one program that knows what every part of a craft's outside is
// made of. It reads the livery in paint space (livery-look.ts), so the design runs over every joint, and lays the
// skin's own detail on it in metres on the surface (`skin`, `seam`): panels on frames and stringers, flush rivets,
// welds, tiles or quilting by the way the craft is built, the bend of the sheet between its frames, joints, windows
// with a room behind them, doors, hatches, louvres, stencils, and the little wear a new craft has.
// Vertex attributes: eval note a2-attributes.md; see also skin-details.ts and dress.ts.
//
// Rules kept here:
//  - a line thinner than a pixel is drawn a pixel wide and as much paler (seamCover): nothing shimmers;
//  - slopes are summed in the surface's own directions, not taken from screen derivatives of a height: no blocks;
//  - one read of the noise per scale; zones, marks and build are uniforms: one program per tier.
import {SKIN_LIGHTS} from './hero-finishes.js';
import * as T from 'three';
import {FOIL_GLSL} from './foil.js';
import {surfaceNoise} from './surface-noise.js';
import {POOLED_PAINT} from './craft-pool.js';
import {LIVERY_UNIFORMS, type LiveryLook} from './livery-look.js';
import {ATLAS, STENCIL_CELL} from './livery-atlas.js';

export type SkinDetail = 'full' | 'plain';
/** What the vertex stage of every material that wears a livery needs: the place in paint space (dress.ts). */
export const PAINT_VERTEX_PARS = /* glsl */ `
${POOLED_PAINT}
varying vec4 vPaint; // a, s, h; the normal's h, on a fin its s
flat varying vec4 vPaintInfo;
flat varying vec4 vPaintStain;
`;
export const PAINT_VERTEX = /* glsl */ `
{
  vec4 at = vec4(position, 1.0);
  // A model that hangs in no craft (a ghost, a card in the shelf) is its own.
  bool alone = dot(paintX.xyz, paintX.xyz) < 0.1;
  int kin = int(paintInfo.x + 0.5) & 15;
  vPaint = alone ? vec4(-position.y, position.x, position.z, normal.z)
    : vec4(dot(paintX, at), dot(paintY, at), dot(paintZ, at), dot(kin == 4 ? paintY.xyz : paintZ.xyz, normal));
  vPaintInfo = alone ? vec4(1.0, 4.0, 0.37, 0.5) : paintInfo;
  vPaintStain = alone ? vec4(0.0) : paintStain;
}
`;
export const PAINT_FRAGMENT_PARS = /* glsl */ `
varying vec4 vPaint;
flat varying vec4 vPaintInfo;
flat varying vec4 vPaintStain;
/** Soot behind the nozzle nearest to this part: 0 clean. */
float paintSoot(vec3 q, float broken) {
  if (vPaintStain.w <= 0.0) return 0.0;
  vec3 d = (q - vPaintStain.xyz) / vPaintStain.w;
  float wide = 0.3 + 0.28 * max(d.x, 0.0), off = length(d.yz) / wide;
  return smoothstep(-0.25, 0.1, d.x) * exp(-max(d.x, 0.0) * 0.8 - off * off) * (0.45 + 0.75 * broken);
}
`;
const VERTEX_PARS = /* glsl */ `
attribute vec2 skin;
attribute vec2 seam;
attribute vec2 tone;
attribute vec4 feature;
attribute float girth;
varying vec4 vSkin; // skin, seam
varying vec4 vZone; // zone, openness, girth, side a wing's skin looks to
varying vec4 vFeature;
varying vec3 vAlong;
`;
const VERTEX = /* glsl */ `
vSkin = vec4(skin, seam);
vZone = vec4(tone, girth, normal.z < 0.0 ? -1.0 : 1.0);
vFeature = feature;
#ifdef USE_BATCHING
vAlong = normalMatrix * (mat3(batchingMatrix) * vec3(0.0, 1.0, 0.0));
#else
vAlong = normalMatrix * vec3(0.0, 1.0, 0.0);
#endif
#ifdef SKIN_LUMPS
// Blankets are stuffed: seen against the sky the outline of a foiled hull goes in and out by a finger or two
// (more in than out: what is bolted to the hull stays on it).
if (craftEnds.w < 1000.0 && vPaint.x > craftEnds.w && girth > 0.0) {
  float held = smoothstep(0.02, 0.16, min(seam.x, seam.y)) * smoothstep(0.0, 0.1, vPaint.x - craftEnds.w);
  transformed += normal * held * (0.034 * foilSwell(skin / vec2(0.4, 0.33)).x + 0.018 * foilSwell(skin / 0.19 + 5.3).x - 0.012);
}
#endif
`;
const FRAGMENT_PARS = /* glsl */ `
varying vec4 vSkin;
varying vec4 vZone;
varying vec4 vFeature;
varying vec3 vAlong;
uniform sampler2D partNoise;
${FOIL_GLSL}
float skinCoat = 0.0, skinOpen = 1.0;
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Share of a pixel (px wide) that a line of width w covers, d from its middle. */
float seamCover(float d, float w, float px) {
  return clamp((0.5 * w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, w / px);
}
/** The same for lines that matter from afar: they keep up to "more" times their weight as they get thinner than a pixel. */
float boldCover(float d, float w, float px, float more) {
  return min(1.0, seamCover(d, w, px) * clamp(0.55 * px / w, 1.0, more));
}
float inside(float d, float px) { return clamp(0.5 - d / px, 0.0, 1.0); }
float roundBox(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
/** Flush rivets 5 mm across along a row: x darkness, yz slope; far away a faint tone of the same weight. */
vec3 rivets(float off, float along, float pitch, float px) {
  float show = clamp(1.5 - px / 0.0028, 0.0, 1.0), row = seamCover(off, 0.005, px) * 0.1;
  if (show <= 0.0) return vec3(row, 0.0, 0.0);
  vec2 d = vec2(off, (fract(along / pitch) - 0.5) * pitch);
  float r = length(d), ring = seamCover(r - 0.0027, 0.0009, px), dish = smoothstep(0.0075, 0.003, r) * step(0.0027, r);
  return vec3(mix(row, 0.55 * ring, show), d / max(r, 1e-4) * dish * 0.09 * show);
}
/** The tilt of crumpled film or cloth: every triangle of a slanted lattice lies its own way. */
vec2 facet(vec2 p) {
  vec2 i = floor(p + (p.x + p.y) * 0.366), f = p - i + (i.x + i.y) * 0.2113;
  float half_ = f.x > f.y ? 0.37 : 0.0;
  return vec2(hash21(i + half_), hash21(i.yx * 1.31 + half_ + 7.7)) - 0.5;
}
#ifndef SKIN_PLAIN
/** What is seen through a window: the reveal, a shade drawn to somewhere, the cabin's far side. v: view in the
    surface's directions (across, along, out), up: which way across is up. */
vec3 cabin(vec2 p, vec2 half_, vec3 v, float up, float seed, out float lit) {
  vec2 slant = v.xy / max(v.z, 0.2);
  vec2 pane = p - slant * 0.045, back = p - slant * 0.5, far = p - slant * 2.6;
  float y = back.x * up, drawnTo = step(0.76, seed) * (0.2 + 0.9 * fract(seed * 7.3)), top = pane.x * up / half_.x;
  // Lockers and a light strip above, seats in rows, and across the aisle the windows of the other side.
  vec3 c = mix(vec3(0.02, 0.021, 0.023), vec3(0.075, 0.072, 0.066), smoothstep(0.1, 0.3, y));
  vec2 other = vec2(far.x * up - 0.02, fract((far.y + seed) / 0.8) * 0.8 - 0.4);
  c += vec3(0.24, 0.27, 0.3) * inside(roundBox(other, vec2(0.16, 0.11), 0.1), 0.05);
  lit = smoothstep(0.24, 0.26, y) * smoothstep(0.31, 0.29, y);
  vec2 chair = vec2(fract((back.y + seed) / 0.78) - 0.5, y);
  float seat = inside(roundBox(chair - vec2(0.0, -0.3), vec2(0.16, 0.3), 0.08), 0.03);
  c = mix(c, vec3(0.022, 0.03, 0.045), seat);
  c = mix(c, vec3(0.11, 0.105, 0.095), seat * inside(roundBox(chair - vec2(0.0, -0.05), vec2(0.12, 0.05), 0.03), 0.02) * 0.8);
  float drawn = smoothstep(1.0 - 2.0 * drawnTo, 1.0 - 2.0 * drawnTo + 0.03, top) * step(0.76, seed);
  c = mix(c, vec3(0.2, 0.195, 0.18) * (0.92 + 0.08 * step(0.5, fract(pane.x * 40.0))), drawn);
  lit *= 1.0 - drawn;
  // The reveal: a light liner round the opening, in shade toward the pane.
  float wall = roundBox(pane, half_, min(half_.x, half_.y) * 0.9);
  return mix(c, vec3(0.13, 0.128, 0.12), smoothstep(-0.003, 0.003, wall));
}
#endif
float quad(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d, float r) {
  vec2 e0 = b - a, e1 = c - b, e2 = d - c, e3 = a - d;
  vec4 m = vec4(dot(p - a, normalize(vec2(e0.y, -e0.x))), dot(p - b, normalize(vec2(e1.y, -e1.x))),
    dot(p - c, normalize(vec2(e2.y, -e2.x))), dot(p - d, normalize(vec2(e3.y, -e3.x)))) + r;
  // The corner is an arc: the two sides that meet there, both outside the shrunken pane.
  vec2 x = max(m.xy, m.zw), out_ = max(vec2(max(x.x, x.y), min(x.x, x.y)), 0.0);
  return length(out_) + min(max(x.x, x.y), 0.0) - r;
}
`;
const DETAIL = /* glsl */ `
{
  vec2 s = vSkin.xy, edges = vSkin.zw;
  vec3 q = vPaint.xyz;
  int zone = int(vZone.x + 0.5), family = int(vPaintInfo.x + 0.5) & 15;
  bool panel = int(vPaintInfo.x + 0.5) > 15; // a wing's skin, not a body's
  // A fairing belongs to the body it grows out of.
  if (zone == 3 || zone == 9) { family = 1; panel = false; } // (lane B: and a raceway is one duct all along)
  skinOpen = vZone.y > 0.0 ? min(vZone.y, 1.0) : 1.0; // (a sample outside its sliver reads anything)
  float strips = max(1.0, abs(vPaintInfo.y)), aftward = vPaintInfo.y < 0.0 ? -1.0 : 1.0, seed = fract(vPaintInfo.z),
    pitch = max(0.2, vPaintInfo.w);
  int extras = int(vPaintInfo.z); // 1 cold tank, 2 a raceway and a feed line run over it
  bool frosted = (extras & 1) == 1, runs = (extras & 2) == 2;

  // Directions on the surface, in view space: along the part's Y, and across it.
  vec3 along = vAlong - normal * dot(vAlong, normal);
  along = normalize(dot(along, along) > 1e-6 ? along : vec3(normal.y, normal.z, normal.x));
  vec3 across = cross(along, normal) * (panel ? vZone.w : 1.0);
  vec2 slope = vec2(0.0); // of the surface toward (across, along)

  // Panel coordinates: U counts strips (round a body, down a wing's chord), V frames (along a body, along the span).
  float chord = max(edges.x + edges.y, 0.05), whole = vZone.z > 0.0 ? vZone.z : 6.2832 * craftBuild.y;
  float stripWide = panel ? chord / strips : whole / strips;
  float U = panel ? edges.x / chord * strips : (s.x / whole + 0.5) * strips;
  float V = (panel ? s.x : s.y) / pitch;
  float pxU = max(fwidth(U) * stripWide, 1e-5), pxV = max(fwidth(V) * pitch, 1e-5), px = max(pxU, pxV);

  Paint paint = liveryPaint(q, vPaint.w, family, zone == 4 || zone == 2 ? 0.0 : 1.0);
  vec3 color = paint.color;
  float rough = paint.coat.x, metal = paint.coat.y, coat = paint.coat.z, dark = 0.0, seams = 1.0;
  float pattern = paint.coat.w;

  vec4 cloud = texture2D(partNoise, s * vec2(0.21, 0.17) + seed);
  #ifndef SKIN_PLAIN
  vec4 grain = texture2D(partNoise, s * 2.3);
  #else
  vec4 grain = vec4(0.5);
  #endif

  // The decks of a ship are laid with grit under grey-green paint, to a hand from the edge.
  if (craftBuild.x > 1.5 && craftBuild.x < 2.5 && !panel && zone < 2 && family == 1) {
    float deck = smoothstep(0.9, 0.93, vPaint.w);
    color = mix(color, vec3(0.115, 0.15, 0.14) * (0.88 + 0.24 * grain.g), deck);
    rough = mix(rough, 0.9, deck); metal *= 1.0 - deck; coat *= 1.0 - deck; pattern *= 1.0 - deck;
  }
  // ---- what is not painted
  if (zone == 2) { color = vec3(0.21, 0.26, 0.15); rough = 0.6; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 4) { color = vec3(0.022, 0.023, 0.025); rough = 0.72; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 5 && craftBuild.x < 1.5) {
    color = vec3(0.6, 0.61, 0.63); metal = 1.0; rough = 0.27 + 0.05 * (cloud.g - 0.5); coat = 0.0; seams = 0.0; pattern = 0.0;
  } else if (zone == 10 || zone == 12 || zone == 17 || zone == 19) {
    color = vec3(0.56, 0.56, 0.55); metal = 1.0; rough = 0.34 + 0.08 * (cloud.g - 0.5); coat = 0.0; seams = 0.0; pattern = 0.0;
  } else if (zone == 9 || zone == 11 || zone == 18) {
    // Painted with the rest: the design runs over the walls between the stages as over the tanks.
    seams = zone == 9 ? 0.0 : 0.6;
  } else if (zone == 14) { color = vec3(0.09, 0.075, 0.06) * (0.75 + 0.5 * cloud.g); rough = 0.93; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 15) { color = vec3(0.26, 0.26, 0.25); rough = 0.88; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 39) { color = vec3(0.02, 0.021, 0.023); rough = 0.42; metal = 0.0; coat = 0.2; seams = 0.0; pattern = 0.0; }
  else if (zone == 72) { color = vec3(0.6, 0.6, 0.59); metal = 1.0; rough = 0.28; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 73) {
    // A beacon's red glass, a glow in it.
    color = vec3(0.42, 0.012, 0.008); rough = 0.08; metal = 0.0; coat = 1.0; seams = 0.0; pattern = 0.0;
    totalEmissiveRadiance += vec3(0.5, 0.012, 0.006);
  }
  else if (zone == 16) { color = vec3(0.24, 0.29, 0.19); rough = 0.62; metal = 0.0; coat = 0.0; seams = 0.7; pattern = 0.0; }

  float whole_ = vZone.z > 0.0 ? vZone.z : 6.2832 * craftBuild.y;
  // What is no part of a hull or a wing (fairings, housings, runs) has no girth to divide into panels.
  if (vZone.z <= 0.0) seams = 0.0;
  // The rounded end of a rover's box is pressed in one piece.
  if (zone == 1 && craftBuild.x > 3.5) seams = 0.0;
  // The radome of a big aircraft: one shell without panels, screwed on round its edge, with strips on it that lead
  // lightning past the antenna to the hull.
  float radome = 0.0;
  if (craftBuild.x > 0.5 && craftBuild.x < 1.5 && craftBuild.y > 1.1 && family == 1 && !panel && (zone < 2 || zone >= 30 && zone != 39)) {
    float ends = 0.36 * craftEnds.x, off = q.x - ends, pxA = max(fwidth(q.x), 1e-5), turn = s.x / whole_ * 10.0;
    radome = inside(off, pxA);
    seams *= 1.0 - radome;
    // Glass fibre is painted, on a polished hull too.
    color = mix(color, liveryColor[0] * 0.8, radome * step(0.5, metal)); metal *= 1.0 - radome; coat = mix(coat, 0.4, radome);
    rough = mix(rough, 0.42, radome); color *= 1.0 - 0.035 * radome;
    dark = max(dark, 0.8 * seamCover(off, 0.007, pxA) * max(1.0, min(0.6 * pxA / 0.007, 3.0)));
    #ifndef SKIN_PLAIN
    vec3 bolts = rivets(abs(off) - 0.03, s.x, 0.055, max(pxA, 1e-5));
    dark = max(dark, bolts.x);
    #endif
    float strip_ = inside(abs(fract(turn) - 0.5) * whole_ / 10.0 - 0.009, max(fwidth(s.x), 1e-5))
      * radome * inside(0.17 * ends - q.x, pxA) * inside(q.x - 0.93 * ends, pxA);
    color = mix(color, vec3(0.5, 0.49, 0.46), strip_); metal = mix(metal, 0.9, strip_); rough = mix(rough, 0.4, strip_);
  }
  // Film is laid in sheets of its own (foil.ts).
  if (pattern > 0.5 && pattern < 1.5) seams = 0.0;
  if (zone == 7 && family == 2 && craftBuild.x > 0.5 && craftBuild.x < 1.5 && abs(q.y) > 0.8 * craftBuild.w) {
    // Navigation light let into the front of the wing's tip: red to port, green to starboard.
    float lens = inside(max(edges.x - 0.16, 0.02 - edges.x), px);
    vec3 lamp_ = q.y > 0.0 ? vec3(0.5, 0.012, 0.01) : vec3(0.01, 0.34, 0.09);
    color = mix(color, lamp_, lens); rough = mix(rough, 0.06, lens); metal *= 1.0 - lens; coat = mix(coat, 1.0, lens);
    totalEmissiveRadiance += lamp_ * 0.8 * lens;
  }
  // ---- how the skin is put together
  if (seams > 0.0 && buildPanel.y > 0.0) {
    float strip = floor(U), run = buildPanel.y;
    // Riveted panels run two to four frames; plates and tiles all alike, half a length off their neighbours.
    float long_ = buildPanel.z > 0.75 ? 2.0 + floor(hash21(vec2(strip, seed * 61.0)) * 2.99) : run;
    float shift = buildPanel.z > 0.75 ? floor(hash21(vec2(strip + 0.5, seed * 37.0)) * long_) : mod(strip, 2.0) * buildPanel.z * run;
    float P = (V + shift) / long_, piece = floor(P);
    float dU = (U - floor(U + 0.5)) * stripWide, dV = (P - floor(P + 0.5)) * long_ * pitch;
    float mine = hash21(vec2(strip * 3.1 + seed * 17.0, piece));
    // Each sheet took the paint, or the rolling mill, a little differently.
    float vary = (mine - 0.5) * seams * (pattern > 0.5 ? 0.3 : 1.0);
    color *= 1.0 + vary * mix(0.055, 0.06, metal);
    rough += vary * mix(0.15, 0.045, metal);
    float weld = buildSeam.z, bold = craftBuild.x > 0.5 && craftBuild.x < 1.5 ? 2.2 : 1.0,
      gap = max(boldCover(dU, buildSeam.x, pxU, bold), boldCover(dV, buildSeam.x, pxV, bold)) * seams;
    dark = max(dark, gap * buildSeam.y);
    if (craftBuild.x < 0.5 && !panel) {
      // The barrels of a tank meet in a thicker land, milled a little brighter, with its two edges.
      float land = inside(abs(dV) - 0.05, pxV);
      color *= 1.0 - 0.055 * land;
      dark = max(dark, 0.2 * seams * seamCover(abs(dV) - 0.05, 0.003, pxV));
    }
    if (craftBuild.x > 0.5 && craftBuild.x < 1.5 && !panel && craftBuild.y > 0.9) {
      // Where the sections of a fuselage were joined: a butt strap all round, wider than any other seam.
      float bay_ = V * pitch / 3.0, dJ = (bay_ - floor(bay_ + 0.5)) * 3.0;
      dark = max(dark, seams * 0.62 * seamCover(dJ, 0.006, pxV) * max(1.0, min(0.5 * pxV / 0.006, 2.5)));
      color *= 1.0 - 0.028 * seams * inside(abs(dJ) - 0.055, pxV);
      #ifndef SKIN_PLAIN
      dark = max(dark, seams * rivets(abs(dJ) - 0.03, s.x, 0.03, px).x);
      #endif
    }
    #ifndef SKIN_PLAIN
    // A gap shades a finger's breadth of its edge; a weld is a low bead with a duller skin.
    float lip = min(abs(dU), abs(dV));
    dark += seams * (1.0 - weld) * 0.1 * exp(-lip / 0.004) * clamp(0.01 / px, 0.0, 1.0);
    rough += weld * 0.12 * gap;
    float bead = weld * clamp(0.016 / px - 0.6, 0.0, 1.0) * 0.16 * seams;
    vec2 local = vec2(clamp(dU / buildSeam.x, -1.0, 1.0), clamp(dV / buildSeam.x, -1.0, 1.0));
    vec2 rise = sin(local * 3.1416) * bead * vec2(1.0, 1.0);
    // The sheet bends between the frames and stringers it is fastened to, each bay by its own amount.
    float bays = 2.0, bayU = U * bays, bay = hash21(vec2(floor(bayU) + seed * 91.0, floor(V)));
    vec2 arch = sin(3.1416 * fract(vec2(V, bayU)));
    vec2 wave = vec2(sin(6.2832 * fract(bayU)), sin(6.2832 * fract(V))) * arch * arch;
    vec2 sway = (cloud.ra - 0.5) * 0.9;
    float bend = buildPanel.x * seams * clamp(1.6 - px / (0.16 * pitch), 0.0, 1.0);
    vec2 g = -wave * bend * (0.35 + 1.1 * bay) - sway * bend + rise;
    // Riveted: flush rows on both sides of a seam; the skin between is calm.
    if (buildSeam.w > 0.0 && pxU + pxV < 0.09) {
      float rowU = abs(dU) - 0.014, rowV = abs(dV) - 0.014;
      bool alongRun = abs(rowU) < abs(rowV);
      vec3 r = alongRun ? rivets(rowU, V * pitch, buildSeam.w, pxU) : rivets(rowV, U * stripWide, buildSeam.w, pxV);
      dark = max(dark, r.x * 0.7 * seams);
      g += (alongRun ? r.yz : r.zy) * seams;
    }
    if (craftBuild.x > 4.5) {
      // Thermal blanket: slack cloth between taped edges, tied down at buttons; folds run from button to button.
      vec2 cell = vec2(U * stripWide, V * pitch) / 0.3, f = fract(cell) - 0.5, corner = f - sign(f) * 0.5;
      float cloth = (1.0 - step(0.5, pattern)) * seams, near_ = clamp(0.07 / px - 0.5, 0.0, 1.0);
      float tie = length(corner), star = atan(corner.y, corner.x), lot = hash21(floor(cell + 0.5) + seed * 7.0);
      vec2 out_ = corner / max(tie, 1e-3), around = vec2(-out_.y, out_.x);
      // Folds: ridges that fan out of each button and die away in the open cloth.
      float fan = sin(star * (5.0 + floor(lot * 4.0)) + lot * 40.0 + cloud.r * 9.0) * exp(-tie * 5.0) * smoothstep(0.03, 0.1, tie);
      g += (around * fan * 0.55 + out_ * exp(-tie * 9.0) * 0.5) * near_ * cloth;
      vec4 slack = texture2D(partNoise, s * vec2(0.62, 0.44) + seed);
      g += ((slack.ra - 0.5) * 0.75 + facet(s / 0.16 + cloud.rg * 9.0) * 0.12 * near_) * cloth;
      dark = max(dark, cloth * near_ * (0.75 * inside(tie * 0.3 - 0.007, px) + 0.2 * exp(-tie * 0.3 / 0.018)));
      // The edge of every blanket is bound with tape.
      float bind = cloth * inside(min(abs(dU), abs(dV)) - 0.028, px);
      color = mix(color, vec3(0.62, 0.47, 0.2), 0.75 * bind); rough = mix(rough, 0.34, bind); metal = mix(metal, 0.6, bind);
      dark = max(dark, 0.3 * cloth * seamCover(min(abs(dU), abs(dV)) - 0.028, 0.003, px));
    }
    slope += panel ? vec2(g.y, -g.x) : g;
    #endif
    if (weld < 0.5 && craftBuild.x > 2.5 && craftBuild.x < 3.5) color *= mine > 0.93 ? 0.9 : 1.0;
  }

  // ---- (lane B) the edge of a fairing or a fillet on the hull: a gap, and a row of screws on either edge
  if (zone == 3) {
    float dark3 = max(seamCover(edges.x, 0.007, max(fwidth(edges.x), 1e-5)), seamCover(edges.y, 0.007, max(fwidth(edges.y), 1e-5)));
    dark = max(dark, 0.8 * dark3);
    #ifndef SKIN_PLAIN
    vec3 r1 = rivets(edges.x - 0.022, s.y, 0.04, px), r2 = rivets(edges.y - 0.022, s.x, 0.04, px);
    if (edges.x < 0.03 && edges.y < 0.03) { r1 = vec3(0.0); r2 = vec3(0.0); }
    dark = max(dark, 0.8 * max(r1.x, r2.x));
    #endif
  }
  // ---- the joint to the next part: a flush gap, its screws, a breath of shade
  if (!panel && (zone < 2 || zone == 11 || zone == 18) && edges.x + edges.y > 0.02) {
    float near_ = min(edges.x, edges.y), pxS = max(fwidth(s.y), 1e-5);
    float gap = seamCover(near_, 0.008, pxS);
    dark = max(dark, 0.86 * gap);
    #ifndef SKIN_PLAIN
    dark += 0.16 * exp(-near_ / 0.007) * clamp(0.02 / pxS, 0.0, 1.0);
    vec3 r = rivets(near_ - 0.028, s.x, 0.036, px);
    dark = max(dark, r.x * 0.8);
    slope += r.zy * vec2(1.0, edges.x < edges.y ? -1.0 : 1.0);
    #endif
    color = mix(color, vec3(0.03), 0.6 * gap);
  }

  if (craftBuild.x < 0.5 && !panel && zone < 2 && whole > 3.5) {
    // Roll marks under the upper joint of a stage's tanks: a scale of degrees, long at the quarters.
    float turn = (s.x / whole + 0.5) * 24.0, step_ = floor(turn + 0.5), quarter = mod(step_, 6.0) < 0.5 ? 1.0 : 0.0;
    float length_ = mix(0.05, 0.13, quarter), at = edges.x - 0.2;
    float tick = seamCover((turn - step_) * whole / 24.0, mix(0.012, 0.022, quarter), max(fwidth(turn) * whole / 24.0, 1e-5))
      * inside(abs(at - 0.5 * length_) - 0.5 * length_, pxV);
    color = mix(color, dot(color, vec3(0.333)) > 0.2 ? vec3(0.03) : vec3(0.6), 0.85 * tick * step(pattern, 1.5)
      // Not where the lettering stands.
      * step(0.45, abs(q.y) / max(length(q.yz), 0.01)));
    metal *= 1.0 - tick;
  }
  #ifndef SKIN_PLAIN
  if (runs && (zone < 2 || zone == 11)) {
    // Shade and a little dirt along the raceway and the feed line that stand on it.
    float w = min(0.22, 0.01146 * whole + 0.012), away = s.x / whole;
    float beside = min(abs(away - 0.31684) * whole - w, abs(away + 0.18316) * whole - 0.55 * w);
    dark = max(dark, 0.34 * exp(-max(beside, 0.0) / (0.32 * w)));
  }
  #endif
  // ---- windows, doors, hatches, stencils
  if (vFeature.z > 0.0 && zone >= 30) {
    vec2 p = vFeature.xy, h = vFeature.zw;
    float upward = panel ? 1.0 : -sign(s.x), pxF = max(length(fwidth(p)), 1e-5) * 0.7071;
    float own = hash21(floor(vec2(s.y - p.y, s.x - p.x) * 8.0 + 0.5) + seed * 13.0);
    vec3 look = normalize(vViewPosition);
    vec3 v = vec3(dot(look, across), dot(look, along), dot(look, normal));
    float glass = 0.0, lit = 0.0;
    vec2 flat_ = vec2(0.0);
    vec3 room = vec3(0.01, 0.013, 0.017);
    if (zone == 30) {
      float d = roundBox(p, h, min(h.x, h.y) * 0.9);
      glass = inside(d, pxF);
      #ifndef SKIN_PLAIN
      room = cabin(p, h, v, upward, own, lit);
      slope += normalize(p + 1e-5) * 0.5 * smoothstep(0.022, 0.016, d) * smoothstep(0.004, 0.01, d);
      vec3 r = rivets(d - 0.034, atan(p.y, p.x) * (h.x + h.y) * 0.5, 0.028, pxF);
      dark = max(dark, r.x);
      #endif
      float frame = inside(d - 0.022, pxF) * (1.0 - glass);
      color = mix(color, vec3(0.55, 0.56, 0.57), frame);
      metal = mix(metal, 1.0, frame); rough = mix(rough, 0.32, frame);
      color = mix(color, vec3(0.012), seamCover(d - 0.004, 0.008, pxF));
      dark = max(dark, 0.45 * seamCover(d - 0.048, 0.002, pxF));
    } else if (zone == 31 || zone == 32) {
      float d = roundBox(p, h, zone == 31 ? min(0.14, 0.3 * min(h.x, h.y)) : 0.03);
      float line_ = boldCover(d, zone == 31 ? 0.007 : 0.005, pxF, 4.0);
      dark = max(dark, 0.85 * line_);
      dark = max(dark, 0.4 * seamCover(d - 0.05, 0.002, pxF));
      #ifndef SKIN_PLAIN
      dark += 0.12 * exp(-abs(d) / 0.006) * clamp(0.012 / pxF, 0.0, 1.0);
      vec2 way = abs(p.x) - h.x > abs(p.y) - h.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      vec3 r = rivets((zone == 31 ? d - 0.03 : d + 0.016), way.x > 0.0 ? p.y : p.x, zone == 31 ? 0.028 : 0.05, pxF);
      dark = max(dark, r.x);
      slope += way.x > 0.0 ? r.yz * sign(p.x) : r.zy * sign(p.y);
      // Paint is knocked off where hands and tools go in: a few flakes at a corner, seen from close by on light paint.
      float flake = texture2D(partNoise, s * 2.6).g, corner_ = length(max(vec2(0.0), abs(p) - h + 0.09));
      float chip = smoothstep(0.66, 0.69, flake) * smoothstep(0.012, 0.002, abs(d + 0.003)) * smoothstep(0.0, 0.03, corner_)
        * clamp(1.6 - pxF / 0.0025, 0.0, 1.0) * step(0.25, dot(color, vec3(0.333))) * (1.0 - step(0.5, pattern));
      color = mix(color, vec3(0.3, 0.31, 0.29), 0.8 * chip); rough = mix(rough, 0.6, chip); coat *= 1.0 - chip;
      if (zone == 31) {
        // Handle in its recess, and the port to look out of.
        float pan = roundBox(p - vec2(0.05 * upward, -0.62 * h.y * aftward), vec2(0.045, 0.1), 0.03);
        color = mix(color, color * 0.35, inside(pan, pxF));
        float grip = roundBox(p - vec2(0.05 * upward, -0.62 * h.y * aftward), vec2(0.012, 0.075), 0.012);
        color = mix(color, vec3(0.5), inside(grip, pxF)); metal = mix(metal, 1.0, inside(grip, pxF));
        dark = max(dark, 0.6 * seamCover(pan, 0.004, pxF));
        vec2 eye = p - vec2(0.52 * h.x * upward, 0.0), size = vec2(0.12, 0.09);
        float d2 = roundBox(eye, size, 0.08);
        glass = inside(d2, pxF);
        room = cabin(eye, size, v, upward, 0.1, lit);
        color = mix(color, vec3(0.5), inside(d2 - 0.016, pxF) * (1.0 - glass));
        dark = max(dark, 0.7 * seamCover(d2 - 0.017, 0.003, pxF));
      }
      #endif
    } else if (zone == 33) {
      // Flight deck: three panes a side, each its own flat sheet between narrow posts, sealed in black, held by a
      // metal frame with its screws; wipers parked on the lower edge.
      vec2 n = vec2(abs(p.x), p.y);
      float w = h.x, l = h.y, post = 0.02;
      float d1 = quad(n, vec2(post, -0.16 * l), vec2(0.44 * w, -0.24 * l), vec2(0.38 * w, 0.62 * l), vec2(post, 0.8 * l), 0.035);
      float d2 = quad(n, vec2(0.44 * w + 2.0 * post, -0.25 * l), vec2(0.84 * w, -0.34 * l), vec2(0.72 * w, 0.24 * l), vec2(0.38 * w + 2.0 * post, 0.58 * l), 0.035);
      float d3 = quad(n, vec2(0.5 * w, -0.84 * l), vec2(0.86 * w, -0.88 * l), vec2(0.85 * w, -0.34 * l - 2.2 * post), vec2(0.46 * w + 2.0 * post, -0.26 * l - 2.2 * post), 0.045);
      float d = min(d1, min(d2, d3));
      glass = inside(d + 0.004, pxF);
      float seal_ = inside(d - 0.012, pxF), frame = inside(d - 0.036, pxF);
      // Black round the panes against glare; beyond the metal it only closes the gaps between them.
      color = mix(color, vec3(0.05, 0.052, 0.056), frame); metal = mix(metal, 0.3, frame); rough = mix(rough, 0.5, frame); pattern *= 1.0 - frame;
      color = mix(color, vec3(0.012), seal_); metal *= 1.0 - seal_; rough = mix(rough, 0.7, seal_); coat *= 1.0 - seal_;
      dark = max(dark, 0.55 * seamCover(d - 0.037, 0.003, pxF));
      #ifndef SKIN_PLAIN
      vec3 r = rivets(d - 0.024, abs(p.x) + p.y, 0.045, pxF);
      dark = max(dark, r.x);
      // Flat glass on a round nose: each pane turns the light its own way.
      vec2 middle = d1 < min(d2, d3) ? vec2(0.21 * w, 0.24 * l) : d2 < d3 ? vec2(0.6 * w, 0.06 * l) : vec2(0.66 * w, -0.6 * l);
      flat_ = vec2((n.x - middle.x) * sign(p.x) / max(whole / 6.2832, 0.4), (n.y - middle.y) / (4.5 * l));
      // What is behind: the coaming and its lit instruments, two seats with their headrests, a dark bulkhead.
      vec2 slant = v.xy / max(v.z, 0.22), near2 = p - slant * 0.35, back = p - slant * 0.95;
      room = vec3(0.012, 0.014, 0.016) + vec3(0.016) * smoothstep(0.6 * l, -1.2 * l, back.y);
      vec2 seat = vec2(abs(back.x) - 0.44, back.y + 0.5 * l);
      room = mix(room, vec3(0.026, 0.027, 0.029), inside(roundBox(seat, vec2(0.21, 0.13), 0.06), 0.03));
      room = mix(room, vec3(0.05, 0.047, 0.042), inside(roundBox(seat - vec2(0.0, 0.03), vec2(0.11, 0.05), 0.04), 0.03));
      room = mix(room, vec3(0.017, 0.017, 0.018), smoothstep(0.3 * l, 0.34 * l, near2.y));
      vec2 screens = vec2(abs(abs(near2.x) - 0.42) - 0.13, near2.y - 0.24 * l);
      lit = inside(roundBox(screens, vec2(0.1, 0.03), 0.01), 0.012) * 0.22;
      // Wipers: an arm and its blade.
      // (Lane B: parked inside the pane: over its edge they frayed the corner of the frame.)
      vec2 a0 = vec2(0.06 * w, 0.73 * l), a1 = vec2(0.33 * w, 0.585 * l), arm = a1 - a0, q2 = n - a0;
      float t2 = clamp(dot(q2, arm) / dot(arm, arm), 0.0, 1.0), wiper = inside(length(q2 - arm * t2) - mix(0.011, 0.006, t2), pxF);
      glass *= 1.0 - wiper; color = mix(color, vec3(0.014), wiper); metal *= 1.0 - wiper; rough = mix(rough, 0.5, wiper);
      #endif
    } else if (zone == 34) {
      // Louvres: pressed slats, dark under each.
      float d = roundBox(p, h, 0.02), in_ = inside(d, pxF), slat = fract(p.y / 0.034), show = clamp(0.03 / pxF - 0.7, 0.0, 1.0);
      dark = max(dark, in_ * mix(0.42, 0.92 * smoothstep(0.45, 0.2, slat * aftward + (aftward < 0.0 ? 1.0 : 0.0)), show));
      slope.y += in_ * show * 0.45 * smoothstep(0.35, 0.6, slat) * aftward;
      dark = max(dark, 0.6 * seamCover(d - 0.012, 0.003, pxF));
    } else if (zone == 35) {
      // Service plate: bare metal, two capped ports and their screws.
      float d = roundBox(p, h, 0.03), in_ = inside(d, pxF);
      vec2 port = vec2(p.x, abs(p.y) - 0.45 * h.y);
      float r1 = length(port), size = 0.34 * min(h.x, h.y);
      color = mix(color, vec3(0.52, 0.52, 0.51), in_); metal = mix(metal, 1.0, in_); rough = mix(rough, 0.38, in_); pattern *= 1.0 - in_;
      float cap = inside(r1 - size, pxF) * in_;
      color = mix(color, liveryColor[2], cap); metal = mix(metal, 0.0, cap);
      dark = max(dark, 0.75 * max(seamCover(d, 0.004, pxF), seamCover(r1 - size, 0.005, pxF) * in_));
      dark = max(dark, 0.6 * inside(length(port) - 0.3 * size, pxF) * in_);
    } else if (zone == 36) {
      // Handhold: a scoop pressed into the skin with a bar across.
      float d = roundBox(p, h, min(h.x, h.y)), in_ = inside(d, pxF);
      dark = max(dark, in_ * 0.85);
      float bar = inside(abs(p.x) - 0.011, pxF) * in_;
      dark *= 1.0 - bar;
      color = mix(color, vec3(0.62, 0.42, 0.04), bar);
      color = mix(color, vec3(0.62, 0.42, 0.04), seamCover(d - 0.014, 0.01, pxF) * 0.9);
    } else if (zone == 37) {
      // Flood slots: a row of round-ended openings into the dark between hull and casing.
      float pitch_ = 0.42, k = clamp(floor(p.y / pitch_ + 0.5), -floor(h.y / pitch_), floor(h.y / pitch_));
      float d = roundBox(vec2(p.x, p.y - k * pitch_), vec2(h.x, 0.13), h.x);
      dark = max(dark, 0.96 * inside(d, pxF)); coat *= 1.0 - inside(d, pxF);
      color *= 1.0 + 0.5 * seamCover(d - 0.008, 0.012, pxF);
    } else if (zone == 38) {
      // Round hatch: a coaming, the lid with its wheel, and the white ring that a rescuer looks for.
      float r = length(p), R = min(h.x, h.y);
      color = mix(color, vec3(0.68), 0.92 * seamCover(r - 0.93 * R, 0.09 * R, pxF));
      dark = max(dark, 0.8 * seamCover(r - 0.78 * R, 0.012, pxF));
      #ifndef SKIN_PLAIN
      slope += p / max(r, 1e-4) * 0.55 * (smoothstep(0.74 * R, 0.76 * R, r) * smoothstep(0.8 * R, 0.78 * R, r) - 0.6 * smoothstep(0.6 * R, 0.64 * R, r) * smoothstep(0.7 * R, 0.66 * R, r));
      float spoke = min(abs(p.x), abs(p.y)), wheel = max(inside(abs(r - 0.32 * R) - 0.016, pxF), inside(spoke - 0.011, pxF) * inside(r - 0.32 * R, pxF));
      dark = max(dark, 0.5 * inside(r - 0.4 * R, pxF));
      color = mix(color, vec3(0.5), wheel); metal = mix(metal, 1.0, wheel); dark *= 1.0 - wheel;
      #endif
    } else if (zone >= 40) {
      int number = zone - 40;
      vec2 cell = vec2(${STENCIL_CELL.width}.0, ${STENCIL_CELL.height}.0), inner = vec2(p.x, p.y);
      // A long box reads along the body, tops of the letters toward the top line; a wide one round the girth.
      vec2 read_ = h.y > h.x ? vec2(p.y, p.x) * sign(s.x) : vec2(p.x * (panel ? vZone.w : 1.0), -p.y);
      vec2 half2 = h.y > h.x ? h.yx : h;
      vec2 at = vec2(read_.x + half2.x, read_.y + half2.y) / (2.0 * half2.y) * (cell.y - 12.0) + 6.0;
      if (all(greaterThan(at, vec2(0.0))) && all(lessThan(at, cell))) {
        vec2 uv = (vec2(mod(float(number), ${STENCIL_CELL.columns}.0), floor(float(number) / ${STENCIL_CELL.columns}.0)) * cell + at) / vec2(${ATLAS.width}.0, ${ATLAS.height}.0);
        float perPixel = pxF * (cell.y - 12.0) / (2.0 * half2.y);
        float ink = clamp((textureLod(lettering, uv, log2(max(perPixel, 1.0))).a - 0.5) * 16.0 / max(perPixel, 0.5) + 0.5, 0.0, 1.0);
        ink *= clamp(2.4 - perPixel * 0.3, 0.0, 1.0) * 0.9;
        bool warning = number == 1 || number == 8 || number == 15 || number == 20;
        float bright = dot(color, vec3(0.3, 0.6, 0.1));
        vec3 shade = bright > 0.22 ? (warning ? vec3(0.5, 0.02, 0.012) : vec3(0.03, 0.032, 0.036)) : (warning ? vec3(0.72, 0.4, 0.03) : vec3(0.6));
        color = mix(color, shade, ink); metal *= 1.0 - ink;
      }
    }
    #ifndef SKIN_PLAIN
    if (zone >= 32 && zone <= 35) {
      // What leaves a vent or a drain runs aft and thins out: a few soft threads, not a stain.
      float behind = -p.y * aftward - h.y, thread = texture2D(partNoise, vec2(p.x * 3.1 + own, own * 7.0)).g;
      float trace_ = smoothstep(0.0, 0.02, behind) * exp(-behind / 0.42) * smoothstep(1.05, 0.6, abs(p.x) / h.x) * smoothstep(0.42, 0.72, thread);
      color *= 1.0 - 0.3 * trace_; rough += 0.18 * trace_; coat *= 1.0 - 0.6 * trace_;
    }
    #endif
    if (glass > 0.0) {
      color = mix(color, room, glass);
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.66) * lit * glass * 0.15;
      rough = mix(rough, 0.05, glass); metal = mix(metal, 0.0, glass); coat = mix(coat, 1.0, glass);
      dark *= 1.0 - glass; slope = mix(slope, flat_, glass); pattern *= 1.0 - glass;
    }
  }

  // ---- stuffs with a pattern of their own
  #ifndef SKIN_PLAIN
  if (pattern > 1.5) {
    // Woven carbon under resin: a twill that only shows near by.
    vec2 t = s / 0.0019;
    float over = step(0.5, fract((floor(t.x) + floor(t.y)) * 0.25)), show = clamp(0.0019 / px - 0.6, 0.0, 1.0);
    color *= 1.0 + (over - 0.5) * 0.45 * show;
    rough += (over - 0.5) * 0.1 * show;
  } else if (pattern > 0.5) {
    Foil film = foilAt(s, px, seed, zone < 2 || zone == 11 || zone == 18 ? 1.0 : 0.0);
    slope += film.slope;
    color *= film.tint;
    rough = film.rough; metal = 0.86;
    dark = max(dark, film.dark);
    color = mix(color, vec3(0.5, 0.3, 0.1), film.tape); metal = mix(metal, 0.1, film.tape); rough = mix(rough, 0.42, film.tape);
  }
  #else
  if (pattern > 0.5 && pattern < 1.5) { rough = 0.46; metal = 0.8; }
  #endif
  #ifndef SKIN_PLAIN
  // ---- wear with a cause: a few streaks from the seams, drawn aft (down, on a standing rocket)
  if (seams > 0.0 && zone < 4) {
    float way = panel ? edges.x : s.y * -aftward, column = panel ? s.x : s.x;
    float lane = floor(column / 0.035), chance = hash21(vec2(lane, floor(V * 0.34) + seed * 50.0));
    float from = fract(V * 0.34 * -aftward + chance), side = abs(fract(column / 0.035) - 0.5) * 2.0;
    float streak = step(0.945, chance) * exp(-from * 7.0) * (1.0 - side * side) * clamp(0.02 / pxU, 0.0, 1.0);
    if (!panel) { color *= 1.0 - 0.13 * streak * (0.5 + grain.g); rough += 0.12 * streak; }
    rough += (cloud.r - 0.5) * 0.04 + (grain.g - 0.5) * 0.03;
  }
  if (craftBuild.x < 0.5 && !panel && family == 1) {
    // The foot of a stage stands in its own fire: scorched from below, in licks, brown before it is black.
    float from = (q.x - craftEnds.y) / max(craftBuild.y, 0.3), lick = texture2D(partNoise, vec2(s.x * 0.7, s.y * 0.11)).g;
    float burnt = smoothstep(-1.5, 0.5, from + (lick - 0.5) * 1.6);
    color *= mix(vec3(1.0), vec3(0.62, 0.52, 0.42), 0.55 * burnt); rough += 0.2 * burnt; coat *= 1.0 - 0.7 * burnt;
  } else if (craftBuild.x > 3.5 && zone < 40) {
    // Dust: thrown up by the wheels, or by the engine on landing; it lies low, and in what faces up.
    float low = craftBuild.x < 4.5 ? smoothstep(1.0, -1.1, q.z / max(craftEnds.z, 0.1)) : smoothstep(-1.2, 0.3, (q.x - craftEnds.y) / max(craftBuild.y, 0.3));
    float lies = smoothstep(0.32, 0.72, cloud.r * 0.5 + grain.g * 0.35 + low * 0.45) * low;
    color = mix(color, craftBuild.x < 4.5 ? vec3(0.3, 0.215, 0.14) : vec3(0.2, 0.195, 0.185), 0.5 * lies);
    rough = mix(rough, 0.9, 0.7 * lies); metal *= 1.0 - 0.6 * lies; coat *= 1.0 - lies;
  }
  if (frosted && !panel && (zone < 2 || zone >= 30 && zone < 39 || zone >= 40 && zone < 72)) {
    // Cold tank: rime up to where the propellant stands, thickest at that line, run down in tears; dull below it,
    // the paint's own gloss above.
    float tear = texture2D(partNoise, vec2(s.x * 0.55, s.y * 0.045 + seed)).g, fine = texture2D(partNoise, s * vec2(1.7, 0.5)).r;
    float level = edges.y / max(edges.x + edges.y, 0.1) - 0.84 + (tear - 0.5) * 0.09;
    float below = smoothstep(0.006, -0.006, level), line_ = exp(-abs(level + 0.012) / 0.02) * below;
    // Foam keeps the cold in; dark paint shows less of it.
    float rime = below * (0.1 + 0.22 * smoothstep(0.4, 0.75, tear * 0.6 + fine * 0.4) + 0.2 * line_)
      * smoothstep(0.02, 0.3, dot(color, vec3(0.333))) * step(paint.coat.x, 0.65);
    // A bright colour is not washed out by it.
    float vivid = max(color.r, max(color.g, color.b)) - min(color.r, min(color.g, color.b));
    color = mix(color, vec3(0.62, 0.68, 0.73), rime * (1.0 - clamp(3.0 * vivid, 0.0, 0.85)));
    rough = mix(rough, 0.78, 0.6 * below); coat *= 1.0 - 0.75 * below;
  }
  #endif
  float soot = paintSoot(q, cloud.g);
  color = mix(color, vec3(0.02, 0.018, 0.016), clamp(soot, 0.0, 0.75));
  rough = mix(rough, 0.9, soot * 0.7); metal *= 1.0 - 0.7 * soot; coat *= 1.0 - soot;

  // The material's own colour tints: white, darker on a wreck.
  diffuseColor.rgb *= color * (1.0 - clamp(dark, 0.0, 0.95));
  roughnessFactor = clamp(rough + 0.25 * dark, 0.045, 1.0);
  metalnessFactor = metal * (1.0 - 0.6 * clamp(dark, 0.0, 1.0));
  skinCoat = clamp(coat, 0.0, 1.0) * (1.0 - clamp(dark * 1.5, 0.0, 1.0));
  #ifndef SKIN_PLAIN
  normal = normalize(normal - slope.x * across - slope.y * along);
  nonPerturbedNormal = normal;
  #endif
}
`;
/** Ambient light and reflections dimmed by the baked openness, as the hero parts do (hero-finishes.ts). */
const OPENNESS = /* glsl */ `
{
  reflectedLight.indirectDiffuse *= skinOpen;
  reflectedLight.directDiffuse *= mix(1.0, skinOpen, 0.35);
  reflectedLight.directSpecular *= mix(1.0, skinOpen, 0.45);
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= skinOpen;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float viewDot = saturate(dot(geometryNormal, geometryViewDir));
    reflectedLight.indirectSpecular *= computeSpecularOcclusion(viewDot, skinOpen, material.roughness);
  #endif
}
`;
/** The outside of a craft. `detail`: 'plain' leaves out what only a near look shows (tier low, far vessels). */
export class SkinMaterial extends T.MeshPhysicalMaterial {
  constructor(
    public look: LiveryLook | null = null,
    public detail: SkinDetail = 'full',
    private glossy = false
  ) {
    super({roughness: 0.4, metalness: 0});
    this.name = 'Craft skin';
    // Only the top tier pays for the second lobe; elsewhere gloss is a smoother base.
    if (glossy) {
      this.clearcoat = 1;
      this.clearcoatRoughness = 0.1;
    }
  }
  onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
    if (!this.look) throw Error('塗装のない外板は描けません');
    Object.assign(shader.uniforms, this.look.uniforms, {partNoise: {value: surfaceNoise()}});
    const define = this.detail === 'plain' ? '#define SKIN_PLAIN\n' : '';
    const lumps = this.glossy ? '\n#define SKIN_LUMPS\nuniform vec4 craftEnds;\n' + FOIL_GLSL : '';
    shader.vertexShader = shader.vertexShader
      // (Lane B: behind the lines by which a pool finds a mesh's place and its paint.)
      .replace(
        '#include <batching_pars_vertex>',
        '#include <batching_pars_vertex>' + PAINT_VERTEX_PARS + VERTEX_PARS + lumps
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + PAINT_VERTEX + VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n' + define + PAINT_FRAGMENT_PARS + LIVERY_UNIFORMS + FRAGMENT_PARS
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + DETAIL)
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= skinCoat;\n#endif'
      )
      .replace('#include <aomap_fragment>', OPENNESS)
      // (Lane G: the lamp of an exhaust, a metre from the skirt, made every edge that looks at it a white dot.)
      .replace('#include <lights_fragment_begin>', SKIN_LIGHTS);
  }
  customProgramCacheKey() {
    return 'craft-skin-' + this.detail + (this.glossy ? '-high' : '');
  }
  copy(source: T.MeshPhysicalMaterial) {
    super.copy(source);
    if (source instanceof SkinMaterial) {
      this.look = source.look;
      this.detail = source.detail;
      this.glossy = source.glossy;
    }
    return this;
  }
}
