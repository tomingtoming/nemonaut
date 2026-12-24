// What the skins of wings are made with: the places round an aerofoil section, their order for either hand of a
// wing, and the normals there. Used by skin-wing.ts and skin-root.ts. Pure geometry.
import * as T from 'three';
import type {WingShape} from './shape.js';
import type {WingSkin} from './shape-skin.js';
import {smooth, steps} from './skin-grid.js';

export type Lod = 0 | 1 | 2;
/** Metres: the gap ahead of a control surface and at its two sides. */
export const GAP = 0.01;
/** Share of the chord that is leading edge, and from where on it is trailing edge. */
export const LEADING = 0.06,
  TRAILING = 0.97;

export interface Place {
  x: number;
  side: 1 | -1;
}
/**
 * One side's places from the leading edge to the trailing edge, closer together where the section turns. The fronts
 * of the cuts are among them: panels side by side then share their points, and nothing gapes between them.
 */
function sidePlaces(count: number, fronts: readonly number[], section?: WingShape['section']): number[] {
  let xs = steps(0, 1, count).map(t => 1 - Math.cos((t * Math.PI) / 2));
  for (const edge of [LEADING, TRAILING]) {
    // The nearest place moves onto the edge, so that the zones meet on it.
    let near = 1;
    for (let i = 1; i < xs.length - 1; i++) if (Math.abs(xs[i] - edge) < Math.abs(xs[near] - edge)) near = i;
    xs[near] = edge;
  }
  for (const front of fronts)
    xs = [
      ...xs.filter(x => Math.abs(x - front) > 0.012 || x === LEADING || x === TRAILING || fronts.includes(x)),
      front
    ];
  // The two ridges of a wedge, each a narrow chamfer.
  if (section === 'wedge')
    xs = [
      ...xs.filter(x => Math.abs(x - 0.3) > 0.03 && Math.abs(x - 0.7) > 0.03),
      0.292,
      0.308,
      0.692,
      0.708
    ];
  return [...new Set(xs)].sort((a, b) => a - b);
}
/** Round a section from the trailing edge over the upper side and the nose, back along the lower side. */
export function contour(count: number, fronts: readonly number[], section?: WingShape['section']): Place[] {
  const xs = sidePlaces(count, fronts, section);
  return [
    ...[...xs].reverse().map((x): Place => ({x, side: 1})),
    ...xs.slice(1).map((x): Place => ({x, side: -1}))
  ];
}
/** The way round that makes `down the span × along the contour` look outward, for either hand of a wing. */
export const ordered = <V>(skin: WingSkin, line: readonly V[]): V[] =>
  skin.panel.hand === 1 ? [...line] : [...line].reverse();
/** Outward normal of the skin, across the nose too: its places are run through by the root of x. */
export function normalAt(skin: WingSkin, s: number, {x, side}: Place): T.Vector3 {
  const t = Math.sqrt(x) * side,
    at = (v: number) => skin.point(s, Math.min(1, v * v), v < 0 ? -1 : 1),
    e = 2e-3,
    round = at(Math.max(-1, t - e)).sub(at(Math.min(1, t + e))),
    n = skin
      .point(s + e, x, side)
      .sub(skin.point(s - e, x, side))
      .cross(round)
      .multiplyScalar(skin.panel.hand)
      .normalize();
  return n;
}
/** Occlusion near the root: a body stands beside the skin there. `d` is metres from it. */
export const besideRoot = (d: number, reach: number): number => 0.78 + 0.22 * smooth(-0.02, reach, d);

/** Metres of span the tip takes beyond the last full section. */
export function tipLength(shape: WingShape): number {
  const c = shape.tip,
    room = shape.span * 0.3;
  if (shape.tipStyle === 'cut') return Math.min(room, Math.max(0.004, 0.5 * c * shape.thick[1]));
  if (shape.tipStyle === 'round') return Math.min(room, Math.max(0.6 * c * shape.thick[1], 0.09 * c));
  return Math.min(room, 0.55 * c);
}
