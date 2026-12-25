// The livery of a craft as plain data: which design, its three colours, finish, lettering and the places of its
// lines, and the frame that ties it to the craft. No three.js, no DOM.
//
// A part carries its livery as a short CODE in `part.paint`. Every part of a craft carries the same one, so that
// a stage, a wreck or a docked neighbour goes on wearing what it wore; a part with paint of its own carries a
// code that starts with '!'. A part without a code (or with one this build does not know) wears the design that
// suits its craft (livery-frame.ts). In a design the code has no frame: it is measured from the parts. A craft
// that takes off gets it frozen into the code, because what is left of it later has other measures.
//
// PAINT SPACE, in metres: `a` aft from the foremost point, `s` to the side (0 the plane of symmetry), `h` up from
// the axis of the body. On a rocket "forward" is up, `h` points at the viewer in the assembly hall.

/** sRGB colour as the player picks it, 0xrrggbb. */
export type LiveryColor = number;
export type LiveryFinish = 'gloss' | 'satin' | 'matt' | 'metal';
export const LIVERY_FINISHES: readonly LiveryFinish[] = ['gloss', 'satin', 'matt', 'metal'];
export type LiverySlot = 'base' | 'second' | 'accent';
/** What craft a design is made for; it also says how the skin is built (seams, rivets, tiles). */
export type LiveryClass = 'rocket' | 'jet' | 'transport' | 'lander' | 'rover' | 'ship' | 'submarine';
/** Surfaces a zone can lie on: hulls and tanks, wings and tailplanes, upright fins, pods and machinery. */
export const FAMILY = {body: 1, wing: 2, fin: 4, pod: 8, all: 15} as const;
export type Family = 'body' | 'wing' | 'fin' | 'pod';

/** The measures of a craft that a design refers to (m, paint space). */
export interface LiveryFrame {
  /** Forward direction in the craft's axes. */
  axis: 'up' | '+z' | '-z' | '+x' | '-x';
  /** The craft's point where a = s = h = 0. */
  origin: readonly [number, number, number];
  length: number;
  /** Half width and half height of the body. */
  width: number;
  height: number;
  /** Greatest h (fin tip) and greatest |s| (wing tip). */
  top: number;
  span: number;
  /** Station where the body has its full width. */
  nose: number;
  /** Station where the first stage ends (0: one stage). */
  split: number;
  /** Station where the fin begins, or where the engines do. */
  tail: number;
  /** Lowest h. */
  bottom: number;
  /** The fin at not quite half its height: station of the middle of its chord, h, and the chord (0: no fin). */
  finA: number;
  finH: number;
  finChord: number;
  /** The same of the largest wing panel, a little outside its middle: station, |s| and chord. */
  wingA: number;
  wingS: number;
  wingChord: number;
  /** Where the marks are; absent until they have been laid out on the craft. */
  marks?: readonly PlacedMark[];
}
/**
 * An area of one colour: the points where |f - at| < half, f a straight line in (a, |s|, h, r) with r the distance
 * from the axis, bent by `bend` × (distance beyond `from`)² toward the tail (or the nose, `ahead`).
 */
export interface LiveryZone {
  slot: LiverySlot;
  on: number;
  field: readonly [a: number, s: number, h: number, r: number];
  at: number;
  half: number;
  bend?: {by: number; from: number; ahead?: boolean};
  /** Stations between which it lies. */
  between?: readonly [number, number];
  /** Quarters round the axis instead of the whole girth (a roll pattern): 1 the two on the sides, -1 front and back. */
  quarters?: 1 | -1;
  /** Anti-glare: flat and darker than the colour itself. */
  flat?: true;
  /** It lies in the water: a dull coat against growth, and what grows on it all the same along its edge. */
  wet?: true;
  /** A stripe a painter masks off: it stops at what cannot be painted, at joints, flanges, hatches and louvres. */
  broken?: true;
}
/** Lettering or the emblem, projected flat from the side it is read from. */
export interface LiveryMark {
  what: 'name' | 'number' | 'emblem';
  slot: LiverySlot;
  on: number;
  /** Both flanks, upright; front and back of a rocket, reading down or upright; the top of the right wing. */
  face: 'flank' | 'rocket' | 'upright' | 'wing';
  /** Station of its middle, and where it lies across (h on a flank, s on a rocket; |s| on a wing). */
  a: number;
  v: number;
  /** Height of the letters, and the most length they may take. */
  size: number;
  fit: number;
  /** Lane B: rather on the wall of an air duct beside the hull, where there is one with room for it. */
  duct?: true;
}
/** Added to a mark's ink: it stands on a plate of its own, white with a dark edge. */
export const PLATE = 25;
/** A mark in its final place on a craft (livery-layout.ts). */
export interface PlacedMark {
  what: LiveryMark['what'];
  face: LiveryMark['face'];
  on: number;
  /** Its colour, 0…2 the livery's, 3 white, 4 black; plus five times that of the side away from the front; plus PLATE. */
  ink: number;
  /** Station of its middle; metres across (round the hull from its flank or front, or up a fin, or out a wing). */
  a: number;
  v: number;
  /** Height of the letters. */
  size: number;
  /** Radius of the hull it is wrapped round and height of its axis; 0 on a flat surface. */
  round: number;
  level: number;
}
export interface LiveryPlan {
  zones: LiveryZone[];
  marks: LiveryMark[];
}
/** What a player has chosen. */
export interface Livery {
  scheme: string;
  base: LiveryColor;
  second: LiveryColor;
  accent: LiveryColor;
  finish: LiveryFinish;
  /** Places of the design's lines, 0…1 each, 0.5 as drawn. */
  places: readonly [number, number, number];
  /** The large lettering; '' stands for the craft's own name. */
  name: string;
  number: string;
  /** Which of the marks are painted. */
  shows: {name: boolean; number: boolean; emblem: boolean};
  /** How long it has been flown: 0 as it left the works, 1 at the end of a long career. */
  wear: number;
  /** What the first colour is made of (skin-stuff.ts); left out: as the design has it. */
  stuff?: LiveryStuff;
}
/**
 * 'paint': the first colour on everything. 'parts': every part shows what it is made of, a rocket the way it is built that
 * suits it (WAYS). Then one material, for a part whose owner knows better. Then the ways of building a rocket by name: a
 * craft that has taken off carries its own, whatever is left of it. (Saves hold the place in this list: add at its end.)
 */
export const LIVERY_STUFFS = [
  'paint',
  'parts',
  'topcoat',
  'foam',
  'carbon',
  'bare',
  'thermal',
  'steel',
  'white',
  'kerosene',
  'balloon',
  'wound',
  'moon',
  'cryogenic'
] as const;
/** Ways a rocket is built (skin-stuff.ts). */
export const WAYS = ['kerosene', 'balloon', 'wound', 'moon', 'cryogenic'] as const;
export type Way = (typeof WAYS)[number];
export type LiveryStuff = (typeof LIVERY_STUFFS)[number];
/** Of a craft nobody has said anything about: flown a few times and looked after. */
export const USUAL_WEAR = 0.5;
export const NAME_LENGTH = 18,
  NUMBER_LENGTH = 8;

/** Lettering without what the code or the drawing cannot take; at most `length` characters. */
export function cleanLettering(text: string, length: number): string {
  return Array.from(text.normalize('NFC').replace(/[|\p{C}]/gu, ' '))
    .slice(0, length)
    .join('')
    .trimStart();
}
const VERSION = 'L1',
  AXES: readonly LiveryFrame['axis'][] = ['up', '+z', '-z', '+x', '-x'],
  hex = (c: LiveryColor) => c.toString(16).padStart(6, '0'),
  cm = (v: number) => String(Math.round(v * 100));
/** What a craft called this wears in large letters: 'Atlas / 29' is ATLAS, a craft without a name none. */
export function lettersOf(craftName: string): string {
  const name = cleanLettering(craftName.split('/')[0], NAME_LENGTH).trim();
  return /^(untitled|新しい機体)$/i.test(name) ? '' : name;
}
/** The code of a livery; `own` marks paint of a single part, `frame` ties it to a craft that flies. */
export function liveryCode(livery: Livery, own = false, frame: LiveryFrame | null = null): string {
  const {scheme, base, second, accent, finish, places, name, number, shows, wear, stuff} = livery,
    code = [
      (own ? '!' : '') + VERSION,
      scheme,
      hex(base) + hex(second) + hex(accent),
      LIVERY_FINISHES.indexOf(finish) +
        (shows.name ? 'n' : '') +
        (shows.number ? 'u' : '') +
        (shows.emblem ? 'e' : '') +
        // (Left out where it is as usual: older codes stay as they are.)
        (Math.round(wear * 100) === USUAL_WEAR * 100 ? '' : 'w' + Math.round(wear * 100)) +
        (stuff ? 's' + LIVERY_STUFFS.indexOf(stuff).toString(36) : ''),
      places.map(p => Math.round(p * 100)).join('.'),
      cleanLettering(name, NAME_LENGTH).trimEnd(),
      cleanLettering(number, NUMBER_LENGTH).trimEnd()
    ].join('|');
  return frame ? code + '|' + frameCode(frame) : code;
}
/** After the axis and the origin, in the order of the code. */
const FRAME_KEYS = [
  'length',
  'width',
  'height',
  'top',
  'span',
  'nose',
  'split',
  'tail',
  'bottom',
  'finA',
  'finH',
  'finChord',
  'wingA',
  'wingS',
  'wingChord'
] as const;
const frameCode = (f: LiveryFrame): string =>
  [AXES.indexOf(f.axis), ...f.origin.map(cm), ...FRAME_KEYS.map(key => cm(f[key]))].join('.') +
  (f.marks ?? []).map(markCode).join('');
const WHATS: readonly PlacedMark['what'][] = ['name', 'number', 'emblem'],
  FACES: readonly PlacedMark['face'][] = ['flank', 'rocket', 'upright', 'wing'],
  /** Marks of one craft at most; the shader has as many places. */
  MOST_MARKS = 4;
const markCode = (m: PlacedMark): string =>
  '~' +
  [
    WHATS.indexOf(m.what),
    FACES.indexOf(m.face),
    m.on,
    m.ink,
    cm(m.a),
    cm(m.v),
    cm(m.size),
    cm(m.round),
    cm(m.level)
  ].join('.');
function readMark(code: string): PlacedMark | null {
  const v = code.split('.').map(Number),
    what = WHATS[v[0]],
    face = FACES[v[1]];
  if (!what || !face || v[2] > FAMILY.all || v[3] > PLATE + 24 || !(v[6] > 0)) return null;
  return {
    what,
    face,
    on: v[2],
    ink: v[3],
    a: v[4] / 100,
    v: v[5] / 100,
    size: v[6] / 100,
    round: Math.max(0, v[7] / 100),
    level: v[8] / 100
  };
}
const CODE =
  /^(!?)L1\|([a-z]{1,16})\|([0-9a-f]{18})\|([0-3])(n?u?e?)(?:w(\d{1,3}))?(?:s([0-9a-d]))?\|(\d{1,3})\.(\d{1,3})\.(\d{1,3})\|([^|\p{C}]{0,36})\|([^|\p{C}]{0,16})(?:\|(\d(?:\.-?\d{1,7}){18})((?:~\d(?:\.-?\d{1,6}){8}){0,4}))?$/u;
export interface ReadLivery {
  livery: Livery;
  own: boolean;
  frame: LiveryFrame | null;
}
const read = new Map<string, ReadLivery | null>();
/** Reads a part's `paint`; null when it is not a code of this build. Files are untrusted: anything may come. */
export function readLivery(paint: unknown): ReadLivery | null {
  if (typeof paint !== 'string') return null;
  // (What the part has been through and what was put on it by hand stand before the livery: marks.ts.)
  const code = /^[*^]/.test(paint) ? paint.replace(/^(?:\^[^*^]*\^)?(?:\*[^*]*\*)?/, '') : paint;
  let known = read.get(code);
  if (known === undefined) {
    known = parse(code);
    if (read.size > 256) read.clear();
    read.set(code, known);
  }
  return known;
}
function parse(paint: string): ReadLivery | null {
  const m = CODE.exec(paint);
  if (!m) return null;
  const color = (i: number) => parseInt(m[3].slice(i * 6, i * 6 + 6), 16),
    place = (i: number) => Math.min(1, Number(m[8 + i]) / 100),
    livery: Livery = {
      scheme: m[2],
      base: color(0),
      second: color(1),
      accent: color(2),
      finish: LIVERY_FINISHES[Number(m[4])],
      places: [place(0), place(1), place(2)],
      name: cleanLettering(m[11], NAME_LENGTH),
      number: cleanLettering(m[12], NUMBER_LENGTH),
      shows: {name: m[5].includes('n'), number: m[5].includes('u'), emblem: m[5].includes('e')},
      wear: m[6] === undefined ? USUAL_WEAR : Math.min(1, Number(m[6]) / 100),
      ...(m[7] !== undefined && {stuff: LIVERY_STUFFS[parseInt(m[7], 36)]})
    };
  let frame: LiveryFrame | null = null;
  if (m[13]) {
    const v = m[13].split('.').map(Number),
      at = (i: number) => v[i] / 100,
      axis = AXES[v[0]];
    // Measures of no craft: the frame is left out, and measured again.
    if (axis && at(4) > 0 && at(5) > 0 && at(6) > 0)
      frame = {
        axis,
        origin: [at(1), at(2), at(3)],
        length: at(4),
        width: at(5),
        height: at(6),
        top: at(7),
        span: at(8),
        nose: at(9),
        split: at(10),
        tail: at(11),
        bottom: at(12),
        finA: at(13),
        finH: at(14),
        finChord: at(15),
        wingA: at(16),
        wingS: at(17),
        wingChord: at(18),
        marks: (m[14] ?? '')
          .split('~')
          .slice(1, 1 + MOST_MARKS)
          .flatMap(code => readMark(code) ?? [])
      };
  }
  return {livery, own: m[1] === '!', frame};
}

const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** What the blackest paint gives back: less of it, and the form it lies on is gone. */
const BLACKEST = 0.045;
/**
 * Linear RGB of a picked colour, no channel above 0.8: brighter paint does not exist. Nor does any darker than BLACKEST: a
 * deep colour is lifted to it for the most part in its own hue, and a black turns the grey that black paint is.
 */
export function linearColor(c: LiveryColor): [number, number, number] {
  const rgb = [(c >> 16) & 255, (c >> 8) & 255, c & 255].map(v => Math.min(0.8, channel(v / 255))),
    bright = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
    gain = Math.min(2.4, Math.max(1, BLACKEST / Math.max(bright, 1e-4))),
    more = Math.max(0, BLACKEST - bright * gain);
  return [rgb[0] * gain + more, rgb[1] * gain + more, rgb[2] * gain + more];
}

/** Colour slot of a point in paint space, as the shader finds it (livery-look.ts); for pictures and tests. */
export function slotAt(
  zones: readonly LiveryZone[],
  family: number,
  a: number,
  s: number,
  h: number
): LiverySlot {
  let slot: LiverySlot = 'base';
  const side = Math.abs(s);
  for (const z of zones) {
    if (!(z.on & family)) continue;
    if (z.between && (a < z.between[0] || a > z.between[1])) continue;
    const {field} = z;
    let d = field[0] * a + field[1] * side + field[2] * h - z.at;
    if (field[3]) d += field[3] * Math.sqrt(s * s + h * h);
    if (z.bend) {
      const beyond = Math.max(0, z.bend.ahead ? z.bend.from - a : a - z.bend.from);
      d += z.bend.by * beyond * beyond;
    }
    if (Math.abs(d) > z.half) continue;
    if (z.quarters && (Math.abs(s) - Math.abs(h)) * z.quarters < 0) continue;
    slot = z.slot;
  }
  return slot;
}
