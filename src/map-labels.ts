// Placing the text of the orbit map: every marker asks for a label in a direction (the apsides away from
// the body, along the orbit's normal on screen) and the labels are put where they cover neither each
// other, nor a marker, nor a panel. A label that had to move away gets a line back to its marker. Pure.
export interface MapLabel {
  key: string;
  /** The marker, canvas px. */
  x: number;
  y: number;
  /** The size of the text block. */
  w: number;
  h: number;
  /** Where the label would like to sit, as seen from its marker (any length). */
  dx: number;
  dy: number;
}
export interface MapRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface PlacedLabel extends MapRect {
  key: string;
  /** Far enough from its marker to need a line to it. */
  leader: boolean;
}
const GAPS = [9, 16, 26, 48, 74, 104],
  /** From this gap on a label has a line to its marker. */
  LEADER_GAP = 26,
  TURNS = [0, 40, -40, 80, -80, 125, -125, 180];
const overlaps = (a: MapRect, b: MapRect, pad = 2) =>
  a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;

/** The box of a label at candidate `index`: the nearest gap in every direction first, then further out. */
function candidate(label: MapLabel, index: number): MapRect {
  const gap = GAPS[Math.floor(index / TURNS.length)] ?? 9,
    turn = ((TURNS[index % TURNS.length] ?? 0) * Math.PI) / 180,
    length = Math.hypot(label.dx, label.dy) || 1,
    ux = label.dx / length,
    uy = (label.dx === 0 && label.dy === 0 ? -1 : label.dy) / length,
    dx = ux * Math.cos(turn) - uy * Math.sin(turn),
    dy = ux * Math.sin(turn) + uy * Math.cos(turn),
    x = label.x + dx * (gap + label.w / 2),
    y = label.y + dy * (gap + label.h / 2);
  return {left: x - label.w / 2, right: x + label.w / 2, top: y - label.h / 2, bottom: y + label.h / 2};
}
/**
 * Places `labels` in their order (the most important first) inside `bounds`, clear of `obstacles` and of
 * each other's markers. One that fits nowhere is left out. `memory` keeps the last choice of each key, so a
 * label does not jump back and forth while the map turns; it returns to its first choice once that is free.
 */
export function placeLabels(
  labels: readonly MapLabel[],
  obstacles: readonly MapRect[],
  bounds: MapRect,
  memory: Map<string, number> = new Map()
): PlacedLabel[] {
  const placed: PlacedLabel[] = [],
    dots = labels.map(l => ({key: l.key, left: l.x - 5, right: l.x + 5, top: l.y - 5, bottom: l.y + 5})),
    total = GAPS.length * TURNS.length;
  for (const label of labels) {
    const free = (index: number) => {
      const box = candidate(label, index);
      return (
        box.left >= bounds.left &&
        box.right <= bounds.right &&
        box.top >= bounds.top &&
        box.bottom <= bounds.bottom &&
        !placed.some(p => overlaps(box, p)) &&
        !obstacles.some(o => overlaps(box, o)) &&
        !dots.some(d => d.key !== label.key && overlaps(box, d, 0))
      );
    };
    const last = memory.get(label.key);
    let index = free(0) ? 0 : last !== undefined && free(last) ? last : -1;
    for (let i = 1; index < 0 && i < total; i++) if (free(i)) index = i;
    if (index < 0) {
      memory.delete(label.key);
      continue;
    }
    memory.set(label.key, index);
    placed.push({
      ...candidate(label, index),
      key: label.key,
      leader: (GAPS[Math.floor(index / TURNS.length)] ?? 0) >= LEADER_GAP
    });
  }
  return placed;
}
