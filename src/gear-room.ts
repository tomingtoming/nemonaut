// Whether a leg that folds has room in what it hangs from. Where a wing or a body is a little too thin for the wheel and the
// strut, its upper side gets a smooth bulge over them (skin-bulge.ts), up to two thirds of the tyre's radius; where even that is not
// enough, or the leg folds out over the edge, the workshop says so (craft-will.ts). Drawing only; pure.
import * as T from 'three';
import {spec} from './catalog.js';
import {legFold} from './landing-gear.js';
import {partRotation} from './part-frame.js';
import type {Shaped} from './shape.js';
import {addedAt, swellingOn, UpperSide, type Bulge, type Hump} from './skin-bulge.js';
import {SkinField} from './skin-field.js';
import {buildSkin, type SkinSurroundings} from './shape-mesh.js';

export interface LegPart extends Shaped {
  id: string;
  p: readonly number[];
  r: readonly number[];
  parent?: string | null;
  attachment?: {mode: string};
}
export interface GearRoom {
  /** What the skin it hangs from is raised by, over the leg's own plane. */
  humps: readonly Hump[];
  /** How much (m) the wheel and the strut stand out even so. */
  over: number;
  /** Folded, the wheel reaches out past the edge of the skin. */
  beside: boolean;
}
/** Air (m) between the folded leg and the skin over it, with the roof of its bay between them. */
const AIR = 0.045,
  /** How far inside the lower skin the wheels lie (gear-legs.ts). */
  STOWED = 0.055,
  /** A skin that rises more (m) over the mounting is the side of a body. */
  SIDE = 0.55,
  NONE: GearRoom = {humps: [], over: 0, beside: false};
interface Point {
  x: number;
  z: number;
  /** Over the mounting plane. */
  top: number;
  bottom: number;
  of: 'wheel' | 'strut' | 'trunnion';
}
/**
 * What stands highest of trunnion, strut, brace and links on the leg's whole way up, wheels left out: for every tenth of the leg's
 * reach along the way it folds, from one before the trunnion on, its height over the mounting and how far it goes to either
 * side, in shares of the reach. Measured on the models (tests/gear-room.test.mjs holds them against it). The bogie of a body goes
 * straight up and slides together (gear-legs.ts): it is measured as it stands.
 */
const STRUTS: Readonly<
  Record<string, readonly (readonly [top: number, low: number, high: number] | null)[]>
> = {
  gearNoseLight: [
    [0.15, -0.04, 0.04],
    [0.25, -0.21, 0.21],
    [0.26, -0.14, 0.14],
    [0.31, -0.14, 0.14],
    [0.28, -0.1, 0.1],
    [0.47, -0.13, 0.13],
    [0.37, -0.15, 0.15],
    [0.38, -0.14, 0.14],
    [0.59, -0.13, 0.13],
    [0.59, -0.13, 0.13],
    [0.37, -0.14, 0.14],
    [0.37, -0.14, 0.14],
    [0.44, -0.16, 0.16],
    [0.45, -0.16, 0.16]
  ],
  gearMainLight: [
    [0.26, -0.46, -0.03],
    [0.31, -0.49, 0],
    [0.33, -0.46, -0.03],
    [0.41, -0.41, -0.08],
    [0.41, -0.36, -0.13],
    [0.42, -0.32, -0.16],
    [0.47, -0.33, -0.15],
    [0.71, -0.33, -0.15],
    [0.89, -0.31, -0.18],
    [0.82, -0.3, -0.19],
    [0.73, -0.3, -0.19],
    [0.66, -0.33, 0],
    [0.68, -0.33, 0.05],
    [0.68, -0.31, 0.05],
    [0.63, -0.13, 0],
    [0.25, -0.13, 0]
  ],
  gearNoseTwin: [
    [0.15, -0.05, 0.04],
    [0.25, -0.22, 0.22],
    [0.25, -0.14, 0.14],
    [0.3, -0.14, 0.14],
    [0.44, -0.1, 0.1],
    [0.44, -0.05, 0.05],
    [0.35, -0.14, 0.14],
    [0.47, -0.14, 0.14],
    [0.47, -0.13, 0.13],
    [0.57, -0.08, 0.08],
    [0.66, -0.05, 0.05],
    [0.58, -0.05, 0.05],
    [0.43, -0.16, 0.16],
    [0.41, -0.16, 0.16]
  ],
  gearMainTwin: [
    [0.18, -0.2, 0.2],
    [0.25, -0.23, 0.23],
    [0.25, -0.2, 0.2],
    [0.29, -0.18, 0.18],
    [0.27, -0.18, 0.18],
    [0.44, -0.18, 0.18],
    [0.33, -0.18, 0.18],
    [0.39, -0.18, 0.18],
    [0.38, -0.22, 0.08],
    [0.32, -0.4, 0.05],
    [0.46, -0.4, 0.01],
    [0.47, -0.24, 0.13],
    [0.49, -0.14, 0.14],
    [0.5, -0.13, 0.13],
    [0.27, -0.04, 0.04]
  ],
  gearMainTwinBody: [
    [0.18, -0.2, 0.2],
    [0.25, -0.23, 0.23],
    [0.25, -0.2, 0.2],
    [0.31, -0.16, 0.16],
    [0.3, -0.11, 0.11],
    [0.33, -0.07, 0.07],
    [0.45, -0.07, 0.07],
    [0.38, -0.09, 0.09],
    [0.62, -0.09, 0.09],
    [0.7, -0.06, 0.06],
    [0.62, -0.05, 0.05],
    [0.51, -0.17, 0.17],
    [0.49, -0.17, 0.17],
    [0.48, -0.17, 0.17],
    [0.12, -0.17, 0.17]
  ],
  gearNoseHeavy: [
    [0.23, -0.27, 0.27],
    [0.29, -0.3, 0.3],
    [0.29, -0.27, 0.27],
    [0.34, -0.2, 0.2],
    [0.36, -0.13, 0.13],
    [0.37, -0.1, 0.1],
    [0.49, -0.18, 0.18],
    [0.38, -0.18, 0.18],
    [0.54, -0.11, 0.11],
    [0.72, -0.07, 0.07],
    [0.7, -0.06, 0.06],
    [0.57, -0.1, 0.1],
    [0.47, -0.17, 0.17],
    [0.46, -0.17, 0.17]
  ],
  gearBogie: [
    [0.23, -0.24, 0.24],
    [0.29, -0.27, 0.27],
    [0.3, -0.24, 0.24],
    [0.36, -0.21, 0.21],
    [0.37, -0.21, 0.21],
    [0.37, -0.21, 0.21],
    [0.42, -0.21, 0.21],
    [0.42, -0.21, 0.21],
    [0.42, -0.18, 0.11],
    [0.39, -0.33, 0.09],
    [0.42, -0.39, -0.2],
    [0.48, -0.28, 0.47],
    [0.64, -0.77, 0.77],
    [0.64, -0.77, 0.77],
    [0.46, -0.77, 0.77]
  ],
  gearBogieBody: [
    [0.24, -0.3, 0.3],
    [0.26, -0.3, 0.3],
    [0.24, -0.3, 0.3],
    [0.24, -0.06, 0.06],
    [0.1, -0.03, 0.04],
    [0.21, -0.04, 0.04],
    [0.28, -0.07, 0.07],
    [0.28, -0.07, 0.07]
  ]
};
/** The folded leg as points of its upper side, in its model's own axes (starboard: inboard is -X). */
export function foldedLeg(p: Shaped): Point[] {
  const {leg, size} = spec(p),
    fold = legFold({type: p.type, shape: p.shape, p: [1, 0, 0]}, true);
  if (!leg || !fold) return [];
  const [width, height, length] = size,
    radius = leg.tyre ?? height / 2,
    rise = radius - height / 2,
    half = width / 2,
    points: Point[] = [],
    lying = -fold.angle,
    long = fold.pivot.y - rise,
    away = long * Math.sin(lying),
    y = (fold.lift ? fold.lift + rise : fold.pivot.y - long * Math.cos(lying)) - leg.reach,
    flat = leg.fold === 'inward',
    // A bogie's wheels stand one behind the other.
    last = Math.max(0, length / 2 - height / 2),
    axles = last ? [-last, 0, last] : [0];
  for (const axle of axles)
    for (let i = -4; i <= 4; i++)
      for (const side of [-1, -0.5, 0, 0.5, 1]) {
        const u = (i / 4) * radius * 0.98,
          round = Math.sqrt(radius * radius - u * u);
        points.push(
          flat
            ? {x: -away + side * round, z: axle + u, top: y + half, bottom: y - half, of: 'wheel'}
            : {
                x: side * half,
                z: (fold.lift ? 0 : away) + axle + u,
                top: y + round,
                bottom: y - round,
                of: 'wheel'
              }
        );
      }
  for (const [k, bin] of (STRUTS[p.type] ?? []).entries()) {
    if (!bin) continue;
    const [top, low, high] = bin;
    for (const along of [k * 0.1 - 0.13, k * 0.1 - 0.07])
      for (const aside of [low, (low + high) / 2, high])
        points.push({
          x: leg.reach * (flat ? -along : aside),
          z: leg.reach * (flat ? aside : along),
          top: leg.reach * top,
          bottom: 0,
          of: k < 3 ? 'trunnion' : 'strut'
        });
  }
  return points;
}
/** What a leg hangs from and those whose skins go on from its own: its parent, their wings, the sections joined end to end. */
export function neighbours<P extends LegPart>(parts: readonly P[], mother: P): P[] {
  const near = [mother, ...parts.filter(q => q.id === mother.parent)];
  return [
    ...near,
    ...parts.filter(
      q =>
        !near.includes(q) &&
        near.some(m => q.parent === m.id) &&
        (q.shape?.kind === 'wing' || (q.shape?.kind === 'body' && q.attachment?.mode === 'node'))
    )
  ];
}
const placeOf = (p: LegPart): T.Matrix4 =>
    new T.Matrix4().compose(
      new T.Vector3(...p.p),
      partRotation({r: [p.r[0], p.r[1], p.r[2]]}),
      new T.Vector3(1, 1, 1)
    ),
  /** From the craft's axes to those of the leg's plane; a port leg is a starboard one mirrored. */
  planeOf = (leg: LegPart): T.Matrix4 =>
    placeOf(leg)
      .multiply(new T.Matrix4().makeScale(leg.p[0] < 0 ? -1 : 1, 1, 1))
      .multiply(new T.Matrix4().makeTranslation(0, spec(leg).leg?.reach ?? 0, 0))
      .invert(),
  known = new Map<string, GearRoom>(),
  KEPT = 64;
/** What stands against a part's skin (part-visuals.ts skinSurroundings), where one asks for the fairings too. */
export type Around<P extends LegPart> = (p: P, parts: readonly P[]) => SkinSurroundings;
/** The room a leg has in its mother, one of `parts`. */
export function gearRoom<P extends LegPart>(leg: P, parts: readonly P[], around?: Around<P>): GearRoom {
  const {leg: own} = spec(leg),
    mother = parts.find(q => q.id === leg.parent);
  if (!own || !mother?.shape || (mother.shape.kind !== 'wing' && mother.shape.kind !== 'body')) return NONE;
  const family = neighbours(parts, mother),
    toLeg = planeOf(leg),
    key = JSON.stringify([
      leg.type,
      !!around,
      ...[...family, ...parts.filter(q => !q.shape && !spec(q).wheel)].map(q => [
        toLeg
          .clone()
          .multiply(placeOf(q))
          .elements.map(e => Math.round(e * 1e4) + 0),
        q.shape ?? q.type
      ])
    ]),
    seen = known.get(key);
  if (seen) return seen;
  // As bare shapes first, which are kept from leg to leg; the fairings only where they are too thin.
  let room = roomUnder(
    leg,
    own,
    toLeg,
    parts,
    family.flatMap(q => meshesOf(q, bareSkin(q), q === mother))
  );
  if (around && (room.humps.length || room.over || room.beside)) {
    const dressed = skinOf(mother, {...around(mother, parts), bulges: undefined});
    room = roomUnder(
      leg,
      own,
      toLeg,
      parts,
      family.flatMap(q => meshesOf(q, q === mother ? dressed : bareSkin(q), q === mother))
    );
    for (const geometry of dressed) geometry.dispose();
  }
  known.set(key, room);
  if (known.size > KEPT) known.delete(known.keys().next().value ?? '');
  return room;
}
interface Skin {
  mesh: T.Mesh;
  /** Of what the leg hangs from. */
  own: boolean;
}
const skinOf = (p: LegPart, around: SkinSurroundings): T.BufferGeometry[] =>
    p.shape
      ? buildSkin(p.shape, around, 2).flatMap(({role, geometry}) =>
          role === 'skin' || role === 'moving' || role === 'fillet' ? [geometry] : []
        )
      : [],
  bareSkins = new WeakMap<object, T.BufferGeometry[]>(),
  bareSkin = (p: LegPart): T.BufferGeometry[] => {
    if (!p.shape) return [];
    let made = bareSkins.get(p.shape);
    if (!made) bareSkins.set(p.shape, (made = skinOf(p, {})));
    return made;
  },
  meshesOf = (p: LegPart, geometries: readonly T.BufferGeometry[], own: boolean): Skin[] =>
    geometries.map(geometry => {
      const mesh = new T.Mesh(geometry);
      mesh.applyMatrix4(placeOf(p));
      mesh.updateMatrixWorld(true);
      return {mesh, own};
    });
function roomUnder(
  leg: LegPart,
  own: {tyre?: number},
  toLeg: T.Matrix4,
  parts: readonly LegPart[],
  skins: readonly Skin[]
): GearRoom {
  const points = foldedLeg(leg),
    // Only the skin near the leg is looked at; the bulge goes a little farther than the leg.
    near = (room: number, low: number, high: number) =>
      new T.Box3(
        new T.Vector3(
          Math.min(...points.map(q => q.x)) - room,
          low,
          Math.min(...points.map(q => q.z)) - room
        ),
        new T.Vector3(
          Math.max(...points.map(q => q.x)) + room,
          high,
          Math.max(...points.map(q => q.z)) + room
        )
      ),
    lower = new SkinField(
      skins.map(s => s.mesh),
      toLeg,
      near(0.1, -2.5, 2.5)
    ),
    all = new UpperSide(
      skins.map(s => s.mesh),
      toLeg,
      near(0.1, 0, 0)
    ),
    upper = new UpperSide(
      skins.filter(s => s.own).map(s => s.mesh),
      toLeg,
      near(2.6, 0, 0)
    ),
    v = new T.Vector3();
  // (Cockpits and engines have models of their own: their boxes tell where they are.)
  const boxes = parts.flatMap(q => {
      if (q.shape || spec(q).wheel) return [];
      const [w, h, l] = spec(q).size,
        half = new T.Vector3(w, h, l).multiplyScalar(0.5);
      return [{half, toBox: toLeg.clone().multiply(placeOf(q)).invert()}];
    }),
    standsOver = (q: Point) =>
      boxes.some(({half, toBox}) =>
        [0.1, 0.3].some(y => {
          v.set(q.x, y, q.z).applyMatrix4(toBox);
          return Math.abs(v.x) < half.x && Math.abs(v.y) < half.y && Math.abs(v.z) < half.z;
        })
      );
  let raised = 0,
    bare = 0,
    wheels = 0;
  for (const q of points)
    if (q.of === 'wheel') {
      const y = lower.over(q.x, q.z, -2.5, v);
      wheels++;
      if (y === null || y > SIDE) bare += standsOver(q) ? 0 : 1;
      else raised = Math.max(raised, y + STOWED - q.bottom);
    }
  // (The leg lies higher under a belly that curves up.)
  raised = Math.min(raised, 0.3);
  const limit = 0.7 * (own.tyre ?? spec(leg).size[1] / 2),
    lacking = points.flatMap(q => {
      const top = all.at(q.x, q.z),
        under = lower.over(q.x, q.z, -2.5, v);
      // (Beside a body's belly there is no room to speak of: that is told as such.)
      return top === null || under === null || under > SIDE ? [] : [{...q, lack: q.top + raised + AIR - top}];
    }),
    humps = (['wheel', 'strut', 'trunnion'] as const).flatMap((of): Hump[] => {
      const short = lacking.filter(q => q.of === of && q.lack > (q.of === 'wheel' ? 0.02 : 0.075));
      if (!short.length) return [];
      const [x0, x1, z0, z1] = [
        Math.min(...short.map(q => q.x)),
        Math.max(...short.map(q => q.x)),
        Math.min(...short.map(q => q.z)),
        Math.max(...short.map(q => q.z))
      ];
      return [
        {
          x: (x0 + x1) / 2,
          z: (z0 + z1) / 2,
          halfX: (x1 - x0) / 2,
          halfZ: (z1 - z0) / 2,
          high: Math.min(limit, Math.max(...short.map(q => q.lack)))
        }
      ];
    }),
    swelling = humps.length ? swellingOn(humps, upper, 0.06) : null,
    out = Math.max(...lacking.map(q => q.lack - AIR - (swelling ? addedAt(swelling, q.x, q.z) : 0)), 0);
  return {humps, over: out < 0.04 ? 0 : out, beside: bare > 0.15 * wheels};
}
/** The bulges on a wing or a body over the legs that hang from it, in its own axes. */
export function bulgesOn<P extends LegPart>(mother: P, parts: readonly P[], around?: Around<P>): Bulge[] {
  return parts.flatMap(p => {
    if (p.parent !== mother.id || !spec(p).leg) return [];
    const {humps} = gearRoom(p, parts, around);
    return humps.length ? [{toLeg: planeOf(p).multiply(placeOf(mother)), humps}] : [];
  });
}
