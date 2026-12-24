// The bow of a ship's hull that carries a bulwark. There the deck runs flat to a square edge, and the shell plating
// goes on over that edge as one surface with the side below it: from the hull's middle upward the side flares out
// along a parabola, up to the top of the bulwark. shape-skin.ts takes the hull's section from here, skin-ship.ts
// draws the plate above the deck. Pure geometry, in the hull's own axes.
import * as T from 'three';
import type {BodyShape, Section} from './shape.js';
import {smooth} from './skin-grid.js';

interface Middle extends Section {
  x: number;
  z: number;
}
/** The upper part of one section, from its middle: half its width there, its height to the deck, the flare. */
interface Side {
  square: number;
  half: number;
  deck: number;
  flare: number;
  /** Half the width of the deck. */
  edge: number;
}
/** How much higher than its edges a ship's deck stands, `t` of the way from the middle (0) to the edge (1). */
export const camber = (beam: number, t: number): number => (beam / 75) * (1 - Math.min(1, t) ** 2) ** 2;

/** A sheer line in one sweep, nearest to heights at equal steps: straight, or a parabola that rises toward the ends. */
function sweep(ys: readonly number[], zs: readonly number[]): (y: number) => number {
  const mean = (of: (y: number, i: number) => number) =>
      ys.reduce((sum, y, i) => sum + of(y, i), 0) / ys.length,
    m = mean(y => y),
    middle = mean((_, i) => zs[i]),
    two = mean(y => (y - m) ** 2),
    four = mean(y => (y - m) ** 4),
    rise = mean((y, i) => (y - m) * zs[i]) / two,
    curve = Math.max(0, mean((y, i) => ((y - m) ** 2 - two) * zs[i]) / (four - two ** 2));
  return y => middle + rise * (y - m) + curve * ((y - m) ** 2 - two);
}
export class Bow {
  /** Height of the plate over the deck, where it begins, and the length of the slope at that end. */
  readonly high: number;
  readonly from: number;
  readonly slope: number;
  /** Over this length abaft the plate the round edge of the deck turns into the square one. */
  readonly turn: number;
  private readonly tip: number;
  private readonly sheer: (y: number) => number;
  private readonly wide: number;
  private readonly bend: number;
  private readonly known = new Map<number, Side>();
  /** The bow of a hull with a rounded front end, that is large enough; null for any other body. */
  static of(shape: BodyShape, at: (y: number) => Middle): Bow | null {
    if (shape.use !== 'hull' || !shape.caps?.front || shape.caps.front.face) return null;
    const high = Math.min(0.75, 0.24 * shape.rear.h);
    return high < 0.2 ? null : new Bow(shape, high, at);
  }
  private constructor(
    shape: BodyShape,
    high: number,
    private readonly at: (y: number) => Middle
  ) {
    this.high = high;
    this.tip = shape.length / 2;
    this.from = this.tip - Math.min(0.62 * shape.length, 1.35 * shape.rear.w);
    this.slope = 1.1 * high;
    this.turn = Math.min(4 * high, 0.9 * (this.from + this.tip));
    const long = this.tip - this.from,
      // (Over the stem itself the deck falls away: the sweep does not follow it.)
      ys = Array.from({length: 24}, (_, i) => this.from + (i / 24) * long);
    this.sheer = sweep(
      ys,
      ys.map(y => at(y).z + at(y).h / 2)
    );
    // In plan the top is one bend from the side into the stem.
    this.wide = at(this.from).w / 2;
    const lead = (at(this.from - 0.05).w - at(this.from + 0.05).w) / 0.2;
    this.bend = Math.min(0, (lead * long - this.wide) / long ** 2);
  }
  /** The height of the plate's top at a place along the hull; the deck's where there is no plate yet. */
  top(y: number): number {
    const {z, h} = this.at(y),
      deck = z + h / 2,
      share = Math.min(1, Math.max(0, (y - this.from) / this.slope));
    return deck + share * Math.max(0, this.sheer(y) + this.high - deck);
  }
  side(y: number): Side {
    let side = this.known.get(y);
    if (side) return side;
    const {w, h, z} = this.at(y),
      long = this.tip - this.from,
      u = Math.max(0, this.tip - y),
      half = w / 2,
      deck = h / 2,
      // Half the width at the height of the plate's full top.
      out = u < long ? u * (this.wide / long - this.bend * (long - u)) : half,
      full = this.sheer(y) + this.high - z,
      flare = Math.max(0, out - half) / Math.max(deck, full) ** 2;
    side = {
      square: smooth(this.from - this.turn, this.from, y),
      half,
      deck,
      flare,
      edge: half + flare * deck ** 2
    };
    if (this.known.size > 8) this.known.clear();
    this.known.set(y, side);
    return side;
  }
  /** Distance from the section's middle to its edge in a direction in its upper half. */
  radius(y: number, sin: number, cos: number): number {
    const {half, deck, flare, edge} = this.side(y),
      out = Math.abs(sin);
    if (deck * out <= edge * cos) return (deck + camber(2 * edge, (deck * out) / cos / edge)) / cos;
    return (2 * half) / (out + Math.sqrt(Math.max(0, out * out - 4 * flare * cos * cos * half)));
  }
  /**
   * Directions from the section's middle to its upper half, by even steps along deck and side: 0 the middle of the
   * deck, 1 its edge, 2 the side at the height of the hull's middle.
   */
  toward(y: number, at: number): number {
    const {half, edge, deck, flare} = this.side(y);
    if (at <= 1) return Math.atan2(at * edge, deck);
    const up = (2 - at) * deck;
    return Math.atan2(half + flare * up * up, up);
  }
  /** A point of the shell plating at a height over the hull's middle, to starboard; `out`: the way it faces there. */
  plate(y: number, z: number): {p: T.Vector3; out: T.Vector3} {
    const point = (at: number, up: number) => {
        const {half, flare} = this.side(at),
          s = this.at(at);
        return new T.Vector3(s.x + half + flare * (up - s.z) ** 2, at, up);
      },
      step = 0.002,
      [back, ahead] = [y - step, Math.min(this.tip, y + step)],
      along = point(ahead, z).sub(point(back, z)),
      up = point(back, z + step).sub(point(back, z - step));
    return {p: point(y, z), out: along.cross(up).normalize()};
  }
}
