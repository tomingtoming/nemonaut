// Where the hint of a placement stands: in a row of the picture that nothing else takes, and off the pointer and the
// free ends of the craft. Pure; workshop-place.ts measures the page.
export interface HintBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface HintSpot {
  left: number;
  width: number;
  /** The row it stands in, by its number. */
  row: number;
}
/** Free pixels between the hint and what stands beside it. */
const GAP = 8,
  /** The narrowest it is made. */
  LEAST = 220;
/**
 * `rows` are the places in the order of preference, each as wide as the picture's free part; `wide` is the hint in one
 * line. A row narrower than that breaks the hint into more lines, which is taken only where no row has the room.
 */
export function hintSpot(
  rows: readonly HintBox[],
  taken: readonly HintBox[],
  points: readonly {x: number; y: number}[],
  wide: number
): HintSpot | null {
  let best: (HintSpot & {cost: number}) | null = null;
  for (const [row, r] of rows.entries()) {
    const beside = taken.filter(t => t.top < r.bottom + GAP && t.bottom > r.top - GAP),
      edges = [r.left, ...beside.map(t => t.right + GAP)].filter(x => x >= r.left && x < r.right),
      middle = (r.left + r.right) / 2;
    for (const from of edges) {
      if (beside.some(t => t.left - GAP < from && t.right + GAP > from)) continue;
      const to = Math.min(r.right, ...beside.filter(t => t.left >= from).map(t => t.left - GAP)),
        width = Math.min(wide, to - from);
      if (width < Math.min(LEAST, wide)) continue;
      const left = Math.max(from, Math.min(to - width, middle - width / 2)),
        covers = points.some(
          p => p.x > left - 30 && p.x < left + width + 30 && p.y > r.top - 40 && p.y < r.bottom + 40
        ),
        cost = (covers ? 1000 : 0) + (width < wide ? 200 * (wide / width) : 0) + row * 10;
      if (!best || cost < best.cost) best = {left, width, row, cost};
    }
  }
  return best && {left: best.left, width: best.width, row: best.row};
}
