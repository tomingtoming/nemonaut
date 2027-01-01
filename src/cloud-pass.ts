// The cloud layer as a volume. Marching it costs too much at full resolution, so it is done before the
// frame, into a small target, and the sky dome and the planet's surface lay the result over themselves
// (flight-scenery.ts hands them `cloudView`). Clouds are kilometres off and the ground is a sphere the
// march can end on by itself, so no scene depth is needed: whatever stands in front of the sky or the
// ground (craft, towers, trees) hides the clouds with it, at full resolution.
//  1. A top-down map of the layer's field about the eye, redrawn only when the eye has moved on or the
//     weather has changed: one lookup of it stands for three of the noise volume, and the ground's
//     cloud shadows read it too.
//  2. The march, each pixel's samples started at a different depth every frame.
//  3. A blend with the frames before, taken from where the cloud was then.
import * as T from 'three';
import {compileReady} from './compile-ready.js';
import {PLANET} from './planet.js';
import {atmosphereGLSL, skyAmbientGLSL} from './atmosphere.js';
import {
  CLOUD_MAP_SIZE,
  cloudGLSL,
  cloudMapFragmentGLSL,
  cloudMarchFragmentGLSL,
  cloudPassVertexGLSL,
  cloudResolveFragmentGLSL,
  noiseGLSL
} from './surface-shaders.js';
import type {RenderTier} from './render-quality.js';

const texture = (): {value: T.Texture | null} => ({value: null});
/** What the dome and the surface need to show the marched clouds; shared by reference. */
export const cloudView = {
  /** Radiance times opacity, and opacity, of the layer as the main camera sees it this frame. */
  cloudBuffer: texture(),
  cloudMap: texture(),
  /** World direction to the buffer's clip space. */
  cloudProj: {value: new T.Matrix4()},
  /** The map's axes in inertial axes, and half the reciprocal of its extent (0: no map). */
  cloudMapX: {value: new T.Vector3()},
  cloudMapY: {value: new T.Vector3()},
  cloudMapK: {value: 0},
  /** A second, finer map of the ground right under the eye with the small billows in it (tiers that march nothing). */
  cloudNear: texture(),
  cloudNearX: {value: new T.Vector3()},
  cloudNearY: {value: new T.Vector3()},
  cloudNearK: {value: 0},
  /** Share of the marched layer in what is drawn; the rest is the shell. 0 when nothing was marched. */
  cloudPass: {value: 0}
};

/**
 * Samples a ray (0: the map only, no march) and the target's size relative to the drawing buffer, per
 * tier; no entry, no map either.
 */
const PASS: Partial<Record<RenderTier, {steps: number; scale: number}>> = {
  high: {steps: 40, scale: 0.5},
  medium: {steps: 0, scale: 0.5}
};
export const cloudPassSteps = (tier: RenderTier): number => PASS[tier]?.steps ?? 0;
export const cloudMapped = (tier: RenderTier): boolean => !!PASS[tier];
/** Eye altitudes over which the marched layer hands over to the shell seen from far above. */
const FADE_FROM = 40000,
  FADE_TO = 80000,
  /** Above this the map would have to hold more of the globe than it can. */
  MAP_TO = 150000,
  /** Above this the near map's detail is smaller than a pixel. */
  NEAR_TO = 30000;

/** The uniforms of the sky the passes share (see SkyUniforms in flight-scenery.ts). */
export interface CloudSky {
  sunDir: T.IUniform<T.Vector3>;
  planetRel: T.IUniform<T.Vector3>;
  cloudFrame: T.IUniform<T.Matrix3>;
  cloudPhase: T.IUniform<number>;
  noiseA: T.IUniform<T.Data3DTexture>;
  noiseB: T.IUniform<T.Data3DTexture>;
  skyAmbientMap: T.IUniform<T.DataTexture>;
}

interface MapKey {
  c: T.Vector3;
  e1: T.Vector3;
  e2: T.Vector3;
  extent: number;
  phase: number;
}
/** Half the near map's width, as an angle at the planet's centre (12 km). */
const NEAR_EXTENT = 12000 / PLANET.radius;

export class CloudPass {
  private readonly tier: RenderTier;
  private readonly sky: CloudSky;
  private readonly camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** Everything on the GPU, made at the first render and freed by dispose(). */
  private gpu: {
    scene: T.Scene;
    triangle: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
    map: T.ShaderMaterial;
    march: T.ShaderMaterial;
    resolve: T.ShaderMaterial;
    mapTarget: T.WebGLRenderTarget;
    nearTarget: T.WebGLRenderTarget | null;
    current: T.WebGLRenderTarget;
  } | null = null;
  private readonly history: T.WebGLRenderTarget[] = [];
  private flip = 0;
  private frame = 0;
  /** What the map was drawn for: centre and axes in the cloud frame, extent (a sine), weather phase. */
  private mapKey: MapKey | null = null;
  private nearKey: MapKey | null = null;
  /** Last frame's view, for finding each pixel's cloud in the history. */
  private past: {frame: T.Matrix3; eye: T.Vector3; proj: T.Matrix4; phase: number; at: number} | null = null;
  private restored: {canvas: HTMLCanvasElement; listener: () => void} | null = null;
  private readonly pastStore = {
    frame: new T.Matrix3(),
    eye: new T.Vector3(),
    proj: new T.Matrix4(),
    phase: 0,
    at: 0
  };
  private readonly size = new T.Vector2();
  /** Scratch for render(): nothing is allocated per frame. */
  private readonly eye = new T.Vector3();
  private readonly nadir = new T.Vector3();
  private readonly back = new T.Matrix3();
  private readonly turn = new T.Matrix3();
  private readonly proj = new T.Matrix4();
  private readonly moved = new T.Vector3();
  private readonly u = {
    mapC: {value: new T.Vector3()},
    mapE1: {value: new T.Vector3()},
    mapE2: {value: new T.Vector3()},
    mapE: {value: 0.1},
    mapDetail: {value: 0},
    viewRot: {value: new T.Matrix3()},
    viewRay: {value: new T.Vector4()},
    jitter: {value: new T.Vector2()},
    tCurrent: texture(),
    tHistory: texture(),
    texel: {value: new T.Vector2()},
    prevEye: {value: new T.Vector3()},
    cloudTurn: {value: new T.Matrix3()},
    prevProj: {value: new T.Matrix4()},
    keep: {value: 0}
  };
  constructor(tier: RenderTier, sky: CloudSky) {
    this.tier = tier;
    this.sky = sky;
  }
  private built(renderer: T.WebGLRenderer): NonNullable<CloudPass['gpu']> {
    return (this.gpu ??= this.build(renderer));
  }
  /** Makes the programs of the pass before the first picture with clouds needs them. */
  ahead(renderer: T.WebGLRenderer): Promise<unknown> {
    const {map, march, resolve, triangle, mapTarget, current, camera} = {
        ...this.built(renderer),
        camera: new T.Camera()
      },
      before = renderer.getRenderTarget();
    try {
      return Promise.all(
        [map, march, resolve].map(material => {
          renderer.setRenderTarget(material === map ? mapTarget : current);
          return compileReady(renderer, new T.Mesh(triangle.geometry, material), camera);
        })
      );
    } finally {
      renderer.setRenderTarget(before);
    }
  }
  private build(renderer: T.WebGLRenderer): NonNullable<CloudPass['gpu']> {
    const steps = cloudPassSteps(this.tier),
      head = `#define ATMO_STEPS 4\n#define CLOUD_OCTAVES 3\n#define CLOUDS\n#define CLOUD_MAP\n#define CLOUD_PASS\n#define CLOUD_STEPS ${Math.max(steps, 1)}\n`,
      chunks = noiseGLSL + atmosphereGLSL + skyAmbientGLSL + cloudGLSL,
      uniforms = {...this.sky, ...cloudView, ...this.u},
      pass = (fragment: string) =>
        new T.ShaderMaterial({
          uniforms,
          vertexShader: cloudPassVertexGLSL,
          fragmentShader: head + chunks + fragment,
          depthTest: false,
          depthWrite: false
        }),
      target = () =>
        new T.WebGLRenderTarget(1, 1, {type: T.HalfFloatType, depthBuffer: false, generateMipmaps: false}),
      mapTarget = () =>
        new T.WebGLRenderTarget(CLOUD_MAP_SIZE, CLOUD_MAP_SIZE, {
          type: T.HalfFloatType,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: T.LinearMipmapLinearFilter,
          magFilter: T.LinearFilter
        }),
      march = pass(cloudMarchFragmentGLSL),
      geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const triangle = new T.Mesh(geometry, march),
      scene = new T.Scene();
    triangle.frustumCulled = false;
    scene.add(triangle);
    this.history.push(target(), target());
    const gpu = {
      scene,
      triangle,
      map: pass(cloudMapFragmentGLSL),
      march,
      resolve: pass(cloudResolveFragmentGLSL),
      mapTarget: mapTarget(),
      nearTarget: steps ? null : mapTarget(),
      current: target()
    };
    // Compiled now, at the start of the flight, with everything else that is: not at the first cloud.
    for (const material of steps ? [gpu.map, gpu.march, gpu.resolve] : [gpu.map]) {
      triangle.material = material;
      renderer.compile(scene, this.camera);
    }
    return gpu;
  }
  /**
   * Marches the layer for `camera` (already placed for this frame) and points cloudView at the result.
   * `altitude` is the eye's, `phase` the weather clock of this frame (sky.cloudPhase is already set).
   */
  render(
    renderer: T.WebGLRenderer,
    camera: T.Camera,
    altitude: number,
    submerged: boolean,
    lightEffects = false
  ): void {
    const steps = cloudPassSteps(this.tier),
      weight = submerged || !steps ? 0 : 1 - T.MathUtils.smoothstep(altitude, FADE_FROM, FADE_TO);
    cloudView.cloudPass.value = cloudView.cloudMapK.value = cloudView.cloudNearK.value = 0;
    const gpu = this.built(renderer);
    if (submerged || altitude > MAP_TO || !(camera instanceof T.PerspectiveCamera)) {
      this.past = null;
      return;
    }
    if (!this.restored) {
      // A lost context empties every target: the map and the history start again.
      this.restored = {canvas: renderer.domElement, listener: this.forget};
      renderer.domElement.addEventListener('webglcontextrestored', this.forget);
    }
    const {u, sky} = this,
      scale = lightEffects ? 0.25 : (PASS[this.tier]?.scale ?? 0.5),
      buffer = renderer.getDrawingBufferSize(this.size),
      width = Math.max(1, Math.round(buffer.x * scale)),
      height = Math.max(1, Math.round(buffer.y * scale));
    let fresh = !this.past;
    if (gpu.current.width !== width || gpu.current.height !== height) {
      for (const t of [gpu.current, ...this.history]) t.setSize(width, height);
      fresh = true;
    }
    const savedTarget = renderer.getRenderTarget(),
      savedAutoClear = renderer.autoClear;
    renderer.autoClear = true;
    // 1. The map, where the eye is in the cloud frame.
    const frame = sky.cloudFrame.value,
      eye = this.eye.copy(sky.planetRel.value).negate(),
      phase = sky.cloudPhase.value,
      nadir = this.nadir.copy(eye).normalize().applyMatrix3(frame),
      reach = Math.sqrt(2 * PLANET.radius * Math.max(altitude, 0)) + 62000,
      wanted = Math.min(0.62, (1.25 * reach) / PLANET.radius),
      back = this.back.copy(frame).transpose(),
      held = this.mapKey?.extent ?? 0,
      key = (this.mapKey = this.mapFor(
        renderer,
        gpu,
        this.mapKey,
        gpu.mapTarget,
        Math.min(0.62, wanted * 1.15),
        held >= wanted * 0.85 && held <= wanted * 1.5,
        0
      ));
    // The maps' axes as the shaders see them: in inertial axes, which the cloud frame turns against.
    cloudView.cloudMap.value = gpu.mapTarget.texture;
    cloudView.cloudMapX.value.copy(key.e1).applyMatrix3(back);
    cloudView.cloudMapY.value.copy(key.e2).applyMatrix3(back);
    cloudView.cloudMapK.value = 0.5 / key.extent;
    // The wide map still covers the whole sky. Leave the near map dormant until there is time for it.
    if (!lightEffects && gpu.nearTarget && altitude < NEAR_TO) {
      const near = (this.nearKey = this.mapFor(
        renderer,
        gpu,
        this.nearKey,
        gpu.nearTarget,
        NEAR_EXTENT,
        true,
        1
      ));
      cloudView.cloudNear.value = gpu.nearTarget.texture;
      cloudView.cloudNearX.value.copy(near.e1).applyMatrix3(back);
      cloudView.cloudNearY.value.copy(near.e2).applyMatrix3(back);
      cloudView.cloudNearK.value = 0.5 / near.extent;
    }
    if (weight <= 0) {
      this.past = null;
      renderer.setRenderTarget(savedTarget);
      renderer.autoClear = savedAutoClear;
      return;
    }
    // 2. The march.
    camera.updateMatrixWorld();
    const p = camera.projectionMatrix.elements,
      now = performance.now();
    u.viewRot.value.setFromMatrix4(camera.matrixWorld);
    u.viewRay.value.set(1 / p[0], 1 / p[5], p[8] / p[0], p[9] / p[5]);
    this.frame = (this.frame + 1) % 64;
    u.jitter.value.set(this.frame * 5.588238, this.frame * 3.141593);
    this.draw(renderer, gpu, gpu.march, gpu.current);
    // 3. The blend with the past, unless the view was cut or the weather jumped (time warp).
    const past = this.past,
      proj = this.proj.extractRotation(camera.matrixWorldInverse).premultiply(camera.projectionMatrix);
    if (past && !fresh) {
      const turn = this.turn.copy(past.frame).transpose().multiply(frame),
        moved = this.moved.copy(eye).applyMatrix3(turn).distanceTo(past.eye);
      fresh = moved > 3000 || Math.abs(past.phase - phase) > 1e-3 || now - past.at > 500;
      u.cloudTurn.value.copy(turn);
      u.prevEye.value.copy(past.eye);
      u.prevProj.value.copy(past.proj);
    }
    const next = this.history[this.flip];
    this.flip = 1 - this.flip;
    u.tCurrent.value = gpu.current.texture;
    u.tHistory.value = this.history[this.flip].texture;
    u.texel.value.set(1 / width, 1 / height);
    u.keep.value = fresh ? 0 : 0.88;
    this.draw(renderer, gpu, gpu.resolve, next);
    const store = (this.past = this.pastStore);
    store.frame.copy(frame);
    store.eye.copy(eye);
    store.proj.copy(proj);
    store.phase = phase;
    store.at = now;
    renderer.setRenderTarget(savedTarget);
    renderer.autoClear = savedAutoClear;
    cloudView.cloudBuffer.value = next.texture;
    cloudView.cloudProj.value.copy(proj);
    cloudView.cloudPass.value = weight;
  }
  /** A lost context empties every target: the maps and the history start again. */
  private readonly forget = (): void => {
    this.mapKey = this.nearKey = this.past = null;
  };
  private draw(
    renderer: T.WebGLRenderer,
    gpu: NonNullable<CloudPass['gpu']>,
    material: T.ShaderMaterial,
    target: T.WebGLRenderTarget
  ): void {
    gpu.triangle.material = material;
    renderer.setRenderTarget(target);
    renderer.render(gpu.scene, this.camera);
  }
  /** Draws a map again if the eye has left its middle, the weather has moved on or its extent no longer fits. */
  private mapFor(
    renderer: T.WebGLRenderer,
    gpu: NonNullable<CloudPass['gpu']>,
    key: MapKey | null,
    target: T.WebGLRenderTarget,
    extent: number,
    fits: boolean,
    detail: number
  ): MapKey {
    const {u, nadir} = this,
      phase = this.sky.cloudPhase.value;
    if (key && fits && Math.abs(key.phase - phase) < 2e-4 && nadir.distanceTo(key.c) < 0.15 * key.extent)
      return key;
    // Only here, every few seconds, are new objects made.
    const e1 = new T.Vector3(0.36, 0.48, 0.8).cross(nadir).normalize(),
      made = {c: nadir.clone(), e1, e2: nadir.clone().cross(e1), extent, phase};
    u.mapC.value.copy(made.c);
    u.mapE1.value.copy(made.e1);
    u.mapE2.value.copy(made.e2);
    u.mapE.value = extent;
    u.mapDetail.value = detail;
    this.draw(renderer, gpu, gpu.map, target);
    return made;
  }
  /** Frees the targets (a flight ended); they come back with the next render. */
  dispose(): void {
    const gpu = this.gpu;
    if (gpu) {
      for (const t of [gpu.mapTarget, gpu.current, ...this.history]) t.dispose();
      gpu.nearTarget?.dispose();
      for (const m of [gpu.map, gpu.march, gpu.resolve]) m.dispose();
      gpu.triangle.geometry.dispose();
    }
    this.history.length = 0;
    this.restored?.canvas.removeEventListener('webglcontextrestored', this.restored.listener);
    this.gpu = this.restored = null;
    this.mapKey = this.nearKey = this.past = null;
    cloudView.cloudPass.value = cloudView.cloudMapK.value = cloudView.cloudNearK.value = 0;
    cloudView.cloudNear.value = null;
    cloudView.cloudBuffer.value = cloudView.cloudMap.value = null;
  }
}
