// three.js's own compileAsync asks each material's program every ten milliseconds whether it is linked. A material that is
// thrown away meanwhile (a part taken off, a craft dressed anew) has no program any more: its timer throws, and the promise
// never settles; whoever awaits it waits for ever. This one lets such a material go, and gives up in the end whatever happens.
import type * as T from 'three';

type Compiler = Pick<T.WebGLRenderer, 'compile' | 'properties' | 'extensions' | 'getContext' | 'state'>;
const EVERY_MS = 10,
  /** Longer than any program took: then the picture is drawn, and waits for the driver there. */
  LIMIT_MS = 10000;

/** The program a material is drawn with, where it has one. */
function programOf(renderer: Compiler, material: T.Material): WebGLProgram | null {
  const known: unknown = renderer.properties.get(material);
  if (typeof known !== 'object' || known === null || !('currentProgram' in known)) return null;
  const own = known.currentProgram;
  return typeof own === 'object' &&
    own !== null &&
    'program' in own &&
    typeof WebGLProgram === 'function' &&
    own.program instanceof WebGLProgram
    ? own.program
    : null;
}
/** Programs that are through, and the wait for those that are not. */
const through = new WeakMap<WebGLProgram, Promise<void> | true>();
/**
 * Chrome on a phone with a Mali chip does not say when a program is linked. The page then drew with it at once, and its thread stood
 * still for all that the driver was behind: over a second at the first picture of a view. So the driver is asked to take the
 * programs up, which makes it finish them, and to pass a fence after that; the page looks now and then whether it has.
 */
function pastFence(renderer: Compiler, materials: Iterable<T.Material>, limit: number): Promise<void> {
  const gl = renderer.getContext(),
    waits: Promise<void>[] = [],
    fresh: WebGLProgram[] = [];
  if (!(gl instanceof WebGL2RenderingContext)) return Promise.resolve();
  for (const material of materials) {
    const program = programOf(renderer, material),
      known = program && through.get(program);
    if (!program || known === true) continue;
    if (known) waits.push(known);
    else if (!fresh.includes(program)) fresh.push(program);
  }
  if (fresh.length) {
    // (By way of three.js's own state, which goes on knowing what is in use.)
    for (const program of fresh) renderer.state.useProgram(program);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0),
      until = performance.now() + limit;
    gl.flush();
    const passed = new Promise<void>(resolve => {
      const look = () => {
        if (
          sync &&
          !gl.isContextLost() &&
          performance.now() < until &&
          gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED
        ) {
          setTimeout(look, EVERY_MS);
          return;
        }
        gl.deleteSync(sync);
        for (const program of fresh) through.set(program, true);
        resolve();
      };
      setTimeout(look, EVERY_MS);
    });
    for (const program of fresh) through.set(program, passed);
    waits.push(passed);
  }
  return Promise.all(waits).then(() => {});
}
/** Whether a material has a program that is still being linked. */
function linking(renderer: Compiler, material: T.Material): boolean {
  const known: unknown = renderer.properties.get(material);
  if (typeof known !== 'object' || known === null || !('currentProgram' in known)) return false;
  const program = known.currentProgram;
  return (
    typeof program === 'object' &&
    program !== null &&
    'isReady' in program &&
    typeof program.isReady === 'function' &&
    !program.isReady()
  );
}
/**
 * Begins the programs of all under `root` (for the lights and the fog of `within`, where that is another scene) and
 * resolves when they can be drawn with: always, at the latest after `limit` milliseconds.
 */
export function compileReady(
  renderer: Compiler,
  root: T.Object3D,
  camera: T.Camera,
  within?: T.Scene,
  limit = LIMIT_MS
): Promise<void> {
  const left = new Set(renderer.compile(root, camera, within ?? null)),
    until = performance.now() + limit;
  if (!renderer.extensions.has('KHR_parallel_shader_compile') && typeof WebGL2RenderingContext === 'function')
    return pastFence(renderer, left, limit);
  return new Promise(resolve => {
    const look = () => {
      try {
        for (const material of left) if (!linking(renderer, material)) left.delete(material);
      } catch {
        // (A lost context: nothing to wait for.)
        left.clear();
      }
      if (left.size && performance.now() < until) setTimeout(look, EVERY_MS);
      else resolve();
    };
    // Where the browser does not say when a program is linked it is given a moment, as three.js does.
    if (renderer.extensions.has('KHR_parallel_shader_compile')) look();
    else setTimeout(look, EVERY_MS);
  });
}
