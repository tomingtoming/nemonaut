import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATLAS_SPREAD,
  WEIGHTS,
  distanceField,
  fromSystem,
  letteringAspect,
  weightFor
} from '../dist/livery-atlas.js';
import {INK_EDGE, MARK_CELLS, blockFor, lineCode, markLine, placeFor} from '../dist/mark-letters.js';

/** The share of a pixel that is ink, as the shader has it (markWords). */
const inked = (field, edge, perPixel) =>
  Math.min(1, Math.max(0, ((field / 255 - edge) * 2 * ATLAS_SPREAD) / Math.max(perPixel, 0.5) + 0.5));
/** Darkest gap and lightest stroke of `n` level strokes in a letter so high (texels), ink covering `share` of it. */
function strokes(n, high, share, edge) {
  const w = 40,
    h = high + 20,
    alpha = new Uint8ClampedArray(w * h),
    pitch = high / n,
    cover = y => {
      let sum = 0;
      for (let k = 0; k < 16; k++) {
        const at = y + (k + 0.5) / 16 - 10;
        if (at >= 0 && at < high && (at / pitch) % 1 < share) sum++;
      }
      return sum / 16;
    };
  for (let y = 0; y < h; y++) for (let x = 5; x < 35; x++) alpha[y * w + x] = 255 * cover(y);
  const field = distanceField(alpha, w, h),
    at = share => i => inked(field[Math.round(10 + (i + share) * pitch - 0.5) * w + 20], edge, 1),
    all = f => Array.from({length: n - 1}, (_, i) => f(i));
  return {gap: Math.max(...all(at((1 + share) / 2))), stroke: Math.min(...all(at(share / 2)))};
}
test('The strokes of a dense ideograph stay apart at the size it is kept', () => {
  // 鷺 has eleven level strokes one over the other; heavy, two thirds of its height are ink.
  const cap = blockFor(true, letteringAspect('白鷺')).cap,
    now = strokes(11, Math.round(0.92 * 1.16 * cap), 0.6, INK_EDGE.system),
    before = strokes(11, Math.round(0.92 * 1.32 * 44), 0.67, INK_EDGE.own - 0.012);
  assert.ok(now.gap < 0.1 && now.stroke > 0.9, `${now.gap} in the gaps, ${now.stroke} on the strokes`);
  // (As it was: this is what the player saw as a blot.)
  assert.ok(before.gap > 0.5, `${before.gap}`);
});
test('A line is as heavy as its densest letter can bear', () => {
  // As measured with Noto Sans CJK JP at 900, 700, 500 and 400.
  const INK = {あ: [0.53, 0.45, 0.36, 0.29], 鷺: [0.67, 0.6, 0.52, 0.45], 鬱: [0.83, 0.78, 0.7, 0.6]},
    ink = (c, weight) => INK[c][WEIGHTS.findIndex(([w]) => w === weight)];
  assert.equal(weightFor(['あ'], ink), 900);
  assert.equal(weightFor(['あ', '鷺'], ink), 700);
  assert.equal(weightFor(['鷺', '鬱'], ink), 500);
  // A device with one weight only, thickened by the browser, however dense the letter is.
  assert.equal(
    weightFor(['鬱'], () => 0.9),
    400
  );
});
test('The game letters what it can itself; every other script asks the system', () => {
  for (const own of ['NEMO 42', 'Skylark', 'NK-7/3']) assert.equal(fromSystem(own), false, own);
  for (const other of ['白鷺', 'あさぎり', '白鷺 NK-7', 'Привет'])
    assert.equal(fromSystem(other), true, other);
  // Each letter in a square: a line of four is about four times as long as high.
  const four = letteringAspect('あさぎり');
  assert.ok(four > 4.1 && four < 4.5, `${four}`);
});
test('Lines share the texture without lying on each other, also when it is full', () => {
  const {columns, rows} = MARK_CELLS,
    cells = ({cell, block}) =>
      Array.from(
        {length: block.across * block.down},
        (_, i) => cell + (i % block.across) + columns * Math.floor(i / block.across)
      ),
    texts = Array.from({length: 90}, (_, i) =>
      i % 3 ? `NK-${i}` : i % 2 ? `白鷺${i}` : `しろさぎ号の長い名${i}`
    ),
    held = new Map();
  for (const text of texts) {
    const line = markLine(text),
      own = cells(line);
    assert.ok(line.cell >= 0 && own.every(c => c < columns * rows), text);
    assert.ok(line.cell % columns === 0 || line.block.across === 1, text);
    for (const [other, theirs] of held) if (theirs.some(c => own.includes(c))) held.delete(other);
    held.set(text, own);
    // Just asked for, it is kept: the same place again.
    assert.equal(markLine(text), line);
  }
  // What was painted last is still there: the marks of one craft.
  for (const text of texts.slice(-12)) assert.ok(held.has(text), text);
  assert.equal(new Set([...held.values()].flat()).size, [...held.values()].flat().length);
  assert.equal(placeFor(blockFor(true, 9), new Set([0, 5])), 8);
});
test('A line that is read downward is another drawing for Japanese, the same for the game’s letters', () => {
  assert.equal(markLine('NEMO', true), markLine('NEMO'));
  assert.notEqual(markLine('白鷺', true).cell, markLine('白鷺').cell);
  assert.equal(markLine('白鷺', true).aspect, markLine('白鷺').aspect);
  // The code keeps clear of the ink (bits 6 to 8) and the flags (9, 10) of a mark.
  for (const text of ['白鷺', 'しろさぎ号の長い名', 'NEMO'])
    assert.equal(lineCode(markLine(text)) & (0b11111 << 6), 0);
});
