// The last line of the `?perf` round: how long this device takes to make some of the game's programs, one by one. The picture stands
// still that long wherever one is linked (shader-gate.ts), and nobody can tell from a source what a phone's compiler makes of it.
import type * as T from 'three';
import type {LinkTime} from './perf-stats.js';

/** By what is found in a program's key: the skins, the parts, and scenery to compare them with. */
const KINDS = {
  skin: 'craft-skin-',
  livery: 'part-detail-livery',
  hero: 'part-hero',
  paint: 'scenery:',
  planet: 'body-planet',
  grass: 'turf:'
} as const;
const TAIL = /\}\s*$/;
/** Times (ms) for one program of each kind that the renderer has. */
export async function timeLinks(renderer: T.WebGLRenderer): Promise<LinkTime[]> {
  const gl = renderer.getContext(),
    times: LinkTime[] = [];
  for (const [name, mark] of Object.entries(KINDS)) {
    const known = renderer.info.programs?.find(p => p.cacheKey.includes(mark)),
      sources = known && gl.getAttachedShaders(known.program)?.map(s => [s, gl.getShaderSource(s)] as const);
    if (!sources) continue;
    await new Promise(done => setTimeout(done, 400));
    const program = gl.createProgram(),
      made: WebGLShader[] = [],
      start = performance.now();
    for (const [old, source] of sources) {
      const type: unknown = gl.getShaderParameter(old, gl.SHADER_TYPE),
        shader = typeof type === 'number' && gl.createShader(type);
      if (!shader || !source) continue;
      // Browser and driver keep what they compiled: a number of its own makes it one they have not seen.
      const own = (1e-7 * (1 + Math.random())).toExponential(6);
      gl.shaderSource(
        shader,
        type === gl.FRAGMENT_SHADER ? source.replace(TAIL, `gl_FragColor.r += ${own}; }`) : source
      );
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      made.push(shader);
    }
    gl.linkProgram(program);
    // (Asked for, it has to be there.)
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) times.push({name, ms: performance.now() - start});
    for (const shader of made) gl.deleteShader(shader);
    gl.deleteProgram(program);
  }
  return times;
}
