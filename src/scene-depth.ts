// Depth of the HDR scene target, and how to turn it back into metres. Pure (no three.js): the pipeline
// feeds the uniforms, shaders include the chunk, and the JS twin exists for tests and CPU-side checks.
// Three encodings exist; a shader never needs to know which one is in effect if it uses the chunk:
//  - `log`      the main renderer on `low`, and wherever EXT_clip_control is missing: three.js's logarithmic
//               depth buffer. Every material writes d = log2(1 + w) / log2(1 + far), w being the distance
//               along the view axis in metres. Writing gl_FragDepth switches the GPU's early depth test
//               off, so every hidden fragment is shaded before it is thrown away.
//  - `reversed` the main renderer on `medium`/`high` where EXT_clip_control exists: a 32-bit float depth
//               buffer with near at 1 and far at 0, d = near (far - w) / (w (far - near)). As precise as
//               the logarithmic one, and hidden fragments are rejected before they are shaded.
//  - `standard` the space-centre renderer: d = far (w - near) / (w (far - near)).
// The cleared value (nothing opaque was drawn there: sky, stars, anything that does not write depth such
// as plumes and particles) is 1 for `log` and `standard` and 0 for `reversed`: test it with depthEmpty().
export type DepthEncoding = 'log' | 'reversed' | 'standard';
let main: DepthEncoding = 'log';
/** Announced once by the main renderer when it is created (scene.ts). */
export function setMainDepthEncoding(encoding: 'log' | 'reversed'): void {
  main = encoding;
}
/** Encoding of the main (workshop and flight) renderer's depth buffer. */
export const mainDepthEncoding = (): DepthEncoding => main;
const encodingOf = (mainView: boolean | DepthEncoding): DepthEncoding =>
  typeof mainView === 'string' ? mainView : mainView ? main : 'standard';
/**
 * Distance along the view axis, metres, of a depth-buffer value in 0..1. `mainView`: true for the main
 * renderer (its encoding is looked up), false for the standard perspective depth, or an encoding by name.
 */
export function viewDepth(
  depth: number,
  near: number,
  far: number,
  mainView: boolean | DepthEncoding
): number {
  const encoding = encodingOf(mainView);
  return encoding === 'log'
    ? Math.pow(far + 1, depth) - 1
    : encoding === 'reversed'
      ? (near * far) / (depth * (far - near) + near)
      : (near * far) / (far - depth * (far - near));
}
/** Depth-buffer value of a distance along the view axis: the inverse of viewDepth. */
export function bufferDepth(
  distance: number,
  near: number,
  far: number,
  mainView: boolean | DepthEncoding
): number {
  const encoding = encodingOf(mainView);
  return encoding === 'log'
    ? Math.log2(1 + distance) / Math.log2(1 + far)
    : encoding === 'reversed'
      ? (near * (far - distance)) / (distance * (far - near))
      : (far * (distance - near)) / (distance * (far - near));
}
/**
 * The `depthRange` uniform for a camera: near, far and a third number that names the encoding
 * (log2(far + 1) for `log`, 0 for `standard`, -1 for `reversed`).
 */
export const depthRange = (
  near: number,
  far: number,
  mainView: boolean | DepthEncoding
): [number, number, number] => {
  const encoding = encodingOf(mainView);
  return [near, far, encoding === 'log' ? Math.log2(far + 1) : encoding === 'reversed' ? -1 : 0];
};
/**
 * GLSL twins: `float viewDepth(float d)` and `bool depthEmpty(float d)` (true where nothing opaque was
 * drawn) with `uniform vec3 depthRange` (see depthRange()). Sample the depth texture with
 * texture2D(...).x and nearest filtering.
 */
export const VIEW_DEPTH_GLSL = `uniform vec3 depthRange;
float viewDepth(float d){return depthRange.z>0.?exp2(d*depthRange.z)-1.:depthRange.z<0.?depthRange.x*depthRange.y/(d*(depthRange.y-depthRange.x)+depthRange.x):depthRange.x*depthRange.y/(depthRange.y-d*(depthRange.y-depthRange.x));}
bool depthEmpty(float d){return depthRange.z<0.?d<=0.:d>=1.;}
`;
