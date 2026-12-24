// The spoilers of a shaped wing: a row of plates let into its upper side ahead of the flaps, over a shallow well,
// all on one hinge line. Used by skin-wing.ts and shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {WingShape} from './shape.js';
import {wingSkin, type WingSkin} from './shape-skin.js';
import {normalAt, type Lod} from './skin-foil.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';

/** The opening: a stretch of the span and of the chord, in fractions. */
export interface SpoilerRun {
  from: number;
  to: number;
  fore: number;
  aft: number;
}
const GAP = 0.007,
  THICK = 0.014;
/** Where a wing's spoilers lie; null for one without them, or without flaps to stand ahead of. */
export function spoilerRun(shape: WingShape, clear: number): SpoilerRun | null {
  const flaps = shape.cuts.filter(c => c.role === 'flap' || c.role === 'flaperon');
  if (!shape.spoilers || !flaps.length) return null;
  const hinge = 1 - Math.max(...flaps.map(c => c.chord)),
    from = Math.max(clear, Math.min(...flaps.map(c => c.from))) + 0.35 / shape.span,
    to = Math.max(...flaps.map(c => c.to)) - 0.05 / shape.span;
  if ((to - from) * shape.span < 0.5) return null;
  return {from, to, fore: hinge - 0.135, aft: hinge - 0.02};
}
const on = (skin: WingSkin, s: number, x: number, down = 0): SkinVertex => {
  const p = skin.point(s, x, 1),
    n = normalAt(skin, s, {x, side: 1}),
    c = skin.chord(s);
  return {
    p: p.addScaledVector(n, -down),
    n,
    skin: [s * skin.panel.span, p.y],
    seam: [x * c, (1 - x) * c],
    girth: c
  };
};
const bare = ({n: _, ...v}: SkinVertex, ao: number): SkinVertex => ({...v, ao});
/** The well under the plates. */
export function spoilerWell(grid: Grid, shape: WingShape, run: SpoilerRun, rows: number) {
  const skin = wingSkin(shape),
    turned = shape.hand === 1,
    ss = steps(run.from, run.to, rows),
    deep = 0.03,
    profile = (s: number): SkinVertex[] => [
      bare(on(skin, s, run.fore), 0.5),
      bare(on(skin, s, run.fore, deep), 0.2),
      bare(on(skin, s, run.aft, deep), 0.2),
      bare(on(skin, s, run.aft), 0.5)
    ];
  for (const k of [0, 1, 2])
    grid.sheet(
      ss.map(s => profile(s).slice(k, k + 2)),
      ZONE.cove,
      turned
    );
  for (const [s, look] of [
    [run.from, 1],
    [run.to, -1]
  ] as const) {
    const n = new T.Vector3(look, 0, 0),
      [a, b, c, d] = profile(s).map(v => ({...v, n}));
    grid.sheet(
      [
        [a, d],
        [b, c]
      ],
      ZONE.cove,
      look > 0 !== turned
    );
  }
}
/** The plates, shut, and the line they turn about: a point on it and its direction (+X-ward). */
export function spoilerPlates(
  shape: WingShape,
  run: SpoilerRun,
  lod: Lod
): {grid: Grid; pivot: T.Vector3; axis: T.Vector3} {
  const skin = wingSkin(shape),
    grid = new Grid(),
    {span} = shape,
    turned = shape.hand === 1,
    count = Math.min(5, Math.max(2, Math.round(((run.to - run.from) * span) / 1.15))),
    pitch = (run.to - run.from) / count;
  for (let i = 0; i < count; i++) {
    const a = run.from + i * pitch + GAP / span,
      b = run.from + (i + 1) * pitch - GAP / span,
      ss = steps(a, b, lod ? 1 : 2),
      x = (s: number) => [run.fore + GAP / skin.chord(s), run.aft - GAP / skin.chord(s)] as const,
      xs = (s: number) => steps(x(s)[0], x(s)[1], lod ? 2 : 4),
      top = ss.map(s => xs(s).map(v => on(skin, s, v))),
      low = ss.map(s => xs(s).map(v => bare(on(skin, s, v, THICK), 0.5)));
    grid.sheet(top, ZONE.skin, turned);
    grid.sheet(low, ZONE.inside, !turned);
    const last = top[0].length - 1,
      edge = (upper: SkinVertex[], lower: SkinVertex[], flip: boolean) =>
        grid.sheet([upper.map(v => bare(v, 0.8)), lower], ZONE.frame, flip);
    edge(
      top.map(r => r[0]),
      low.map(r => r[0]),
      !turned
    );
    edge(
      top.map(r => r[last]),
      low.map(r => r[last]),
      turned
    );
    edge(top[0], low[0], turned);
    edge(top[top.length - 1], low[low.length - 1], !turned);
  }
  const from = skin.point(run.from, run.fore, 1),
    to = skin.point(run.to, run.fore, 1);
  return {grid, pivot: from, axis: to.sub(from).normalize()};
}
