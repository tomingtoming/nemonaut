// The words of marks put on by hand (marks.ts), as distance fields in one texture that all craft share: a line in a
// cell each. The game's own letters where it has them, the system's font for every other script. A word gets its
// cell when it is first painted and keeps it; when all are taken the one unused for longest makes room.
import * as T from 'three';
import {distanceField, drawLettering, letteringAspect, lineWidthOf} from './livery-atlas.js';

export const MARK_CELLS = {columns: 2, rows: 32, width: 512, height: 64, margin: 10, cap: 44} as const;
const {columns, rows, width, height, margin, cap} = MARK_CELLS,
  most = columns * rows;
interface Line {
  cell: number;
  aspect: number;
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
/** The cell of a line of text, and its width over the height of its letters. */
export function markLine(text: string): Line {
  const known = lines.get(text);
  if (known) {
    // The last one asked for is the last one to go.
    lines.delete(text);
    lines.set(text, known);
    return known;
  }
  let cell = lines.size;
  if (cell >= most)
    for (const [oldest, line] of lines) {
      lines.delete(oldest);
      cell = line.cell;
      break;
    }
  const line = {cell, aspect: letteringAspect(text)},
    pen = drawn?.getContext('2d', {willReadFrequently: true});
  if (drawn && pen) {
    drawn.width = width;
    drawn.height = height;
    pen.fillStyle = pen.strokeStyle = '#fff';
    line.aspect = lineWidthOf(pen, text);
    drawLettering(pen, text, margin, margin, capOf(line.aspect));
    const pixels = pen.getImageData(0, 0, width, height).data,
      alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
    const field = distanceField(alpha, width, height),
      {data} = markLetters.value.image,
      x0 = (cell % columns) * width,
      y0 = Math.floor(cell / columns) * height;
    if (data)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) data[(y0 + y) * columns * width + x0 + x] = field[y * width + x];
    markLetters.value.needsUpdate = true;
  }
  lines.set(text, line);
  return line;
}
/** Height of the letters in a cell (texels): less for a line too long for it. */
const capOf = (aspect: number): number => Math.min(cap, (width - 2 * margin) / aspect);
export const MARK_GLSL = /* glsl */ `
/** How much of a pixel the letters of a cell cover; p: from the middle (m), half_: half the line's width and height, px. */
float markWords(sampler2D words, int cell, vec2 p, vec2 half_, float px) {
  float aspect = half_.x / half_.y, high = min(${cap}.0, ${width - 2 * margin}.0 / aspect), scale = high / (2.0 * half_.y);
  vec2 at = vec2(p.x + half_.x, half_.y - p.y) * scale + ${margin}.0;
  if (at.x < 0.0 || at.y < 0.0 || at.x > min(${width}.0, high * aspect + ${2 * margin}.0) || at.y > high + ${2 * margin}.0) return 0.0;
  vec2 uv = (vec2(float(cell % ${columns}), float(cell / ${columns})) * vec2(${width}.0, ${height}.0) + at) / vec2(${columns * width}.0, ${rows * height}.0);
  float perPixel = px * scale;
  float field = textureLod(words, uv, log2(max(perPixel, 1.0))).r;
  return clamp((field - 0.46 + 0.012 * min(perPixel, 5.0)) * 16.0 / max(perPixel, 0.5) + 0.5, 0.0, 1.0) * clamp(3.0 - perPixel * 0.2, 0.0, 1.0);
}
`;
