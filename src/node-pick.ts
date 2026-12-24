// Which attachment node a pointer means while a part is carried in the workshop.
// The ends of a stack come first, as in KSP: a part's top or bottom node is meant by pointing at its dot, at
// the end face or its rim, at the last stretch of the body before it, or at the place beyond it where the
// carried part will stand; none of that needs the pointer to touch a surface (a ring is a hole, and the hall
// is behind most ends). Only elsewhere on a body does the nearest of its other nodes count.
// Pure: screen geometry in pixels, no three.js, no DOM.
import {nodes, spec} from './catalog.js';
import type {Shaped} from './shape.js';

/** Pointing this near a node's dot (px) means that node, whatever lies in front of it. */
export const DOT_REACH = 26;
/** The same for a dot seen through a part that stands in front of it. */
const HIDDEN_DOT_REACH = 10;
/** A side node's dot must be this near (px) to win over an end that is also within reach. */
const SIDE_DOT = 9;
/** How much of a body before its end belongs to the end: for a part of the stack, and for a small accessory. */
const INWARD = 0.25,
  INWARD_SMALL = 0.08;

/** Whether a node is an end of its part's own axis: the middle of the top or of the bottom face. */
export function isStackEnd(p: Shaped, index: number): boolean {
  const n = nodes(p)[index];
  if (!n) return false;
  // A shaped body's ends may stand off its axis.
  // (Lane B: a shell's two, of which one may lie inside it.)
  const {shape, surfaceCentred} = spec(p);
  if (shape?.kind === 'body' || (shape?.kind === 'shell' && !surfaceCentred)) return index < 2;
  const [x, y, z, , ay] = n;
  return (
    Math.abs(x) < 1e-6 &&
    Math.abs(z) < 1e-6 &&
    Math.abs(ay) > 0.99 &&
    Math.abs(Math.abs(y) - spec(p).size[1] / 2) < 1e-6
  );
}
/** Radius (m) of the end face at a stack end: its declared interface, else the part's envelope. */
export function endRadius(p: Shaped, index: number): number {
  const d = spec(p),
    up = (nodes(p)[index]?.[4] ?? 1) > 0;
  if (d.shape?.kind === 'body' || d.shape?.kind === 'shell') {
    const {w, h} = d.shape[up ? 'front' : 'rear'];
    return Math.min(w, h) / 2;
  }
  return (d.stackDiameters?.[up ? 0 : 1] ?? Math.min(d.size[0], d.size[2])) / 2;
}
/**
 * How a carried part takes to the ends of a stack: not at all (its own mount is sideways: a wing, a wheel, a
 * ladder), only on the face itself (a small thing that may as well stand on the skin), or as a stack part.
 */
export function stackHold(held: Shaped, target: Shaped, index: number): 'none' | 'face' | 'stack' {
  const d = spec(held);
  if (d.placementNode !== undefined || d.surfaceCentred) return 'none';
  // A nacelle with a declared interface (a propeller engine) goes on the nose as well as on a side.
  if (d.surfaceMount && !d.stackDiameters && Math.abs(d.surfaceMount[4]) < 0.9) return 'none';
  const ends = nodes(held).some((_, i) => isStackEnd(held, i));
  if (!ends) return 'none';
  if (d.stackDiameters || d.shape?.kind === 'body' || d.shape?.kind === 'shell') return 'stack';
  const share = Math.min(d.size[0], d.size[2]) / (2 * endRadius(target, index));
  return share >= (d.surfaceMount ? 0.55 : 0.3) ? 'stack' : 'face';
}
/** How far (m) the reach of an end goes into its own body. */
export function endInward(hold: 'face' | 'stack', target: Shaped): number {
  const [x, y, z] = spec(target).size;
  // A flat part (a ring, a heat shield) is all ends; the inside wall of a ring lies deep below its rim.
  return y * (hold !== 'stack' ? INWARD_SMALL : y < Math.min(x, z) / 2 ? 1 : INWARD);
}

export interface Point {
  x: number;
  y: number;
}
/** One free stack end as it stands on the screen (px). */
export interface EndOffer extends Point {
  /** The end of its reach inside its own body, and where the far end of the carried part would be. */
  inward: Point;
  outward: Point;
  /** Screen radius of the end face, and how open the face lies to the viewer (0 edge-on … 1 face-on). */
  radius: number;
  open: number;
  /** The face looks away from the viewer. */
  away: boolean;
  /** Another part stands in front of it under the pointer. */
  covered: boolean;
  /**
   * The pointer is on the end's own part: how far from the end, 0 at the face … 1 at the inner edge of its
   * reach, more beyond it. Left out: the pointer is beside the part.
   */
  body?: number;
  /** The two interfaces are declared and agree. */
  matched: boolean;
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** How well the pointer means an end: 0 on the node, up to 1 at the edge of its reach; null outside it. */
export function endScore(o: EndOffer, p: Point): number | null {
  const dot = distance(o, p),
    // The axis on the screen: outward, or, seen along it, no direction at all.
    ax = o.outward.x - o.inward.x,
    ay = o.outward.y - o.inward.y,
    length = Math.hypot(ax, ay),
    radius = Math.max(o.radius, 6);
  let score: number | null = null;
  if (o.body !== undefined) score = o.body <= 1 ? o.body * 0.6 : null;
  else if (!o.covered) {
    if (length < radius * 0.25) score = dot <= radius * 1.1 ? dot / (radius * 1.1) : null;
    else {
      const ux = ax / length,
        uy = ay / length,
        along = (p.x - o.x) * ux + (p.y - o.y) * uy,
        across = Math.abs((p.x - o.x) * uy - (p.y - o.y) * ux),
        face = radius * o.open,
        // The near rim of a face lies below its middle on the screen: into the body where the face looks at
        // the viewer, beyond it where it looks away.
        room =
          along >= 0
            ? distance(o, o.outward) + face
            : Math.max(distance(o, o.inward) + (o.away ? -face : face), 0),
        a = Math.abs(along) / Math.max(room, 1),
        b = across / (radius * 1.15);
      if (a <= 1 && b <= 1) score = Math.min(1, Math.hypot(a, b));
    }
  }
  const reach = o.covered || (o.away && o.body !== undefined) ? HIDDEN_DOT_REACH : DOT_REACH;
  if (dot <= reach) score = Math.min(score ?? 1, dot / reach);
  return score;
}
/** The stack end the pointer means, or null; `side` is the distance (px) to the nearest side node's dot. */
export function pickEnd<O extends EndOffer>(offers: readonly O[], p: Point, side = Infinity): O | null {
  let best: O | null = null,
    least = Infinity;
  for (const o of offers) {
    const score = endScore(o, p);
    if (score === null) continue;
    if (side <= SIDE_DOT && score > 0.5 && distance(o, p) > SIDE_DOT * 2) continue;
    // Of two ends in reach: the one facing the viewer, then the one that fits.
    const value = score + (!o.away ? 0 : distance(o, p) <= SIDE_DOT ? 0.1 : 0.45) - (o.matched ? 0.15 : 0);
    if (value < least) {
      least = value;
      best = o;
    }
  }
  return best;
}

/** The free end whose dot is nearest within `reach` px: for a part that goes nowhere but on an end. */
export function nearestEnd<O extends EndOffer>(offers: readonly O[], p: Point, reach: number): O | null {
  let best: O | null = null,
    least = reach;
  for (const o of offers) {
    const d = distance(o, p) * (o.away || o.covered ? 1.5 : 1);
    if (d < least) {
      least = d;
      best = o;
    }
  }
  return best;
}
