// The mesh builder of generated skins (shape-mesh.ts): sheets of points with the vertex attributes the skin
// material reads. The attributes and the zone numbers are the contract with that material:
//   position, normal   vec3, the part's own axes, metres
//   skin               vec2, metres on the surface: body and shell: girth from the top centre line (toward +X
//                      positive) and length along Y; wing and control surface: span from the wing's root and Y
//   seam               vec2, metres to the two edges the panel runs between: body: front joint, rear joint; wing:
//                      leading edge, trailing edge (or the gap ahead of a control surface)
//   tone               vec2: zone id (ZONE), baked occlusion (1 open … above 0)
//   girth              float, the whole girth of the section there; wing and control surface: the local chord
//   feature            vec4, only on geometry that has features: place from the feature's centre, half its size
import * as T from 'three';

export const ZONE = {
  skin: 0,
  cap: 1,
  dome: 2,
  fillet: 3,
  cove: 4,
  leading: 5,
  trailing: 6,
  tip: 7,
  canoe: 8,
  raceway: 9,
  feed: 10,
  interstage: 11,
  band: 12,
  pusher: 13,
  base: 14,
  boot: 15,
  inside: 16,
  frame: 17,
  skirt: 18,
  rib: 19,
  /** The wall between a stage's two tanks, or what of a tank's wall is built like it: ribs, corrugation, rings, door. */
  wall: 20,
  window: 30,
  door: 31,
  hatch: 32,
  deck: 33,
  /** Bare metal, as DETAIL.bare (skin-details.ts). */
  bare: 72
} as const;
export type Pair = readonly [number, number];
export type Quad = readonly [number, number, number, number];
/** One vertex of a sheet. */
export interface SkinVertex {
  p: T.Vector3;
  /** Left out, the sheet's own shape gives it. */
  n?: T.Vector3;
  skin?: Pair;
  seam?: Pair;
  /** The whole girth of the section, or the chord (m); 0 when left out: not a part of the hull or the wing. */
  girth?: number;
  /** Baked occlusion, 1 when left out. */
  ao?: number;
  feature?: Quad;
}
const FAR: Pair = [9, 9],
  NOWHERE: Pair = [0, 0],
  PLAIN: Quad = [0, 0, 0, 1];
export class Grid {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly skin: number[] = [];
  private readonly seam: number[] = [];
  private readonly tone: number[] = [];
  private readonly girth: number[] = [];
  private readonly feature: number[] = [];
  private featured = false;
  private readonly index: number[] = [];
  /**
   * Adds rows of points as a smooth sheet, seen from the side `down × along` looks to (down the rows, along each).
   * `turned` shows its other side instead.
   */
  sheet(rows: readonly (readonly SkinVertex[])[], zone: number, turned = false) {
    const base = this.position.length / 3,
      wide = rows[0].length;
    for (const [i, row] of rows.entries())
      for (const [j, v] of row.entries()) {
        const n = v.n ?? this.slant(rows, i, j, turned);
        this.vertex(v, n, zone);
      }
    for (let i = 0; i + 1 < rows.length; i++)
      for (let j = 0; j + 1 < wide; j++) {
        const a = base + i * wide + j,
          [b, c] = turned ? [a + 1, a + wide] : [a + wide, a + 1];
        this.triangle(a, b, a + wide + 1);
        this.triangle(a, a + wide + 1, c);
      }
  }
  private vertex(v: SkinVertex, n: T.Vector3, zone: number) {
    this.position.push(v.p.x, v.p.y, v.p.z);
    this.normal.push(n.x, n.y, n.z);
    const {skin = NOWHERE, seam = FAR, feature = PLAIN} = v;
    this.skin.push(skin[0], skin[1]);
    this.seam.push(seam[0], seam[1]);
    this.tone.push(zone, Math.min(1, Math.max(0.02, v.ao ?? 1)));
    this.girth.push(v.girth ?? 0);
    this.feature.push(feature[0], feature[1], feature[2], feature[3]);
    this.featured ||= !!v.feature;
  }
  /** Adds a sheet of any outline: its points, which bring their normals, and three numbers of them to a triangle. */
  patch(points: readonly (SkinVertex & {n: T.Vector3})[], triangles: readonly number[], zone: number) {
    const base = this.position.length / 3;
    for (const v of points) this.vertex(v, v.n, zone);
    for (let i = 0; i + 2 < triangles.length; i += 3)
      this.triangle(base + triangles[i], base + triangles[i + 1], base + triangles[i + 2]);
  }
  /** Adds a flat convex piece, seen from the side its points run anticlockwise on. */
  fan(piece: readonly SkinVertex[], zone: number) {
    const base = this.position.length / 3;
    this.sheet([piece], zone);
    for (let i = 1; i + 1 < piece.length; i++) this.triangle(base, base + i, base + i + 1);
  }
  /** Leaves out what has no area: the rows of a cap meet in one point. */
  private triangle(a: number, b: number, c: number) {
    if (!this.same(a, b) && !this.same(b, c) && !this.same(c, a)) this.index.push(a, b, c);
  }
  private same(i: number, j: number): boolean {
    const {position: p} = this;
    return (
      Math.abs(p[3 * i] - p[3 * j]) +
        Math.abs(p[3 * i + 1] - p[3 * j + 1]) +
        Math.abs(p[3 * i + 2] - p[3 * j + 2]) <
      1e-7
    );
  }
  /** The normal of a sheet at a point, from its neighbours; those that fall on the point itself are passed over. */
  private slant(rows: readonly (readonly SkinVertex[])[], i: number, j: number, turned: boolean): T.Vector3 {
    const row = rows[i],
      from = (get: (k: number) => T.Vector3 | undefined, at: number, step: number) => {
        let k = at;
        while (get(k + step)) {
          k += step;
          const v = get(k);
          if (v && v.distanceToSquared(row[j].p) > 1e-12) return v;
        }
        return row[j].p;
      },
      down = from(k => rows[k]?.[j].p, i, 1)
        .clone()
        .sub(from(k => rows[k]?.[j].p, i, -1)),
      along = from(k => row[k]?.p, j, 1)
        .clone()
        .sub(from(k => row[k]?.p, j, -1)),
      n = down.cross(along).normalize();
    return turned ? n.negate() : n;
  }
  /** Takes in another grid's sheets, moved (and turned), as one plain zone if it is given. */
  add(other: Grid, by: T.Matrix4, zone?: number) {
    const base = this.position.length / 3,
      v = new T.Vector3();
    for (let i = 0; i < other.position.length; i += 3) {
      this.position.push(...v.fromArray(other.position, i).applyMatrix4(by));
      this.normal.push(...v.fromArray(other.normal, i).transformDirection(by));
    }
    this.skin.push(...other.skin);
    this.seam.push(...(zone === undefined ? other.seam : other.seam.map(() => 9)));
    this.tone.push(...(zone === undefined ? other.tone : other.tone.map((v, i) => (i % 2 ? v : zone))));
    this.girth.push(...other.girth);
    this.feature.push(...other.feature);
    this.featured ||= other.featured;
    for (const i of other.index) this.index.push(base + i);
  }
  get empty(): boolean {
    return !this.index.length;
  }
  geometry(): T.BufferGeometry {
    const g = new T.BufferGeometry(),
      set = (name: string, values: number[], size: number) =>
        g.setAttribute(name, new T.Float32BufferAttribute(values, size));
    set('position', this.position, 3);
    set('normal', this.normal, 3);
    set('skin', this.skin, 2);
    set('seam', this.seam, 2);
    set('tone', this.tone, 2);
    set('girth', this.girth, 1);
    if (this.featured) set('feature', this.feature, 4);
    g.setIndex(this.index);
    return g;
  }
}
/** Numbers from `a` to `b` in `n` equal steps, both ends included. */
export const steps = (a: number, b: number, n: number): number[] =>
  Array.from({length: n + 1}, (_, i) => a + ((b - a) * i) / n);
/** 0 at `a`, 1 at `b`, level at both. */
export const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** A hexagonal bolt head standing on a surface at `at` along its normal. */
export function bolt(
  grid: Grid,
  at: T.Vector3,
  normal: T.Vector3,
  radius: number,
  high: number,
  zone: number = ZONE.band
) {
  const along = Math.abs(normal.y) < 0.9 ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0),
    a = along.addScaledVector(normal, -along.dot(normal)).normalize(),
    b = normal.clone().cross(a),
    corner = (k: number, r: number, h: number) =>
      at
        .clone()
        .addScaledVector(a, r * Math.cos((k * Math.PI) / 3))
        .addScaledVector(b, r * Math.sin((k * Math.PI) / 3))
        .addScaledVector(normal, h),
    top = at.clone().addScaledVector(normal, high);
  for (let k = 0; k < 6; k++) {
    const n = corner(k + 0.5, 1, 0)
        .sub(at)
        .normalize(),
      v = (p: T.Vector3, normalOf: T.Vector3, ao = 1): SkinVertex => ({p, n: normalOf, ao});
    grid.sheet(
      [
        [v(corner(k, radius, 0), n, 0.5), v(corner(k + 1, radius, 0), n, 0.5)],
        [v(corner(k, 0.94 * radius, high), n), v(corner(k + 1, 0.94 * radius, high), n)]
      ],
      zone,
      true
    );
    grid.sheet(
      [
        [v(corner(k, 0.94 * radius, high), normal), v(corner(k + 1, 0.94 * radius, high), normal)],
        [v(top, normal), v(top, normal)]
      ],
      zone,
      true
    );
  }
}
/** Places round a rectangle about its middle, at about this pitch. */
export function rectangle(w: number, h: number, pitch: number): [number, number][] {
  const nx = Math.max(1, Math.round(w / pitch)),
    ny = Math.max(1, Math.round(h / pitch));
  return [
    ...steps(-w / 2, w / 2, nx).flatMap((x): [number, number][] => [
      [x, -h / 2],
      [x, h / 2]
    ]),
    ...steps(-h / 2, h / 2, ny)
      .slice(1, -1)
      .flatMap((y): [number, number][] => [
        [-w / 2, y],
        [w / 2, y]
      ])
  ];
}
