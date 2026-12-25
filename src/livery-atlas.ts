// The lettering of a livery as one texture of distance fields, sharp from a hand's breadth to the far end of the
// runway: R the name, the number and the emblem, B the part of the emblem in the third colour,
// A the service stencils (the same on every craft). The letters are the game's own, squared and even in weight,
// drawn as strokes, so that they look alike on every device; characters it has not (Japanese names) come from
// the system's sans serif, as heavy as the densest of them can be with the spaces between its strokes open.
import * as T from 'three';

export const ATLAS = {width: 1024, height: 512} as const;
/** Distance (texels) that the full range of a channel spans to either side of an edge. */
export const ATLAS_SPREAD = 8;
const CAP = 118,
  /** Strokes of each letter in a box 10 high; `*` rounds a corner, `~` one of a small bowl, `z` closes; the number is the advance width. */
  GLYPHS: Record<string, readonly [width: number, ...strokes: string[]]> = {
    A: [7.2, '0,10 0,0* 7.2,0* 7.2,10', '0,6 7.2,6'],
    B: [7, '0,0 6.6,0* 6.6,4.8* 0,4.8', '0,4.8 7,4.8* 7,10* 0,10', '0,-1.05 0,11.05'],
    C: [7, '7,2.7 7,0* 0,0* 0,10* 7,10* 7,7.3'],
    D: [7.2, '0,0 7.2,0* 7.2,10* 0,10', '0,-1.05 0,11.05'],
    E: [6.6, '7.2,0 0,0* 0,10* 7.2,10', '0,5 6.4,5'],
    F: [6.3, '7,0 0,0* 0,11.05', '0,5.2 6.1,5.2'],
    G: [7.2, '7.2,2.6 7.2,0* 0,0* 0,10* 7.2,10* 7.2,5.2 3.9,5.2'],
    H: [7.2, '0,-1.05 0,11.05', '7.2,-1.05 7.2,11.05', '0,5 7.2,5'],
    I: [0, '0,-1.05 0,11.05'],
    J: [5.8, '5.8,-1.05 5.8,10* 0,10* 0,7'],
    K: [6.9, '0,-1.05 0,11.05', '7.2,-.4 .5,5.6', '2.9,3.6 7.5,10.5'],
    L: [6, '0,-1.05 0,10* 6.6,10'],
    M: [9, '0,11.05 0,0 4.5,6.6 9,0 9,11.05'],
    N: [7.4, '0,11.05 0,0 7.4,10 7.4,-1.05'],
    O: [7.4, '0,0* 7.4,0* 7.4,10* 0,10* z'],
    P: [6.9, '0,0 6.9,0* 6.9,5.9* 0,5.9', '0,-1.05 0,11.05'],
    Q: [7.4, '0,0* 7.4,0* 7.4,10* 0,10* z', '4.6,6.8 8.4,11.4'],
    R: [7, '0,0 6.8,0* 6.8,5.6* 0,5.6', '0,-1.05 0,11.05', '3.7,5.6 7.3,10.6'],
    S: [6.9, '6.9,2.5 6.9,0* 0,0* 0,5* 6.9,5* 6.9,10* 0,10* 0,7.5'],
    T: [7, '-.3,0 7.3,0', '3.5,0 3.5,11.05'],
    U: [7.2, '0,-1.05 0,10* 7.2,10* 7.2,-1.05'],
    V: [7.8, '-.2,-.6 3.9,10 8,-.6'],
    W: [11, '-.2,-.6 2.7,10 5.5,1.6 8.3,10 11.2,-.6'],
    X: [7.4, '-.1,-.5 7.5,10.5', '7.5,-.5 -.1,10.5'],
    Y: [7.6, '-.2,-.5 3.8,5.4 7.8,-.5', '3.8,5.4 3.8,11.05'],
    Z: [7, '0,0 7,0 0,10 7.3,10'],
    0: [6.8, '0,0* 6.8,0* 6.8,10* 0,10* z'],
    1: [2.6, '-.4,2.2 2.6,.2 2.6,11.05'],
    2: [6.7, '0,2.5 0,0* 6.7,0* 6.7,5* 0,5* 0,10 7.2,10'],
    3: [6.7, '-.2,0 6.7,0* 6.7,10* -.2,10', '1.4,4.9 6.7,4.9'],
    4: [6.9, '5.1,11.05 5.1,0 0,7 7.4,7'],
    5: [6.7, '6.9,0 0,0 0,4.4 6.7,4.4* 6.7,10* -.2,10'],
    6: [6.7, '6.4,0 0,0* 0,10* 6.7,10* 6.7,4.7* 0,4.7'],
    7: [6.5, '-.3,0 6.6,0 2.6,10.7'],
    // Two bowls, the upper one smaller: a nought with a bar across reads as one crossed out.
    8: [6.8, '.75,0~ 6.05,0~ 6.05,4.75~ .75,4.75~ z', '0,4.75~ 6.8,4.75~ 6.8,10~ 0,10~ z'],
    9: [6.7, '.3,10 6.7,10* 6.7,0* 0,0* 0,5.3* 6.7,5.3'],
    '-': [3.6, '-.2,5.2 3.8,5.2'],
    '.': [0, '0,9.1 0,11.05'],
    ',': [0.4, '.4,9 0,12'],
    '/': [4.4, '-.2,11 4.6,-1'],
    "'": [0, '0,-1.05 0,2.4'],
    ':': [0, '0,2.6 0,4.3', '0,8.2 0,9.9'],
    '+': [5, '0,5.2 5,5.2', '2.5,2.7 2.5,7.7'],
    '!': [0, '0,-1.05 0,7', '0,9.1 0,11.05'],
    '#': [6.4, '1.9,0 1.3,10', '5.1,0 4.5,10', '-.2,3.2 6.6,3.2', '-.4,6.8 6.4,6.8']
  };
const WEIGHT = 2.15,
  GAP = 3.2,
  SPACE = 4.6;
type Pen = CanvasRenderingContext2D;
function stroke(pen: Pen, path: string, x: number, y: number, unit: number) {
  const tokens = path.split(' '),
    closed = tokens.at(-1) === 'z',
    pts = tokens
      .filter(t => t !== 'z')
      .map(t => {
        const round = /[*~]$/.test(t),
          [px, py] = (round ? t.slice(0, -1) : t).split(',').map(Number);
        return {x: x + px * unit, y: y + py * unit, r: t.endsWith('*') ? 2.5 * unit : round ? 2.2 * unit : 0};
      });
  pen.beginPath();
  if (closed) {
    // Begin in the middle of a side: every corner is rounded.
    pen.moveTo((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
    for (let i = 1; i <= pts.length; i++) {
      const at = pts[i % pts.length],
        next = pts[(i + 1) % pts.length];
      pen.arcTo(at.x, at.y, next.x, next.y, at.r);
    }
    pen.closePath();
  } else {
    pen.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const at = pts[i],
        next = pts[i + 1];
      if (at.r && next) pen.arcTo(at.x, at.y, next.x, next.y, at.r);
      else pen.lineTo(at.x, at.y);
    }
  }
  pen.stroke();
}
/** The heaviest upright sans serif of the system, Japanese shapes first (on a device set to Chinese too). */
const SYSTEM = (size: number, weight: number) =>
    `${weight} ${size}px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", "Meiryo", Roboto, sans-serif`,
  /** Ideographs, kana and their marks: each stands in a square. */
  SQUARE =
    /[\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u,
  /** Side of that square in units (with the gap to the next), the letters' own size in caps, and the height of its middle over the base line. */
  SQUARE_WIDE = 10.2 + GAP,
  SQUARE_EM = 1.16,
  SQUARE_MIDDLE = 0.38,
  /** Marks that lie along the line however it is written. */
  ALONG = /[ー〜～…―（）「」『』［］【】〈〉《》]/,
  /** Small kana and stops, which stand toward the upper right of their square in a line written downward. */
  SMALL = /[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ、。，．]/;
/** Whether a line has letters that are not the game's own: they come from a font of the system. */
export const fromSystem = (text: string): boolean =>
  Array.from(text.toUpperCase()).some(c => c !== ' ' && !GLYPHS[c]);
/**
 * The weights a line may have, and the share of its square that the densest of its letters may cover with ink at each: over it the
 * spaces between its strokes close when the line is small.
 */
export const WEIGHTS: readonly (readonly [weight: number, ink: number])[] = [
  [900, 0.6],
  [700, 0.69],
  [500, 0.72],
  [400, 1]
];
const /** Letters that are tried: their size, and a character that no font has. */
  TRY = 48,
  NOBODY = '\u{10fffe}';
/** The heaviest weight at which every letter of a line stays open; `ink`: the share a letter covers at a weight. */
export const weightFor = (
  letters: readonly string[],
  ink: (letter: string, weight: number) => number
): number =>
  (WEIGHTS.find(([weight, most]) => letters.every(c => ink(c, weight) <= most)) ??
    WEIGHTS[WEIGHTS.length - 1])[0];
interface SystemFace {
  weight: number;
  /** Characters no font of this device can draw. */
  missing: ReadonlySet<string>;
}
let trial: Pen | null | undefined;
const tries = new Map<string, {ink: number; print: number}>();
/** A letter as it comes out at a weight: the share of its square that is ink, and a sum that tells it from others. */
function tryLetter(c: string, weight: number): {ink: number; print: number} {
  const key = weight + c,
    known = tries.get(key);
  if (known) return known;
  trial ??= sheet(1.5 * TRY, 1.5 * TRY);
  let ink = 0,
    print = 0;
  if (trial) {
    trial.clearRect(0, 0, 1.5 * TRY, 1.5 * TRY);
    trial.font = SYSTEM(TRY, weight);
    trial.fillText(c, 0.25 * TRY, 1.15 * TRY);
    const {data} = trial.getImageData(0, 0, 1.5 * TRY, 1.5 * TRY);
    for (let i = 3; i < data.length; i += 4) {
      ink += data[i];
      print = (Math.imul(print, 31) + data[i]) | 0;
    }
  }
  const made = {ink: ink / 255 / (0.92 * TRY) ** 2, print};
  if (tries.size > 2000) tries.clear();
  tries.set(key, made);
  return made;
}
/** How the letters of a line that the game has not are drawn on this device, one weight for all of the line. */
function systemFace(text: string): SystemFace {
  const letters = Array.from(new Set(text)).filter(c => c !== ' ' && !GLYPHS[c]),
    heavy = WEIGHTS[0][0],
    nobody = tryLetter(NOBODY, heavy).print,
    missing = new Set(trial ? letters.filter(c => tryLetter(c, heavy).print === nobody) : []),
    there = letters.filter(c => !missing.has(c));
  // (Lighter ones are tried only where the heavier are too dense.)
  return {weight: weightFor(there, (c, weight) => tryLetter(c, weight).ink), missing};
}
/** What a letter of the system's takes along a line, in units. */
function systemWidth(pen: Pen, c: string, face: SystemFace): number {
  if (SQUARE.test(c)) return SQUARE_WIDE;
  if (face.missing.has(c)) return 4 + GAP;
  pen.font = SYSTEM(100, face.weight);
  return pen.measureText(c).width / 7.6 + 0.6;
}
/** Width of a line of lettering in units of a tenth of the cap height, edge to edge. */
function lineWidth(pen: Pen, text: string): number {
  const face = fromSystem(text) ? systemFace(text) : null;
  let x = 0;
  for (const c of text) {
    const glyph = GLYPHS[c];
    if (c === ' ') x += SPACE;
    else if (glyph) x += glyph[0] + GAP;
    else if (face) x += systemWidth(pen, c, face);
  }
  return Math.max(1, x - GAP + WEIGHT);
}
/** Width over cap height of a line as a pen draws it, letters of the system's font as wide as they come. */
export const lineWidthOf = (pen: Pen, text: string): number =>
  lineWidth(pen, text.toUpperCase()) / (10 + WEIGHT);
const aspects = new Map<string, number>();
/** Width over cap height of a line of the game's lettering, without a canvas: other characters count as square. */
export function letteringAspect(text: string): number {
  // (Lane D: every point of a hull that looks for a free place asks for the same two or three.)
  const known = aspects.get(text);
  if (known !== undefined) return known;
  let x = 0;
  for (const c of text.trim().toUpperCase())
    x += c === ' ' ? SPACE : GLYPHS[c] ? GLYPHS[c][0] + GAP : SQUARE_WIDE;
  const aspect = Math.max(1, x - GAP + WEIGHT) / (10 + WEIGHT);
  if (aspects.size > 500) aspects.clear();
  aspects.set(text, aspect);
  return aspect;
}
/**
 * Draws a line with its top left at (x, y); returns its width in pixels. `down`: the line will hang on end and be read from its
 * top: ideographs and kana are turned, so that they stand one under the other.
 */
export function drawLettering(
  pen: Pen,
  text: string,
  x: number,
  y: number,
  cap: number,
  down = false
): number {
  const unit = cap / (10 + WEIGHT),
    shown = text.toUpperCase(),
    width = lineWidth(pen, shown) * unit,
    face = fromSystem(shown) ? systemFace(shown) : null;
  let at = x + (WEIGHT / 2) * unit;
  pen.lineWidth = WEIGHT * unit;
  pen.lineCap = 'butt';
  pen.lineJoin = 'miter';
  pen.miterLimit = 3;
  for (const c of shown) {
    const glyph = GLYPHS[c];
    if (c === ' ') at += SPACE * unit;
    else if (glyph) {
      for (const path of glyph.slice(1)) stroke(pen, String(path), at, y + (WEIGHT / 2) * unit, unit);
      at += (glyph[0] + GAP) * unit;
    } else if (face) {
      const wide = systemWidth(pen, c, face),
        middle = at + ((wide - GAP) / 2) * unit;
      if (face.missing.has(c))
        // No font here has it: a square stop in its place, not the box with a cross that the browser would draw.
        pen.fillRect(middle - 1.4 * unit, y + cap / 2 - 1.4 * unit, 2.8 * unit, 2.8 * unit);
      else if (SQUARE.test(c)) {
        const em = SQUARE_EM * cap,
          turned = down && !ALONG.test(c),
          aside = turned && SMALL.test(c) ? 0.1 * em : 0;
        pen.save();
        pen.font = SYSTEM(em, face.weight);
        pen.textAlign = 'center';
        pen.textBaseline = 'alphabetic';
        pen.translate(middle, y + cap / 2);
        if (turned) pen.rotate(-Math.PI / 2);
        pen.fillText(c, aside, SQUARE_MIDDLE * em - aside);
        pen.restore();
      } else {
        pen.font = SYSTEM(cap * 1.32, face.weight);
        pen.textBaseline = 'alphabetic';
        pen.fillText(c, at - unit, y + cap * 1.04);
      }
      at += wide * unit;
    }
  }
  return width;
}
/** Width over height of the emblem. */
export const EMBLEM_ASPECT = 1.15;
/**
 * The mark of the game's own space agency, cut out of whatever it stands on: a sun going down behind a sea of three
 * lines, and the course that leaves for a star. `accent` draws the sun alone, `mark` all of it.
 */
export function drawEmblem(pen: Pen, layer: 'mark' | 'accent', x: number, y: number, w: number, h: number) {
  const at = (u: number, v: number) => [x + u * h, y + v * h] as const,
    [cx, cy, r] = [0.44, 0.56, 0.44];
  pen.beginPath();
  // The sun over the horizon.
  pen.arc(...at(cx, cy - 0.045), 0.215 * h, Math.PI, 2 * Math.PI);
  pen.closePath();
  pen.fill();
  if (layer === 'accent') return;
  // The sea: lines cut to the round of the mark, each thinner than the one above.
  for (const [from, to] of [
    [0, 0.105],
    [0.165, 0.245],
    [0.3, 0.36]
  ]) {
    const half = (d: number) => Math.sqrt(Math.max(0, r * r - d * d));
    pen.beginPath();
    pen.moveTo(...at(cx - half(from), cy + from));
    pen.lineTo(...at(cx + half(from), cy + from));
    pen.lineTo(...at(cx + half(to), cy + to));
    pen.lineTo(...at(cx - half(to), cy + to));
    pen.closePath();
    pen.fill();
  }
  // The course: round the left of the mark from the horizon up, over the sun, to the star, growing thin.
  pen.beginPath();
  pen.moveTo(...at(cx - r, cy - 0.045));
  pen.bezierCurveTo(...at(cx - 0.42, cy - 0.42), ...at(cx + 0.02, cy - 0.53), ...at(cx + 0.4, cy - 0.3));
  pen.bezierCurveTo(
    ...at(cx + 0.02, cy - 0.44),
    ...at(cx - 0.31, cy - 0.35),
    ...at(cx - r + 0.1, cy - 0.045)
  );
  pen.closePath();
  pen.fill();
  const [sx, sy] = at(cx + 0.53, cy - 0.375),
    reach = 0.175 * h;
  pen.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2,
      far = i % 2 ? 0.2 * reach : reach;
    pen.lineTo(sx + Math.cos(angle) * far, sy + Math.sin(angle) * far);
  }
  pen.closePath();
  pen.fill();
}
/** The stencils, by number: what they say, at most two lines; a leading sign draws a symbol before them;
 * '#' digits that stand upright when the line is hung on end (draught marks). */
export const STENCILS: readonly string[] = [
  'NO STEP',
  '>RESCUE',
  'LOX FILL/DRAIN',
  'FUEL FILL/DRAIN',
  'VENT/KEEP CLEAR',
  '=GROUND HERE',
  '^JACK POINT',
  'STATIC PORT/KEEP CLEAN',
  '!DANGER/HOT EXHAUST',
  'HOIST HERE',
  'ACCESS 2L-14/TORQUE 9 NM',
  'ACCESS 3R-07/AVIONICS',
  'OXYGEN',
  'EXT POWER/28 V DC',
  'WATER DRAIN',
  '!CUT HERE/EMERGENCY',
  'N2 PURGE',
  'PUSH TO OPEN',
  'DO NOT PAINT',
  'S/N NM-0417/MFD 12-26',
  '!',
  'NO HAND HOLD',
  '^TIE DOWN',
  'HYDRAULIC/TEST PORT',
  '@',
  'Q1',
  'Q3',
  '#02468',
  'MLI/DO NOT TOUCH',
  'NM/CREW HATCH',
  'SEA CHEST',
  'BATTERY/ISOLATE HERE'
];
export const STENCIL_CELL = {width: 256, height: 64, columns: 4} as const;
/** Width over height of the lettering of a stencil as drawn in its cell. */
const stencilAspects: number[] = [];
/** What a digit of a draught mark takes along its line. */
const DIGIT = 44;
export const stencilAspect = (i: number): number =>
  // (The others are known when the atlas is drawn; a draught mark is as long as its digits, cut short it says nothing.)
  STENCILS[i]?.[0] === '#'
    ? (DIGIT * (STENCILS[i].length - 1)) / (STENCIL_CELL.height - 12)
    : (stencilAspects[i] ?? 3);
function drawStencil(pen: Pen, text: string, x: number, y: number): number {
  if (text === '@') {
    // A camera's target: quarters of a disc, two black.
    const cx = x + 32,
      cy = y + 32;
    for (const from of [0, Math.PI]) {
      pen.beginPath();
      pen.moveTo(cx, cy);
      pen.arc(cx, cy, 24, from, from + Math.PI / 2);
      pen.fill();
    }
    pen.beginPath();
    pen.lineWidth = 3;
    pen.arc(cx, cy, 24, 0, 2 * Math.PI);
    pen.stroke();
    return 52;
  }
  if (text[0] === '#') {
    // Hung on end the line reads upward from its left: turned a quarter the other way, each digit stands.
    const step = DIGIT;
    Array.from(text.slice(1)).forEach((c, i) => {
      pen.save();
      pen.translate(x + 8 + i * step + 13, y + STENCIL_CELL.height / 2);
      pen.rotate(Math.PI / 2);
      drawLettering(pen, c, -9, -13, 26);
      pen.restore();
      pen.fillRect(x + 8 + i * step + 13, y + 6, 3, 8);
    });
    return step * (text.length - 1);
  }
  const symbol = /^[>=^!]/.test(text) ? text[0] : '',
    lines = text.slice(symbol ? 1 : 0).split('/'),
    height = STENCIL_CELL.height - 12,
    cap = lines.length > 1 ? 21 : 28,
    left = symbol ? 58 : 0;
  let wide = 0;
  const widths = lines.map(l => (l ? lineWidth(pen, l) * (cap / (10 + WEIGHT)) : 0)),
    room = STENCIL_CELL.width - 14 - left,
    scale = Math.min(1, room / Math.max(1, ...widths));
  lines.forEach((l, i) => {
    if (!l) return;
    const size = cap * scale,
      top = y + 6 + (height - lines.length * size - (lines.length - 1) * 9) / 2 + i * (size + 9);
    wide = Math.max(wide, drawLettering(pen, l, x + 6 + left, top, size));
  });
  const cx = x + 6 + 24,
    cy = y + 6 + height / 2;
  pen.beginPath();
  if (symbol === '!' || symbol === '^') {
    pen.moveTo(cx, cy - 22);
    pen.lineTo(cx + 25, cy + 21);
    pen.lineTo(cx - 25, cy + 21);
    pen.closePath();
    if (symbol === '^') pen.fill();
    else {
      pen.lineWidth = 5;
      pen.stroke();
      pen.fillRect(cx - 2.5, cy - 8, 5, 15);
      pen.fillRect(cx - 2.5, cy + 10, 5, 5);
    }
  } else if (symbol === '>') {
    pen.moveTo(cx - 24, cy - 8);
    pen.lineTo(cx, cy - 8);
    pen.lineTo(cx, cy - 22);
    pen.lineTo(cx + 25, cy);
    pen.lineTo(cx, cy + 22);
    pen.lineTo(cx, cy + 8);
    pen.lineTo(cx - 24, cy + 8);
    pen.fill();
  } else if (symbol === '=')
    for (const [w, dy] of [
      [44, -2],
      [28, 8],
      [12, 18]
    ])
      pen.fillRect(cx - w / 2, cy + dy, w, 5);
  if (symbol === '=') pen.fillRect(cx - 2.5, cy - 22, 5, 20);
  return left + wide;
}

/** Signed distance of a drawing's edge, 0.5 on it, more inside (after Felzenszwalb and Huttenlocher). */
export function distanceField(alpha: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const FAR = 1e10,
    outside = new Float64Array(w * h),
    inside = new Float64Array(w * h),
    long = Math.max(w, h),
    f = new Float64Array(long),
    v = new Uint16Array(long),
    z = new Float64Array(long + 1),
    pass = (grid: Float64Array, start: number, step: number, count: number) => {
      // (Lane D: a line that is the same from end to end stays as it is; most of a sheet is empty.)
      let same = 1;
      while (same < count && grid[start + same * step] === grid[start]) same++;
      if (same === count) return;
      let k = 0;
      v[0] = 0;
      z[0] = -FAR;
      z[1] = FAR;
      f[0] = grid[start];
      for (let q = 1; q < count; q++) {
        f[q] = grid[start + q * step];
        let s = 0;
        do {
          const r = v[k];
          s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
        } while (s <= z[k] && --k > -1);
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = FAR;
      }
      for (let q = 0, i = 0; q < count; q++) {
        while (z[i + 1] < q) i++;
        const r = v[i];
        grid[start + q * step] = f[r] + (q - r) * (q - r);
      }
    };
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i] / 255;
    outside[i] = a >= 1 ? 0 : a <= 0 ? FAR : Math.max(0, 0.5 - a) ** 2;
    inside[i] = a >= 1 ? FAR : a <= 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  for (const grid of [outside, inside]) {
    for (let x = 0; x < w; x++) pass(grid, x, w, h);
    for (let y = 0; y < h; y++) pass(grid, y * w, 1, w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = Math.sqrt(inside[i]) - Math.sqrt(outside[i]);
    out[i] = Math.max(0, Math.min(255, Math.round(255 * (0.5 + d / (2 * ATLAS_SPREAD)))));
  }
  return out;
}
/** Where a piece of lettering stands in the atlas: its box in texels without the margin of its field. */
export interface AtlasBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LetteringAtlas {
  texture: T.DataTexture;
  name: AtlasBox;
  number: AtlasBox;
  emblem: AtlasBox;
}
export const EMBLEM: AtlasBox = {x: 716, y: 168, w: Math.round(192 * EMBLEM_ASPECT), h: 192},
  ROW = 152,
  M = 10;
function sheet(w: number, h: number): Pen | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const pen = canvas.getContext('2d', {willReadFrequently: true});
  if (pen) pen.fillStyle = pen.strokeStyle = '#fff';
  return pen;
}
/** Draws on a sheet and writes its field into a channel of the atlas. */
function field(data: Uint8Array, channel: number, at: AtlasBox, draw: (pen: Pen) => void) {
  const pen = sheet(at.w, at.h);
  if (!pen) return;
  draw(pen);
  const pixels = pen.getImageData(0, 0, at.w, at.h).data,
    alpha = new Uint8ClampedArray(at.w * at.h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
  const made = distanceField(alpha, at.w, at.h);
  for (let y = 0; y < at.h; y++)
    for (let x = 0; x < at.w; x++)
      data[((at.y + y) * ATLAS.width + at.x + x) * 4 + channel] = made[y * at.w + x];
}
let fixed: Uint8Array | null = null;
/** What every atlas has alike: the emblem and the stencils. */
function fixedParts(): Uint8Array {
  if (fixed) return fixed;
  const data = new Uint8Array(ATLAS.width * ATLAS.height * 4),
    box = {x: EMBLEM.x - M, y: EMBLEM.y - M, w: EMBLEM.w + 2 * M, h: EMBLEM.h + 2 * M};
  for (const [channel, layer] of [
    [0, 'mark'],
    [2, 'accent']
  ] as const)
    field(data, channel, box, pen => drawEmblem(pen, layer, M, M, EMBLEM.w, EMBLEM.h));
  const {width, height, columns} = STENCIL_CELL;
  field(data, 3, {x: 0, y: 0, w: ATLAS.width, h: ATLAS.height}, pen =>
    STENCILS.forEach((text, i) => {
      const wide = drawStencil(pen, text, (i % columns) * width, Math.floor(i / columns) * height);
      stencilAspects[i] = wide / (height - 12);
    })
  );
  return (fixed = data);
}
type Drawn = Pick<LetteringAtlas, 'name' | 'number'> & {data: Uint8Array<ArrayBuffer>};
/** Lane D: the last lines that were drawn: a craft that is opened has its lettering made ahead (craft-ahead.ts). */
const linesDrawn = new Map<string, Drawn>();
function drawLines(name: string, number: string, down: {name: boolean; number: boolean}): Drawn {
  const key = JSON.stringify([name, number, down.name, down.number]),
    known = linesDrawn.get(key);
  if (known) return known;
  const data = new Uint8Array(fixedParts()),
    write = (text: string, y: number, room: number, hung: boolean): AtlasBox => {
      let box: AtlasBox = {x: M, y: y + M, w: 1, h: CAP};
      if (text.trim())
        field(data, 0, {x: 0, y, w: room, h: ROW}, pen => {
          const wide = lineWidth(pen, text.toUpperCase()) * (CAP / (10 + WEIGHT)),
            cap = CAP * Math.min(1, (room - 2 * M) / wide),
            drawn = drawLettering(pen, text, M, M, cap, hung);
          box = {x: M, y: y + M, w: drawn, h: cap};
        });
      return box;
    },
    // Bottom row first in memory: the texture is read with v = 0 at the first row, so rows are as drawn.
    nameBox = write(name, 0, ATLAS.width, down.name),
    numberBox = write(number, ROW + 4, 680, down.number),
    drawn = {data, name: nameBox, number: numberBox};
  linesDrawn.set(key, drawn);
  if (linesDrawn.size > 2) linesDrawn.delete(linesDrawn.keys().next().value ?? '');
  return drawn;
}
/** Lettering of a livery, the lines of `down` for reading downward. The texture belongs to the caller. */
export function letteringAtlas(
  name: string,
  number: string,
  down: {name: boolean; number: boolean} = {name: false, number: false}
): LetteringAtlas {
  const {data, name: nameBox, number: numberBox} = drawLines(name, number, down),
    texture = new T.DataTexture(data, ATLAS.width, ATLAS.height, T.RGBAFormat);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return {texture, name: nameBox, number: numberBox, emblem: EMBLEM};
}
