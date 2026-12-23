// The ground of a body as seen from flight, with its hills: one mesh that stands still on the body. The
// surface cap under the craft (flight-world.ts) travels with it, so its vertices slide over the ground, and
// however carefully they read the hills a mountain seen from orbit then breathes as the craft goes by.
// These patches are triangles of an icosahedron with fixed corners on the body: a vertex reads the same
// height in every frame, whatever the craft does (reliefVertexGLSL in surface-shaders.ts).
//  - The patches the camera can see are picked each frame (this many triangles of the ball lie in front of
//    the horizon and inside the frame) and drawn in one instanced call.
//  - All of them have the same subdivision, so neighbours share their edges; it is chosen by the eye's
//    height, and the finest hills the heights carry (reliefLod) thin out ahead of it.
import * as T from 'three';

/** Each face of the icosahedron is cut into this many patches a side: 20 × 16² = 5120 of them, 14 km wide on the Moon. */
const SPLIT = 16;
/**
 * Edges to a patch's side, and the eye's height (in body radii) above which the next coarser one does. Over
 * the last fifth of that height the finer mesh folds itself into the coarser, so the change is not seen.
 */
const LEVELS: ReadonlyArray<{edges: number; below: number}> = [
  {edges: 32, below: 0.035},
  {edges: 16, below: 0.15},
  {edges: 8, below: 0.45},
  {edges: 4, below: 3},
  {edges: 2, below: Infinity}
];
/**
 * Beside the cap under the craft a patch of the finest level is drawn as 16 pieces with the subdivision of
 * LEVELS[PIECE_LEVEL]: their corners in the patch's barycentric coordinates.
 */
const PIECE_LEVEL = 2,
  PIECES = (() => {
    const {position, index} = triangle(LEVELS[0].edges / LEVELS[PIECE_LEVEL].edges),
      at = index.map(i => [position.getX(i), position.getY(i), position.getZ(i)]);
    return Array.from({length: at.length / 3}, (_, i) => at.slice(3 * i, 3 * i + 3));
  })();
/** The hills never rise higher than this over the sphere (metres; reliefHeight). */
const HILL_TOP = 3500;

/**
 * A triangle in barycentric coordinates, `n` edges to a side, and for each vertex the step to its two
 * neighbours on the edge that a mesh of half as many draws past it (0 for the vertices that one has too).
 */
function triangle(n: number): {position: T.BufferAttribute; fold: T.BufferAttribute; index: number[]} {
  const position: number[] = [],
    fold: number[] = [],
    index: number[] = [],
    at = (i: number, j: number) => (i * (i + 1)) / 2 + j;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= i; j++) {
      const [a, b, c] = [n - i, i - j, j].map(v => v % 2);
      position.push((n - i) / n, (i - j) / n, j / n);
      // Of the three counts two are odd (their sum is even), or none.
      if (a) fold.push(1 / n, -b / n, -c / n);
      else fold.push(0, b / n, -c / n);
    }
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      index.push(at(i, j), at(i + 1, j), at(i + 1, j + 1));
      if (j < i) index.push(at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  return {
    position: new T.Float32BufferAttribute(position, 3),
    fold: new T.Float32BufferAttribute(fold, 3),
    index
  };
}
/** The corners (unit vectors, nine numbers a patch, counter-clockwise from outside) of every patch. */
function patchCorners(): Float32Array {
  // (IcosahedronGeometry's own subdivision is the same split; its triangles come unshared and in order.)
  return new Float32Array(new T.IcosahedronGeometry(1, SPLIT - 1).attributes.position.array);
}
export interface BodyGround {
  mesh: T.Mesh;
  /**
   * Picks the patches and their subdivision for this camera; `center` is the body's in the world,
   * `cap` a place (unit vector from there) that something else covers out to `reach` metres. Returns
   * how far the mesh is folded into the next coarser one (0..1), for the material.
   */
  view(camera: T.PerspectiveCamera, center: T.Vector3, cap?: {up: T.Vector3; reach: number} | null): number;
}
export function bodyGround(radius: number, material: T.Material): BodyGround {
  const corners = patchCorners(),
    count = corners.length / 9,
    centres = new Float32Array(count * 3),
    // A patch's own radius as an angle, and as a chord on the unit ball.
    angles = new Float32Array(count),
    v = new T.Vector3(),
    c = new T.Vector3();
  for (let i = 0; i < count; i++) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) c.add(v.fromArray(corners, 9 * i + 3 * k));
    c.normalize().toArray(centres, 3 * i);
    for (let k = 0; k < 3; k++)
      angles[i] = Math.max(angles[i], c.angleTo(v.fromArray(corners, 9 * i + 3 * k)));
  }
  const picked = new T.InstancedInterleavedBuffer(new Float32Array(corners.length), 9);
  picked.setUsage(T.DynamicDrawUsage);
  const geometries = LEVELS.map(({edges}) => {
    const {position, fold, index} = triangle(edges),
      geometry = new T.InstancedBufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setAttribute('fold', fold);
    ['cornerA', 'cornerB', 'cornerC'].forEach((name, k) =>
      geometry.setAttribute(name, new T.InterleavedBufferAttribute(picked, 3, 3 * k))
    );
    geometry.setIndex(index);
    geometry.instanceCount = 0;
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), radius + HILL_TOP);
    return geometry;
  });
  const mesh = new T.Mesh<T.InstancedBufferGeometry, T.Material>(geometries[0], material);
  mesh.frustumCulled = false;
  const eye = new T.Vector3(),
    dir = new T.Vector3(),
    covered = new T.Vector3(),
    inverse = new T.Quaternion(),
    frustum = new T.Frustum(),
    seen = new T.Matrix4(),
    planes: T.Vector4[] = Array.from({length: 4}, () => new T.Vector4());
  return {
    mesh,
    view(camera, center, cap = null) {
      mesh.position.copy(center);
      mesh.updateMatrixWorld();
      camera.updateMatrixWorld();
      inverse.copy(mesh.quaternion).invert();
      eye.copy(camera.position).sub(center).applyQuaternion(inverse).divideScalar(radius);
      const distance = Math.max(eye.length(), 1 + 1e-9),
        height = distance - 1,
        level = LEVELS.findIndex(l => height < l.below),
        // Hills stand over the horizon from as far as their own horizon reaches.
        horizon = Math.acos(1 / distance) + Math.acos(1 / (1 + HILL_TOP / radius));
      dir.copy(eye).divideScalar(distance);
      // The frame's four side planes, in the body's own axes and radii.
      seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
      frustum.setFromProjectionMatrix(seen);
      for (let k = 0; k < 4; k++) {
        const {normal, constant} = frustum.planes[k];
        planes[k].set(normal.x, normal.y, normal.z, constant / radius);
      }
      covered.copy(cap ? cap.up : dir);
      if (cap) covered.applyQuaternion(inverse);
      const out = picked.array,
        coveredTo = Math.cos(cap ? Math.max(0, cap.reach) / radius : 0);
      let n = 0;
      for (let i = 0; i < count; i++) {
        const x = centres[3 * i],
          y = centres[3 * i + 1],
          z = centres[3 * i + 2],
          angle = angles[i];
        if (dir.x * x + dir.y * y + dir.z * z < Math.cos(Math.min(horizon + angle, Math.PI))) continue;
        const reach = angle + HILL_TOP / radius;
        let outside = false;
        for (const p of planes) if (p.x * x + p.y * y + p.z * z + p.w < -reach) outside = true;
        if (outside) continue;
        if (!cap || level) {
          for (let k = 0; k < 9; k++) out[9 * n + k] = corners[9 * i + k];
          n++;
          continue;
        }
        // Near the ground each patch goes in pieces, of the same vertices, and those the cap covers stay out.
        for (const piece of PIECES) {
          if (n === count) break;
          let inside = true;
          for (let k = 0; k < 3; k++) {
            v.set(0, 0, 0);
            for (let j = 0; j < 3; j++) v.addScaledVector(c.fromArray(corners, 9 * i + 3 * j), piece[k][j]);
            v.toArray(out, 9 * n + 3 * k);
            inside &&= v.dot(covered) > coveredTo * v.length();
          }
          if (!inside) n++;
        }
      }
      picked.clearUpdateRanges();
      picked.addUpdateRange(0, 9 * n);
      picked.needsUpdate = true;
      mesh.geometry = geometries[cap && !level ? PIECE_LEVEL : level];
      mesh.geometry.instanceCount = n;
      mesh.visible = n > 0;
      return Math.max(0, (5 * height) / LEVELS[level].below - 4);
    }
  };
}
