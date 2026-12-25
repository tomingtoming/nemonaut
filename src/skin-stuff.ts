// What each part of a craft is made of where its design leaves the first colour (LiveryScheme.built): a launcher is no one
// paint from nose to nozzles, but gloss over its tanks, foam round the cold stage, carbon where the stages part, bare metal
// between the tanks and a matt coat against the heat round the engines. The number goes with the part's family in the
// attribute paintInfo (dress.ts); the GLSL runs in the skin material, before panels and joints are drawn.
import type {Part} from './catalog.js';
import {spec} from './catalog.js';
import {liveryScheme} from './livery-schemes.js';
import {
  WAYS,
  readLivery,
  type Family,
  type Livery,
  type LiveryClass,
  type LiveryStuff,
  type Way
} from './livery-plan.js';

export const STUFF = {
  none: 0,
  topcoat: 1,
  foam: 2,
  carbon: 3,
  bare: 4,
  thermal: 5,
  fin: 6,
  hull: 7,
  wing: 8,
  flap: 9,
  fairing: 10,
  steel: 11,
  white: 12,
  jetSkin: 13,
  jetWing: 14,
  tiles: 15,
  anodised: 16,
  lunar: 17
} as const;
/**
 * What each kind of craft is made of when nobody has chosen otherwise (stuffOf), by BUILD in livery-look.ts: its skins' program knows
 * these alone, and one more where the player put it on.
 */
const NATURAL: readonly (readonly number[])[] = [
  [1, 2, 3, 4, 5, 6, 10, 11, 12],
  [7, 8, 9, 10, 13, 14],
  [],
  [15],
  [16],
  [17]
];
/** The stuff a player put on, if a craft of that kind has it not by itself; 0: nothing the kind's own program lacks. */
export const foreignStuff = (kind: number, chosen: number): number =>
  NATURAL[kind]?.includes(chosen) ? 0 : chosen;
/** GLSL of the skin without the materials that a craft of that kind cannot show. */
export const withStuffs = (glsl: string, kind: number, foreign: number): string =>
  glsl.replace(/stuff == (\d+)\b/g, (all, n: string) =>
    n === '0' || NATURAL[kind]?.includes(Number(n)) || Number(n) === foreign ? all : 'false'
  );
/** The skin over the box of an aircraft's wing (linear). */
export const WING_GREY = [0.2, 0.213, 0.225] as const;
type RocketRole = 'upper' | 'lower' | 'side' | 'adapter' | 'interstage' | 'skirt' | 'fin';
/**
 * How rockets have been built, one after the other: what each of their parts is made of.
 *  - kerosene: white tanks, their upper stage cold and in foam, carbon between the stages.
 *  - balloon: skins of stainless steel so thin that they stand by their pressure; all of the core is
 *    of it, and what helps it up is painted.
 *  - wound: a small one, all of it wound from carbon.
 *  - moon: the giants, matt white, bare metal between their tanks.
 *  - cryogenic: hydrogen in every tank, and foam left as it was sprayed.
 */
const BUILT: Record<Way, Record<RocketRole, number>> = {
  kerosene: {
    upper: STUFF.foam,
    lower: STUFF.topcoat,
    side: STUFF.topcoat,
    adapter: STUFF.bare,
    interstage: STUFF.carbon,
    skirt: STUFF.thermal,
    fin: STUFF.fin
  },
  balloon: {
    upper: STUFF.steel,
    lower: STUFF.steel,
    side: STUFF.topcoat,
    adapter: STUFF.steel,
    interstage: STUFF.steel,
    skirt: STUFF.thermal,
    fin: STUFF.fin
  },
  wound: {
    upper: STUFF.carbon,
    lower: STUFF.carbon,
    side: STUFF.carbon,
    adapter: STUFF.white,
    interstage: STUFF.white,
    skirt: STUFF.bare,
    fin: STUFF.fin
  },
  moon: {
    upper: STUFF.white,
    lower: STUFF.white,
    side: STUFF.white,
    adapter: STUFF.white,
    interstage: STUFF.white,
    skirt: STUFF.white,
    fin: STUFF.fin
  },
  cryogenic: {
    upper: STUFF.foam,
    lower: STUFF.foam,
    side: STUFF.topcoat,
    adapter: STUFF.white,
    interstage: STUFF.white,
    skirt: STUFF.thermal,
    fin: STUFF.fin
  }
};
/** What a rocket in this livery is made of there, before anything is known of its parts. */
export function madeOf(l: Livery, role: RocketRole): number {
  const {built} = liveryScheme(l.scheme);
  return BUILT[isWay(l.stuff) ? l.stuff : typeof built === 'string' ? built : 'kerosene'][role];
}
const isWay = (s: LiveryStuff | undefined): s is Way => WAYS.some(w => w === s);
/** The way a rocket is built, by its own measures: a giant, one with others at its side, a small one with a payload, any other. */
export function wayOf(parts: readonly Part[]): Way {
  let wide = 0,
    beside = false,
    shrouded = false,
    crewed = false;
  const [root] = parts;
  for (const p of parts) {
    const {shape, control} = spec(p);
    if (control && /^(capsule|cockpit)/.test(p.type)) crewed = true;
    if (shape?.kind === 'shell' && shape.form === 'fairing') shrouded = true;
    if (shape?.kind !== 'body' || shape.use !== 'tank') continue;
    const d = Math.max(shape.front.w, shape.rear.w);
    wide = Math.max(wide, d);
    if (shape.length > 2 * d && Math.hypot(p.p[0] - root.p[0], p.p[2] - root.p[2]) > 0.6 * d) beside = true;
  }
  return wide > 3.4 ? 'moon' : beside ? 'balloon' : shrouded && !crewed && wide < 2.2 ? 'wound' : 'kerosene';
}
/** A livery with the way named that a rocket in it is built. */
export function builtLivery(l: Livery, parts: readonly Part[]): Livery {
  const {kind, built} = liveryScheme(l.scheme);
  if (kind !== 'rocket' || !byParts(l) || isWay(l.stuff) || !parts.length) return l;
  return {...l, stuff: typeof built === 'string' && !l.stuff ? built : wayOf(parts)};
}
/** The stuff of a part. `upper`: it stands above where the stages part; `aside`: it hangs beside the hull. */
export function stuffOf(
  p: Part,
  family: Family,
  kind: LiveryClass,
  {upper = false, aside = false} = {},
  way: Way = 'kerosene'
): number {
  const {shape} = spec(p);
  if (!shape) return STUFF.none;
  switch (kind) {
    case 'transport':
      if (shape.kind === 'cut') return STUFF.flap;
      if (shape.kind === 'wing') return STUFF.wing;
      return family === 'body' && shape.kind === 'body' && !aside ? STUFF.hull : STUFF.fairing;
    case 'jet':
      if (shape.kind === 'cut') return STUFF.flap;
      return shape.kind === 'wing' ? STUFF.jetWing : shape.kind === 'body' ? STUFF.jetSkin : STUFF.none;
    case 'submarine':
      return shape.kind === 'body' ? STUFF.tiles : STUFF.none;
    case 'rover':
      return shape.kind === 'body' ? STUFF.anodised : STUFF.none;
    case 'lander':
      return shape.kind === 'body' ? STUFF.lunar : STUFF.none;
    case 'ship':
      return STUFF.none;
    case 'rocket': {
      const of = BUILT[way];
      if (shape.kind === 'wing' || shape.kind === 'cut') return family === 'pod' ? STUFF.none : of.fin;
      if (shape.kind === 'shell')
        return shape.form === 'interstage' ? of.interstage : shape.form === 'skirt' ? of.skirt : STUFF.none;
      if (shape.kind === 'cover') {
        // Pods and ducts are of what they lie on, but nobody sprays foam over them.
        const under = aside ? of.side : upper ? of.upper : of.lower;
        return under === STUFF.foam ? STUFF.white : under;
      }
      if (shape.kind !== 'body') return STUFF.none;
      // A strut, or the fitting it ends in: plain grey, whatever line runs behind it.
      if (
        shape.use === 'empty' &&
        p.attachment?.mode === 'surface' &&
        Math.max(shape.front.w, shape.rear.w) < 0.5
      )
        return STUFF.fairing;
      if (shape.use === 'tank') return aside ? of.side : upper ? of.upper : of.lower;
      return shape.use === 'empty' ? of.adapter : STUFF.none;
    }
  }
}
/** Whether every part of a craft in this livery shows its own material. */
export const byParts = (l: Livery): boolean =>
  isWay(l.stuff) || (l.stuff ?? (liveryScheme(l.scheme).built ? 'parts' : 'paint')) === 'parts';
/** The one material a livery puts on everything, in place of paint; none: paint, or every part its own. */
export const onlyStuff = (l: Livery): number =>
  !l.stuff || l.stuff === 'paint' || l.stuff === 'parts' || isWay(l.stuff) ? STUFF.none : STUFF[l.stuff];
/** What a part in this livery is made of: by the part, or as its owner chose. */
export const stuffIn = (
  l: Livery,
  p: Part,
  family: Family,
  where: {upper?: boolean; aside?: boolean}
): number =>
  byParts(l)
    ? stuffOf(p, family, liveryScheme(l.scheme).kind, where, isWay(l.stuff) ? l.stuff : undefined)
    : onlyStuff(l);
/** The livery of a part's own, built like its craft where it does not say how. */
export const likeCraft = (own: Livery, craft: Livery): Livery =>
  isWay(craft.stuff) && !isWay(own.stuff) && byParts(own) && liveryScheme(own.scheme).kind === 'rocket'
    ? {...own, stuff: craft.stuff}
    : own;
/** The livery a part wears in a craft: its own, or the craft's. */
export function liveryOf(p: Part, craft: Livery): Livery {
  const own = readLivery(p.paint);
  return own?.own ? likeCraft(own.livery, craft) : craft;
}
/** Whether a design letters there of itself: not on foam, but where all of the craft is in it, not on an adapter, not in the heat. */
export const takesLetters = (stuff: number, l: Livery): boolean =>
  stuff === STUFF.foam ? l.stuff === 'cryogenic' : stuff !== STUFF.bare && stuff !== STUFF.thermal;
/** Colours (linear) that parts show in place of the first one, for what has to be read on them and for pictures. */
export const STUFF_COLOUR: ReadonlyMap<number, readonly [number, number, number]> = new Map<
  number,
  readonly [number, number, number]
>([
  [STUFF.foam, [0.49, 0.185, 0.044]],
  [STUFF.carbon, [0.043, 0.044, 0.047]],
  [STUFF.bare, [0.4, 0.405, 0.41]],
  [STUFF.thermal, [0.075, 0.078, 0.082]],
  [STUFF.steel, [0.12, 0.12, 0.12]],
  [STUFF.wing, WING_GREY],
  [STUFF.tiles, [0.04, 0.042, 0.046]],
  [STUFF.anodised, [0.42, 0.4, 0.37]],
  [STUFF.flap, [0.13, 0.14, 0.15]],
  [STUFF.fairing, [0.21, 0.225, 0.24]]
]);
/** `foamed`: 1 where sprayed foam hides what is under it. Reads and writes the locals of DETAIL (skin-material.ts). */
export const STUFF_GLSL = /* glsl */ `
  float foamed = 0.0;
  // The strap a fin is bolted on by is metal, whatever is painted past it.
  // (Lane B: a fin has a faired root now, painted with it; what is raised, a turning fin's seat, stays metal.)
  if (stuff == ${STUFF.fin} && zone == 3 && edges.x > 8.0) { paint.ground = 1.0; color = liveryColor[0]; }
  // A fairing beside the hull is one piece: what the hull is painted with does not run on over it.
  if (stuff == ${STUFF.fairing} && zone < 34) { paint.ground = 1.0; color = liveryColor[0]; }
  if (stuff == ${STUFF.fin} && zone == 5) color = liveryColor[0];
  if (stuff > 0 && paint.ground > 0.0 && (zone < 2 || zone == 3 || zone == 5 && stuff == ${STUFF.fin} || zone == 6 || zone == 7 || zone == 9 || zone == 11 || zone == 18 || zone >= 30 && zone < 73)) {
    float on = paint.ground, pxE = max(fwidth(s.y), 1e-5);
    // (What is raised on a tank has no edges of its own: ribs, rings and the wall between them, skin-structure.ts.)
    bool raised = wall || zone == 3 && edges.x > 8.0; // (lane B: ZONE.wall, as agreed)
    vec3 c2 = liveryColor[0]; vec4 coat2 = vec4(rough, metal, coat, 0.0); float seams2 = seams;
    float top = raised ? 9.0 : edges.x, foot = raised ? 9.0 : edges.y;
    if (zone == 9) {
      // The tunnel the cables run in: covers of glass fibre, unpainted.
      c2 = vec3(0.27, 0.285, 0.27) * (1.0 + 0.16 * (cloud.g - 0.5)); coat2 = vec4(0.62, 0.0, 0.0, 0.0);
    } else if (stuff == ${STUFF.topcoat} && !raised) {
      // White gloss on the tanks: the mirror of the hall runs down it. At either end the ring the dome is welded to stays
      // bare; the paint ends along a masked line, on its primer.
      coat2 = vec4(0.26, 0.0, 1.0, 0.0);
      // (A little under white: else the lamps in it cannot be brighter than it is.)
      c2 *= 0.84;
      #ifndef SKIN_PLAIN
      // Thin sheet, a little hollow between its welds and drawn in at them: one sees it in what it mirrors.
      vec4 sheet_ = texture2D(partNoise, vec2(s.x * 0.13, s.y * 0.21) + seed), dent = texture2D(partNoise, s * vec2(0.5, 0.33) + seed);
      slope += on * clamp(1.5 - px / 0.08, 0.0, 1.0) * ((sheet_.ra - 0.5) * 0.11 + (dent.ra - 0.5) * 0.05);
      #endif
      float ring = inside(min(top - 0.16, foot - 0.16), pxE), primer = inside(min(top - 0.185, foot - 0.185), pxE) - ring;
      if (zone < 2 && !panel) {
        c2 = mix(c2, vec3(0.6, 0.605, 0.61), ring); coat2 = mix(coat2, vec4(0.36 + 0.1 * (cloud.g - 0.5), 1.0, 0.0, 0.0), ring);
        c2 = mix(c2, vec3(0.3, 0.33, 0.2), primer); coat2 = mix(coat2, vec4(0.7, 0.0, 0.0, 0.0), primer);
      }
    } else if (stuff == ${STUFF.bare} || stuff == ${STUFF.topcoat}) {
      // Aluminium-lithium as it left the mill: every plate reflects a little differently, long scratches run round.
      float mill = texture2D(partNoise, vec2(s.x * 0.05, s.y * 5.0) + seed).g - 0.5;
      c2 = vec3(0.56, 0.565, 0.57) * (1.0 + 0.1 * (cloud.g - 0.5));
      coat2 = vec4(0.44 + 0.16 * mill + 0.1 * (cloud.r - 0.5), 1.0, 0.0, 0.0); seams2 *= 0.5;
    } else if (stuff == ${STUFF.steel}) {
      // Stainless steel a coin thick, blown up like a balloon: bands of sheet as wide as the coil, each a shade of its own,
      // welded round, blued beside the bead; it mirrors like water.
      float band = s.y / 1.22, mine_ = hash11(floor(band) + seed * 50.0) - 0.5, off_ = abs(fract(band + 0.5) - 0.5) * 1.22;
      float roll = texture2D(partNoise, vec2(s.x * 0.04, s.y * 3.0) + seed).g - 0.5;
      c2 = vec3(0.74, 0.73, 0.7) * (1.0 + 0.12 * mine_);
      c2 = mix(c2, vec3(0.42, 0.4, 0.43), 0.5 * smoothstep(0.035, 0.01, off_) * min(1.0, 0.04 / pxE));
      coat2 = vec4(0.33 + 0.1 * mine_ + 0.1 * roll, 1.0, 0.0, 0.0); seams2 *= 0.25;
      dark = max(dark, 0.35 * boldCover(off_, 0.006, pxE, 2.0));
      #ifndef SKIN_PLAIN
      vec4 sheet_ = texture2D(partNoise, vec2(s.x * 0.17, s.y * 0.3) + seed), dent = texture2D(partNoise, s * vec2(0.6, 0.45) + seed);
      slope += on * clamp(1.5 - px / 0.08, 0.0, 1.0) * ((sheet_.ra - 0.5) * 0.12 + (dent.ra - 0.5) * 0.07);
      #endif
    } else if (stuff == ${STUFF.white}) {
      // The matt white of the giants, rolled on by hand; what stands between the tanks is left as metal.
      if (raised) { c2 = vec3(0.5, 0.505, 0.51); coat2 = vec4(0.46, 1.0, 0.0, 0.0); }
      else { c2 *= 0.86 + 0.07 * (cloud.g - 0.5); coat2 = vec4(0.66 + 0.1 * (cloud.r - 0.5), 0.0, 0.0, 0.0); }
    } else if (stuff == ${STUFF.jetSkin}) {
      // Paint as the design has it; the nose is glass fibre before the radar.
      coat2 = vec4(paint.coat.xyz, 0.0);
      c2 *= 0.85;
      if (zone == 3 && !raised) coat2 = vec4(max(coat2.x, 0.46), 0.0, 0.1, 0.0);
    } else if (stuff == ${STUFF.jetWing}) {
      // Painted above; below, where nobody looks but from under it, a flat grey. Covers over the leading edge's works.
      coat2 = vec4(paint.coat.xyz, 0.0); c2 *= 0.85;
      float below = family == 2 ? smoothstep(0.1, -0.1, vPaint.w) : 0.0;
      c2 = mix(c2, vec3(0.3, 0.318, 0.335), below); coat2 = mix(coat2, vec4(0.6, 0.0, 0.0, 0.0), below);
    } else if (stuff == ${STUFF.tiles}) {
      // Rubber against the ears of others: tiles a forearm long, glued on in bond; here and there one is new.
      // Rows of two widths, tiles of three lengths, cut to where they had to fit.
      float pair_ = floor(s.y / 1.15), half_ = fract(s.y / 1.15) * 1.15, row_ = 2.0 * pair_ + step(0.62, half_);
      float tall_ = half_ < 0.62 ? 0.62 : 0.53, high_ = half_ < 0.62 ? half_ : half_ - 0.62, long2 = 0.62 + 0.34 * hash11(row_ + seed * 9.0);
      vec2 cell = vec2(s.x / long2 + hash11(row_ + 1.7), row_), in_ = vec2(abs(fract(cell.x) - 0.5) * long2, abs(high_ - 0.5 * tall_));
      float lot = hash21(floor(cell) + seed * 13.0), edge_ = min(0.5 * long2 - in_.x, 0.5 * tall_ - in_.y), fresh_ = step(0.94, lot);
      c2 = vec3(0.04, 0.042, 0.046) * (1.0 + 0.3 * (lot - 0.5) + 0.3 * (cloud.g - 0.5)) * (1.0 - 0.25 * fresh_);
      coat2 = vec4(0.8 + 0.2 * (lot - 0.5), 0.0, 0.0, 0.0); seams2 = 0.0;
      dark = max(dark, 0.5 * boldCover(edge_, 0.009, px, 1.2));
      #ifndef SKIN_PLAIN
      vec2 out_ = in_.x - 0.5 * long2 > in_.y - 0.5 * tall_ ? vec2(sign(fract(cell.x) - 0.5), 0.0) : vec2(0.0, sign(high_ - 0.5 * tall_));
      slope -= on * out_ * 0.3 * smoothstep(0.022, 0.006, edge_) * clamp(0.02 / px, 0.0, 1.0);
      #endif
    } else if (stuff == ${STUFF.anodised}) {
      // Aluminium out of the acid bath: a dull, faintly golden metal.
      c2 = vec3(0.5, 0.475, 0.42) * (1.0 + 0.03 * (cloud.g - 0.5));
      coat2 = vec4(0.46 + 0.03 * (cloud.r - 0.5), 0.92, 0.0, 0.0);
      if (zone < 2) {
        // Folded sheets, each fixed with a row of screws, each from another bath; on top lies what the wheels throw up.
        vec2 at5 = vec2(s.x / 0.34 + 0.5, s.y / 0.52), of5 = (at5 - floor(at5 + 0.5)) * vec2(0.34, 0.52);
        float lot5 = hash21(floor(at5) + 2.9) - 0.5, pxR = max(fwidth(s.x), 1e-5);
        c2 *= 1.0 + 0.16 * lot5; coat2.x += 0.22 * lot5;
        dark = max(dark, 0.45 * max(boldCover(of5.x, 0.004, pxR, 2.0), boldCover(of5.y, 0.004, pxE, 2.0)));
        dark = max(dark, 0.6 * max(rivets(abs(of5.x) - 0.018, s.y, 0.05, px).x, rivets(abs(of5.y) - 0.018, s.x, 0.05, px).x));
        float lies5 = past_ * (0.3 * smoothstep(0.6, 0.95, vPaint.w) + 0.75 * smoothstep(0.35, -0.9, q.z / max(craftEnds.z, 0.1))) * smoothstep(0.25, 0.7, cloud.r * 0.6 + grain.g * 0.4);
        c2 = mix(c2, vec3(0.3, 0.215, 0.14), lies5); coat2.y *= 1.0 - lies5; coat2.x = mix(coat2.x, 0.9, lies5);
      }
    } else if (stuff == ${STUFF.lunar} && SKIN_KIND > 4.5) {
      // Nothing on it is there for its looks: white blankets, black sheet against the glow of the thrusters, bare metal.
      float side_ = floor((s.x / whole + 0.5) * 8.0), pick = mod(side_ + 1.0, 4.0), at_ = (s.x / whole + 0.5) * 8.0;
      float gap_ = abs(at_ - floor(at_ + 0.5)) * whole / 8.0;
      if (zone < 2 || zone >= 30) {
        if (pick < 0.5) { c2 = vec3(0.03, 0.03, 0.032) * (1.0 + 0.5 * (cloud.g - 0.5)); coat2 = vec4(0.6, 0.3, 0.0, 0.0); seams2 = 0.35; }
        else if (pick > 1.5 && pick < 2.5) { c2 = vec3(0.4, 0.4, 0.39) * (1.0 + 0.14 * (cloud.g - 0.5)); coat2 = vec4(0.42, 1.0, 0.0, 0.0); seams2 = 0.35; }
        dark = max(dark, 0.6 * seamCover(gap_, 0.008, max(fwidth(s.x), 1e-5)));
      }
    } else if (stuff == ${STUFF.foam}) {
      // Foam sprayed on in rings by a machine, gone from straw to rust in the light; hand-trimmed and paler at the ends,
      // with plugs where it was tested.
      foamed = on;
      vec4 blot = texture2D(partNoise, s * 0.09 + seed), lump = texture2D(partNoise, s * vec2(0.8, 1.1));
      float round_ = s.y / 0.09 + 0.5 * (lump.r - 0.5), lane = hash11(floor(round_) + seed * 40.0) - 0.5;
      float trim = panel ? 0.0 : inside(min(top, foot) - 0.17 - 0.012 * (lump.g - 0.5), max(pxE, 0.012));
      c2 = mix(vec3(0.44, 0.155, 0.032), vec3(0.54, 0.215, 0.055), clamp(0.5 + 0.55 * (blot.g - 0.5) + 0.2 * (lump.g - 0.5) + 0.3 * lane, 0.0, 1.0));
      c2 = mix(c2, vec3(0.58, 0.29, 0.1), trim);
      vec2 plugAt = vec2(s.x, s.y) / vec2(0.9, 0.7), plugIn = floor(plugAt);
      vec2 off_ = (fract(plugAt) - 0.5 - 0.3 * (vec2(hash21(plugIn + 3.0), hash21(plugIn + 9.0)) - 0.5)) * vec2(0.9, 0.7);
      float plug = step(0.72, hash21(plugIn + seed)) * inside(length(off_) - 0.045, px) * (1.0 - trim);
      c2 = mix(c2, vec3(0.6, 0.36, 0.15), 0.8 * plug);
      coat2 = vec4(0.93, 0.0, 0.0, 0.0); seams2 = 0.0;
      #ifndef SKIN_PLAIN
      // Orange peel: knobs of a thumb's size on slow waves; from afar only the dullness of them.
      // (Two readings turned against each other: one alone repeats every hand and a half, and looks quilted.)
      vec4 peel = 0.5 * (texture2D(partNoise, mat2(0.8, 0.6, -0.6, 0.8) * s * 3.1) + texture2D(partNoise, mat2(0.5, -0.866, 0.866, 0.5) * s * 2.3 + 0.37)), waves = texture2D(partNoise, s * vec2(0.7, 1.3) + 0.4);
      slope += on * ((peel.ra - 0.5) * 0.75 * clamp(0.012 / px, 0.0, 1.0) + (waves.ra - 0.5) * 0.16) * (1.0 - 0.7 * trim);
      c2 *= 1.0 + 0.3 * (peel.g - 0.5) * clamp(0.012 / px, 0.0, 1.0);
      #endif
    } else if (stuff == ${STUFF.carbon}) {
      // Bare laminate under a matt seal: gores laid side by side, the twill of each at another slant to the light.
      float gore = s.x / 0.62, mine_ = hash11(floor(gore) + seed * 30.0) - 0.5, ply = texture2D(partNoise, vec2(s.x * 0.35, s.y * 0.06) + seed).g - 0.5;
      c2 = vec3(0.043, 0.044, 0.047) * (1.0 + 0.4 * mine_ + 0.4 * ply);
      coat2 = vec4(0.46 + 0.14 * mine_ + 0.12 * ply, 0.0, 0.25, 2.0); seams2 = 0.0;
      if (raised || zone > 30 && zone < 39) {
        // Rings, frames and doors are of metal, let into the winding: black on black nobody would find them.
        c2 = vec3(0.36, 0.362, 0.37) * (1.0 + 0.1 * (cloud.g - 0.5)); coat2 = vec4(0.48, 1.0, 0.0, 0.0);
      }
      if (zone < 2 && !panel) {
        // A tank is wound: strands of a finger's width cross at a slant, seen only in their gleam and only from near by.
        // From afar it is the passes of the machine one sees, broad and soft, one way and the other.
        vec2 lay = vec2(s.y + 0.42 * s.x, s.y - 0.42 * s.x);
        float soft_ = clamp(1.6 - pxE / 0.005, 0.0, 1.0), over_ = step(0.5, fract((floor(lay.x / 0.012) + floor(lay.y / 0.012)) * 0.5));
        float strand_ = mix(sin(lay.x * 523.6), sin(lay.y * 523.6), over_);
        float pass_ = texture2D(partNoise, vec2(lay.x * 0.42, lay.y * 0.03) + seed).g + texture2D(partNoise, vec2(lay.y * 0.42, lay.x * 0.03) + seed + 0.5).g - 1.0;
        c2 *= 1.0 + 0.3 * pass_; coat2.x += 0.1 * strand_ * soft_ + 0.5 * pass_;
      }
      // Its hatch, its flanges and its vents are metal, anodised dark.
      if (zone == 11 && edges.x > 8.0) { c2 = vec3(0.15, 0.15, 0.155); coat2 = vec4(0.62, 1.0, 0.0, 0.0); }
      else if (zone == 11) dark = max(dark, 0.5 * seamCover((gore - floor(gore + 0.5)) * 0.62, 0.004, max(fwidth(s.x), 1e-5)));
    } else if (stuff == ${STUFF.thermal}) {
      // Against the heat of the engines: a matt grey coat, brushed on; the last hand above the edge is wrapped in film.
      c2 = vec3(0.075, 0.078, 0.082) * (1.0 + 0.35 * (cloud.g - 0.5) + 0.3 * (grain.g - 0.5));
      coat2 = vec4(0.82, 0.0, 0.0, 0.0);
      if (!panel) {
        // Laid on in gores, no two of one batch; what the engines threw back when they were tried has burnt it pale at
        // the foot and run up it in tongues.
        float gore = s.x / 0.74, one_ = hash11(floor(gore) + seed * 21.0) - 0.5, tongue = texture2D(partNoise, vec2(s.x * 0.9, s.y * 0.07) + seed).g;
        float burnt = smoothstep(0.0, 0.03, liveryWear) * exp(-foot / (0.12 + 0.75 * smoothstep(0.35, 0.75, tongue)));
        c2 *= 1.0 + 0.34 * one_; coat2.x += 0.1 * one_;
        c2 = mix(c2, vec3(0.21, 0.185, 0.155), 0.6 * burnt); c2 = mix(c2, vec3(0.035, 0.03, 0.028), 0.75 * burnt * burnt);
        dark = max(dark, 0.42 * boldCover((gore - floor(gore + 0.5)) * 0.74, 0.006, max(fwidth(s.x), 1e-5), 1.3));
      }
      if (foot < 0.2 && !panel) { c2 = vec3(0.62, 0.61, 0.58); coat2 = vec4(0.3, 0.86, 0.0, 1.0); seams2 = 0.0; }
    } else if (stuff == ${STUFF.hull}) {
      // The crown stands in the sun and has gone chalky; the sides are washed and shine. Glass fibre and carbon fairings
      // take the paint without a gloss.
      float crown = smoothstep(0.3, 0.75, vPaint.w), worn_ = texture2D(partNoise, vec2(s.x * 0.5, s.y * 0.05) + seed).g - 0.5;
      coat2 = vec4(mix(0.3, 0.66 + 0.12 * worn_, crown), 0.0, mix(0.9, 0.0, crown), 0.0);
      c2 *= mix(vec3(0.9), vec3(0.86, 0.85, 0.82) * (1.0 + 0.08 * worn_), crown);
      if (zone == 3 && !raised) { c2 = vec3(0.3, 0.32, 0.335); coat2 = vec4(0.58, 0.0, 0.0, 0.0); }
    } else if (stuff == ${STUFF.wing}) {
      // The box that carries is grey and half gloss; ahead of and behind its spars lie lighter covers. Black grit where one
      // walks out from the root.
      float at = edges.x / whole, box = inside(max(0.17 - at, at - 0.64) * whole, pxU);
      c2 = mix(vec3(0.27, 0.285, 0.3), vec3(${WING_GREY.join()}), box);
      coat2 = vec4(mix(0.5, 0.36, box), 0.0, mix(0.0, 0.5, box), 0.0);
      if (zone == 3) { c2 = vec3(0.3, 0.32, 0.335); coat2 = vec4(0.58, 0.0, 0.0, 0.0); }
      if (family == 2 && craftBuild.y > 2.0 && q.x < 0.72 * craftBuild.z && vPaint.w > 0.0 && zone < 2) {
        float out_ = abs(q.y) - craftBuild.y, path = inside(max(max(0.7 - out_, out_ - 0.3 * craftBuild.w), max(0.2 - at, at - 0.29) * whole), px);
        c2 = mix(c2, vec3(0.05, 0.051, 0.054) * (0.8 + 0.6 * grain.g), path); coat2 = mix(coat2, vec4(0.94, 0.0, 0.0, 0.0), path);
      }
    } else if (stuff == ${STUFF.flap}) {
      // What moves is laid up in carbon and painted another grey, without a gloss.
      c2 = (craftBuild.y < 1.1 ? vec3(0.2, 0.213, 0.225) : vec3(0.13, 0.14, 0.15)) * (1.0 + 0.08 * (cloud.g - 0.5)); coat2 = vec4(0.6, 0.0, 0.0, 0.0); seams2 *= 0.4;
    } else if (stuff == ${STUFF.fairing}) {
      c2 = vec3(0.21, 0.225, 0.24) * (1.0 + 0.06 * (cloud.g - 0.5)); coat2 = vec4(0.52, 0.0, 0.1, 0.0);
    } else if (stuff == ${STUFF.fin}) {
      // The edge that meets the air is a cap of cork and resin, its joint a hand behind it.
      float cap_ = zone == 5 ? 1.0 : zone == 3 ? 0.0 : inside(edges.x - 0.1, pxU);
      coat2 = vec4(0.42, 0.0, 0.25, 0.0);
      if (raised) { c2 = vec3(0.5, 0.505, 0.51); coat2 = vec4(0.42, 1.0, 0.0, 0.0); cap_ = 0.0; }
      c2 = mix(c2, vec3(0.058, 0.05, 0.044) * (1.0 + 0.5 * (cloud.g - 0.5)), cap_);
      coat2 = mix(coat2, vec4(0.9, 0.0, 0.0, 0.0), cap_);
      dark = max(dark, 0.6 * (zone == 3 ? 0.0 : 1.0 - step(4.5, float(zone))) * seamCover(edges.x - 0.1, 0.004, pxU));
    }
    // (Under the soft edge of a letter lies the stuff, not the paint it took the place of.)
    color = max(color + (c2 - liveryColor[0]) * on, vec3(0.0)); rough = mix(rough, coat2.x, on); metal = mix(metal, coat2.y, on); coat = mix(coat, coat2.z, on);
    pattern = mix(pattern, coat2.w, step(0.5, on)); seams = mix(seams, seams2, on);
  }
  if (stuff == ${STUFF.hull} && craftBuild.y > 2.0 && zone < 2) {
        // A freighter opens behind: the ramp and the two leaves over it, their seam up either flank where the belly
        // rises, a strap along it, the hinges.
        float from6 = 0.615 * craftBuild.z, to6 = 0.8 * craftBuild.z, share6 = (q.x - from6) / (to6 - from6);
        float seam6 = q.z - craftEnds.z * mix(-0.42, 0.3, smoothstep(0.0, 1.0, share6)), px6 = max(length(fwidth(q)) * 0.7071, 1e-5);
        if (q.x > from6 - 1.0 - 2.0 * px6 && q.x < to6 + 1.0 + 2.0 * px6) {
        float in6 = inside(max(from6 - q.x, q.x - to6), px6), head6 = inside(seam6, px6);
        float line6 = max(in6 * boldCover(seam6, 0.022, px6, 2.0), head6 * max(boldCover(q.x - from6, 0.022, px6, 2.0), boldCover(q.x - from6 - 0.44 * (to6 - from6), 0.018, px6, 2.0)));
        dark = max(dark, 0.72 * line6);
        float strap6 = in6 * inside(abs(seam6 - 0.1) - 0.055, px6);
        float hinge6 = in6 * inside(roundBox(vec2((fract(q.x / 1.15) - 0.5) * 1.15, seam6), vec2(0.17, 0.1), 0.02), px6);
        color *= 1.0 - 0.1 * strap6;
        color = mix(color, vec3(0.34, 0.35, 0.36), hinge6); metal = mix(metal, 0.9, hinge6); rough = mix(rough, 0.45, hinge6);
        }
      }
`;
