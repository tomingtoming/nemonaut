// Depth of the HDR scene target, and how to turn it back into metres. Pure (no three.js): the pipeline
// feeds the uniforms, shaders include the chunk, and the JS twin exists for tests and CPU-side checks.
//  - The main renderer uses three.js's logarithmic depth buffer: every material writes
//    d = log2(1 + w) / log2(1 + far), where w is the distance along the view axis in metres.
//  - The space-centre renderer uses the standard perspective depth: d = far (w - near) / (w (far - near)).
// A depth of 1 is the cleared value: nothing opaque was drawn there (sky, stars, anything that does not
// write depth such as plumes and particles).
/** Distance along the view axis, metres, of a depth-buffer value in 0..1. */
export function viewDepth(depth: number, near: number, far: number, logarithmic: boolean): number {
  return logarithmic ? Math.pow(far + 1, depth) - 1 : (near * far) / (far - depth * (far - near));
}
/** Depth-buffer value of a distance along the view axis: the inverse of viewDepth. */
export function bufferDepth(distance: number, near: number, far: number, logarithmic: boolean): number {
  return logarithmic
    ? Math.log2(1 + distance) / Math.log2(1 + far)
    : (far * (distance - near)) / (distance * (far - near));
}
/** The `depthRange` uniform for a camera: near, far and log2(far + 1) (0 without logarithmic depth). */
export const depthRange = (near: number, far: number, logarithmic: boolean): [number, number, number] => [
  near,
  far,
  logarithmic ? Math.log2(far + 1) : 0
];
/**
 * GLSL twin of viewDepth: `float viewDepth(float d)` with `uniform vec3 depthRange` (see depthRange()).
 * Sample the depth texture with texture2D(...).x and nearest filtering.
 */
export const VIEW_DEPTH_GLSL = `uniform vec3 depthRange;
float viewDepth(float d){return depthRange.z>0.?exp2(d*depthRange.z)-1.:depthRange.x*depthRange.y/(depthRange.y-d*(depthRange.y-depthRange.x));}
`;
