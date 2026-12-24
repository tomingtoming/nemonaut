// What a ship's bodies have that aircraft have not: a deckhouse stands on the deck in a coaming, a low steel upstand
// welded all round its foot, with no fillet; and the forward deck lies behind a bulwark with a rail on top. Used by
// shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin} from './shape-skin.js';
import {bowRings} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';
import {Hull, type HullBody} from './skin-hull.js';
import {crossings} from './skin-weld.js';

const UP = new T.Vector3(0, 0, 1);
/** Adds a sheet that is seen from the side `toward` points to at its middle. */
function facing(grid: Grid, rows: SkinVertex[][], toward: (row: number) => T.Vector3) {
  const i = Math.max(1, rows.length >> 1),
    k = rows[0].length >> 1,
    a = rows[i - 1][k - 1].p,
    face = rows[i][k - 1].p
      .clone()
      .sub(a)
      .cross(rows[i - 1][k].p.clone().sub(a));
  grid.sheet(rows, ZONE.fillet, face.dot(toward(i)) < 0);
}
/** Whether a body stands on a ship's deck; its foot is drawn then. */
export function coamingSheets(grid: Grid, shape: BodyShape, bodies: readonly HullBody[], lod: Lod): boolean {
  if (bodies[0]?.shape.use !== 'hull') return false;
  const skin = bodySkin(shape),
    hull = new Hull(bodies),
    half = shape.length / 2,
    edge = (end: 'front' | 'rear') => (shape.caps?.[end] ? shape.caps[end].length : 0.02),
    ys = steps(-half + edge('rear'), half - edge('front'), [14, 8, 4][lod]),
    feet = ys.map(y => crossings(skin, hull, y));
  // It has to stand on the deck from end to end, with its top in the air.
  const stands = feet.flatMap((f, i) =>
    f && skin.point(ys[i], (f[0] + f[1]) / 2).z > skin.at(ys[i]).z
      ? [{y: ys[i], left: skin.point(ys[i], f[0]), right: skin.point(ys[i], f[1])}]
      : []
  );
  if (stands.length < feet.length) return false;
  // The wall stands in a bent foot: a flat flange welded to the deck, a hollow curve up from it, and the edge where
  // the plate of the wall laps over.
  const high = Math.min(0.24, 0.1 * skin.size[2]),
    lap = 0.012,
    bend = 0.5 * high,
    thick = bend + 0.3 * high,
    /** Straight down (or up) to the deck. */
    down = (p: T.Vector3): T.Vector3 => {
      for (let k = 0; k < 8; k++) p.z -= hull.outside(p) / Math.max(0.35, hull.normal(p).z);
      return p;
    },
    /** Points along each wall; `end`: past a corner, the way on along the wall: its foot is mitred there. */
    walls: {at: T.Vector3; out: T.Vector3; end: T.Vector3}[][] = [];
  for (const side of ['left', 'right'] as const) {
    const sign = Math.sign(stands[0][side].x - skin.at(stands[0].y).x) || 1;
    walls.push(
      [-half, ...stands.map(s => s.y), half].map((y, i, all) => {
        const s = stands[Math.min(stands.length - 1, Math.max(0, i - 1))];
        return {
          at: new T.Vector3(s[side].x, y, s[side].z),
          out: new T.Vector3(sign, 0, 0),
          end: new T.Vector3(0, i === 0 ? -1 : i === all.length - 1 ? 1 : 0, 0)
        };
      })
    );
  }
  for (const [y, s, sign] of [
    [-half, stands[0], -1],
    [half, stands[stands.length - 1], 1]
  ] as const)
    walls.push(
      steps(0, 1, [8, 5, 3][lod]).map((t, i, all) => {
        const past = i === 0 ? -1 : i === all.length - 1 ? 1 : 0;
        return {
          at: s.left.clone().lerp(s.right, t).setY(y),
          out: new T.Vector3(0, sign, 0),
          end: new T.Vector3(past * Math.sign(s.right.x - s.left.x), 0, 0)
        };
      })
    );
  for (const wall of walls) {
    const rows = wall.map(({at, out, end}): SkinVertex[] => {
      const foot = down(at.clone().addScaledVector(out, thick).addScaledVector(end, thick)).z,
        top = Math.min(foot + 0.05, down(at.clone()).z),
        slant = out.clone().add(UP).normalize(),
        profile: [out: number, up: number, ao: number, n: T.Vector3][] = [
          [thick, -0.02, 0.7, out],
          [thick, 0.008, 0.9, out],
          [thick, 0.008, 1, slant],
          [thick - 0.006, 0.014, 1, slant],
          [thick - 0.006, 0.014, 1, UP],
          ...steps(0, Math.PI / 2, [5, 3, 1][lod]).map((t): [number, number, number, T.Vector3] => [
            lap + bend * (1 - Math.sin(t)),
            0.014 + bend * (1 - Math.cos(t)),
            0.8,
            UP.clone().multiplyScalar(Math.cos(t)).addScaledVector(out, Math.sin(t))
          ]),
          [lap, high - 0.006, 1, out],
          [lap, high - 0.006, 1, slant],
          [lap - 0.006, high, 1, slant],
          [lap - 0.006, high, 0.9, UP],
          [-0.02, high, 0.7, UP]
        ];
      return profile.map(([o, up, ao, n]) => ({
        p: new T.Vector3(
          at.x + (out.x + end.x) * o,
          at.y + (out.y + end.y) * o,
          top + (foot - top) * Math.min(1, Math.max(0, o / thick)) + up
        ),
        n,
        skin: [up, at.y],
        seam: [9, 9],
        ao
      }));
    });
    facing(grid, rows, i => wall[i].out);
  }
  return true;
}
/**
 * The bulwark of a ship's bow: the shell plating carried on over the deck's edge (skin-bow.ts), its top in one sweep with
 * a round bar along it, sloped down to the deck at its after end; frames inside, and ports low down that free the deck of water.
 */
export function bulwarkSheets(grid: Grid, shape: BodyShape, lod: Lod) {
  const skin = bodySkin(shape),
    {bow} = skin;
  if (!bow) return;
  const {high, from, slope} = bow,
    tip = shape.length / 2,
    thick = 0.012 + 0.02 * high,
    bar = 0.055 * high,
    bays = Math.max(3, Math.round((tip - 0.9 - from - slope) / 0.55)),
    frames = steps(from + slope, tip - 0.9, bays),
    // A freeing port in every second bay.
    ports = frames.flatMap((y, k): [number, number][] => {
      const next = frames[k + 1];
      return k % 2 || next === undefined ? [] : [[y + 0.16 * (next - y), y + 0.84 * (next - y)]];
    }),
    // On the hull's own rings: the plate meets its side without a step. Those at the ends of the ports lie between.
    rings = bowRings(shape, bow, lod),
    ys = [...rings, ...ports.flat()].sort((a, b) => a - b),
    // With a row of points along the ports' lower and upper edge.
    shares = [0, 0.16, 0.42, 1],
    /** The plate at a share of its height, and a little of the side below it. */
    plateAt = (y: number) => {
      const {z, h} = skin.at(y),
        deck = z + h / 2,
        top = bow.top(y);
      return [deck - 0.01 * h, ...shares.map(t => deck + (top - deck) * t)].map(up => bow.plate(y, up));
    },
    shell = ys.map(y => {
      if (rings.includes(y)) return plateAt(y);
      const next = rings.findIndex(v => v > y),
        [a, b] = [rings[next - 1], rings[next]],
        t = (y - a) / (b - a),
        ahead = plateAt(b);
      return plateAt(a).map(({p, out}, k) => ({
        p: p.lerp(ahead[k].p, t),
        out: out.lerp(ahead[k].out, t).normalize()
      }));
    }),
    feet = shell.map(row => row[1].p),
    crest = shell.map(row => row[row.length - 1].p),
    /** Between two stations. */
    along = (line: readonly T.Vector3[], y: number): T.Vector3 => {
      let i = 0;
      while (i + 2 < ys.length && ys[i + 1] < y) i++;
      return line[i].clone().lerp(line[i + 1], (y - ys[i]) / (ys[i + 1] - ys[i]));
    },
    turned = (v: T.Vector3, side: number) => new T.Vector3(v.x * side, v.y, v.z),
    /** Adds a sheet for both sides of the ship, drawn as it is to starboard. */
    both = (rows: SkinVertex[][], zone: number, facing?: T.Vector3) => {
      const i = Math.max(1, rows.length >> 1),
        k = Math.max(1, rows[0].length >> 1),
        a = rows[i - 1][k - 1].p,
        face = rows[i][k - 1].p
          .clone()
          .sub(a)
          .cross(rows[i - 1][k].p.clone().sub(a)),
        flip = face.dot(facing ?? rows[i][k].n ?? face) < 0;
      for (const side of [1, -1])
        grid.sheet(
          rows.map(row => row.map(v => ({...v, p: turned(v.p, side), ...(v.n && {n: turned(v.n, side)})}))),
          zone,
          side > 0 ? flip : !flip
        );
    },
    out = ys.map((_, i) => {
      const run = crest[Math.min(ys.length - 1, i + 1)]
        .clone()
        .sub(crest[Math.max(0, i - 1)])
        .setZ(0);
      return new T.Vector3(run.y, -run.x, 0).normalize();
    }),
    plain = (p: T.Vector3, n: T.Vector3, ao = 1): SkinVertex => ({p, n, skin: [p.z, p.y], seam: [9, 9], ao}),
    side = new T.Vector3(1, 0, 0),
    inward = (p: T.Vector3, i: number, by: number): T.Vector3 => {
      const q = p.clone().addScaledVector(out[i], -by);
      return q.setX(Math.max(0, q.x));
    };
  const face = (i: number, way: number): T.Vector3[] =>
    shell[i].slice(1).map(({p}) => (way > 0 ? p.clone() : inward(p, i, thick)));
  // The plate, its two faces, open where the ports are.
  const holed = (rows: SkinVertex[][], low: number, way: number) => {
    const sheet = (from: number, to: number, left: number, right: number) => {
      if (to > from)
        both(
          rows.slice(from, to + 1).map(row => row.slice(left, right + 1)),
          ZONE.fillet,
          side.clone().multiplyScalar(way)
        );
    };
    sheet(0, rows.length - 1, 0, low);
    sheet(0, rows.length - 1, low + 1, low + 2);
    let start = 0;
    for (const [a, b] of ports) {
      sheet(start, ys.indexOf(a), low, low + 1);
      start = ys.indexOf(b);
    }
    sheet(start, rows.length - 1, low, low + 1);
  };
  holed(
    shell.map(row => row.map(({p, out: n}, k) => plain(k ? p : p.clone().addScaledVector(n, 0.002), n))),
    2,
    1
  );
  holed(
    ys.map((_, i) =>
      face(i, -1).map((p, k) =>
        plain(
          k ? p : p.addScaledVector(UP, -0.05),
          shell[i][k + 1].out.clone().negate(),
          0.6 + 0.35 * shares[k]
        )
      )
    ),
    1,
    -1
  );
  /** A round bar along a line of points, or round a closed one (its last point is its first). */
  const rod = (line: readonly T.Vector3[], radius: number, sides: number, ao = 1) => {
    const closed = line[0].distanceTo(line[line.length - 1]) < 1e-6,
      last = line.length - 1;
    both(
      line.map((p, i) => {
        const run = line[i === last ? (closed ? 1 : last) : i + 1]
            .clone()
            .sub(line[i ? i - 1 : closed ? last - 1 : 0])
            .normalize(),
          a = side.clone().addScaledVector(run, -run.x).normalize(),
          b = run.clone().cross(a);
        return steps(0, 2 * Math.PI, sides).map(t => {
          const n = a.clone().multiplyScalar(Math.cos(t)).addScaledVector(b, Math.sin(t));
          return plain(p.clone().addScaledVector(n, radius), n, ao);
        });
      }),
      ZONE.fillet
    );
  };
  // The bar along its top.
  const round = steps(0, 2 * Math.PI, [10, 6, 4][lod]);
  both(
    ys.map((_, i) =>
      round.map(a => {
        const n = out[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(UP, Math.sin(a)),
          p = inward(crest[i], i, 0.5 * thick).addScaledVector(n, bar);
        return plain(p.setX(Math.max(0, p.x)), n);
      })
    ),
    ZONE.fillet,
    // (Judged at the half turn: the inner side.)
    side.clone().negate()
  );
  for (const [a, b] of ports) {
    // Each port has a rolled rim, as thick as a wrist, and bars across: daylight comes through, no one goes.
    const [low, high] = [1, 2].map(k => ys.map((_, i) => face(i, 1)[k].lerp(face(i, -1)[k], 0.5))),
      radius = 0.5 * thick + 0.012,
      corner = lod > 1 ? 0.025 : 0.05,
      at = (y: number, t: number) => along(low, y).lerp(along(high, y), t),
      tall = at(a, 0).distanceTo(at(a, 1)),
      turn = steps(0, Math.PI / 2, [4, 2, 1][lod]),
      point = (y: number, up: number) => at(y, up / tall),
      loop = [
        ...turn.map(t => point(b - corner * (1 - Math.sin(t)), corner * (1 - Math.cos(t)))),
        ...turn.map(t => point(b - corner * (1 - Math.cos(t)), tall - corner * (1 - Math.sin(t)))),
        ...turn.map(t => point(a + corner * (1 - Math.sin(t)), tall - corner * (1 - Math.cos(t)))),
        ...turn.map(t => point(a + corner * (1 - Math.cos(t)), corner * (1 - Math.sin(t))))
      ];
    // (On low darker, for no light is held back in its hollows there: the opening has to have an edge.)
    rod([...loop, loop[0].clone()], radius, [10, 6, 4][lod], lod > 1 ? 0.55 : 1);
    if (lod > 1) continue;
    for (const t of [1 / 3, 2 / 3]) {
      const y = a + (b - a) * t;
      rod([at(y, 0), at(y, 1)], 0.011, lod ? 4 : 8, 0.85);
    }
  }
  if (lod > 1) return;
  for (const y of frames) {
    // A frame: a plate on edge from the deck up to the bar, narrower at its head, closed along its free side.
    const foot = along(feet, y)
        .addScaledVector(UP, -0.03)
        .addScaledVector(side, -0.7 * thick),
      head = along(crest, y)
        .addScaledVector(UP, -0.5 * bar)
        .addScaledVector(side, -0.7 * thick),
      heel = foot.clone().setX(foot.x - Math.min(0.24 * high, 0.6 * foot.x)),
      toe = head.clone().setX(Math.max(0.01, head.x - thick - 0.17 * high)),
      n = new T.Vector3(0, 1, 0),
      wall = 0.012;
    for (let j = 0; j < 6; j++) heel.z = skin.point(y, skin.theta(heel)).z;
    const at = (p: T.Vector3, way: number) => p.clone().setY(y + way * wall);
    for (const way of [1, -1])
      both(
        [
          [foot, heel],
          [head, toe]
        ].map(row => row.map((p, i) => plain(at(p, way), n.clone().multiplyScalar(way), i ? 0.95 : 0.75))),
        ZONE.fillet,
        n.clone().multiplyScalar(way)
      );
    both(
      [heel, toe].map(p => [1, -1].map(way => plain(at(p, way), side.clone().negate()))),
      ZONE.fillet,
      side.clone().negate()
    );
  }
}
