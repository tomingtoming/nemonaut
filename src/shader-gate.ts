// Shaders of a new picture are made ready before it is drawn. three.js builds a program when it first draws with it and
// waits for the driver there, one program after the other, with the page standing still: forty of them at a first
// departure. Here all that the picture needs are begun at once, the browser links them side by side
// (KHR_parallel_shader_compile), and the frame loop leaves the picture as it is until they are there: the veil between
// two screens keeps moving, and so does the page. Asked for by transition-veil.ts and by the frame loop when a
// craft brings a material that was not drawn before.
import * as T from 'three';
import type {LinkJob} from './link-ahead.js';
import type {RenderPipeline} from './render-pipeline.js';

/** No program is waited for longer: then it is drawn as it was without all this. */
const PATIENCE_MS = 6000;
let wanted = false,
  /** What else has to be ready before the next picture that waits. */
  alongside: (() => Promise<unknown>)[] = [],
  /** Counts the waits: one that has been given up may still end. */
  waiting = 0,
  busy = false,
  arrivals: (() => void)[] = [];
/** Some objects as one, for the renderer's compiler, which asks for everything under an object. */
class These extends T.Object3D {
  constructor(private readonly objects: readonly T.Object3D[]) {
    super();
  }
  traverse(callback: (object: T.Object3D) => void) {
    this.objects.forEach(callback);
  }
  traverseVisible() {}
}
const frustum = new T.Frustum(),
  toView = new T.Matrix4();
/** What the renderer will draw of a scene. */
function drawnOf(scene: T.Scene, camera: T.Camera): T.Object3D[] {
  const found: T.Object3D[] = [];
  camera.updateMatrixWorld();
  scene.updateMatrixWorld();
  frustum.setFromProjectionMatrix(
    toView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    camera.coordinateSystem,
    camera.reversedDepth
  );
  scene.traverseVisible(o => {
    if (!o.layers.test(camera.layers)) return;
    if ((o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) && o.frustumCulled)
      if (!frustum.intersectsObject(o)) return;
    found.push(o);
  });
  return found;
}
const kept = new Set<number>();
/**
 * three.js throws a program away with the last material that uses it, and a craft's materials come and go with every
 * change to it: the way back into the hall, the next flight would compile the same again. Each program is given one user
 * more, for good; there are some two hundred at most.
 */
export function keepPrograms(renderer: T.WebGLRenderer) {
  const {programs} = renderer.info;
  if (!programs || programs.length === kept.size) return;
  for (const program of programs)
    if (!kept.has(program.id)) {
      kept.add(program.id);
      program.usedTimes++;
    }
}
/** The light a scene will stand in, for programs that are made ahead of it. */
export class LitAs extends T.Scene {
  constructor(
    private readonly lights: readonly T.Light[],
    fog: T.Scene['fog'],
    environment: T.Texture | null
  ) {
    super();
    this.fog = fog;
    this.environment = environment;
  }
  traverseVisible(callback: (object: T.Object3D) => void) {
    this.lights.forEach(callback);
  }
}
/**
 * A job for the queue of link-ahead.ts: makes the programs of everything under `roots` as they will be drawn in
 * `scene`, a material a turn. `roots` is asked again until it has an answer.
 */
export function warmJob(
  pipeline: RenderPipeline,
  renderer: T.WebGLRenderer,
  camera: T.Camera,
  roots: () => {objects: readonly T.Object3D[]; scene: T.Scene} | null
): LinkJob {
  let left: T.Object3D[] | null = null,
    scene: T.Scene | null = null;
  return () => {
    if (!left || !scene) {
      const asked = roots();
      if (!asked) return 'wait';
      const seen = new Set<unknown>(),
        found: T.Object3D[] = [];
      ({scene} = asked);
      for (const root of asked.objects)
        root.traverseVisible(o => {
          if (!(o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line)) return;
          const key: unknown = o.material;
          if (seen.has(key) || !o.layers.test(camera.layers)) return;
          seen.add(key);
          found.push(o);
        });
      left = found;
    }
    const next = left.pop(),
      within = scene;
    if (!next) return 'done';
    return () => {
      const ready = pipeline.compileAsync(new These([next]), camera, within);
      keepPrograms(renderer);
      return ready;
    };
  };
}
/** The next picture shows something new. */
export function awaitShaders() {
  wanted = true;
}
/** Programs for something that is drawn soon after a change of screen: made behind its veil with those of its first picture. */
export function readyBehindVeil(make: () => Promise<unknown>) {
  alongside.push(make);
}
/** Resolves when the next picture has been drawn. */
export function pictureDrawn(): Promise<void> {
  return new Promise(resolve => arrivals.push(resolve));
}
/** Whether the frame loop should leave the world and the picture alone for now. */
export const shadersPending = (): boolean => busy;
/** Draws the frame, or begins to make its shaders and leaves it out. */
export function drawWhenReady(
  pipeline: RenderPipeline,
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.Camera,
  now: number
) {
  if (wanted) {
    wanted = false;
    busy = true;
    const mine = ++waiting,
      go = () => {
        if (mine === waiting) busy = false;
      };
    const more = alongside;
    alongside = [];
    void Promise.all([
      pipeline.compileAsync(new These(drawnOf(scene, camera)), camera, scene),
      ...more.map(make => make())
    ]).then(go, go);
    setTimeout(go, PATIENCE_MS);
    return;
  }
  pipeline.render(scene, camera, now);
  keepPrograms(renderer);
  pictureShown();
}
/** A picture has been drawn: this one, or the space center's own. */
export function pictureShown() {
  const met = arrivals;
  arrivals = [];
  for (const resolve of met) resolve();
}
