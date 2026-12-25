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
import {BUILDS, LIVERY_UNIFORMS, type LiveryLook} from './livery-look.js';
import {ATLAS, EMBLEM, STENCIL_CELL} from './livery-atlas.js';
import {FLOWN_FRAGMENT_PARS, FLOWN_VERTEX, FLOWN_VERTEX_PARS} from './flown-look.js';
import {STUFF, STUFF_GLSL, foreignStuff, withStuffs} from './skin-stuff.js';
import {MARK_GLSL, markLetters} from './mark-letters.js';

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
  bool alone = dot(paintX.xyz, paintX.xyz) < 1e-6;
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
/**
 * Paint keeps its colour however flat one looks along it. The mirror that every smooth surface becomes at the very
 * edge is held back for paint and glass: the coat and the paint under it both turned to sky, and black went grey.
 */
export const GRAZING = /* glsl */ `
#ifdef USE_CLEARCOAT
material.specularF90 = mix(0.22, 1.0, metalnessFactor);
material.clearcoatF90 = 0.48;
#else
material.specularF90 = mix(0.42, 1.0, metalnessFactor);
#endif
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
uniform sampler2D markWordsMap;
${MARK_GLSL}
${FLOWN_FRAGMENT_PARS}
${FOIL_GLSL}
float skinCoat = 0.0, skinOpen = 1.0, skinGap = 0.0;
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
/** Roughness of bare metal on the body of an aeroplane (lane B). */
const BELLY = 0.42;
const DETAIL = /* glsl */ `
{
  // (Distances: a sample outside its sliver reads them far below nothing, and what fades with them would grow past all bounds.)
  vec2 s = vSkin.xy, edges = max(vSkin.zw, vec2(0.0));
  vec3 q = vPaint.xyz;
  int zone = int(vZone.x + 0.5), family = int(vPaintInfo.x + 0.5) & 15;
  int stuff = int(vPaintInfo.x + 0.5) >> 5; // skin-stuff.ts
  bool panel = (int(vPaintInfo.x + 0.5) & 16) == 16; // a wing's skin, not a body's
  // A fairing belongs to the body it grows out of.
  bool wall = zone == 20; // (lane B: the wall between a stage's tanks, else a raised piece like any other)
  if (wall) zone = 3;
  // (Lane B: a raceway is one duct all along; the faired root of a rocket's fin is painted with the fin.)
  if (zone == 3 || zone == 9) {
    if (zone == 9 || stuff != ${STUFF.fin} || vSkin.z > 8.0) family = 1;
    panel = false;
  }
  skinOpen = vZone.y > 0.0 && zone < 80 ? min(vZone.y, 1.0) : 1.0; // (a sample outside its sliver reads anything)
  float strips = max(1.0, abs(vPaintInfo.y)), aftward = vPaintInfo.y < 0.0 ? -1.0 : 1.0, seed = fract(vPaintInfo.z),
    pitch = max(0.2, vPaintInfo.w);
  int extras = int(vPaintInfo.z); // 1 cold tank, 2 a raceway and a feed line run over it
  bool frosted = SKIN_KIND < 0.5 && (extras & 1) == 1 && stuff == 0, runs = (extras & 2) == 2;

  // Directions on the surface, in view space: along the part's Y, and across it.
  vec3 along = vAlong - normal * dot(vAlong, normal);
  along = normalize(dot(along, along) > 1e-6 ? along : vec3(normal.y, normal.z, normal.x));
  vec3 across = cross(along, normal) * (panel ? vZone.w : 1.0);
  vec2 slope = vec2(0.0); // of the surface toward (across, along)

  // Panel coordinates: U counts strips (round a body, down a wing's chord), V frames (along a body, along the span).
  float whole = vZone.z > 0.0 ? vZone.z : 6.2832 * craftBuild.y;
  // (Lane B: of the whole chord, before a flap too, or the lines down the wing would break off at every flap's end.)
  float chord = panel && vZone.z > 0.0 ? vZone.z : max(edges.x + edges.y, 0.05);
  float stripWide = panel ? chord / strips : whole / strips;
  float U = panel ? edges.x / chord * strips : (s.x / whole + 0.5) * strips;
  float V = (panel ? s.x : s.y) / pitch;
  float pxU = max(fwidth(U) * stripWide, 1e-5), pxV = max(fwidth(V) * pitch, 1e-5), px = max(pxU, pxV);

  if (!panel) {
    // Where a stripe stops: on what stands out of the skin or is let into it, a hand before a joint.
    bool out_ = zone > 1 && zone != 9 && zone != 11 && zone != 18 || zone == 11 && edges.x > 8.0;
    float end_ = zone < 2 || zone == 11 || zone == 18 ? stuff == 1 ? 0.21 : 0.07 : 0.0;
    liveryBreak = out_ ? 1.0 : clamp(0.5 + (end_ - min(edges.x, edges.y)) / max(fwidth(s.y), 1e-5), 0.0, 1.0) * step(0.001, end_);
  }
  Paint paint = liveryPaint(q, vPaint.w, family, zone == 4 || zone == 2 ? 0.0 : 1.0);
  vec3 color = paint.color;
  float rough = paint.coat.x, metal = paint.coat.y, coat = paint.coat.z, dark = 0.0, seams = 1.0;
  float pattern = paint.coat.w;

  bool ship_ = SKIN_KIND > 1.5 && SKIN_KIND < 2.5 && !panel;
  // (The plating of a ship is one side from bow to stern: its dirt goes by the ship, not by the piece.)
  vec2 lies_ = ship_ ? vec2(q.z + 0.45 * abs(q.y), q.x) : s;
  vec4 cloud = texture2D(partNoise, lies_ * vec2(0.21, 0.17) + (ship_ ? 0.0 : seed));
  #ifndef SKIN_PLAIN
  vec4 grain = texture2D(partNoise, lies_ * 2.3);
  #else
  vec4 grain = vec4(0.5);
  #endif

  // Wings are painted, also where the hull is bare metal: grey, half matt. Only the leading edge is polished.
  if (panel && metal > 0.5 && pattern < 0.5 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5) {
    color = vec3(0.4, 0.415, 0.43); metal = 0.0; rough = 0.44; coat = 0.12;
  }
  // (Lane B: the bare belly of an aeroplane is brushed sheet, not a mirror: one saw no form in it, only the hall.)
  bool belly_ = SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && !panel && metal > 0.5 && pattern < 0.5 && (zone < 2 || zone == 3);
  if (belly_) rough = max(rough, ${BELLY.toFixed(2)});
  // Its fairings are glass fibre, painted grey: only sheet and edges are bare.
  if (belly_ && zone == 3 && edges.x < 8.0) {
    color = vec3(0.25, 0.262, 0.275) * (1.0 + 0.05 * (cloud.g - 0.5)); metal = 0.0; rough = 0.46; coat = 0.15; belly_ = false;
  }
  // The decks of a ship are laid with grit under grey-green paint, to a hand from the edge.
  if (SKIN_KIND > 1.5 && SKIN_KIND < 2.5 && !panel && (zone < 2 || zone >= 30 && zone < 39) && family == 1) {
    float deck = smoothstep(0.9, 0.93, vPaint.w);
    color = mix(color, vec3(0.115, 0.15, 0.14) * (0.88 + 0.24 * grain.g), deck);
    rough = mix(rough, 0.9, deck); metal *= 1.0 - deck; coat *= 1.0 - deck; pattern *= 1.0 - deck;
  }
  if (SKIN_KIND > 1.5 && SKIN_KIND < 3.5 && liveryWet >= 0.0) {
    // Under water: a dull red that wears off by itself, chalky where it dried, with a beard of weed along the line.
    vec4 weed = texture2D(partNoise, vec2(q.x * 0.9, q.z * 0.12)), chalk = texture2D(partNoise, vec2(q.x * 0.21, q.z * 0.35));
    float beard = smoothstep(0.0, 0.03, liveryWet) * exp(-liveryWet / (0.05 + 0.32 * smoothstep(0.35, 0.75, weed.g)));
    color *= 1.0 + 0.3 * (chalk.g - 0.5); color = mix(color, vec3(0.05, 0.055, 0.026), (0.3 + 0.55 * liveryWear) * beard);
    color = mix(color, vec3(0.3, 0.27, 0.23), 0.12 * smoothstep(0.55, 0.75, chalk.r));
    rough = 0.86; coat = 0.0;
  }
  // ---- what is not painted
  if (zone == 2) { color = vec3(0.21, 0.26, 0.15); rough = 0.6; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 4) { color = vec3(0.022, 0.023, 0.025); rough = 0.72; metal = 0.0; coat = 0.0; seams = 0.0; pattern = 0.0; }
  else if (zone == 5 && SKIN_KIND < 1.5) {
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
  // How much of its past a craft shows: none as it left the works, and enough to be seen from the first flights on.
  float past_ = smoothstep(0.0, 0.03, liveryWear) * min(1.0, 0.3 + 1.35 * liveryWear);
${STUFF_GLSL}  // What is no part of a hull or a wing (fairings, housings, runs) has no girth to divide into panels.
  if (vZone.z <= 0.0) seams = 0.0;
  // The rounded end of a rover's box is pressed in one piece.
  if (zone == 1 && SKIN_KIND > 3.5) seams = 0.0;
  // The radome of a big aircraft: one shell without panels, screwed on round its edge, with strips on it that lead
  // lightning past the antenna to the hull.
  float radome = 0.0;
  if (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && craftBuild.y > 1.1 && family == 1 && !panel && (zone < 2 || zone >= 30 && zone != 39)) {
    float ends = 0.36 * craftEnds.x, off = q.x - ends, pxA = max(fwidth(q.x), 1e-5), pxS = max(fwidth(s.x), 1e-5), turn = s.x / whole_ * 10.0;
    // (Behind it, which is most of the craft, there is nothing of it to draw.)
    if (off < 0.3 + 2.0 * pxA) {
    radome = inside(off, pxA);
    seams *= 1.0 - radome;
    // Glass fibre is painted, on a polished hull too.
    color = mix(color, liveryColor[0] * 0.8, radome * step(0.5, metal)); metal *= 1.0 - radome; coat = mix(coat, 0.4, radome);
    rough = mix(rough, 0.42, radome); color *= 1.0 - (stuff > 0 && craftBuild.y > 2.0 ? vec3(0.55, 0.53, 0.52) : vec3(0.035)) * radome;
    dark = max(dark, 0.8 * seamCover(off, 0.007, pxA) * max(1.0, min(0.6 * pxA / 0.007, 3.0)));
    #ifndef SKIN_PLAIN
    vec3 bolts = rivets(abs(off) - 0.03, s.x, 0.055, max(pxA, 1e-5));
    dark = max(dark, bolts.x);
    #endif
    float strip_ = seamCover((fract(turn) - 0.5) * whole_ / 10.0, 0.005, pxS)
      * radome * inside(0.17 * ends - q.x, pxA) * inside(q.x - 0.93 * ends, pxA);
    color = mix(color, vec3(0.5, 0.49, 0.46), strip_); metal = mix(metal, 0.9, strip_); rough = mix(rough, 0.4, strip_);
    }
  }
  // Film is laid in sheets of its own (foil.ts).
  if (pattern > 0.5 && pattern < 1.5) seams = 0.0;
  if (zone == 7 && family == 2 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && abs(q.y) > 0.8 * craftBuild.w) {
    // Navigation light let into the front of the wing's tip: red to port, green to starboard.
    float lens = inside(max(edges.x - 0.16, 0.02 - edges.x), px);
    vec3 lamp_ = q.y > 0.0 ? vec3(0.5, 0.012, 0.01) : vec3(0.01, 0.34, 0.09);
    color = mix(color, lamp_, lens); rough = mix(rough, 0.06, lens); metal *= 1.0 - lens; coat = mix(coat, 1.0, lens);
    totalEmissiveRadiance += lamp_ * 0.8 * lens;
  }
  float dusk_ = (1.0 - smoothstep(0.08, 0.22, max(color.r, max(color.g, color.b)))) * (1.0 - metal) * (1.0 - liveryInk);
  // ---- how the skin is put together
  if (seams > 0.0 && skinPanel.y > 0.0) {
    float strip = floor(U), run = skinPanel.y;
    // Riveted panels run two to four frames; plates and tiles all alike, half a length off their neighbours.
    float long_ = skinPanel.z > 0.75 ? (SKIN_KIND < 1.5 ? 4.0 + floor(hash21(vec2(strip, seed * 61.0)) * 4.99) : 2.0 + floor(hash21(vec2(strip, seed * 61.0)) * 2.99)) : run;
    float shift = skinPanel.z > 0.75 ? floor(hash21(vec2(strip + 0.5, seed * 37.0)) * long_) : mod(strip, 2.0) * skinPanel.z * run;
    float P = (V + shift) / long_, piece = floor(P);
    float dU = (U - floor(U + 0.5)) * stripWide, dV = (P - floor(P + 0.5)) * long_ * pitch;
    float mine = hash21(vec2(strip * 3.1 + seed * 17.0, piece));
    // Each sheet took the paint, or the rolling mill, a little differently. On a transport, seen whole from far off, the
    // sheets are small and white takes little shade: there they differ more, and so do the sections of its barrel.
    float vast_ = SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && !panel ? smoothstep(1.1, 2.2, craftBuild.y) * past_ : 0.0;
    color *= 1.0 - 0.09 * vast_ * (1.0 - metal) * (1.0 - liveryInk);
    float vary = (mine - 0.5) * seams * (pattern > 0.5 ? 0.3 : 1.0);
    color *= 1.0 + vary * mix((SKIN_KIND < 0.5 ? 0.13 : ship_ ? 0.02 + 0.02 * past_ : SKIN_KIND > 1.5 ? 0.05 : 0.02 + (panel ? 0.12 : 0.2) * past_ + 0.3 * vast_) + 0.95 * dusk_ * past_ + (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 ? 0.02 : 0.11) * liveryWear, 0.02, metal);
    rough += vary * 0.35 * dusk_ * past_ + vary * mix((SKIN_KIND < 0.5 ? 0.34 : SKIN_KIND > 1.5 ? 0.07 + (ship_ ? 0.03 : 0.2) * past_ : panel ? 0.05 + 0.12 * past_ : 0.16 + 0.12 * past_) + 0.2 * liveryWear, 0.015, metal);
    // A sheet or two of a craft that has been about was replaced, and has not faded with the rest.
    float fresh = step(0.965, hash21(vec2(mine, seed + 3.3))) * liveryWear * seams * (1.0 - metal) * step(pattern, 0.5);
    color *= 1.0 + (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 ? 0.0 : 0.07) * fresh;
    // Where a hull tapers, lines along it run together and break from facet to facet: there they give way.
    float lengthwise = panel ? 1.0 : 1.0 - 0.8 * smoothstep(0.25, 1.1, length(vec2(dFdx(vZone.z), dFdy(vZone.z))) / max(length(vec2(dFdx(s.y), dFdy(s.y))), 1e-6));
    if (SKIN_KIND < 1.5) {
      // Between hull and rivet: every barrel, every section came from another batch, a shade warmer or cooler, a shade
      // duller; and the frames behind the sheet show through it as faint lines, the stringers fainter still.
      float barrel = hash21(vec2(floor(panel ? P : (V + 0.13) / max(run, 1.0)) * 1.7, seed * 23.0)) - 0.5;
      color *= 1.0 + barrel * (panel ? 0.0 : SKIN_KIND > 0.5 ? 0.015 + 0.13 * vast_ : 0.17) * seams * (1.0 - metal) * vec3(1.04, 1.0, 0.94);
      rough += barrel * (SKIN_KIND < 0.5 ? 0.26 : 0.08) * seams * (1.0 - metal);
      float frame_ = abs(V - floor(V + 0.5)) * pitch, rib_ = abs(U * 2.0 - floor(U * 2.0 + 0.5)) * 0.5 * stripWide;
      float seen_ = (1.0 - metal) * seams * step(pattern, 0.5);
      color *= 1.0 - seen_ * ((SKIN_KIND < 0.5 ? 0.085 : 0.05) * smoothstep(0.055, 0.01, frame_) * min(1.0, 0.05 / pxV) + (SKIN_KIND < 0.5 ? 0.045 : 0.018) * lengthwise * smoothstep(0.03, 0.006, rib_) * min(1.0, 0.02 / pxU));
    }
    float weld = skinSeam.z, bold = SKIN_KIND < 1.5 ? 1.8 : 1.3,
      gap = max(lengthwise * boldCover(dU, skinSeam.x, pxU, bold), boldCover(dV, skinSeam.x, pxV, bold)) * seams;
    // (Never black: a gap in paint is a darker shade of it.)
    dark = max(dark, gap * min(skinSeam.y, 0.48));
    if (SKIN_KIND < 0.5 && !panel) {
      // The barrels of a tank meet in a thicker land, milled a little brighter, with its two edges.
      float land = inside(abs(dV) - 0.05, pxV);
      color *= 1.0 - 0.13 * land; rough -= 0.1 * land;
      dark = max(dark, 0.2 * seams * seamCover(abs(dV) - 0.05, 0.003, pxV));
    }
    #ifdef SKIN_PLAIN
    if (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && !panel && craftBuild.y > 0.9) {
      // Where the sections of a fuselage were joined: a butt strap all round. (Drawn only where
      // it does not stand on the skin itself: skin-structure.ts.)
      float bay_ = V * pitch / 3.0, dJ = (bay_ - floor(bay_ + 0.5)) * 3.0;
      dark = max(dark, seams * 0.62 * seamCover(dJ, 0.006, pxV) * max(1.0, min(0.5 * pxV / 0.006, 2.5)));
      color *= 1.0 - 0.028 * seams * inside(abs(dJ) - 0.055, pxV);
    }
    #endif
    #ifndef SKIN_PLAIN
    // A gap shades a finger's breadth of its edge; a weld is a low bead with a duller skin.
    float lip = min(abs(dU), abs(dV));
    dark += seams * (1.0 - weld) * 0.1 * exp(-lip / 0.004) * clamp(0.01 / px, 0.0, 1.0);
    rough += weld * 0.12 * gap;
    float bead = weld * clamp(0.016 / px - 0.6, 0.0, 1.0) * 0.16 * seams;
    vec2 local = vec2(clamp(dU / skinSeam.x, -1.0, 1.0), clamp(dV / skinSeam.x, -1.0, 1.0));
    vec2 rise = sin(local * 3.1416) * bead * vec2(1.0, 1.0);
    // The sheet bends between the frames and stringers it is fastened to, each bay by its own amount.
    float bays = 2.0, bayU = U * bays, bay = hash21(vec2(floor(bayU) + seed * 91.0, floor(V)));
    vec2 arch = sin(3.1416 * fract(vec2(V, bayU)));
    vec2 wave = vec2(sin(6.2832 * fract(bayU)), sin(6.2832 * fract(V))) * arch * arch;
    vec2 sway = (cloud.ra - 0.5) * 0.9;
    float bend = skinPanel.x * seams * clamp(1.6 - px / (0.16 * pitch), 0.0, 1.0);
    vec2 g = -wave * bend * (0.35 + 1.1 * bay) - sway * bend + rise;
    // Riveted: flush rows on both sides of a seam; the skin between is calm.
    if (skinSeam.w > 0.0 && pxU + pxV < 0.09) {
      float rowU = abs(dU) - 0.014, rowV = abs(dV) - 0.014;
      bool alongRun = abs(rowU) < abs(rowV);
      vec3 r = alongRun ? rivets(rowU, V * pitch, skinSeam.w, pxU) : rivets(rowV, U * stripWide, skinSeam.w, pxV);
      dark = max(dark, r.x * 0.7 * seams);
      g += (alongRun ? r.yz : r.zy) * seams;
    }
    if (SKIN_KIND > 4.5) {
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
      float bind = (1.0 - liveryMarked) * cloth * inside(min(abs(dU), abs(dV)) - 0.028, px);
      color = mix(color, vec3(0.62, 0.47, 0.2), 0.75 * bind); rough = mix(rough, 0.34, bind); metal = mix(metal, 0.6, bind);
      dark = max(dark, 0.3 * cloth * seamCover(min(abs(dU), abs(dV)) - 0.028, 0.003, px));
    }
    slope += panel ? vec2(g.y, -g.x) : g;
    #endif
    if (weld < 0.5 && SKIN_KIND > 2.5 && SKIN_KIND < 3.5) rough += mine > 0.9 ? 0.03 : 0.0;
  }

  // ---- (lane B) the bare leading edge of an aeroplane's wing is a piece of its own, screwed on along either side
  if (panel && SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && (zone < 2 || zone == 5) && whole > 0.3) {
    float off5 = edges.x - 0.06 * whole;
    dark = max(dark, 0.62 * boldCover(off5, 0.0035, pxU, 2.0));
    #ifndef SKIN_PLAIN
    dark = max(dark, 0.7 * rivets(off5 - 0.014, s.x, 0.04, pxU).x);
    #endif
  }

  // Round the engine of a small aeroplane dark paint is matt, against the heat: with a gloss every bend from the hull to its
  // tail throws a crumpled light.
  if (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && craftBuild.y < 1.0 && family == 1 && !panel && (zone < 2 || zone == 3 || zone >= 30 && zone < 39)) {
    float heat_ = dusk_ * smoothstep(0.52, 0.62, q.x / craftBuild.z);
    rough = mix(rough, max(rough, 0.68), heat_); coat *= 1.0 - 0.92 * heat_;
  }
  // ---- (lane B) the edge of a fairing or a fillet on the hull: a gap, and a row of screws on either edge
  if (zone == 3) {
    float dark3 = max(seamCover(edges.x, 0.005, max(fwidth(edges.x), 1e-5)), seamCover(edges.y, 0.005, max(fwidth(edges.y), 1e-5)));
    dark = max(dark, 0.5 * dark3);
    #ifndef SKIN_PLAIN
    vec3 r1 = rivets(edges.x - 0.022, s.y, 0.04, px), r2 = rivets(edges.y - 0.022, vZone.z > 0.0 ? s.x : s.y, 0.04, px);
    if (edges.x < 0.03 && edges.y < 0.03) { r1 = vec3(0.0); r2 = vec3(0.0); }
    dark = max(dark, 0.8 * max(r1.x, r2.x));
    #endif
  }
  #ifndef SKIN_PLAIN
  if (zone == 3 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && min(edges.x, edges.y) > 0.05 && edges.x + edges.y > 1.6 && vZone.z > 0.0) { // (lane B: a fairing over the hull; a fillet has joints on both its sides instead)
    // A large fairing is made of panels too, each screwed on along its edges.
    vec2 cell3 = vec2(edges.x / 1.1, s.y / 1.5), off3 = (cell3 - floor(cell3 + 0.5)) * vec2(1.1, 1.5);
    float tone3 = hash21(floor(cell3) + 5.1) - 0.5;
    color *= 1.0 + (belly_ ? 0.09 : 0.02) * tone3; rough += 0.16 * tone3;
    float more3 = belly_ ? 1.8 : 1.4;
    dark = max(dark, (belly_ ? 0.6 : 0.42) * max(boldCover(off3.x, 0.0035, max(fwidth(edges.x), 1e-5), more3), boldCover(off3.y, 0.0035, max(fwidth(s.y), 1e-5), more3)));
    dark = max(dark, 0.7 * rivets(abs(off3.x) - 0.022, s.y, 0.045, px).x);
  }
  if (zone == 3 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && vZone.z <= 0.0 && max(edges.x, edges.y) < 8.0 && edges.x + edges.y > 0.35) {
    // The fillet round a wing's root is made in lengths, butted: a joint across it from the hull's side to the wing's.
    float long5 = 1.7, piece5 = s.y / long5, off5b = (piece5 - floor(piece5 + 0.5)) * long5, px5 = max(fwidth(s.y), 1e-5);
    float tone5 = hash21(vec2(floor(piece5), seed * 19.0)) - 0.5;
    color *= 1.0 + (belly_ ? 0.09 : 0.025) * tone5; rough += 0.14 * tone5;
    dark = max(dark, (belly_ ? 0.6 : 0.42) * boldCover(off5b, 0.004, px5, belly_ ? 1.8 : 1.4));
    dark = max(dark, 0.7 * rivets(abs(off5b) - 0.022, edges.x, 0.045, max(px5, 1e-5)).x);
  }
  if (zone == 3 && vZone.z <= 0.0 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && (craftBuild.y > 2.0 ? stuff == ${STUFF.wing} && q.x < 0.7 * craftBuild.z && paint.ground > 0.5 : liveryInk < 0.5)) {
    float big3 = step(2.0, craftBuild.y); vec2 sheet3 = mix(vec2(0.62, 1.05), vec2(1.3, 2.6), big3);
    // The box over the wing of a large aircraft is as big as a house, and built like one: sheets in rows, lapped and
    // screwed, no two of quite one gloss; along its crown one may walk.
    float round3 = mix(atan(q.y, max(q.z, -0.3) + 0.7) * 1.5 * max(craftEnds.z, 0.6), atan(q.y, max(q.z, 0.05) + 0.4) * craftEnds.z, big3), row3 = floor(round3 / sheet3.x + 0.5);
    vec2 at3 = vec2(round3 / sheet3.x + 0.5, q.x / sheet3.y + 0.5 * mod(row3, 2.0)), of3 = (at3 - floor(at3 + 0.5)) * sheet3;
    float px3 = max(length(vec2(length(dFdx(q)), length(dFdy(q)))) * 0.7071, 1e-5), room3 = inside(mix(0.004, 0.16, big3) - min(edges.x, edges.y), px3);
    // (Each lot from seam to seam: a shade that changes beside its seam is a stain on the paint, not a sheet.)
    float lot3 = hash21(floor(at3) + 11.3) - 0.5, joint3 = min(abs(of3.x), abs(of3.y));
    color *= 1.0 + room3 * 0.16 * lot3; rough += room3 * mix(0.12, 0.26, big3) * lot3;
    // (A lap strip under each joint across, a shade paler.)
    color *= 1.0 + big3 * room3 * 0.1 * inside(abs(of3.y) - 0.07, px3);
    // (Each way by its own pixel: looked at along the skin a sheet would keep its shade and lose its seam.)
    dark = max(dark, room3 * mix(0.6, 0.42, big3) * max(boldCover(of3.x, 0.005, mix(max(fwidth(round3), 1e-5), px3, big3), mix(3.0, 2.0, big3)), boldCover(of3.y, 0.005, mix(max(fwidth(q.x), 1e-5), px3, big3), mix(3.0, 2.0, big3))));
    dark = max(dark, room3 * 0.8 * max(rivets(abs(of3.x) - 0.026, q.x, 0.06, px3).x, rivets(abs(of3.y) - 0.045, round3, 0.06, px3).x));
    dark = max(dark, room3 * 0.12 * inside(joint3 - 0.03, px3));
    float walk3 = big3 * room3 * smoothstep(0.86, 0.93, vPaint.w), wide3 = abs(q.y) - 0.42;
    color = mix(color, vec3(0.07, 0.072, 0.076) * (0.8 + 0.5 * grain.g), walk3 * inside(wide3, px3)); rough = mix(rough, 0.94, walk3 * inside(wide3, px3));
    color = mix(color, vec3(0.6, 0.6, 0.58), 0.8 * walk3 * seamCover(wide3 - 0.07, 0.05, px3));
  }
  if (extras >= 4 && zone < 2) {
    // A payload fairing: shells of sandwich, their acoustic blankets held by plugs in rows. (Door, vents
    // and latches stand out of the skin: skin-shell.ts.)
    vec2 sheet = vec2(s.x / 0.92, s.y / 1.55 + 0.5 * mod(floor(s.x / 0.92), 2.0)), of4 = (sheet - floor(sheet + 0.5)) * vec2(0.92, 1.55);
    float tone4 = hash21(floor(sheet) + 2.7) - 0.5;
    // (A little under white, or no sheet could be paler than its neighbour.)
    color *= 0.84 + 0.36 * tone4; rough += 0.44 * tone4;
    dark = max(dark, 0.46 * max(boldCover(of4.x, 0.005, pxU, 3.0), boldCover(of4.y, 0.005, max(fwidth(s.y), 1e-5), 3.0)));
    // Rain and the hands of those who closed it: it runs from the joints down.
    float run4 = smoothstep(0.42, 0.7, texture2D(partNoise, vec2(s.x * 1.9, s.y * 0.05)).g) * exp(-(of4.y > 0.0 ? 1.55 - of4.y : -of4.y) / 0.5);
    color *= 1.0 - 0.2 * past_ * run4 * vec3(0.8, 0.92, 1.0); rough += 0.2 * past_ * run4;
    vec2 plug = vec2(s.x, s.y + 0.21 * mod(floor(s.x / 0.42), 2.0)) / 0.42; float lot4 = hash21(floor(plug) + 4.4); plug = (fract(plug) - 0.5) * 0.42;
    float r4 = length(plug) + 0.012 * lot4, keep4 = step(0.09, min(abs(of4.x), abs(of4.y)));
    color *= 1.0 - (0.05 + 0.06 * lot4) * keep4 * inside(r4 - 0.03, px); rough += 0.12 * keep4 * inside(r4 - 0.03, px);
    dark = max(dark, 0.2 * keep4 * seamCover(r4 - 0.03, 0.003, px));
  }
  #endif
  // ---- the joint to the next part: a flush gap, its screws, a breath of shade
  if (!panel && (zone < 2 || zone == 11 || zone == 18) && edges.x + edges.y > 0.02) {
    float near_ = min(edges.x, edges.y), pxS = max(fwidth(s.y), 1e-5);
    float gap = seamCover(near_, 0.008, pxS);
    dark = max(dark, 0.55 * gap);
    #ifndef SKIN_PLAIN
    dark += 0.16 * exp(-near_ / 0.007) * clamp(0.02 / pxS, 0.0, 1.0);
    vec3 r = rivets(near_ - 0.028, s.x, 0.036, px);
    dark = max(dark, r.x * 0.8);
    slope += r.zy * vec2(1.0, edges.x < edges.y ? -1.0 : 1.0);
    #endif
    color = mix(color, color * 0.4, 0.6 * gap);
  }

  if (SKIN_KIND < 0.5 && !panel && zone < 2 && whole > 3.5 && stuff < 2) {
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
      // (Only where the reveal is wider than a pixel: aslant it was a row of black and white dots.)
      slope += normalize(p + 1e-5) * 0.5 * smoothstep(0.022, 0.016, d) * smoothstep(0.004, 0.01, d) * clamp(0.014 / pxF - 1.0, 0.0, 1.0);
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
      float line_ = 0.62 * boldCover(d, zone == 31 ? 0.007 : 0.006, pxF, 2.4);
      dark = max(dark, 0.85 * line_);
      dark = max(dark, 0.4 * seamCover(d - 0.05, 0.002, pxF));
      #ifndef SKIN_PLAIN
      // Where hands have been: a film of grease and dust round the edge that is opened, thickest at the catch.
      float grip_ = exp(-abs(d) / 0.05) * smoothstep(0.35, 0.75, cloud.g * 0.5 + grain.g * 0.5 + 0.35 * exp(-length(p - vec2(0.0, -h.y * aftward)) / 0.2));
      color *= 1.0 - liveryWear * 0.42 * grip_ * vec3(0.85, 0.95, 1.0); rough += 0.25 * liveryWear * grip_; coat *= 1.0 - 0.7 * liveryWear * grip_;
      #endif
      #ifndef SKIN_PLAIN
      dark += 0.12 * exp(-abs(d) / 0.006) * clamp(0.012 / pxF, 0.0, 1.0);
      vec2 way = abs(p.x) - h.x > abs(p.y) - h.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      vec3 r = rivets((zone == 31 ? d - 0.03 : d + 0.016), way.x > 0.0 ? p.y : p.x, zone == 31 ? 0.028 : 0.05, pxF);
      dark = max(dark, r.x);
      slope += way.x > 0.0 ? r.yz * sign(p.x) : r.zy * sign(p.y);
      // Paint is knocked off where hands and tools go in: a few flakes at a corner, seen from close by on light paint.
      float flake = texture2D(partNoise, s * 2.6).g, corner_ = length(max(vec2(0.0), abs(p) - h + 0.09));
      float chip = smoothstep(0.75 - 0.2 * liveryWear, 0.78 - 0.2 * liveryWear, flake) * smoothstep(0.012, 0.002, abs(d + 0.003)) * smoothstep(0.0, 0.03, corner_)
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
      // A pane of a flight deck where one does not see through it (lane E: skin-flightdeck.ts, tier low).
      glass = 1.0; room = vec3(0.012, 0.014, 0.016);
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
    } else if (zone >= 80) {
      // What the player put on: words, the flag, a roundel, a stripe, a warning. p reads along x, up is y.
      int what = zone - 80, code = int(vZone.y + 0.5), slot = (code >> 6) & 7, flags = (code >> 9) & 3;
      vec3 ink = liveryColor[min(slot, 4)];
      float cover = 0.0, box_ = max(abs(p.x) - h.x, abs(p.y) - h.y);
      if (what < 3) cover = markWords(markWordsMap, code, p, h, pxF);
      else if (what == 3) {
        vec2 at = vec2(${EMBLEM.x + EMBLEM.w / 2}, ${EMBLEM.y + EMBLEM.h / 2}) + vec2(p.x, -p.y) * float(${EMBLEM.h}) / (2.0 * h.y);
        float perPixel = pxF * float(${EMBLEM.h}) / (2.0 * h.y);
        vec4 field = textureLod(lettering, at / vec2(${ATLAS.width}, ${ATLAS.height}), log2(max(perPixel, 1.0)));
        vec2 two = clamp((field.rb - 0.47) * 16.0 / max(perPixel, 0.5) + 0.5, 0.0, 1.0);
        cover = box_ < 0.02 ? two.x : 0.0;
        if (slot != 2 && distance(liveryColor[2], color) > 0.16) ink = mix(ink, liveryColor[2], two.y);
      } else if (what == 4) {
        // Three rounds: the ink, white, and the livery's third colour (its second where the ink is that).
        float r = length(p);
        cover = inside(r - h.y, pxF);
        ink = mix(ink, slot == 3 ? liveryColor[1] : liveryColor[3], inside(r - 0.7 * h.y, pxF));
        ink = mix(ink, slot == 2 ? liveryColor[1] : liveryColor[2], inside(r - 0.38 * h.y, pxF));
      } else if (what == 5) cover = inside(box_, pxF);
      else {
        // A warning triangle: yellow, its edge and its sign black.
        vec2 q3 = vec2(abs(p.x), p.y + 0.94 * h.y) / (2.0 * h.y);
        float slant = dot(q3 - vec2(0.55, 0.0), normalize(vec2(0.92, 0.52))), tri = max(slant, -q3.y) - 0.03, s3 = pxF / (2.0 * h.y);
        cover = inside(tri, s3);
        ink = mix(vec3(0.015), vec3(0.75, 0.47, 0.02), inside(tri + 0.075, s3));
        float sign_ = min(roundBox(q3 - vec2(0.0, 0.42), vec2(0.05 + 0.1 * (q3.y - 0.42), 0.17), 0.03), length(q3 - vec2(0.0, 0.17)) - 0.055);
        ink = mix(ink, vec3(0.015), inside(sign_, s3));
      }
      // Where it cannot be: red, over all of its room.
      if ((flags & 2) != 0) { ink = vec3(0.72, 0.03, 0.02); cover = max(cover, 0.28 * inside(box_, pxF)); }
      color = mix(color, ink, cover);
      metal *= 1.0 - cover; pattern *= 1.0 - step(0.5, cover); rough = mix(rough, min(liveryCoat[0].x, 0.5), cover);
      dark *= 1.0 - 0.6 * cover;
      if ((flags & 1) != 0) {
        // The one in the hand: its corners are marked.
        vec2 corner = abs(p) - h + min(0.3 * h.y, 0.12);
        float line_ = inside(abs(box_ - 0.012 - 2.0 * pxF) - max(0.0025, 1.1 * pxF), pxF) * step(0.0, min(corner.x, corner.y));
        color = mix(color, vec3(0.0), line_);
        totalEmissiveRadiance += ((flags & 2) != 0 ? vec3(1.6, 0.12, 0.08) : vec3(0.1, 1.1, 1.5)) * line_;
      }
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
        ink *= clamp(3.4 - perPixel * 0.62, 0.0, 1.0) * 0.97;
        bool warning = number == 1 || number == 8 || number == 15 || number == 20;
        float bright = dot(color, vec3(0.3, 0.6, 0.1));
        vec3 shade = bright > 0.22 ? (warning ? vec3(0.5, 0.02, 0.012) : vec3(0.03, 0.032, 0.036)) : (warning ? vec3(0.72, 0.4, 0.03) : vec3(0.6));
        color = mix(color, shade, ink); metal *= 1.0 - ink;
      }
    }
    #ifndef SKIN_PLAIN
    if (zone >= 32 && zone <= 35) {
      // What leaves a vent or a drain runs aft and thins out: a few soft threads, not a stain.
      // (How far its patch goes on behind it is carried by the openness, over 1: the threads are gone by then.)
      float behind = -p.y * aftward - h.y, run_ = max(vZone.y - 1.0, 0.05), share_ = max(behind, 0.0) / run_;
      float thread = texture2D(partNoise, vec2(p.x * 2.3 + own + 0.05 * behind, own * 7.0 + 0.12 * behind)).g;
      float trace_ = 1.7 * past_ * smoothstep(0.0, 0.02, behind) * exp(-2.0 * share_) * smoothstep(1.0, 0.55, share_)
        * smoothstep(1.05, 0.55, abs(p.x) / h.x) * smoothstep(0.38, 0.7, thread);
      trace_ = min(trace_, 1.0);
      color *= 1.0 - 0.5 * trace_ * vec3(0.72, 0.9, 1.0); rough += 0.2 * trace_; coat *= 1.0 - 0.7 * trace_;
    }
    #endif
    if (glass > 0.0) {
      color = mix(color, room, glass);
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.66) * lit * glass * 0.15;
      rough = mix(rough, 0.05, glass); metal = mix(metal, 0.0, glass); coat = mix(coat, 1.0, glass);
      dark *= 1.0 - glass; slope = mix(slope, flat_, glass); pattern *= 1.0 - glass;
    }
    // (Lane B: looked at along the wall a window is a dark slit. Its bright rim and its glass, a pixel wide and mirroring
    // the sky, fell into dashes paler than the wall.)
    float squarely = smoothstep(0.03, 0.34, abs(v.z)), fitted = max(glass, metal) * (1.0 - squarely);
    slope *= squarely;
    rough = mix(rough, max(rough, 0.5), fitted); coat *= 1.0 - 0.85 * fitted;
    color = mix(color, vec3(0.03), fitted * metal); metal *= 1.0 - fitted;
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
    color = mix(color, vec3(0.5, 0.3, 0.1), film.tape * (1.0 - liveryMarked)); metal = mix(metal, 0.1, film.tape); rough = mix(rough, 0.42, film.tape);
  }
  #else
  if (pattern > 0.5 && pattern < 1.5) {
    // The film of foil.ts for the price of two reads: sheets that lie each its own way, slack with folds, a lap between them.
    vec2 g = s / vec2(0.46, 0.74); g.y += hash11(floor(g.x) + seed * 31.0) * 0.9;
    vec2 cell = floor(g), f = (g - cell) * vec2(0.46, 0.74);
    float lot = hash21(cell + seed * 17.0), near_ = clamp(0.03 / px - 0.35, 0.0, 1.0), lap = min(f.x, f.y);
    vec4 fold = texture2D(partNoise, s * vec2(1.15, 0.85) + lot * 3.0), crease = texture2D(partNoise, s.yx * vec2(2.9, 3.7) + lot * 5.0);
    slope += (fold.ra - 0.5) * 1.1 + (crease.gr - 0.5) * 0.75 * near_ + (vec2(lot, fract(lot * 7.0)) - 0.5) * 0.22;
    rough = 0.3 + 0.12 * (1.0 - near_); metal = 0.86;
    color *= (0.94 + 0.14 * lot) * (0.92 + 0.16 * fold.g);
    dark = max(dark, 0.45 * smoothstep(0.012, 0.0, lap) * clamp(0.02 / px, 0.0, 1.0));
    normal = normalize(normal - slope.x * across - slope.y * along);
    nonPerturbedNormal = normal;
  }
  #endif
  #ifndef SKIN_PLAIN
  // ---- wear with a cause
  if (zone < 9 || zone == 11 || zone >= 30 && zone < 72) {
    rough += (cloud.r - 0.5) * 0.04 + (grain.g - 0.5) * 0.03;
    // What the wash never quite takes off: along the seams, where the filler holds it, and in a film below and aft.
    float held = seams > 0.0 && skinPanel.y > 0.0 ? exp(-abs(U - floor(U + 0.5)) * stripWide / 0.045) + exp(-abs(V - floor(V + 0.5)) * pitch / 0.045) : 0.0;
    float film = panel ? smoothstep(0.55, 1.0, edges.x / chord) : smoothstep(0.35, -0.85, vPaint.w) * (SKIN_KIND < 0.5 ? 0.0 : 1.0);
    float grime = max(liveryWear, 0.6 * past_) * (1.0 - 0.6 * metal) * step(pattern, 0.5) * (0.34 * min(held, 1.0) * smoothstep(0.35, 0.7, cloud.g * 0.55 + grain.g * 0.45) + 0.24 * film * (0.45 + cloud.g));
    color *= 1.0 - grime * vec3(0.82, 0.93, 1.05); rough += 0.35 * grime; coat *= 1.0 - min(1.0, 1.5 * grime);
    // The gloss goes with the years, in the sun first.
    coat *= 1.0 - 0.5 * liveryWear * smoothstep(-0.2, 0.9, vPaint.w); rough += 0.1 * liveryWear * smoothstep(0.35, 0.65, cloud.g);
    if (SKIN_KIND < 0.5 && !panel && zone == 18 && stuff != 5) {
      // Round its engines: what they threw back lies pale on dark paint and dark on pale, in tongues up from the foot.
      float tongue2 = texture2D(partNoise, vec2(s.x * 0.8, s.y * 0.06) + seed).g, up2 = exp(-edges.y / (0.1 + 0.6 * smoothstep(0.35, 0.75, tongue2)));
      color = mix(color, mix(vec3(0.05, 0.045, 0.042), vec3(0.2, 0.18, 0.155), dusk_), 0.55 * past_ * up2 * (1.0 - 0.5 * metal)); rough = mix(rough, 0.85, 0.7 * past_ * up2); coat *= 1.0 - past_ * up2;
    }
    if (SKIN_KIND > 0.5 && SKIN_KIND < 1.5 && !panel && family == 1 && radome < 0.5) {
      // An aircraft between two washes: what seeps from laps, drains and wells is drawn aft over the lower half of the
      // hull, each streak from a joint of its own; behind the wheels and the wing's root it is oil. Doors are rubbed.
      float low2 = smoothstep(0.25, -0.75, vPaint.w), cellA = floor(q.x / 1.9), alongA = fract(q.x / 1.9) * 1.9;
      float lineA = atan(q.y, -q.z) * craftEnds.z / 0.16, laneA = floor(lineA), lotA = hash21(vec2(laneA, cellA + seed * 0.0));
      float acrossA = abs(fract(lineA + 0.25 * (texture2D(partNoise, vec2(q.x * 0.35, laneA * 0.13)).g - 0.5)) - 0.5) * 2.0;
      float longA = 0.35 + 1.4 * fract(lotA * 17.0), seep = step(0.74, lotA) * exp(-alongA / (0.5 * longA)) * smoothstep(0.0, 0.04, alongA) * (1.0 - acrossA * acrossA) * (0.25 + 0.75 * low2);
      float oil = low2 * smoothstep(0.42, 0.68, texture2D(partNoise, vec2(q.x * 0.07, q.y * 0.9)).g) * smoothstep(0.34, 0.46, q.x / craftBuild.z) * smoothstep(0.95, 0.6, q.x / craftBuild.z);
      float soil = past_ * min(1.0, 1.05 * seep + 0.55 * oil + 0.2 * low2);
      color *= 1.0 - 0.72 * soil * vec3(0.72, 0.86, 1.0); rough += 0.3 * soil; coat *= 1.0 - 0.8 * soil;
      if (zone == 31) { float hands = smoothstep(0.45, 0.7, grain.g * 0.6 + cloud.r * 0.4); color *= 1.0 - 0.16 * past_ * hands; rough += 0.15 * past_ * hands; }
    }
    if (SKIN_KIND > 1.5 && SKIN_KIND < 2.5) {
      if (!panel && family == 1) {
        // A ship: rust weeps from the deck's edge down the side, and where feet go the deck is worn to its primer.
        // By stations of the ship, each from a height of its own, so that no edge of a plate cuts it.
        float wander = q.x + 0.03 * (texture2D(partNoise, vec2(q.x * 0.4, q.z * 0.35)).g - 0.5), lane = floor(wander / 0.03), chance = hash11(lane + 17.3), side_ = abs(fract(wander / 0.03) - 0.5) * 2.0;
        float under = craftEnds.z * (0.95 - 0.8 * fract(chance * 31.0)) - q.z;
        float weep = step(1.0 - 0.055 * liveryWear, chance) * (0.35 + 0.65 * fract(chance * 91.0)) * smoothstep(0.0, 0.03, under) * exp(-max(under, 0.0) / (0.1 + 0.5 * fract(chance * 57.0))) * (1.0 - side_ * side_) * smoothstep(0.85, 0.5, abs(vPaint.w)) * step(0.0, q.z + 0.3 * craftEnds.z);
        color *= 1.0 - min(1.0, 2.0 * liveryWear) * 0.7 * weep * vec3(0.35, 0.65, 0.85); rough += 0.2 * weep; coat *= 1.0 - weep;
        if (abs(vPaint.w) < 0.8 && liveryWet < 0.0) {
          // The sea at work on her side. Where water runs off the deck, every few frames, it takes rust along, broad at
          // its head and drawn out below; above the water a tide of scum and salt; where she lies at a quay the fenders
          // have rubbed. Forward, where the anchor swings, rust from its flukes.
          float bay_ = q.x / 2.35, mine2 = hash11(floor(bay_) + 5.7), off2 = (fract(bay_) - 0.3 - 0.4 * mine2) * 2.35;
          float fall = craftEnds.z * 0.8 - q.z, reach2 = 0.5 + 1.3 * fract(mine2 * 7.3), wob = 0.05 * (texture2D(partNoise, vec2(q.x * 0.6, q.z * 0.5)).r - 0.5);
          float fine2 = texture2D(partNoise, vec2(q.x * 2.7, q.z * 0.11 + mine2)).g;
          float run2 = smoothstep(0.0, 0.05, fall) * exp(-max(fall, 0.0) / reach2) * smoothstep(0.09 + 0.05 * fall, 0.02, abs(off2 + wob * smoothstep(0.0, 0.3, fall))) * smoothstep(0.3, 0.62, fine2) * step(0.35, mine2);
          vec3 iron = mix(vec3(0.36, 0.17, 0.07), vec3(0.2, 0.085, 0.04), fine2);
          color = mix(color, color * iron * 2.3, past_ * min(1.4, 1.7 * run2)); rough += 0.25 * past_ * run2; coat *= 1.0 - past_ * run2;
          // The scupper it comes out of: a lip of steel round a slot through the plate.
          float mouth_ = roundBox(vec2(off2, fall + 0.045), vec2(0.075, 0.032), 0.03), pxM = max(length(fwidth(q)) * 0.7071, 1e-5), has_ = step(0.35, mine2);
          color = mix(color, color * 0.62, has_ * inside(mouth_ - 0.016, pxM)); color = mix(color, vec3(0.03), has_ * inside(mouth_, pxM)); coat *= 1.0 - has_ * inside(mouth_, pxM);
          float tide = smoothstep(0.75, 0.0, q.z - craftEnds.z * 0.02 + 0.5 * (cloud.g - 0.5)) * step(-0.35 * craftEnds.z, q.z);
          color *= 1.0 - past_ * 0.46 * tide * (0.5 + cloud.r) * vec3(0.75, 0.8, 1.1);
          float rub_ = smoothstep(0.35, 0.05, abs(q.z - 0.55 * craftEnds.z + 0.1 * (cloud.r - 0.5))) * smoothstep(0.32, 0.45, q.x / craftBuild.z) * smoothstep(0.93, 0.8, q.x / craftBuild.z);
          float scuff = rub_ * smoothstep(0.58, 0.72, texture2D(partNoise, vec2(q.x * 0.55, q.z * 2.9)).g);
          color = mix(color, vec3(0.09, 0.09, 0.092), 0.55 * past_ * scuff); rough += 0.2 * past_ * scuff;
        }
        float trod = smoothstep(0.9, 0.95, vPaint.w) * smoothstep(0.4, 0.62, grain.g * 0.45 + cloud.g * 0.55);
        color = mix(color, vec3(0.27, 0.27, 0.25), 0.55 * past_ * trod);
      }
    } else if (panel) {
      // A wing: what the air carries strips the paint behind the leading edge; by the root one steps up.
      float nick = smoothstep(0.62, 0.7, texture2D(partNoise, s * vec2(3.1, 1.7)).g) * exp(-edges.x / (0.03 + 0.05 * liveryWear)) * clamp(1.6 - px / 0.006, 0.0, 1.0);
      color = mix(color, vec3(0.36, 0.36, 0.34), 0.85 * liveryWear * nick * (1.0 - metal)); rough += 0.2 * nick * liveryWear;
      if (family == 2 && SKIN_KIND > 0.5 && SKIN_KIND < 1.5) {
        float step_ = smoothstep(0.55, 0.3, abs(abs(q.y) - craftBuild.y - 0.65)) * smoothstep(0.25, 0.35, edges.x / chord) * smoothstep(0.9, 0.8, edges.x / chord) * step(0.0, vPaint.w);
        float shoes = smoothstep(0.42, 0.66, grain.g * 0.6 + cloud.g * 0.4) * step_ * liveryWear;
        color *= 1.0 - 0.3 * shoes; rough += 0.22 * shoes; coat *= 1.0 - 0.8 * shoes;
      }
    } else if (seams > 0.0) {
      // Under a joint that runs across the way the air or the rain goes: what leaks from its screws, drawn aft.
      float joint = aftward > 0.0 ? edges.x : edges.y, lane = floor(s.x / 0.036), chance = hash21(vec2(lane, seed * 97.0));
      float side_ = abs(fract(s.x / 0.036) - 0.5) * 2.0;
      float thread_ = step(0.93 - 0.12 * liveryWear, chance) * exp(-joint / (0.12 + 0.7 * liveryWear * fract(chance * 41.0))) * (1.0 - side_ * side_) * clamp(0.03 / pxU, 0.0, 1.0);
      color *= 1.0 - 0.5 * liveryWear * thread_ * (0.4 + grain.g) * vec3(0.8, 0.92, 1.0); rough += 0.2 * liveryWear * thread_; coat *= 1.0 - thread_ * liveryWear;
    }
  }
  #else
  // (Low: a film of dirt for all of it.)
  color *= 1.0 - 0.3 * liveryWear * step(pattern, 0.5) * (1.0 - 0.6 * metal) * smoothstep(0.35, 0.75, cloud.g * 0.6 + 0.35 * dark + 0.1);
  #endif
  float sooty = vPaintStain.w < 0.0 ? 0.0 : max(smoothstep(0.3, 1.0, liveryWear), vFlownOf.y);
  if (SKIN_KIND < 0.5 && family != 8 && sooty > 0.0) {
    // What the engines of the first stage throw back on it: a film, dense at its foot and thinner upward, with a
    // ragged upper edge one can see; the same on every colour it lies on. Fine streaks of one width stand on it, each
    // from a bolt or a ring; at the rings themselves it was wiped off.
    vec2 round2 = vec2(q.y + 0.71 * q.z, q.x);
    float up_ = craftEnds.y + 0.35 * craftBuild.y - q.x, tall = min(craftBuild.y, 2.2) * (0.7 + 2.6 * sooty);
    float ragged = tall * (0.82 + 0.36 * texture2D(partNoise, round2 * vec2(0.23, 0.012)).g + 0.14 * texture2D(partNoise, round2 * vec2(1.1, 0.02)).r);
    float film_ = smoothstep(1.0, 0.9, up_ / ragged) * (0.3 + 0.7 * pow(clamp(1.0 - up_ / ragged, 0.0, 1.0), 0.6));
    float lane_ = floor(s.x / 0.032), of2 = hash21(vec2(lane_, floor(V / max(skinPanel.y, 1.0)))), mid_ = abs(fract(s.x / 0.032) - 0.5) * 2.0;
    float line2 = step(0.88, of2) * (1.0 - mid_ * mid_) * (0.3 + 0.7 * fract(of2 * 57.0)) * smoothstep(1.3, 0.8, up_ / ragged) * clamp(0.03 / pxU, 0.0, 1.0) * (panel ? 0.0 : 1.0);
    float ring_ = !panel && edges.x + edges.y > 0.02 ? smoothstep(0.02, 0.07, min(edges.x, edges.y)) : 1.0;
    float a_ = min(0.94, sooty * 1.25) * min(1.0, film_ + 0.16 * line2) * mix(0.45, 1.0, ring_);
    color = mix(color, vec3(0.046, 0.041, 0.037), a_); metal *= 1.0 - a_; rough = mix(rough, 0.86, a_); coat *= 1.0 - a_;
  } else if (SKIN_KIND > 3.5 && zone < 40) {
    // Dust: thrown up by the wheels, or by the engine on landing; it lies low, and in what faces up.
    float low = SKIN_KIND < 4.5 ? smoothstep(1.0, -1.1, q.z / max(craftEnds.z, 0.1)) : smoothstep(-1.2, 0.3, (q.x - craftEnds.y) / max(craftBuild.y, 0.3));
    float lies = min(1.0, 0.3 + 1.6 * liveryWear + 0.35 * past_) * smoothstep(0.32, 0.72, cloud.r * 0.5 + grain.g * 0.35 + low * 0.45) * low;
    color = mix(color, SKIN_KIND < 4.5 ? vec3(0.3, 0.215, 0.14) : vec3(0.2, 0.195, 0.185), 0.5 * lies);
    rough = mix(rough, 0.9, 0.7 * lies); metal *= 1.0 - 0.6 * lies; coat *= 1.0 - lies;
  }
  #ifndef SKIN_PLAIN
  if (frosted && !panel && (zone < 2 || zone >= 30 && zone < 39 || zone >= 40 && zone < 72 || zone >= 80)) {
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
  float soot = paintSoot(q, cloud.g) * mix(0.12, 1.5, liveryWear);
  color = mix(color, vec3(0.02, 0.018, 0.016), clamp(soot, 0.0, 0.75));
  rough = mix(rough, 0.9, soot * 0.7); metal *= 1.0 - 0.7 * soot; coat *= 1.0 - soot;

{
    // (By where it lies on the craft, seen slantwise: unrolled there is a cut along the keel, and part by part it would
    // begin anew at every joint.)
    flownOn(vec2(q.y + 0.71 * q.z, q.x), panel ? vec3(0.0) : vec3(s.x / whole * 6.2832, whole / 6.2832, s.y), color, rough, metal, coat);
  }

  // Nothing is riveted, sewn or taped across a mark, nor drawn paler on its ink.
  dark *= 1.0 - max(0.85 * liveryMarked, 0.95 * liveryInk);
  // On dark paint a line is no darker than what it is drawn on: there one sees the edge of a sheet, a hatch, a screw by the
  // light it catches, rubbed to a paler grey.
  float deep = (1.0 - smoothstep(0.07, 0.17, max(color.r, max(color.g, color.b)))) * (1.0 - metal) * step(0.5, float(zone != 4 && zone != 39 && zone != 34 && stuff != ${STUFF.tiles}));
  color += (vec3(0.075) + 0.6 * color) * deep * clamp(1.3 * dark, 0.0, 1.0); rough += 0.2 * deep * (cloud.r - 0.5);
  dark *= 1.0 - 0.85 * deep;
  // A gap gives nothing back: with the sheen of the paint in it, it stood out as a white wire on a dark one.
  skinGap = smoothstep(0.12, 0.6, dark);
  skinOpen *= 1.0 - 0.95 * skinGap;

  // The material's own colour tints: white, darker on a wreck.
  diffuseColor.rgb *= max(color, vec3(0.0)) * (1.0 - clamp(dark, 0.0, 0.95));
  roughnessFactor = clamp(rough + 0.25 * dark, 0.045, 1.0);
  metalnessFactor = clamp(metal, 0.0, 1.0) * (1.0 - 0.6 * clamp(dark, 0.0, 1.0));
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
  reflectedLight.directSpecular *= mix(1.0, skinOpen, 0.45) * (1.0 - 0.95 * skinGap);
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
    this.wears(look);
    // Only the top tier pays for the second lobe; elsewhere gloss is a smoother base.
    if (glossy) {
      this.clearcoat = 1;
      this.clearcoatRoughness = 0.1;
    }
  }
  /** How the craft of its livery is built (BUILD in livery-look.ts): a constant of the program, so that a rocket's is made and
   * run without what only ships and aircraft have. A third of the skin's time on a phone, for the same picture. */
  private get kind(): number {
    return this.madeFor ?? this.look?.uniforms.craftBuild.value.x ?? 0;
  }
  /** A material that only this craft's player put on it (skin-stuff.ts). */
  private get foreign(): number {
    return foreignStuff(this.kind, this.look?.chosen ?? 0);
  }
  /** For making a program ahead of the first craft of a kind; otherwise its livery says. */
  madeFor: number | null = null;
  private wears(look: LiveryLook | null) {
    this.look?.worn.delete(this);
    this.look = look;
    if (!look) return;
    look.worn.add(this);
    this.addEventListener('dispose', () => look.worn.delete(this));
  }
  onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
    if (!this.look) throw Error('塗装のない外板は描けません');
    Object.assign(shader.uniforms, this.look.uniforms, {
      partNoise: {value: surfaceNoise()},
      markWordsMap: markLetters
    });
    const {seam, panel} = BUILDS[this.kind];
    const define =
      `#define SKIN_KIND ${this.kind.toFixed(1)}\n` +
      // (Constants: what a riveted skin has is not in the program of a welded one.)
      `const vec4 skinSeam = vec4(${seam.map(v => v.toFixed(4)).join()}), skinPanel = vec4(${panel.map(v => v.toFixed(4)).join()});\n` +
      (this.detail === 'plain' ? '#define SKIN_PLAIN\n' : '');
    const lumps = this.glossy ? '\n#define SKIN_LUMPS\nuniform vec4 craftEnds;\n' + FOIL_GLSL : '';
    shader.vertexShader = shader.vertexShader
      // (Lane B: behind the lines by which a pool finds a mesh's place and its paint.)
      .replace(
        '#include <batching_pars_vertex>',
        '#include <batching_pars_vertex>' + PAINT_VERTEX_PARS + FLOWN_VERTEX_PARS + VERTEX_PARS + lumps
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + PAINT_VERTEX + FLOWN_VERTEX + VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n' + define + PAINT_FRAGMENT_PARS + LIVERY_UNIFORMS + FRAGMENT_PARS
      )
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>' + withStuffs(DETAIL, this.kind, this.foreign)
      )
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= skinCoat;\n#endif' +
          GRAZING
      )
      .replace('#include <aomap_fragment>', OPENNESS)
      // (Lane G: the lamp of an exhaust, a metre from the skirt, made every edge that looks at it a white dot.)
      .replace('#include <lights_fragment_begin>', SKIN_LIGHTS);
  }
  customProgramCacheKey() {
    return (
      'craft-skin-' +
      this.detail +
      this.kind +
      (this.foreign ? 's' + this.foreign : '') +
      (this.glossy ? '-high' : '')
    );
  }
  copy(source: T.MeshPhysicalMaterial) {
    super.copy(source);
    if (source instanceof SkinMaterial) {
      this.wears(source.look);
      this.detail = source.detail;
      this.madeFor = source.madeFor;
      this.glossy = source.glossy;
    }
    return this;
  }
}
