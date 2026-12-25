// The words of marks put on by hand (marks.ts), as distance fields in one texture that all craft share: a line in a
// cell each. The game's own letters where it has them, the system's font for every other script. A word gets its
// cell when it is first painted and keeps it; when all are taken the one unused for longest makes room.
import * as T from 'three';
import {distanceField, drawLettering, fromSystem, letteringAspect, lineWidthOf} from './livery-atlas.js';

export const MARK_CELLS = {columns: 2, rows: 32, width: 512, height: 64, margin: 10, cap: 44} as const;
const {columns, rows, width, height, margin, cap} = MARK_CELLS,
  most = columns * rows,
  /** Letters of the system's font have many strokes: they get two rows, and all the width where the line is long. */
  TALL_CAP = 104;
/** Value of the field at which ink begins: under a half the letters grow bolder than drawn, which only the game's own can bear. */
export const INK_EDGE = {own: 0.46, system: 0.5} as const;
/** What a line takes in the texture: cells across and down, and the height of its letters (texels) at the most. */
export interface CellBlock {
  across: number;
  down: number;
  cap: number;
}
export const blockFor = (dense: boolean, aspect: number): CellBlock =>
  dense
    ? {across: aspect * TALL_CAP > width - 2 * margin ? 2 : 1, down: 2, cap: TALL_CAP}
    : {across: 1, down: 1, cap};
/** Cells of a block that begins at one. */
const cellsOf = (cell: number, {across, down}: CellBlock): number[] =>
  Array.from({length: across * down}, (_, i) => cell + (i % across) + columns * Math.floor(i / across));
/** The first place where a block is free, on a row and a column that its size divides; -1 where there is none. */
export function placeFor(block: CellBlock, taken: ReadonlySet<number>): number {
  for (let row = 0; row < rows; row += block.down)
    for (let column = 0; column < columns; column += block.across) {
      const cell = row * columns + column;
      if (cellsOf(cell, block).every(c => !taken.has(c))) return cell;
    }
  return -1;
}
interface Line {
  cell: number;
  aspect: number;
  block: CellBlock;
}
const lines = new Map<string, Line>();
let texture: T.DataTexture | null = null;
/** The texture, as a uniform; made when it is first asked for. */
export const markLetters = {
  get value(): T.DataTexture {
    if (!texture) {
      texture = new T.DataTexture(
        new Uint8Array(columns * width * rows * height),
        columns * width,
        rows * height,
        T.RedFormat
      );
      texture.name = 'marks';
      texture.magFilter = T.LinearFilter;
      texture.minFilter = T.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;
    }
    return texture;
  }
};
const drawn = typeof document === 'undefined' ? null : document.createElement('canvas');
/** The cell of a line of text, and its width over the height of its letters. `down`: it is read from its top (drawLettering). */
export function markLine(text: string, down = false): Line {
  const dense = fromSystem(text),
    key = (dense && down ? 'v' : 'h') + text,
    known = lines.get(key);
  if (known) {
    // The last one asked for is the last one to go.
    lines.delete(key);
    lines.set(key, known);
    return known;
  }
  const pen = drawn?.getContext('2d', {willReadFrequently: true}),
    aspect = pen ? lineWidthOf(pen, text) : letteringAspect(text),
    block = blockFor(dense, aspect),
    taken = new Set([...lines.values()].flatMap(l => cellsOf(l.cell, l.block)));
  let cell = placeFor(block, taken);
  for (const [oldest, line] of lines) {
    if (cell >= 0) break;
    lines.delete(oldest);
    for (const c of cellsOf(line.cell, line.block)) taken.delete(c);
    cell = placeFor(block, taken);
  }
  const line = {cell, aspect, block},
    [w, h] = [block.across * width, block.down * height];
  if (drawn && pen) {
    drawn.width = w;
    drawn.height = h;
    pen.fillStyle = pen.strokeStyle = '#fff';
    drawLettering(pen, text, margin, margin, Math.min(block.cap, (w - 2 * margin) / aspect), down);
    const pixels = pen.getImageData(0, 0, w, h).data,
      alpha = new Uint8ClampedArray(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
    const field = distanceField(alpha, w, h),
      {data} = markLetters.value.image,
      x0 = (cell % columns) * width,
      y0 = Math.floor(cell / columns) * height;
    if (data)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) data[(y0 + y) * columns * width + x0 + x] = field[y * w + x];
    markLetters.value.needsUpdate = true;
  }
  lines.set(key, line);
  return line;
}
/** What the shader is told of a line: its cell, and above the ink and the flags of a mark the size of its block. */
export const lineCode = ({cell, block}: Line): number =>
  cell + (block.down > 1 ? 2048 : 0) + (block.across > 1 ? 4096 : 0);
export const MARK_GLSL = /* glsl */ `
/** How much of a pixel the letters of a line cover (lineCode); p: from the middle (m), half_: half the line's width and height, px. */
float markWords(sampler2D words, int code, vec2 p, vec2 half_, float px) {
  int cell = code & 63;
  bool dense = (code & 2048) != 0;
  float room = (code & 4096) != 0 ? ${2 * width}.0 : ${width}.0;
  float aspect = half_.x / half_.y, high = min(dense ? ${TALL_CAP}.0 : ${cap}.0, (room - ${2 * margin}.0) / aspect), scale = high / (2.0 * half_.y);
  vec2 at = vec2(p.x + half_.x, half_.y - p.y) * scale + ${margin}.0;
  if (at.x < 0.0 || at.y < 0.0 || at.x > min(room, high * aspect + ${2 * margin}.0) || at.y > high + ${2 * margin}.0) return 0.0;
  vec2 uv = (vec2(float(cell % ${columns}), float(cell / ${columns})) * vec2(${width}.0, ${height}.0) + at) / vec2(${columns * width}.0, ${rows * height}.0);
  float perPixel = px * scale;
  float field = textureLod(words, uv, log2(max(perPixel, 1.0))).r;
  // (The game's own letters are drawn a little bolder than they are; ideographs have no room between their strokes for that.)
  float edge = dense ? ${INK_EDGE.system.toFixed(2)} : ${INK_EDGE.own.toFixed(2)} - 0.012 * min(perPixel, 5.0);
  return clamp((field - edge) * 16.0 / max(perPixel, 0.5) + 0.5, 0.0, 1.0) * clamp(3.0 - perPixel * (dense ? 0.1 : 0.2), 0.0, 1.0);
}
`;
