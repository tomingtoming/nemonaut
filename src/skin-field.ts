// Heights of a craft's skin over a plane, for what is laid on it: doors and frames of gear bays (gear-legs.ts), bed plates
// (saddles.ts). Looking up along +Y of a frame of its own, it finds the first skin over any point. The triangles in reach
// are sorted into cells once; a ray cast through whole meshes for each vertex of a door took over a second a leg.
import * as T from 'three';

const CELL = 0.12,
  /** One number for a cell; no craft is wider than a million of them. */
  keyOf = (x: number, z: number): number => x * 2097152 + z;
export class SkinField {
  /** Nine coordinates to a triangle; whose it is, and which three points of that: few are ever asked for their normals. */
  private readonly corners: number[] = [];
  private readonly points: number[] = [];
  private readonly sources: {
    normal: T.BufferAttribute | T.InterleavedBufferAttribute | undefined;
    turn: T.Matrix3;
    mirrored: number;
  }[] = [];
  private readonly cells = new Map<number, number[]>();
  /** `toField` takes the world into the frame; skins are looked for inside `box`, given in it. */
  constructor(
    skins: readonly T.Object3D[],
    toField: T.Matrix4,
    box: T.Box3,
    without: (mesh: T.Mesh) => boolean = () => false
  ) {
    const matrix = new T.Matrix4(),
      around = new T.Box3(),
      n = new T.Vector3(),
      {min, max} = box;
    for (const skin of skins)
      skin.traverse(mesh => {
        if (!(mesh instanceof T.Mesh) || without(mesh)) return;
        const geometry: T.BufferGeometry = mesh.geometry,
          position = geometry.getAttribute('position'),
          normal = geometry.getAttribute('normal'),
          {index} = geometry;
        if (!position) return;
        matrix.multiplyMatrices(toField, mesh.matrixWorld);
        // Seen from a port leg, whose frame is mirrored, a triangle runs the other way round.
        const mirrored = matrix.determinant() < 0 ? -1 : 1;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (
          geometry.boundingBox &&
          !around.copy(geometry.boundingBox).applyMatrix4(matrix).intersectsBox(box)
        )
          return;
        const source =
            this.sources.push({normal, mirrored, turn: new T.Matrix3().getNormalMatrix(matrix)}) - 1,
          count = index ? index.count : position.count,
          at = new Float64Array(3 * position.count);
        for (let i = 0; i < position.count; i++) {
          n.fromBufferAttribute(position, i).applyMatrix4(matrix);
          at[3 * i] = n.x;
          at[3 * i + 1] = n.y;
          at[3 * i + 2] = n.z;
        }
        for (let i = 0; i + 2 < count; i += 3) {
          const ia = index ? index.getX(i) : i,
            ib = index ? index.getX(i + 1) : i + 1,
            ic = index ? index.getX(i + 2) : i + 2,
            ax = at[3 * ia],
            bx = at[3 * ib],
            cx = at[3 * ic],
            low = Math.min(ax, bx, cx),
            high = Math.max(ax, bx, cx);
          if (high < min.x || low > max.x) continue;
          const az = at[3 * ia + 2],
            bz = at[3 * ib + 2],
            cz = at[3 * ic + 2],
            aft = Math.min(az, bz, cz),
            fore = Math.max(az, bz, cz);
          if (fore < min.z || aft > max.z) continue;
          const ay = at[3 * ia + 1],
            by = at[3 * ib + 1],
            cy = at[3 * ic + 1];
          if (Math.max(ay, by, cy) < min.y || Math.min(ay, by, cy) > max.y) continue;
          // Only faces that look down are met from below.
          if (((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) * mirrored >= 0) continue;
          const id = this.corners.length / 9;
          this.corners.push(ax, ay, az, bx, by, bz, cx, cy, cz);
          this.points.push(source, ia, ib, ic);
          for (
            let x = Math.floor(Math.max(low, min.x) / CELL);
            x <= Math.floor(Math.min(high, max.x) / CELL);
            x++
          )
            for (
              let z = Math.floor(Math.max(aft, min.z) / CELL);
              z <= Math.floor(Math.min(fore, max.z) / CELL);
              z++
            ) {
              const key = keyOf(x, z),
                cell = this.cells.get(key);
              if (cell) cell.push(id);
              else this.cells.set(key, [id]);
            }
        }
      });
  }
  /** The lowest skin over (x, z) that is higher than `from`: its height, and its smoothed normal in `normal`. */
  over(x: number, z: number, from: number, normal: T.Vector3): number | null {
    const {corners: c} = this;
    let best: number | null = null,
      met = 0,
      [p, q, r] = [0, 0, 0];
    for (const id of this.cells.get(keyOf(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const i = 9 * id,
        ax = c[i] - x,
        az = c[i + 2] - z,
        bx = c[i + 3] - x,
        bz = c[i + 5] - z,
        cx = c[i + 6] - x,
        cz = c[i + 8] - z,
        u = bx * cz - bz * cx,
        v = cx * az - cz * ax,
        w = ax * bz - az * bx,
        sum = u + v + w,
        slack = 1e-7 * Math.abs(sum);
      if (!sum || (u < -slack && sum > 0) || (v < -slack && sum > 0) || (w < -slack && sum > 0)) continue;
      if (sum < 0 && (u > slack || v > slack || w > slack)) continue;
      const y = (u * c[i + 1] + v * c[i + 4] + w * c[i + 7]) / sum;
      if (y < from || (best !== null && y >= best)) continue;
      best = y;
      met = id;
      p = u;
      q = v;
      r = w;
    }
    if (best !== null) this.normalAt(met, p, q, r, normal);
    return best;
  }
  /** The smoothed normal of a triangle where its corners have these weights. */
  private normalAt(id: number, u: number, v: number, w: number, target: T.Vector3) {
    const {points, corners: c} = this,
      {normal, turn, mirrored} = this.sources[points[4 * id]],
      [a, b, d] = [0, 1, 2].map(k =>
        normal
          ? new T.Vector3()
              .fromBufferAttribute(normal, points[4 * id + k + 1])
              .applyMatrix3(turn)
              .normalize()
          : new T.Vector3().fromArray(c, 9 * id + 3 * k)
      );
    if (normal)
      target
        .set(u * a.x + v * b.x + w * d.x, u * a.y + v * b.y + w * d.y, u * a.z + v * b.z + w * d.z)
        .divideScalar(u + v + w);
    else target.copy(b.sub(a).cross(d.sub(a))).multiplyScalar(mirrored);
    target.normalize();
  }
}
