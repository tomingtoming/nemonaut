// The mesh of a solid ground (solid-ground.ts): tiles that cover what is seen once, and fit together.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {solidGround, solidPlaceGLSL} from '../dist/solid-ground.js';
import {HIGHEST, groundHeight, CANYON} from '../dist/azuki-ground.js';

const R = 330000,
  centre = new T.Vector3(3e6, -2e6, 1e6),
  camera = (up, height, look) => {
    const c = new T.PerspectiveCamera(50, 1.6, 0.05, 5e7);
    c.position.copy(centre).addScaledVector(up, R + groundHeight(...up.toArray()) + height);
    c.up.copy(up);
    c.lookAt(c.position.clone().add(look));
    c.updateMatrixWorld();
    return c;
  };
/** solidPlaceGLSL in JavaScript for one tile's instance data: the vertex from the eye, after morphing. */
const placeOf = (d, k, edges, g) => {
  const v3 = o => new T.Vector3(d[k + o], d[k + o + 1], d[k + o + 2]),
    from = v3(0),
    middle = v3(4),
    l = d[k + 3],
    at = ([x, y]) => {
      const v = v3(8)
          .multiplyScalar((2 * x) / edges - 1)
          .addScaledVector(v3(12), (2 * y) / edges - 1),
        more = l * 2 * middle.dot(v) + v.dot(v),
        here = Math.sqrt(l * l + more),
        off = v
          .clone()
          .addScaledVector(middle, -more / (here + l))
          .divideScalar(here);
      return {up: middle.clone().add(off), place: from.clone().addScaledVector(off, R)};
    },
    first = at(g),
    far =
      first.place
        .clone()
        .addScaledVector(first.up, d[k + 11])
        .length() / d[k + 7],
    morph = Math.min(1, Math.max(0, (far - 3.35) / 0.45)) * (1 - d[k + 15]),
    fract = v => v - Math.floor(v);
  return at(g.map(v => v - fract(v * 0.5) * 2 * morph));
};
test('What is in view is covered, the ground underfoot finely, and few tiles do it', () => {
  const ground = solidGround(R, new T.MeshBasicMaterial(), groundHeight, HIGHEST, 32),
    up = new T.Vector3(...CANYON.middle),
    ahead = new T.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
  for (const height of [2, 40, 1000, 12000, 60000, 1500000]) {
    const look = height < 5000 ? ahead : up.clone().negate();
    ground.view(camera(up, height, look), centre, null);
    const tiles = ground.tiles();
    assert.ok(tiles.length > 0 && tiles.length < 400, `${tiles.length} tiles at ${height} m`);
    const least = Math.min(...tiles.map(t => t.edge));
    assert.ok(least < Math.max(130, height), `${least} m tiles at ${height} m`);
  }
});
test('Neighbouring tiles meet: a vertex on a border lies on the border of the other', () => {
  for (const [height, reach] of [
    [2000, 2800],
    [150000, 200000]
  ])
    meet(height, reach);
});
function meet(height, reach) {
  const edges = 4,
    ground = solidGround(R, new T.MeshBasicMaterial(), groundHeight, HIGHEST, edges),
    up = new T.Vector3(0.2, 0.7, -0.6).normalize(),
    c = camera(up, height, up.clone().negate());
  c.fov = 120;
  c.updateProjectionMatrix();
  ground.view(c, centre, null);
  const d = ground.mesh.geometry.getAttribute('tileFrom').data.array,
    n = ground.tiles().length,
    borders = Array.from({length: n}, (_, i) =>
      [0, 1, 2, 3].flatMap(s => {
        const line = Array.from(
          {length: edges + 1},
          (_, j) =>
            placeOf(
              d,
              16 * i,
              edges,
              [
                [j, 0],
                [edges, j],
                [j, edges],
                [0, j]
              ][s]
            ).place
        );
        return line.slice(1).map((b, j) => [line[j], b]);
      })
    ),
    below = -up.clone().multiplyScalar(R).add(centre).sub(c.position).dot(up),
    // Metres along the ground from the point under the eye: well inside what is drawn.
    inside = p => Math.sqrt(Math.max(0, p.lengthSq() - below ** 2)) < reach,
    near = new T.Vector3();
  let looked = 0,
    worst = 0;
  borders.forEach((border, i) => {
    for (const [p] of border) {
      if (!inside(p)) continue;
      looked++;
      let least = Infinity;
      borders.forEach((other, k) => {
        if (k !== i)
          for (const [a, b] of other) {
            const w = near.copy(b).sub(a),
              t = Math.min(1, Math.max(0, p.clone().sub(a).dot(w) / Math.max(1e-9, w.lengthSq())));
            least = Math.min(least, a.clone().addScaledVector(w, t).distanceTo(p));
          }
      });
      worst = Math.max(worst, least);
    }
  });
  assert.ok(looked > 300, `${looked} places looked at`);
  assert.ok(worst < 0.1, `a gap of ${worst} m`);
}
test('The shader has the numbers of the picking', () => {
  const glsl = solidPlaceGLSL(R, 32);
  assert.match(glsl, /\(far-3\.35\)\/0\.45/);
  assert.ok(glsl.includes('330000.0'));
});
