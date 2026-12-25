// Heights of a craft's skin over a plane, for what is laid on it: doors and frames of gear bays (gear-legs.ts), bed plates
// (saddles.ts). Looking up along +Y of a frame of its own, it finds the first skin over any point. The triangles in reach
// are sorted into cells once; a ray cast through whole meshes for each vertex of a door took over a second a leg.
import * as T from 'three';

const CELL = 0.12;
export class SkinField {
  /** Nine coordinates and nine of the normals to a triangle. */
  private readonly corners: number[] = [];
  private readonly normals: number[] = [];
  private readonly cells = new Map<string, number[]>();
  /** `toField` takes the world into the frame; skins are looked for inside `box`, given in it. */
  constructor(
    skins: readonly T.Object3D[],
    toField: T.Matrix4,
    box: T.Box3,
    without: (mesh: T.Mesh) => boolean = () => false
  ) {
    const matrix = new T.Matrix4(),
      turn = new T.Matrix3(),
      around = new T.Box3(),
      p = [new T.Vector3(), new T.Vector3(), new T.Vector3()],
      n = [new T.Vector3(), new T.Vector3(), new T.Vector3()],
      side = new T.Vector3(),
      face = new T.Vector3();
    for (const skin of skins)
      skin.traverse(mesh => {
        if (!(mesh instanceof T.Mesh) || without(mesh)) return;
        const geometry: T.BufferGeometry = mesh.geometry,
          position = geometry.getAttribute('position'),
          normal = geometry.getAttribute('normal'),
          {index} = geometry;
        if (!position) return;
        matrix.multiplyMatrices(toField, mesh.matrixWorld);
        turn.getNormalMatrix(matrix);
        // Seen from a port leg, whose frame is mirrored, a triangle runs the other way round.
        const mirrored = matrix.determinant() < 0 ? -1 : 1;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (
          geometry.boundingBox &&
          !around.copy(geometry.boundingBox).applyMatrix4(matrix).intersectsBox(box)
        )
          return;
        const count = index ? index.count : position.count;
        for (let i = 0; i + 2 < count; i += 3) {
          for (let k = 0; k < 3; k++)
            p[k].fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(matrix);
          // Only faces that look down are met from below.
          face.subVectors(p[1], p[0]).cross(side.subVectors(p[2], p[0]));
          if (face.multiplyScalar(mirrored).y >= 0) continue;
          around.setFromPoints(p);
          if (!around.intersectsBox(box)) continue;
          face.normalize();
          for (let k = 0; k < 3; k++)
            if (normal)
              n[k]
                .fromBufferAttribute(normal, index ? index.getX(i + k) : i + k)
                .applyMatrix3(turn)
                .normalize();
            else n[k].copy(face);
          const id = this.corners.length / 9;
          for (const v of p) this.corners.push(v.x, v.y, v.z);
          for (const v of n) this.normals.push(v.x, v.y, v.z);
          for (
            let x = Math.floor(Math.max(around.min.x, box.min.x) / CELL);
            x <= Math.floor(Math.min(around.max.x, box.max.x) / CELL);
            x++
          )
            for (
              let z = Math.floor(Math.max(around.min.z, box.min.z) / CELL);
              z <= Math.floor(Math.min(around.max.z, box.max.z) / CELL);
              z++
            ) {
              const key = x + ',' + z,
                cell = this.cells.get(key);
              if (cell) cell.push(id);
              else this.cells.set(key, [id]);
            }
        }
      });
  }
  /** The lowest skin over (x, z) that is higher than `from`: its height, and its smoothed normal in `normal`. */
  over(x: number, z: number, from: number, normal: T.Vector3): number | null {
    const {corners: c, normals: n} = this;
    let best: number | null = null;
    for (const id of this.cells.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) ?? []) {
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
      normal
        .set(
          u * n[i] + v * n[i + 3] + w * n[i + 6],
          u * n[i + 1] + v * n[i + 4] + w * n[i + 7],
          u * n[i + 2] + v * n[i + 5] + w * n[i + 8]
        )
        .divideScalar(sum)
        .normalize();
    }
    return best;
  }
}
