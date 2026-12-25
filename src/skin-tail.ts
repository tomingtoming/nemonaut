// What is drawn of a body beyond what it is reckoned with: a pod as one long drop (`look`), and the cone behind a fuselage
// (`tail`). Mass, drag and contact take the body's own shape (shape-spec.ts, body-drag.ts, contact-shapes.ts); only the skins
// ask here. Pure geometry.
import * as T from 'three';
import type {BodyShape, Section, WingShape} from './shape.js';
import {bodySkin, drawBodyAs, drawWingAs} from './shape-skin.js';
import {columnsAt} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';

const drawn = new WeakMap<BodyShape, BodyShape>();
/** The body as its skin is drawn, within the same box. */
export function drawnBody(shape: BodyShape): BodyShape {
  if (!shape.look) return shape;
  const known = drawn.get(shape);
  if (known) return known;
  if (shape.look === 'spine') {
    const own = spine(shape);
    drawn.set(shape, own);
    return own;
  }
  if (shape.look === 'dorsal') {
    const {caps, front, rear, shift = [0, 0], sections = []} = shape,
      // (Its rear end lies on an engine: it is shallower there, from below, and does not come through into the nozzle.)
      up = 0.14 * rear.h,
      own = drawBodyAs(
        shape,
        {
          ...shape,
          rear: {...rear, h: rear.h - 2 * up},
          shift: [shift[0], shift[1] - up],
          ...(sections.length && {
            sections: sections.map(s => ({
              ...s,
              shift: [s.shift?.[0] ?? 0, (s.shift?.[1] ?? 0) - up] as const
            }))
          }),
          ...(caps?.front && {caps: {...caps, front: {...caps.front, droop: 0.45 * front.h}}})
        },
        up
      );
    drawn.set(shape, own);
    // (What is drawn already stays as it is, whoever asks again.)
    drawn.set(own, own);
    return own;
  }
  const all: Section[] = [shape.front, shape.rear, ...(shape.sections ?? [])],
    most = (of: (s: Section) => number) => Math.max(...all.map(of)),
    {w, h} = {w: most(s => s.w), h: most(s => s.h)},
    // A drop: fullest a third of the way back, no straight stretch and no corner along it.
    at = (share: number, n: number): Section => ({w: w * share, h: h * share, n}),
    {sections: _, edges: __, slope: ___, crease: ____, ...own} = shape,
    pod: BodyShape = {
      ...own,
      front: at(0.93, 2.7),
      rear: at(0.9, 2.7),
      sections: [
        {at: 0.36, ...at(1, 3)},
        {at: 0.66, ...at(0.985, 3)}
      ],
      caps: {
        front: {length: 0.24 * shape.length, blunt: 0.5, droop: 0},
        rear: {length: 0.27 * shape.length, blunt: 0.3, droop: 0}
      }
    };
  drawn.set(shape, pod);
  drawn.set(pod, pod);
  return pod;
}
/** How much lower and narrower the back of a fuselage is drawn. */
const LOWER = 0.19,
  NARROWER = 0.08;
function spine(shape: BodyShape): BodyShape {
  const {slope: _, crease: __, sections = [], shift = [0, 0], ...own} = shape,
    round = ({w, h}: Section) => Math.abs(w - h) < 0.01,
    /** The top comes down, the belly stays; toward the back it is a narrow ridge. */
    slim = ({w, h, n}: Section, share = 1): Section => ({
      w: w * (1 - NARROWER * share),
      h: h * (1 - LOWER * share),
      n
    }),
    /** (Behind the canopy, which is round and stands high, it comes down in two steps, not one.) */
    eased = round(shape.front) ? 0.78 : 1,
    down = ({h}: Section, share = 1) => (-LOWER * share * h) / 2,
    rear = round(shape.rear) ? shape.rear : slim(shape.rear),
    // (The rear section is where the others are measured from.)
    base = round(shape.rear) ? 0 : down(shape.rear),
    front = round(shape.front) ? shape.front : slim(shape.front),
    level = {w: 0, h: 0, x: 0, z: 0};
  return drawBodyAs(
    shape,
    {
      ...own,
      front,
      rear,
      shift: [shift[0], shift[1] + (round(shape.front) ? 0 : down(shape.front)) - base],
      sections: sections.map(({at, w, h, n, shift: [x, z] = [0, 0]}) => {
        const s = {w, h, n};
        return {at, ...slim(s, eased), shift: [x, z + down(s, eased) - base] as const};
      }),
      // Where two of them meet they run on level.
      slope: {...(!round(shape.front) && {front: level}), ...(!round(shape.rear) && {rear: level})}
    },
    base
  );
}
const drawnFins = new WeakMap<WingShape, WingShape>();
/** A fin as it is drawn: its own root and span, the outline of its family, no part of it lower than the panel's own tip. */
export function drawnWing(shape: WingShape): WingShape {
  if (!shape.look || shape.moves || shape.cuts.length) return shape;
  const known = drawnFins.get(shape);
  if (known) return known;
  const {span, root, sweep} = shape,
    /** How far the rear corner of the tip hangs below the root's. */
    hangs = Math.max(0, span * Math.tan(sweep) + 0.75 * (shape.tip - root)),
    [share, low, thin] = ({plate: [0.6, 0, 1], delta: [0.2, 0.25, 1], blade: [0.42, 1, 0.62]} as const)[
      shape.look
    ],
    tip = share * root,
    own = drawWingAs(shape, {
      ...shape,
      tip,
      sweep: Math.atan((0.75 * (root - tip) + low * hangs) / span),
      thick: [shape.thick[0] * thin, shape.thick[1] * thin]
    });
  drawnFins.set(shape, own);
  return own;
}
/** The cone behind a body's rear end, from inside its last barrel out to the tip, with the exhaust in it. */
export function tailSheets(grid: Grid, shape: BodyShape, lod: Lod) {
  const {tail} = shape;
  if (!tail) return;
  const skin = bodySkin(shape),
    // From just behind the last frame, out of the round end the body has of its own.
    // (One that only fades out begins farther back, clear of the foot of what stands on the body.)
    from = skin.y0 - (tail.mouth ? 0.12 : 0.6) * (shape.caps?.rear?.length ?? 0),
    base = skin.at(from),
    ahead = skin.at(from + 0.01),
    slope = {
      w: (ahead.w - base.w) / 0.01,
      h: (ahead.h - base.h) / 0.01,
      z: (ahead.z - base.z) / 0.01
    },
    end = -shape.length / 2 - tail.length,
    run = from - end,
    thetas = columnsAt(skin, from, lod),
    tip = Math.max(tail.mouth * 1.12, 0.03),
    // Leaves the body in the direction its sides run and closes on the tip.
    curve = (t: number, a: number, b: number, lean: number) => {
      const t2 = t * t,
        t3 = t2 * t,
        // (Not steeper than the way it has to go, or it would bulge or pinch.)
        lead = Math.sign(b - a) * Math.min(Math.abs(b - a) * 2.2, Math.max(0, lean * Math.sign(b - a)));
      return (
        (2 * t3 - 3 * t2 + 1) * a +
        (t3 - 2 * t2 + t) * lead +
        (3 * t2 - 2 * t3) * b +
        (t3 - t2) * (b - a) * 1.25
      );
    },
    lip = 0.004 + [0.0009, 0.0025, 0.006][lod] * Math.min(base.w, base.h),
    rows = steps(0, 1, [18, 10, 6][lod]).map(t => {
      const y = from - run * t,
        w = curve(t, base.w, 2 * tip, -slope.w * run),
        h = curve(t, base.h, 2 * tip, -slope.h * run),
        x = base.x * (1 - t),
        z = curve(t, base.z, base.z + tail.lift, -slope.z * run),
        n = base.n + (2 - base.n) * t;
      let girth = 0;
      const points = thetas.map(a => {
        const [s, c] = [Math.sin(a), Math.cos(a)],
          r = (Math.abs((2 * s) / w) ** n + Math.abs((2 * c) / h) ** n) ** (-1 / n),
          // It overlaps the body there by the thickness of its sheet.
          over = lip * Math.min(1, 3 * t) - 0.0015 * (1 - t);
        return new T.Vector3(x + (r + over) * s, y, z + (r + over) * c);
      });
      const whole = points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0);
      return points.map((p, i): SkinVertex => {
        if (i) girth += p.distanceTo(points[i - 1]);
        return {
          p,
          skin: [(thetas[0] > 0 ? 1 : -1) * (whole / 2 - girth), y],
          seam: [from - y, 9],
          girth: whole
        };
      });
    });
  grid.sheet(rows.toReversed(), ZONE.skin);
  // Its tip: a ring of bare metal with the pipe set back in it, or a small round end.
  const middle = new T.Vector3(0, end, base.z + tail.lift),
    round = steps(0, 2 * Math.PI, [28, 16, 8][lod]),
    ring = (r: number, back: number, ao: number, n?: T.Vector3): SkinVertex[] =>
      round.map(a => ({
        p: new T.Vector3(middle.x + r * Math.sin(a), end + back, middle.z + r * Math.cos(a)),
        ...(n && {n}),
        ao
      })),
    aft = new T.Vector3(0, -1, 0);
  if (!tail.mouth) {
    grid.sheet([ring(tip + lip, 0, 1, aft), ring(0, 0, 1, aft)], ZONE.cap);
    return;
  }
  grid.sheet(
    [
      ring(tip + lip, 0.02, 1),
      ring(tip + lip + 0.004, -0.02, 1),
      ring(tail.mouth, -0.03, 1),
      ring(tail.mouth * 0.97, 0.02, 0.8)
    ],
    72
  );
  grid.sheet(
    [ring(tail.mouth * 0.97, 0.02, 0.6), ring(tail.mouth * 0.92, 0.9 * tail.mouth + 0.1, 0.12)],
    ZONE.cove
  );
  const deep = 0.9 * tail.mouth + 0.1;
  grid.sheet([ring(tail.mouth * 0.92, deep, 0.12, aft), ring(0, deep, 0.12, aft)], ZONE.cove);
}
