// three.js's own compileAsync asks each material's program every ten milliseconds whether it is linked. A material that is
// thrown away meanwhile (a part taken off, a craft dressed anew) has no program any more: its timer throws, and the promise
// never settles; whoever awaits it waits for ever. This one lets such a material go, and gives up in the end whatever happens.
import type * as T from 'three';

type Compiler = Pick<T.WebGLRenderer, 'compile' | 'properties' | 'extensions'>;
const EVERY_MS = 10,
  /** Longer than any program took: then the picture is drawn, and waits for the driver there. */
  LIMIT_MS = 10000;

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
