// The ground of a body whose hills are solid (azuki-ground.ts), as seen from anywhere: from beside a landed craft to
// far out in space. A vertex stands where the physics has the ground, so nothing here may move with the craft.
//  - The ball is a cube blown up; each side is a square that is cut into four again and again, the nearer to the
//    eye the oftener. A tile has fixed corners on the body, and the same grid of vertices whatever its size.
//  - Where tiles of two sizes meet, the finer one has slid its odd vertices onto the edges of the coarser: over
//    the last part of its reach they move there little by little (`morph`), so neither a crack nor a jump is seen.
//  - The tiles are picked each frame by distance, horizon and frame, and drawn in one instanced call.
//  - A tile's middle is worked out from the eye in doubles, and a vertex from the middle: near the eye the
//    ground is true to a millimetre, though the body's centre is hundreds of kilometres off.
import * as T from 'three';
import type {BodyGround} from './body-ground.js';

/** A tile is cut when it is nearer than this many of its own edges. */
const REACH = 1.9,
  /** Its vertices begin to move to the coarser grid at this distance (in edges), and have arrived at 2 × REACH. */
  MORPH = REACH + 1.45,
  /** No tile is smaller (m). */
  LEAST = 30,
  /** Nearer than this many radii the whole ball is cut at least this fine (half an edge on the cube): a canyon seen from
   * orbit would else come and go between the vertices. */
  FAR = 25,
  COARSE = 1 / 8,
  MOST = 700;
/** The six sides: outward, and the two ways along; right-handed, so that the triangles look outward. */
const SIDES: readonly (readonly [T.Vector3, T.Vector3, T.Vector3])[] = (
  [
    [1, 0, 0, 0, 1, 0],
    [-1, 0, 0, 0, 0, 1],
    [0, 1, 0, 0, 0, 1],
    [0, -1, 0, 1, 0, 0],
    [0, 0, 1, 1, 0, 0],
    [0, 0, -1, 0, 1, 0]
  ] as const
).map(([a, b, c, d, e, f]) => {
  const out = new T.Vector3(a, b, c),
    along = new T.Vector3(d, e, f);
  return [out, along, out.clone().cross(along)] as const;
});

interface Tile {
  side: number;
  /** Middle on the side's square and half an edge, of a square from -1 to 1. */
  u: number;
  v: number;
  half: number;
  /** The unit vector of its middle, the length of the cube's vector there, its radius as an angle. */
  middle: T.Vector3;
  length: number;
  angle: number;
  /** An edge in metres, and the least and greatest height of its ground. */
  edge: number;
  low: number;
  high: number;
  parts: Tile[] | null;
}
/**
 * The grid of a tile: `edges` to a side, each vertex by its place in edges.
 */
function grid(edges: number): {position: T.BufferAttribute; index: number[]} {
  const position: number[] = [],
    index: number[] = [],
    side = edges + 1;
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) position.push(i, j, 0);
  for (let j = 0; j < edges; j++)
    for (let i = 0; i < edges; i++) {
      const a = j * side + i,
        b = a + 1,
        c = a + side,
        d = c + 1;
      // The diagonals run toward the corners the coarser grid keeps.
      if ((i + j) % 2) index.push(a, b, c, b, d, c);
      else index.push(a, b, d, a, d, c);
    }
  return {position: new T.Float32BufferAttribute(position, 3), index};
}
export interface SolidGround extends BodyGround {
  /** Tiles drawn at the last view (for tests). */
  readonly tiles: () => readonly {middle: T.Vector3; edge: number}[];
}
/**
 * `height`: the ground over the ball in a direction of the body's axes; `top`: its highest; `steep`: metres it may
 * rise in a metre of way.
 */
export function solidGround(
  radius: number,
  material: T.Material,
  height: (x: number, y: number, z: number) => number,
  top: number,
  edges = 32,
  steep = 1.8
): SolidGround {
  const at = new T.Vector3(),
    corner = new T.Vector3();
  const cube = (side: number, u: number, v: number, out: T.Vector3) => {
    const [n, a, b] = SIDES[side];
    return out.copy(n).addScaledVector(a, u).addScaledVector(b, v);
  };
  const tile = (side: number, u: number, v: number, half: number): Tile => {
    const middle = cube(side, u, v, new T.Vector3()),
      length = middle.length();
    middle.divideScalar(length);
    let angle = 0;
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1]
    ])
      angle = Math.max(angle, middle.angleTo(cube(side, u + x * half, v + y * half, corner).normalize()));
    // The same for every tile of its size, or neighbours would morph apart; it is the largest there is.
    const edge = 2 * half * radius,
      h = height(middle.x, middle.y, middle.z),
      range = Math.min(top, steep * angle * radius);
    return {
      side,
      u,
      v,
      half,
      middle,
      length,
      angle,
      edge,
      low: Math.max(0, h - range),
      high: Math.min(top, h + range),
      parts: null
    };
  };
  const roots = SIDES.map((_, side) => tile(side, 0, 0, 1));
  /** Tiles whose parts were made, oldest first: the tree is cut back when it has grown large. */
  let grown: Tile[] = [];
  const partsOf = (t: Tile): Tile[] => {
    if (t.parts) return t.parts;
    const h = t.half / 2;
    grown.push(t);
    return (t.parts = [
      tile(t.side, t.u - h, t.v - h, h),
      tile(t.side, t.u + h, t.v - h, h),
      tile(t.side, t.u - h, t.v + h, h),
      tile(t.side, t.u + h, t.v + h, h)
    ]);
  };
  const {position, index} = grid(edges),
    geometry = new T.InstancedBufferGeometry(),
    // from the eye to the middle, and the cube's length there; the middle; half an edge along; and across; edge
    data = new T.InstancedInterleavedBuffer(new Float32Array(MOST * 16), 16);
  data.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('tileFrom', new T.InterleavedBufferAttribute(data, 4, 0));
  geometry.setAttribute('tileUp', new T.InterleavedBufferAttribute(data, 4, 4));
  geometry.setAttribute('tileU', new T.InterleavedBufferAttribute(data, 4, 8));
  geometry.setAttribute('tileV', new T.InterleavedBufferAttribute(data, 4, 12));
  geometry.setIndex(index);
  geometry.instanceCount = 0;
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), radius + top);
  const mesh = new T.Mesh<T.InstancedBufferGeometry, T.Material>(geometry, material);
  mesh.frustumCulled = false;
  const eye = new T.Vector3(),
    dir = new T.Vector3(),
    inverse = new T.Quaternion(),
    frustum = new T.Frustum(),
    seen = new T.Matrix4(),
    ball = new T.Sphere();
  let shown: Tile[] = [];
  return {
    mesh,
    tiles: () => shown,
    view(camera, center) {
      mesh.position.copy(center);
      mesh.updateMatrixWorld();
      camera.updateMatrixWorld();
      inverse.copy(mesh.quaternion).invert();
      eye.copy(camera.position).sub(center).applyQuaternion(inverse);
      const distance = Math.max(eye.length(), 1);
      dir.copy(eye).divideScalar(distance);
      seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
      frustum.setFromProjectionMatrix(seen);
      if (grown.length > 6000) {
        // (Children go with their parents.)
        for (const t of roots) t.parts = null;
        grown = [];
      }
      // Distances are taken on the ball that passes through the ground under the eye: standing on a plain high over
      // the ball's own level, the tiles underfoot are near.
      const level = radius + height(dir.x, dir.y, dir.z),
        horizon = Math.acos(Math.min(1, radius / distance));
      const coarse = distance < FAR * radius ? COARSE : 1;
      shown = [];
      const pick = (t: Tile) => {
        if (
          dir.dot(t.middle) <
          Math.cos(Math.min(Math.PI, horizon + t.angle + Math.acos(radius / (radius + t.high))))
        )
          return;
        const across = t.angle * radius,
          middle = (t.low + t.high) / 2;
        ball.center.copy(t.middle).multiplyScalar(radius + middle);
        ball.radius =
          Math.hypot(across * (1 + top / radius), (t.high - t.low) / 2) + (across * across) / radius;
        // (the four sides only: the far and the near plane are where the depth buffer wants them)
        for (let k = 0; k < 4; k++) if (frustum.planes[k].distanceToPoint(ball.center) < -ball.radius) return;
        at.copy(t.middle).multiplyScalar(level).sub(eye);
        if (
          (t.half > coarse || (t.edge > 2 * LEAST && at.length() - across < REACH * t.edge)) &&
          shown.length < MOST - 4
        )
          for (const part of partsOf(t)) pick(part);
        else if (shown.length < MOST) shown.push(t);
      };
      for (const t of roots) pick(t);
      const out = data.array;
      shown.forEach((t, i) => {
        const [, a, b] = SIDES[t.side],
          k = 16 * i;
        at.copy(t.middle).multiplyScalar(radius).sub(eye).toArray(out, k);
        out[k + 3] = t.length;
        t.middle.toArray(out, k + 4);
        out[k + 7] = t.edge;
        for (let j = 0; j < 3; j++) {
          out[k + 8 + j] = a.getComponent(j) * t.half;
          out[k + 12 + j] = b.getComponent(j) * t.half;
        }
        out[k + 11] = level - radius;
        // (such a tile has no coarser neighbour to move toward)
        out[k + 15] = t.half === coarse && coarse < 1 ? 1 : 0;
      });
      data.clearUpdateRanges();
      data.addUpdateRange(0, 16 * shown.length);
      data.needsUpdate = true;
      geometry.instanceCount = shown.length;
      mesh.visible = shown.length > 0;
      return 0;
    }
  };
}
/**
 * GLSL of a vertex of the grid: `vec3 solidPlace(out vec3 up, out float dist)`: its place from the eye on the ball
 * (body axes, metres), the unit vector there, and its distance as the tiles count it. `RADIUS` and `EDGES` are put in.
 */
export const solidPlaceGLSL = (radius: number, edges: number): string => `
attribute vec4 tileFrom,tileUp,tileU,tileV;
vec3 solidAt(vec2 g,out vec3 up){
  vec2 s=g*${(2 / edges).toFixed(8)}-1.;
  vec3 v=tileU.xyz*s.x+tileV.xyz*s.y;
  // How much longer the cube's vector is here than in the middle; then the difference of the two unit vectors: from
  // small numbers only.
  float l=tileFrom.w,more=l*2.*dot(tileUp.xyz,v)+dot(v,v),here=sqrt(l*l+more),grown=more/(here+l);
  vec3 off=(v-tileUp.xyz*grown)/here;
  up=tileUp.xyz+off;
  return tileFrom.xyz+off*${radius.toFixed(1)};
}
vec3 solidPlace(out vec3 up){
  vec2 g=position.xy;
  vec3 at=solidAt(g,up);
  float far=length(at+up*tileU.w)/tileUp.w;
  float morph=clamp((far-${MORPH.toFixed(2)})/${(2 * REACH - MORPH).toFixed(2)},0.,1.)*(1.-tileV.w);
  // A tile laps a fiftieth of a square over its neighbours: worked out from two middles, a shared border differs by a
  // hair, and the sky shone through.
  vec2 lap=(step(${(edges - 0.5).toFixed(1)},g)-step(g,vec2(.5)))*.02;
  if(morph>0.||lap!=vec2(0.))at=solidAt(g-fract(g*.5)*2.*morph+lap,up);
  return at;
}
`;
