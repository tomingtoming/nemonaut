// The environment map of the place itself: what stands round the craft, drawn into a cube from where the
// camera is and prefiltered, so that metal, paint and glass mirror this pad with its tower and trees, this
// runway, sea, Moon or planet, and in the workshop this hall with its lamps and its door.
//  - The six faces are drawn one a frame (`step`), the prefiltering is a frame of its own: a place changes
//    slowly, and in one go it would be a dropped frame. `now` does it all at once, for a place entered
//    behind a veil.
//  - It is drawn from the main camera's own place: ground, sky and Moon work relative to the eye and would be
//    wrong seen from elsewhere. The camera is a few lengths from the craft and what is mirrored much farther.
//  - What belongs to the craft is left out (`hidden`): it would mirror itself from the inside.
import {compileReady} from './compile-ready.js';
import * as T from 'three';
import {withFaceShadows} from './flight-shadows.js';

/** Side of a face. The filtered map's size decides programs: the same as every other environment map's. */
const FACE = 256;
/** Lights and panels that only the environment sees are put on this layer. */
export const MIRRORED_LAYER = 7;
export interface PlaceView {
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  /** Children of the scene that are drawn into the map; everything else is left out. */
  shown: readonly T.Object3D[];
  sun: T.DirectionalLight;
  /** Fits what is culled by hand (the Moon's ground) to an eye: called with each face's and with the camera again. */
  around?: (eye: T.PerspectiveCamera) => void;
}
/** What is drawn of a world in one go when a face is spread over frames: each child that draws, sky and glass last. */
function slices(world: T.Object3D): T.Object3D[] {
  const order = (o: T.Object3D): number => {
    const material = o instanceof T.Mesh || o instanceof T.Points ? o.material : null;
    return o.renderOrder + (material instanceof T.Material && material.transparent ? 1e6 : 0);
  };
  return world.children
    .filter(o => o.visible && !(o instanceof T.Light) && (o.children.length > 0 || 'material' in o))
    .sort((a, b) => order(a) - order(b));
}
/** The line of three.js's generator that reads the cube it is given. */
export const CUBE_READ =
  'gl_FragColor = textureCube( envMap, vec3( flipEnvMap * vOutputDirection.x, vOutputDirection.yz ) );';
/**
 * The generator that filters the cube, made to pass over broken pixels. One pixel that is not a number, out of six
 * faces of a whole landscape, is smeared over the entire map by the filter, and everything that mirrors it turns
 * black: seen on the runway at noon, about two flights in five.
 */
function cleanGenerator(renderer: T.WebGLRenderer): T.PMREMGenerator {
  const generator = new T.PMREMGenerator(renderer);
  generator.compileCubemapShader();
  const reader: unknown = Reflect.get(generator, '_cubemapMaterial'),
    read =
      'gl_FragColor = textureCube( envMap, vec3( flipEnvMap * vOutputDirection.x, vOutputDirection.yz ) );';
  if (!(reader instanceof T.ShaderMaterial) || !reader.fragmentShader.includes(read))
    throw Error('環境の写り込みを整える処理が見つかりません');
  reader.fragmentShader = reader.fragmentShader.replace(
    read,
    read +
      `
      bvec3 broken = bvec3(isnan(gl_FragColor.r) || isinf(gl_FragColor.r), isnan(gl_FragColor.g) || isinf(gl_FragColor.g),
        isnan(gl_FragColor.b) || isinf(gl_FragColor.b));
      gl_FragColor = any(broken) ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(clamp(gl_FragColor.rgb, 0.0, 2000.0), 1.0);`
  );
  reader.needsUpdate = true;
  return generator;
}
export class PlaceEnvironment {
  /** What is left to draw of the face under way, when faces are spread (`step` with a world). */
  private rest: T.Object3D[] | null = null;
  private target: T.WebGLCubeRenderTarget | null = null;
  private eyes: T.CubeCamera | null = null;
  private generator: T.PMREMGenerator | null = null;
  /** Two filtered maps: one is in use while the other is made. */
  private maps: (T.WebGLRenderTarget | null)[] = [null, null];
  private current = 0;
  private face = -1;
  constructor(private readonly renderer: T.WebGLRenderer) {}
  /** Whether a map is under way. */
  get busy(): boolean {
    return this.face >= 0;
  }
  start(): void {
    this.face = 0;
    this.rest = null;
  }
  /**
   * Draws the next face, or filters the finished cube: then the new map is returned. With `spread`, one of the
   * shown things, a step draws only one of its children: a phone's frame has no room for a whole face. (Every
   * piece is drawn from where the camera is by then, as its shaders want it; what that shifts within a face
   * nobody finds in a reflection.)
   */
  step(view: PlaceView, position = view.camera.position, spread?: T.Object3D): T.Texture | null {
    if (this.face < 0) return null;
    if (this.face < 6 && spread) {
      const first = !this.rest,
        rest = (this.rest ??= slices(spread)),
        only = rest.shift(),
        last = !rest.length;
      const hidden = spread.children.filter(o => o.visible && o !== only && !(o instanceof T.Light));
      for (const o of hidden) o.visible = false;
      // (what is shown beside the world, a shade over the finished face, comes with the last piece)
      const shown = last ? view.shown : view.shown.filter(o => o === spread);
      this.draw({...view, shown}, this.face, position, first);
      for (const o of hidden) o.visible = true;
      if (last) {
        this.rest = null;
        this.face++;
      }
      return null;
    }
    if (this.face < 6) {
      this.draw(view, this.face++, position);
      return null;
    }
    this.face = -1;
    this.generator ??= cleanGenerator(this.renderer);
    this.current = 1 - this.current;
    if (!this.target) return null;
    const map = this.generator.fromCubemap(this.target.texture, this.maps[this.current] ?? undefined);
    this.maps[this.current] = map;
    return map.texture;
  }
  /** Lane D: makes the programs of a view as its faces are drawn (in plain light, into the cube), beside the pictures. */
  prepare({scene, shown}: PlaceView): Promise<unknown> {
    const {renderer} = this,
      was = {
        target: renderer.getRenderTarget(),
        face: renderer.getActiveCubeFace(),
        tone: renderer.toneMapping
      };
    if (!this.target || !this.eyes) return Promise.resolve();
    const [eye] = this.eyes.children;
    if (!(eye instanceof T.PerspectiveCamera)) return Promise.resolve();
    renderer.toneMapping = T.NoToneMapping;
    renderer.setRenderTarget(this.target, 0);
    const made = shown.map(o => compileReady(renderer, o, eye, scene));
    renderer.setRenderTarget(was.target, was.face);
    renderer.toneMapping = was.tone;
    return Promise.all(made);
  }
  now(view: PlaceView, position = view.camera.position): T.Texture | null {
    this.start();
    let map: T.Texture | null = null;
    while (this.busy) map = this.step(view, position);
    return map;
  }
  private draw(
    {scene, camera, shown, sun, around}: PlaceView,
    face: number,
    position: T.Vector3,
    clear = true
  ): void {
    const {renderer} = this;
    this.target ??= new T.WebGLCubeRenderTarget(FACE, {type: T.HalfFloatType, generateMipmaps: false});
    if (!this.eyes) {
      this.eyes = new T.CubeCamera(camera.near, camera.far, this.target);
      this.eyes.coordinateSystem = renderer.coordinateSystem;
      this.eyes.updateCoordinateSystem();
      this.eyes.layers.enable(1);
      this.eyes.layers.enable(MIRRORED_LAYER);
    }
    this.eyes.position.copy(position);
    this.eyes.updateMatrixWorld(true);
    const eye = this.eyes.children[face];
    if (!(eye instanceof T.PerspectiveCamera)) return;
    const kept = scene.children.map(o => o.visible),
      was = {
        target: renderer.getRenderTarget(),
        face: renderer.getActiveCubeFace(),
        clear: renderer.autoClear,
        background: scene.background,
        tone: renderer.toneMapping,
        shadows: renderer.shadowMap.autoUpdate
      };
    // The lamp of the exhaust and of a flash lights the craft itself: the ground it burns white under a launch
    // would be mirrored for seconds. (Put out, not taken away: another number of lights is another program.)
    const lamps = scene.children.flatMap(o =>
      o instanceof T.PointLight ? [{lamp: o, power: o.intensity}] : []
    );
    for (const {lamp} of lamps) lamp.intensity = 0;
    for (const o of scene.children) if (!(o instanceof T.Light)) o.visible &&= shown.includes(o);
    renderer.toneMapping = T.NoToneMapping;
    renderer.autoClear = false;
    // (a scene with a background colour clears whatever autoClear says)
    if (!clear) scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target, face);
    withFaceShadows(sun, eye, () => {
      around?.(eye);
      if (clear) renderer.clear();
      renderer.render(scene, eye);
      around?.(camera);
    });
    renderer.setRenderTarget(was.target, was.face);
    renderer.toneMapping = was.tone;
    renderer.autoClear = was.clear;
    scene.background = was.background;
    renderer.shadowMap.autoUpdate = was.shadows;
    scene.children.forEach((o, i) => (o.visible = kept[i]));
    for (const {lamp, power} of lamps) lamp.intensity = power;
  }
  dispose(): void {
    this.target?.dispose();
    for (const map of this.maps) map?.dispose();
    this.generator?.dispose();
    this.target = this.generator = this.eyes = null;
    this.maps = [null, null];
    this.face = -1;
  }
}
