// What a shape weighs, holds and does in the air: a complete PartDefinition for a shape (shape.ts), which every
// consumer reads through catalog.ts spec(). Pure figures from geometry; the constants are measured on the
// catalogue's own parts, so a shaped part flies like the stock part of its size. No catalogue import (types only).
import * as T from 'three';
import type {AttachmentNode, PartDefinition, PartVector} from './catalog.js';
import {SLOTTED_FLAP} from './large-parts.js';
import type {
  BodyEnd,
  BodyShape,
  CutRole,
  CoverShape,
  CutShape,
  PartShape,
  ShapeKind,
  WingShape
} from './shape.js';
import {normalizeShape} from './shape.js';
import {bodySkin, sectionShare, wingSkin, type BodySkin} from './shape-skin.js';
import {baySpec, holdNodes, shellSpec} from './shell-spec.js';

/** The catalogue entries of shaped parts: words and default shapes. They are not in PARTS. */
export interface ShapedBase {
  kind: ShapeKind;
  name: string;
  code: string;
  cat: string;
  desc: string;
  shape: PartShape;
}
const ring = (d: number) => ({w: d, h: d, n: 2});
/** Lane B: a shell of each form to start from, for a 2.5 m stage. */
export const SHELL_FORMS = {
  interstage: normalizeShape({
    kind: 'shell',
    form: 'interstage',
    length: 2,
    front: ring(2.5),
    rear: ring(2.5),
    inset: 1.6
  }),
  skirt: normalizeShape({
    kind: 'shell',
    form: 'skirt',
    length: 1.2,
    front: ring(2.5),
    rear: ring(2.7),
    inset: 0.5
  }),
  fairing: normalizeShape({
    kind: 'shell',
    form: 'fairing',
    length: 7,
    front: ring(3.3),
    rear: ring(2.5),
    inset: 1.1,
    nose: {length: 3.4, blunt: 0.35, droop: 0}
  })
} as const;
/** Lane E: a cover of each form to start from. */
export const COVER_FORMS = {
  spine: normalizeShape({
    kind: 'cover',
    form: 'spine',
    length: 3,
    width: 0.6,
    height: 0.22,
    front: 1.1,
    rear: 1.3
  }),
  blister: normalizeShape({
    kind: 'cover',
    form: 'blister',
    length: 0.9,
    width: 0.45,
    height: 0.14,
    front: 0.36,
    rear: 0.54
  }),
  duct: normalizeShape({
    kind: 'cover',
    form: 'duct',
    length: 3,
    width: 0.24,
    height: 0.09,
    front: 0.2,
    rear: 0.2
  }),
  strake: normalizeShape({
    kind: 'cover',
    form: 'strake',
    length: 2.4,
    width: 0.22,
    height: 0.26,
    front: 1.9,
    rear: 0.25
  })
} as const;
export const SHAPED_PARTS = {
  shapedBody: {
    kind: 'body',
    name: '胴体',
    code: 'SB',
    cat: '燃料',
    desc: '長さ・前後の断面・端の丸みを決められる胴体。推進剤と質量は形から決まる。',
    shape: normalizeShape({
      kind: 'body',
      length: 2,
      front: {w: 1.25, h: 1.25, n: 2},
      rear: {w: 1.25, h: 1.25, n: 2},
      use: 'tank'
    })
  },
  shapedWing: {
    kind: 'wing',
    name: '翼',
    code: 'SW',
    cat: '空力',
    desc: '長さ・翼弦・後退角・厚さを決められる翼。動翼は後縁から切り出す。',
    shape: normalizeShape({
      kind: 'wing',
      span: 3,
      root: 1.6,
      tip: 0.8,
      sweep: 0.2,
      thick: [0.12, 0.1],
      camber: 0,
      hand: 1,
      tipStyle: 'round',
      fillet: 0.1,
      cuts: []
    })
  },
  shapedSurface: {
    kind: 'cut',
    name: '動翼',
    code: 'SC',
    cat: '空力',
    desc: '翼の後縁から切り出した動翼。形は翼に従う。',
    shape: normalizeShape({
      kind: 'cut',
      key: 'a',
      role: 'aileron',
      from: 0.5,
      to: 0.9,
      chord: 0.25,
      panel: {span: 3, root: 1.6, tip: 0.8, sweep: 0.2, thick: [0.12, 0.1], camber: 0, hand: 1}
    })
  },
  // Lane B: walls round something else (shell-spec.ts); SHELL_FORMS has a default of each form.
  shapedShell: {
    kind: 'shell',
    name: '覆い',
    code: 'SX',
    cat: '構造',
    desc: 'エンジンや荷物を囲む外殻。段間部・エンジンスカート・フェアリングの半分になる。',
    shape: SHELL_FORMS.interstage
  },
  // Lane E: add-ons that take the hull's curve (skin-cover.ts).
  shapedCover: {
    kind: 'cover',
    name: '成形カバー',
    code: 'SV',
    cat: '装備',
    desc: '胴体の丸みに沿って付くカバー。背びれ・アンテナのふくらみ・配線ダクト・ストレーキになる。',
    shape: COVER_FORMS.spine
  }
} as const satisfies Record<string, ShapedBase>;
export type ShapedType = keyof typeof SHAPED_PARTS;
export const isShapedType = (type: string): type is ShapedType => Object.hasOwn(SHAPED_PARTS, type);

// --- Bodies ---------------------------------------------------------------------------------------------------
/** Propellant per m³ of tank: every stock rocket tank holds 733 kg/m³ of its cylinder. */
const PROPELLANT = 1800 / ((Math.PI / 4) * 1.25 ** 2 * 2);
/** A tank weighs a twelfth of what it holds, as the stock tanks do… */
const TANK_SHARE = 1 / 12;
/**
 * …and no body less than a bare skin and its frames, kg per m² (the stock adapters and cones: 15.3-16.6), more on
 * a large one with the root of its girth's diameter (the stock 6 m adapter 21, tail cone 32, tank fuselage 21; an
 * airliner's fuselage shell about 24).
 */
const SKIN = 15.3,
  SKIN_DIAMETER = 2.5;
/**
 * A light aircraft's fuselage: 0.6 mm skins on light frames (a Cessna 172's tail cone about 5 kg/m², the stock light
 * tail 5.1). Such skins stand no heat.
 */
const LIGHT_SKIN = 5,
  LIGHT_HEAT = 420;
/** What a furnished pressure cabin adds to its skin, kg per m². */
const CABIN = 13;
/**
 * A cabin with a closed nose is a flight deck: it commands the craft, and its instruments, seats and glazing add this
 * per m² (the stock cockpit, all told: 65) and a battery of this many units per m² (the stock cockpit: 500 on 8 m²).
 */
const DECK = 37,
  DECK_BATTERY = 60,
  /** Its crew and their panels fill this much (m²) of a large aircraft's nose; the rest of it is a cabin. */
  DECK_AREA = 32;
/**
 * A ship's hull weighs this per m³ with its engines, tanks and stores, most of it low in the ship: it floats with
 * two fifths of its height under water once a deckhouse and gear stand on it (a tug or a research ship: 250-350).
 */
const HULL = 280,
  HULL_LOW = 0.24;
/** A pressure hull floats with an eighth of it out of the water and dives with its tanks full (the stock 2.5 m hull). */
const DIVE = 870,
  DIVE_LOW = 0.2,
  DIVE_BALLAST = 250;
/**
 * Resistance of water along a body (catalog.ts waterResistance), of fine ends and of flat ones, and its growth per
 * m/s: 42 t of ship make 5 m/s on 12 kN and 20 m/s on 150. Blocks of a hull are joined end to end.
 */
const WATER_FINE = 0.025,
  WATER_BLUFF = 0.12,
  WATER_DRAG = 0.007;
/** Drag coefficient of a flat face (body-drag.ts BLUFF_FACE_DRAG) and of a flat base (BASE_DRAG). */
const FLAT = 0.4,
  BASE = 0.12;
/** The mouth of a running intake swallows its air: a round lip's spill below the speed of sound, its shock above. */
const INTAKE = 0.02,
  INTAKE_WAVE = 0.05;
/**
 * Slopes (half width per metre) of a skin that closes aft between which the flow lets go of it: attached on a tail
 * cone up to 17 degrees, fully separated behind a hemisphere or a step, which then pays base drag on its whole area.
 */
const ATTACHED = 0.3,
  SEPARATED = 1.1;
const separation = (slope: number): number => {
  const t = Math.min(1, Math.max(0, (slope - ATTACHED) / (SEPARATED - ATTACHED)));
  return t * t * (3 - 2 * t);
};
/** Slices of a body along its length: collision boxes and the volume. */
const SLICES = 4,
  STEPS = 48;
/** Frontal drag coefficient of a skin leaning in at `slope` (radius per metre): a cone's, up to the flat face's. */
const lean = (slope: number): number => Math.min(FLAT, 0.02 + (0.8 * (slope * slope)) / (1 + slope * slope));

interface BodyFigures {
  volume: number;
  /** Skin area (m²), end faces not included. */
  skin: number;
  /** Weight (kg) of that skin as a bare shell with its frames. */
  shell: number;
  /** How much heavier than a round one a pressure vessel of its sections is (their girth to a circle's). */
  flatness: number;
}
function bodyFigures(skin: BodySkin): BodyFigures {
  const [, length] = skin.size,
    step = length / STEPS;
  let volume = 0,
    area = 0,
    shell = 0,
    round = 0;
  for (let i = 0; i < STEPS; i++) {
    const s = skin.at(-length / 2 + (i + 0.5) * step);
    // Ramanujan's perimeter of the ellipse, led over to the box's as the corners square up.
    const a = s.w / 2,
      b = s.h / 2,
      ellipse = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))),
      share = sectionShare(s.n),
      square = (share - Math.PI / 4) / (1 - Math.PI / 4),
      girth = ellipse + (4 * (a + b) - ellipse) * square,
      face = s.w * s.h * share;
    // The skin's own length over this slice: longer than the slice where it leans in.
    const y = -length / 2 + i * step,
      from = skin.at(y),
      to = skin.at(y + step),
      run = Math.hypot(step, (from.w + from.h - to.w - to.h) / 4);
    volume += face * step;
    area += girth * run;
    shell += SKIN * Math.sqrt(Math.max(1, girth / Math.PI / SKIN_DIAMETER)) * girth * run;
    round += 2 * Math.sqrt(Math.PI * face) * run;
  }
  return {volume, skin: area, shell, flatness: area / round};
}
type Box = {center: PartVector; size: PartVector; weight?: number};
/** Boxes moved so that their common centre of volume is the origin, and that centre. */
function centred(boxes: readonly Box[]): {boxes: Box[]; center: PartVector} {
  const center = new T.Vector3();
  let volume = 0;
  for (const b of boxes) {
    const v = b.weight ?? b.size[0] * b.size[1] * b.size[2];
    volume += v;
    center.addScaledVector(new T.Vector3(...b.center), v);
  }
  center.divideScalar(volume);
  return {
    boxes: boxes.map(b => ({
      ...b,
      center: new T.Vector3(...b.center).sub(center).toArray()
    })),
    center: center.toArray()
  };
}
/** The attachment nodes of a body: its two ends, then its sides at mid length, numbered as a cylinder's are. */
export function bodyNodes(shape: BodyShape): AttachmentNode[] {
  // (Lane B: a hold has places on its floor as well.)
  return [...sixNodes(shape), ...holdNodes(shape)];
}
function sixNodes(shape: BodyShape): AttachmentNode[] {
  const skin = bodySkin(shape),
    half = shape.length / 2,
    front = endPoint(skin, 'front'),
    rear = endPoint(skin, 'rear'),
    side = (theta: number): PartVector => skin.point(0, theta).toArray();
  return [
    [front[0], half, front[2], 0, 1, 0],
    [rear[0], -half, rear[2], 0, -1, 0],
    [...side(Math.PI / 2), 1, 0, 0],
    [...side(-Math.PI / 2), -1, 0, 0],
    [...side(0), 0, 0, 1],
    [...side(Math.PI), 0, 0, -1]
  ];
}
/** The middle of an end's face, or the tip of its cap. */
function endPoint(skin: BodySkin, end: BodyEnd): PartVector {
  const half = skin.size[1] / 2,
    s = skin.at(end === 'front' ? half : -half);
  return [s.x, end === 'front' ? half : -half, s.z];
}
/** Radius (m) of an end where the hot flow stops: half a flat face, the tip of a cap. */
function noseRadius(shape: BodyShape, end: BodyEnd): number {
  const half = Math.min(shape[end].w, shape[end].h) / 2,
    cap = shape.caps?.[end];
  if (!cap || cap.face) return half;
  // An ellipsoid's tip has the radius half²/length; an ogive's is a tenth of its base.
  return Math.max(0.05, 0.1 * half + (Math.min(half, (half * half) / cap.length) - 0.1 * half) * cap.blunt);
}
function bodySpec(base: ShapedBase, shape: BodyShape): PartDefinition {
  const skin = bodySkin(shape),
    {volume, skin: area, shell, flatness} = bodyFigures(skin),
    [w, length, h] = skin.size,
    deck = shape.use === 'cabin' && !!shape.caps?.front,
    fuel = shape.use === 'tank' ? PROPELLANT * volume * (shape.fill ?? 1) : 0,
    mass =
      shape.use === 'cabin'
        ? flatness * shell + CABIN * area + (deck ? DECK * Math.min(area, DECK_AREA) : 0)
        : shape.use === 'hull' || shape.use === 'dive'
          ? Math.max(shell, (shape.use === 'hull' ? HULL : DIVE) * volume)
          : shape.light
            ? LIGHT_SKIN * area
            : Math.max(shell, flatness * TANK_SHARE * fuel),
    low = shape.use === 'hull' ? HULL_LOW : shape.use === 'dive' ? DIVE_LOW : 0,
    face = w * h,
    slices = Array.from({length: SLICES}, (_, i): Box => {
      const y = ((i + 0.5) / SLICES - 0.5) * length,
        s = skin.at(y);
      return {center: [s.x, y, s.z], size: [Math.max(0.04, s.w), length / SLICES, Math.max(0.04, s.h)]};
    }),
    solid = centred(slices),
    // The lower half of a hull carries most of its weight.
    laden = low
      ? centred(
          slices.flatMap(b =>
            [-1, 1].map((side): Box => {
              const [x, y, z] = b.center,
                [bw, bl, bh] = b.size;
              return {
                center: [x, y, z + (side * bh) / 4],
                size: [bw, bl, bh / 2],
                weight: bw * bl * bh * (0.5 - side * 2 * low)
              };
            })
          )
        )
      : null,
    drag: [number, number] = [FLAT, FLAT],
    wave: [number, number] = [FLAT, FLAT],
    baseDrag: [number, number] = [0, 0],
    spans: [number, number] = [1, 1],
    ring: [number, number] = [0, 0],
    faces: [number, number] = [0, 0];
  // Each end as the wind sees it from there, on the body's whole frontal box: the flat face, the ring of skin
  // that leans out from it to the body's full section, or a cap.
  for (const [i, end] of (['front', 'rear'] as const).entries()) {
    const s = skin.end(end),
      share = Math.min(1, (s.w * s.h) / face),
      cap = shape.caps?.[end],
      mouth = end === 'front' && !!shape.intake,
      // (Lane B: over the middle sections too.)
      out = skin.opening(end);
    let flat = FLAT,
      steep = lean(out);
    // (Lane B: a flat end with a rounded edge is a flat end.)
    if (cap && !cap.face) {
      // Subsonic pressure drag and wave drag both fall with the cap's fineness (the stock cockpit, 1.6
      // diameters long, has 0.02 and 0.08; the stock cones, 0.8, 0.15).
      const fineness = cap.length / Math.sqrt(s.w * s.h);
      flat = Math.min(FLAT, 0.02 + 0.2 / (1 + (2.2 * fineness) ** 2));
      steep = Math.max(steep, Math.min(FLAT, 0.03 + 0.37 / (1 + (1.7 * fineness) ** 2)));
      wave[i] = steep * share + lean(out) * (1 - share);
    }
    if (mouth) {
      flat = INTAKE;
      wave[i] = INTAKE_WAVE * share + lean(out) * (1 - share);
    }
    // Facing aft: the flat face, and as much of what closes toward it as the flow does not follow.
    const fill = sectionShare(s.n),
      blunt = cap && !cap.face ? separation(Math.sqrt(s.w * s.h) / 2 / cap.length) : 1,
      loose = separation(out);
    baseDrag[i] = BASE * fill * (share * blunt + (1 - share) * loose);
    spans[i] = Math.max(loose, Math.min(1, Math.max(s.w / w, s.h / h)));
    faces[i] = cap || mouth ? 0 : share;
    ring[i] = lean(out);
    drag[i] = Math.max(0.01, flat * share + lean(out) * (1 - share));
    if ((!cap || cap.face) && !mouth) wave[i] = drag[i];
  }
  const share = skin.knots.reduce((sum, k) => sum + sectionShare(k.section.n), 0) / skin.knots.length,
    tip = Math.max(noseRadius(shape, 'front'), noseRadius(shape, 'rear'));
  return {
    name: base.name,
    code: base.code,
    cat: base.cat,
    desc: base.desc,
    shape,
    size: [w, length, h],
    mass,
    ...(fuel > 0 && {fuel}),
    ...(deck && {
      control: true,
      commandFrame: 'forward' as const,
      battery: Math.round(DECK_BATTERY * area)
    }),
    ...(shape.light && {maxTemperature: LIGHT_HEAT}),
    // A sealed hull floats on its whole volume.
    volume,
    massCenter: (laden ?? solid).center,
    ...(laden && {volumeCenter: solid.center}),
    // Along its length the ends decide; broadside the whole of it stands in the way.
    waterResistance: [
      shape.use === 'dive' ? 0.4 : 1,
      low ? WATER_FINE : WATER_FINE + ((WATER_BLUFF - WATER_FINE) * (drag[0] + drag[1])) / (2 * FLAT),
      shape.use === 'dive' ? 0.4 : 1
    ],
    waterDrag: WATER_DRAG,
    ...(shape.use === 'hull' && {planingArea: 0.6 * w * length}),
    ...(shape.use === 'dive' && {ballast: DIVE_BALLAST * volume}),
    collisionBoxes: (laden ?? solid).boxes,
    shroudSupport: true,
    surfaceRound: true,
    axialDrag: drag,
    axialWaveDrag: wave,
    noseRadius: Math.min(tip, w / 2, h / 2, length / 2),
    ends: {base: baseDrag, span: spans, share, face: faces, ring, skin: area / (2 * (w + h) * length)}
  };
}

// --- Wings ----------------------------------------------------------------------------------------------------
/** Skin, ribs and fittings per m² (with its spar the stock 2 m panel has 26.2; the control surfaces: 23.8). */
const WING_SKIN = 22.2,
  SURFACE_SKIN = 23.8;
/** Load per m² a wing of that weight bears before it breaks: 60 kPa on the stock 2 m panel… */
const PANEL_STRENGTH = 60000,
  /** …whose section modulus over bending arm (root chord² · thickness / (area · arm)) is this. */
  PANEL_SECTION = (1.6 ** 2 * 0.075) / (2.1 * 0.9),
  /** What every wing is built to bear at least: longer or thinner ones get the weight of a stronger spar. */
  LEAST_STRENGTH = 30000;
/**
 * The spar that bears it: two caps, over 0.8 of the root's thickness apart, of an alloy worked at 300 MPa and of
 * 2700 kg/m³, which thin out toward the tip to two fifths of a bar of the root's section. The stock 2 m panel's
 * weighs 4 kg/m²; an airliner's wing comes out at 80-100 kg/m² in all, a business jet's at 45.
 */
const SPAR = (2 * 0.4 * 2700) / (0.8 * 300e6);
/**
 * A light aircraft's wing: 0.5 mm skins over ribs that weigh this per m², and a spar for this load (Pa). A Cessna 172's
 * comes out at 95 kg a side (real about 100), a Pitts' panel at 19 (22). It breaks in a hard pull at 95 m/s.
 */
const LIGHT_WING = 6.5,
  LIGHT_SURFACE = 7.5,
  LIGHT_LOAD = 8000;
/**
 * A solar aircraft's wing. Film, ribs and edges of foam and carbon 1.2 kg/m² and silicon cells 0.13 mm thick with their film
 * and wiring 0.8 kg/m²; the spar is carbon, worked at 600 MPa and of 1600 kg/m³. In all some 2.2 to 3 kg/m². (NASA's Helios
 * of 2001 weighed 600 kg empty for 184 m², 3.3 kg/m² with its fourteen motors; Solar Impulse 2 had cells of 0.135 mm and 23%.)
 * It bears this load (Pa): some five times what such a craft weighs on it.
 */
const FILM_WING = 2,
  FILM_SURFACE = 2.4,
  FILM_LOAD = 600,
  FILM_HEAT = 370,
  FILM_SPAR = (2 * 0.4 * 1600) / (0.8 * 600e6);
/** EC/s for each m² of it square to the sun: cells of 23% on 80% of the upper side, 1361 W/m², 850 W to the EC/s. */
const FILM_POWER = (0.23 * 0.8 * 1361) / 850;
/** Load (Pa) a control surface bears; its jack gives way long before (wing-section.ts deflected). */
const SURFACE_STRENGTH = 120000;
/** Fuel a wing's box holds: this share of its thickness times its chord squared, per metre of span. */
const WING_TANK = 0.35;
/** Lift coefficient a cambered section has at no angle of attack, per unit of camber (4.5 · 1.83 rad). */
const CAMBER_LIFT = 8.2;
const WING_STEPS = 40;
interface WingFigures {
  area: number;
  chord: number;
  thickness: number;
  /** Quarter chord of the whole section (control surfaces included), weighted by the area that is left. */
  ac: PartVector;
  /** Distance of the area's centre from the root (m). */
  arm: number;
  /** Volume (m³) of the section, and of what of it lies between the spars and can hold fuel. */
  volume: number;
  tank: number;
  boxes: Box[];
}
/** Strips of a wing, or of one control surface of it: `nose` to `end` of the local chord at each station. */
function wingFigures(shape: WingShape | CutShape): WingFigures {
  const skin = wingSkin(shape),
    span = skin.panel.span,
    [from, to] = shape.kind === 'cut' ? [shape.from, shape.to] : [0, 1],
    cuts = shape.kind === 'wing' ? shape.cuts : [],
    ac = new T.Vector3(),
    width = ((to - from) * span) / WING_STEPS,
    boxes: Box[] = [],
    groups = shape.kind === 'cut' ? 1 : 4;
  let area = 0,
    square = 0,
    thick = 0,
    arm = 0,
    volume = 0,
    tank = 0;
  for (let i = 0; i < WING_STEPS; i++) {
    const s = from + ((i + 0.5) / WING_STEPS) * (to - from),
      nose = shape.kind === 'cut' ? 1 - shape.chord : 0,
      cut = cuts.find(c => s > c.from && s < c.to),
      end = cut ? 1 - cut.chord : 1,
      full = skin.chord(s),
      strip = (end - nose) * full * width;
    area += strip;
    square += strip * full;
    thick += strip * skin.thickness(s);
    arm += strip * (s - from) * span;
    // A section fills 0.68 of its thickness times its chord; a control surface is about a triangle.
    volume +=
      (shape.kind === 'cut' ? 0.4 * (end - nose) : 0.68 * end) * skin.thickness(s) * full * full * width;
    tank += WING_TANK * skin.thickness(s) * full * full * width;
    ac.addScaledVector(skin.point(s, 0.25), strip);
  }
  for (let g = 0; g < groups; g++) {
    // Box of a quarter of the span: its mean chord at its middle.
    const s = from + ((g + 0.5) / groups) * (to - from),
      nose = shape.kind === 'cut' ? 1 - shape.chord : 0,
      cut = cuts.find(c => s > c.from && s < c.to),
      end = cut ? 1 - cut.chord : 1,
      c = skin.chord(s),
      depth = shape.kind === 'cut' ? 0.4 : 0.7;
    boxes.push({
      center: skin.point(s, (nose + end) / 2).toArray(),
      size: [((to - from) * span) / groups, (end - nose) * c, Math.max(0.04, depth * skin.thickness(s) * c)]
    });
  }
  return {
    area,
    chord: square / area,
    thickness: thick / area,
    ac: ac.divideScalar(area).toArray(),
    arm: arm / area,
    volume,
    tank,
    boxes
  };
}
const mirrored: PartVector = [0, Math.PI, 0];
function wingSpec(base: ShapedBase, shape: WingShape): PartDefinition {
  const skin = wingSkin(shape),
    f = wingFigures(shape),
    solid = centred(f.boxes),
    root: PartVector = skin.point(0, 0.5).toArray(),
    tip: PartVector = skin.point(1, 0.5).toArray(),
    section = (shape.root ** 2 * shape.thick[0]) / (f.area * f.arm),
    strength = (PANEL_STRENGTH * section) / PANEL_SECTION,
    // Bending moment at the root under that load, over the depth of the root's section.
    load = shape.film ? FILM_LOAD : shape.light ? LIGHT_LOAD : LEAST_STRENGTH,
    spar =
      ((shape.film ? FILM_SPAR : SPAR) * load * f.area * f.arm * shape.span) / (shape.root * shape.thick[0]),
    fuel = shape.film ? 0 : PROPELLANT * f.tank * (shape.fill ?? 0),
    back = skin.point(0, 0.25);
  return {
    name: base.name,
    code: base.code,
    cat: base.cat,
    desc: base.desc,
    shape,
    size: [...skin.size],
    mass: (shape.film ? FILM_WING : shape.light ? LIGHT_WING : WING_SKIN) * f.area + spar,
    ...(shape.light && {maxTemperature: LIGHT_HEAT}),
    ...(shape.film && {maxTemperature: FILM_HEAT, solarPower: FILM_POWER * f.area}),
    ...(fuel > 0 && {fuel}),
    volume: f.volume,
    wing: f.area,
    chord: f.chord,
    ac: f.ac,
    massCenter: solid.center,
    collisionBoxes: solid.boxes,
    breakPressure:
      shape.film || shape.light ? load : Math.min(PANEL_STRENGTH, Math.max(LEAST_STRENGTH, strength)),
    thicknessRatio: f.thickness,
    sweep: shape.sweep,
    ...(shape.camber && {camberLift: CAMBER_LIFT * shape.camber * shape.hand}),
    attachmentNodes: [
      [...root, -1, 0, 0],
      [...tip, 1, 0, 0]
    ],
    placementNode: 0,
    surfaceMount: [...root, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceLevel: 'horizontal',
    // The root rib stands in the skin by a part of its thickness, so that it closes on a round body.
    surfaceEmbed: Math.min(0.05, 0.1 * shape.root * shape.thick[0]),
    mirrorRotation: mirrored,
    ...(shape.spoilers && {spoilers: true}),
    ...(shape.moves === 'trim' && {trimmable: true, hingePivot: skin.point(0, 0.7).toArray()}),
    ...(shape.moves === 'all' && {controlAxis: 'auto', maxDeflection: 18, hingePivot: back.toArray()})
  };
}
const ROLES: Record<CutRole, Partial<PartDefinition>> = {
  aileron: {controlAxis: 'roll', maxDeflection: 22},
  elevator: {controlAxis: 'pitch', maxDeflection: 25},
  rudder: {controlAxis: 'yaw', maxDeflection: 28},
  flap: {flapAngles: SLOTTED_FLAP.angles, fowler: structuredClone(SLOTTED_FLAP.fowler)},
  flaperon: {
    controlAxis: 'roll',
    maxDeflection: 22,
    flapAngles: SLOTTED_FLAP.angles,
    fowler: structuredClone(SLOTTED_FLAP.fowler)
  }
};
function cutSpec(base: ShapedBase, shape: CutShape): PartDefinition {
  const skin = wingSkin(shape),
    f = wingFigures(shape),
    solid = centred(f.boxes),
    hinge: PartVector = skin.point((shape.from + shape.to) / 2, 1 - shape.chord).toArray();
  return {
    name: base.name,
    code: base.code,
    cat: base.cat,
    desc: base.desc,
    shape,
    size: [...skin.size],
    mass: (shape.panel.film ? FILM_SURFACE : shape.panel.light ? LIGHT_SURFACE : SURFACE_SKIN) * f.area,
    ...(shape.panel.light && {maxTemperature: LIGHT_HEAT}),
    ...(shape.panel.film && {maxTemperature: FILM_HEAT}),
    // It hangs on its hinge along its whole span: the wing under it goes first.
    breakPressure: shape.panel.film ? 2 * FILM_LOAD : shape.panel.light ? 2 * LIGHT_LOAD : SURFACE_STRENGTH,
    volume: f.volume,
    wing: f.area,
    chord: f.chord,
    ac: f.ac,
    massCenter: solid.center,
    collisionBoxes: solid.boxes,
    thicknessRatio: f.thickness,
    sweep: shape.panel.sweep,
    ...(shape.panel.camber && {camberLift: CAMBER_LIFT * shape.panel.camber * shape.panel.hand}),
    attachmentNodes: [[...hinge, 0, 1, 0]],
    surfaceMount: [...hinge, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    surfaceLevel: 'horizontal',
    mirrorRotation: mirrored,
    hingePivot: hinge,
    ...ROLES[shape.role]
  };
}

/** Lane E: a thin glass-fibre skin on clips, kg per m² (a light aircraft's fairings: 2-4). */
const COVER_SKIN = 3.5;
function coverSpec(base: ShapedBase, shape: CoverShape): PartDefinition {
  const {length, width, height, front, rear, form} = shape,
    // Its tapers count for half.
    long = length - (front + rear) / 2,
    across = form === 'strake' ? 2 * height + 0.4 * width : width + 1.2 * height,
    foot: PartVector = [0, 0, -height / 2];
  return {
    name: base.name,
    code: base.code,
    cat: base.cat,
    desc: base.desc,
    shape,
    size: [width, length, height],
    mass: Math.max(0.3, COVER_SKIN * across * long),
    volume: 0.02 * across * long,
    // What the air meets: a slim ridge, without the feet it runs out in.
    dragBox: {
      center: [0, (rear - front) / 4, -0.2 * height],
      size: [(form === 'strake' ? 0.25 : 0.6) * width, long, 0.6 * height]
    },
    attachmentNodes: [[...foot, 0, 0, -1]],
    surfaceMount: [...foot, 0, 0, -1],
    surfaceUp: [0, 1, 0]
  };
}
const freeze = <V>(value: V): V => {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) freeze(v);
  }
  return value;
};
// Per shape object (what the flight step asks for thousands of times a second), and per type and content for
// the copies that every validation, save and new flight makes.
const byObject = new WeakMap<PartShape, PartDefinition>(),
  byKey = new Map<string, PartDefinition>(),
  KEPT = 512;
function figures(base: ShapedBase, own: PartShape): PartDefinition {
  // Lane B: shells and holds take a plain body's figures and change what is theirs (shell-spec.ts).
  if (own.kind === 'shell')
    return shellSpec(
      bodySpec(base, {
        kind: 'body',
        length: own.length,
        front: own.front,
        rear: own.form === 'fairing' ? own.front : own.rear,
        ...(own.nose && {caps: {front: own.nose}}),
        use: 'empty'
      }),
      own
    );
  if (own.kind === 'body') {
    const plain = bodySpec(base, own);
    return own.use === 'bay' ? baySpec(plain, own) : plain;
  }
  if (own.kind === 'cover') return coverSpec(base, own);
  return own.kind === 'wing' ? wingSpec(base, own) : cutSpec(base, own);
}
/** The definition of a shaped part; the default shape of the type when it has none. The shape becomes read-only. */
export function shapedSpec(type: ShapedType, shape: PartShape = SHAPED_PARTS[type].shape): PartDefinition {
  let known = byObject.get(shape);
  if (known) return known;
  const base = SHAPED_PARTS[type];
  if (base.kind !== shape.kind) throw Error('部品の種類と形が合いません: ' + type);
  const own = freeze(normalizeShape(shape)),
    key = JSON.stringify(own);
  known = byKey.get(key);
  if (!known) {
    known = freeze(figures(base, own));
    if (byKey.size >= KEPT) for (const oldest of byKey.keys()) if (byKey.delete(oldest)) break;
    byKey.set(key, known);
  }
  byObject.set(freeze(shape), known);
  return known;
}
