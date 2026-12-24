// Where the grips of a part stand for a finger: each near what it moves, none closer to another than a fingertip,
// all in the part of the picture that no panel covers. Pure.
export interface Spot {
  x: number;
  y: number;
}
export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** Least distance (px) between the middles of two grips, and how far a grip stands off its point. */
export const GRIP_APART = 48;
const OFF = 40,
  ROUNDS = 120;
/** `toward`: the way a grip leaves its point (an arrow's); the others go away from the middle of all. */
export function layGrips(points: readonly (Spot & {toward?: Spot})[], room: Room): Spot[] {
  const count = points.length;
  if (!count) return [];
  const middle = {
      x: points.reduce((sum, p) => sum + p.x, 0) / count,
      y: points.reduce((sum, p) => sum + p.y, 0) / count
    },
    keep = (v: number, low: number, high: number) =>
      low > high ? (low + high) / 2 : Math.min(high, Math.max(low, v)),
    half = GRIP_APART / 2,
    inside = (p: Spot) => {
      p.x = keep(p.x, room.left + half, room.right - half);
      p.y = keep(p.y, room.top + half, room.bottom - half);
    },
    spots = points.map((p, i) => {
      const dx = p.toward?.x ?? p.x - middle.x,
        dy = p.toward?.y ?? p.y - middle.y,
        length = Math.hypot(dx, dy),
        // On the very middle: each its own way out.
        [ux, uy] =
          length > 2 || (p.toward && length > 0)
            ? [dx / length, dy / length]
            : [Math.cos(i * 2.4), Math.sin(i * 2.4)],
        spot = {x: p.x + ux * OFF, y: p.y + uy * OFF};
      inside(spot);
      return spot;
    });
  for (let round = 0; round < ROUNDS; round++) {
    let moved = false;
    for (let i = 0; i < count; i++)
      for (let j = i + 1; j < count; j++) {
        const a = spots[i],
          b = spots[j];
        let dx = b.x - a.x,
          dy = b.y - a.y,
          length = Math.hypot(dx, dy);
        if (length >= GRIP_APART) continue;
        if (length < 0.5) {
          dx = Math.cos((i + j) * 2.4);
          dy = Math.sin((i + j) * 2.4);
          length = 1;
        }
        const near = length;
        // A little aside as well: a row along an edge of the picture would never leave it.
        [dx, dy] = (i + j) % 2 ? [dx - 0.5 * dy, dy + 0.5 * dx] : [dx + 0.5 * dy, dy - 0.5 * dx];
        length = Math.hypot(dx, dy);
        const push = (GRIP_APART - near) / 2 + 0.5;
        a.x -= (dx / length) * push;
        a.y -= (dy / length) * push;
        b.x += (dx / length) * push;
        b.y += (dy / length) * push;
        inside(a);
        inside(b);
        moved = true;
      }
    if (!moved) break;
  }
  return spots;
}
