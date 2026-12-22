// Where the launch site's ground is paved or built on, in the pad's frame (x east of the deck centre is
// the body-fixed x axis, z the body-fixed z axis; metres). The terrain shader, the grass and the trees all
// read the same list, so turf stops, wears and is mown along the same edges.
// Rectangles are [centre x, centre z, half extent x, half extent z, margin]: the pad apron and its road,
// the VAB, the operations buildings and the dish field, the runway, its taxiway and the hangar apron.
export const PAVED: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 37, 39, 9],
  [0, 77, 7.5, 40, 3],
  [-169, 51, 27, 32, 7],
  [-269.5, 77, 31.5, 16, 6],
  [-248, 33, 32, 26, 6],
  [2000, 650, 10.5, 802, 6],
  [2026, 0, 18, 8.5, 3],
  [2075, 0, 33.5, 38.5, 7]
];
/**
 * Rectangles whose paving hides the terrain completely and is watertight (the pad's apron slab and the
 * runway), a metre inside their edges: the terrain shader skips its work there. It still draws, in a flat
 * dark colour, so a gap in a model would show as dirt and never as a hole.
 */
export const COVERED: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 35, 37],
  [2000, 650, 9.5, 800]
];
const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n));
const box = ([x, z, hx, hz]: readonly number[]) =>
  `max(abs(q.x-(${glsl(x)}))-${glsl(hx)},abs(q.y-(${glsl(z)}))-${glsl(hz)})`;
/**
 * GLSL: `sitePaved(q)` is the distance in metres from q (pad-frame x and z) to the nearest paved
 * rectangle, negative inside one; `siteCovered(q)` is true under watertight paving.
 */
export const siteGroundGLSL = `
float sitePaved(vec2 q){
  float d=1e9;
${PAVED.map(r => `  d=min(d,${box(r)});`).join('\n')}
  return d;
}
bool siteCovered(vec2 q){
  return ${COVERED.map(r => `${box(r)}<0.`).join('||')};
}
`;
/** `sitePaved` on the CPU: metres from (x, z) to the nearest paved rectangle, negative inside one. */
export function sitePavedAt(x: number, z: number): number {
  let d = Infinity;
  for (const [cx, cz, hx, hz] of PAVED)
    d = Math.min(d, Math.max(Math.abs(x - cx) - hx, Math.abs(z - cz) - hz));
  return d;
}
