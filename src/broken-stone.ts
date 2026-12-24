// The shape of a stone that broke off something: a slab cut by planes, so its faces are flat and its edges
// clear. For the loose rocks of moon-rocks.ts. Pure but for three.js's vectors.
import * as T from 'three';

type Face = T.Vector3[];
/** Cuts a convex body, given as its faces, by the plane n·x = d and keeps what lies behind it. */
function cut(faces: readonly Face[], n: T.Vector3, d: number): Face[] {
  const kept: Face[] = [],
    rim: T.Vector3[] = [];
  for (const face of faces) {
    const out: Face = [];
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length],
        da = n.dot(a) - d,
        db = n.dot(b) - d;
      if (da <= 0) out.push(a);
      if (da < 0 !== db < 0 && da !== db) {
        const p = a.clone().lerp(b, da / (da - db));
        out.push(p);
        rim.push(p);
      }
    });
    if (out.length > 2) kept.push(out);
  }
  if (rim.length < 3) return kept;
  // The new face: the points of the cut in order round their middle (each came twice, from two faces).
  const middle = rim.reduce((sum, p) => sum.add(p), new T.Vector3()).divideScalar(rim.length),
    e1 = rim[0].clone().sub(middle).normalize(),
    e2 = n.clone().cross(e1),
    angle = (p: T.Vector3) => Math.atan2(p.clone().sub(middle).dot(e2), p.clone().sub(middle).dot(e1)),
    around = rim.map(p => ({p, at: angle(p)})).sort((a, b) => a.at - b.at),
    face = around.filter(({p}, i) => p.distanceTo(around[(i + 1) % around.length].p) > 1e-6).map(q => q.p);
  if (face.length > 2) kept.push(face);
  return kept;
}
/** The faces (outward, counter-clockwise) of a broken block of about unit half-width. */
export function brokenBlock(
  random: () => number,
  cuts: number,
  half: readonly [number, number, number]
): Face[] {
  const [x, y, z] = half,
    corner = (i: number) => new T.Vector3(i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z);
  let faces: Face[] = [
    [1, 3, 7, 5],
    [0, 4, 6, 2],
    [2, 6, 7, 3],
    [0, 1, 5, 4],
    [4, 5, 7, 6],
    [0, 2, 3, 1]
  ].map(face => face.map(corner));
  const n = new T.Vector3();
  for (let k = 0; k < cuts; k++) {
    // Mostly corners and edges break off; the reach of the block that way says how deep a cut goes.
    n.set(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const reach = Math.max(...faces.flat().map(p => p.dot(n)));
    faces = cut(faces, n.clone(), reach * (0.62 + 0.28 * random()));
  }
  return faces;
}
