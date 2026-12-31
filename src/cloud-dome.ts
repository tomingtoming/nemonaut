// The dome one sees near the clouded planet (cloud-air.ts) and what it needs to know each frame.
import * as T from 'three';
import type {Satellite} from './bodies.js';
import {CLOUD, CLOUD_NEAR, CLOUD_WRAP, cloudDomeGLSL, cloudSeaGLSL, cloudUnderGLSL} from './cloud-air.js';
import {spec} from './catalog.js';
import {craftGlow} from './fx-glow.js';
import {surfaceVelocity} from './surface-frame.js';
import {compileReady} from './compile-ready.js';
import {state} from './app-state.js';
import {vesselCenter} from './current-flight.js';
import type {SkyUniforms} from './flight-scenery.js';
import type {RenderTier} from './render-quality.js';
import {mainDepthEncoding} from './scene-depth.js';
import {surfaceOrientation} from './surface-frame.js';
import {standing} from './landing-dust.js';
import {soundingOf} from './sounding-text.js';
import {milkyWayGLSL, noiseGLSL, skyVertexGLSL} from './surface-shaders.js';

/** Power of the probe's lamp, against the light of day on that ground. */
const LAMP = 60;
/** Which way the lamps look in the part's axes (the other one with x the other way), how far out they sit (m), and the cosine of half their angle. */
const LAMP_WAY = [0.356, -0.407, 0.841] as const,
  LAMP_OUT = 0.486,
  LAMP_HALF = 0.927;
const wrap = (v: number, by: number): number => ((v % by) + by) % by;
/** What the dome and the drawn ground know of the moment (cloudUnderGLSL). */
export const cloudMoment = {
  cloudEye: {value: new T.Vector3()},
  cloudNear: {value: new T.Vector3()},
  cloudHigh: {value: 0},
  cloudFixed: {value: new T.Matrix3()},
  cloudCraft: {value: new T.Vector4(0, 0, 1e9, 1)},
  cloudLamp: {value: [new T.Vector4(), new T.Vector4()]},
  cloudBeam: {value: [new T.Vector4(0, -1, 0, 0.94), new T.Vector4(0, -1, 0, 0.94)]},
  cloudGlow: {value: new T.Color(0, 0, 0)},
  cloudFlash: {value: new T.Vector4()},
  cloudRush: {value: new T.Vector4()},
  cloudAxis: {value: 0},
  cloudRest: {value: new T.Vector2()}
};
/** Seconds between two chances of lightning, and how many of them it takes. */
const FLASH_EVERY = 9,
  FLASH_SHARE = 0.3;
const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/**
 * Lightning about a place at a time: how far off (m) and which way round, and how bright, 0 nearly always. Two or three
 * flickers within half a second. The same at the same time, however often it is asked.
 */
export function farLightning(time: number): {far: number; round: number; bright: number} {
  const slot = Math.floor(time / FLASH_EVERY),
    since = time - slot * FLASH_EVERY - hash(slot + 0.5) * (FLASH_EVERY - 1),
    far = 25000 + 90000 * hash(slot + 0.25),
    round = 2 * Math.PI * hash(slot + 0.75);
  if (hash(slot) > FLASH_SHARE || since < 0 || since > 0.9) return {far, round, bright: 0};
  const beat = (at: number, power: number) => (since < at ? 0 : power * Math.exp(-(since - at) / 0.07));
  return {
    far,
    round,
    bright: beat(0, 0.6) + beat(0.13 + 0.1 * hash(slot + 0.1), 1) + beat(0.36 + 0.15 * hash(slot + 0.2), 0.45)
  };
}
export class CloudDome {
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  /** Its program is there: until then the other dome stays. */
  ready = false;
  private readonly uniforms;
  private readonly fragment: string;
  private mirror: {scene: T.Scene; mesh: T.Mesh} | null = null;
  private readonly noiseFrame: T.Quaternion;
  /** `noiseFrame`: from the ball's own axes to those the noise is looked up in, as the ball's material has it. */
  constructor(
    sky: SkyUniforms,
    tier: RenderTier,
    radius: number,
    geometry: T.BufferGeometry,
    noiseFrame: T.Quaternion
  ) {
    this.noiseFrame = noiseFrame;
    const {sunDir, moonRel, noiseA, noiseB, starVis} = sky;
    this.uniforms = {
      sunDir,
      moonRel,
      noiseA,
      noiseB,
      starVis,
      cloudPole: {value: new T.Vector3(1, 0, 0).applyQuaternion(noiseFrame)},
      cloudTurn: {value: new T.Matrix3()},
      ...cloudMoment
    };
    this.fragment =
      'varying vec3 direction;uniform vec3 sunDir;\n' +
      noiseGLSL +
      milkyWayGLSL +
      cloudSeaGLSL(radius, tier) +
      cloudUnderGLSL +
      cloudDomeGLSL;
    this.mesh = new T.Mesh(geometry, this.material(false));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  private material(environment: boolean): T.ShaderMaterial {
    return new T.ShaderMaterial({
      side: T.BackSide,
      depthTest: !environment,
      depthWrite: false,
      defines: environment
        ? {}
        : {SKY_LAST: mainDepthEncoding() === 'reversed' ? '0.' : 'gl_Position.w*.9999999'},
      uniforms: this.uniforms,
      vertexShader: skyVertexGLSL,
      fragmentShader: (environment ? '#define ENV_PASS\n' : '') + this.fragment
    });
  }
  prepare(renderer: T.WebGLRenderer | null, camera: T.Camera, scene?: T.Scene): void {
    if (!renderer) {
      this.ready = true;
      return;
    }
    this.mesh.visible = true;
    const done = compileReady(renderer, this.mesh, camera, scene);
    this.mesh.visible = false;
    void done.then(() => (this.ready = true));
  }
  /** `high`: the eye's height over the ball, worked out in doubles. */
  look(eye: T.Vector3, middle: T.Vector3, body: Satellite, time: number, high: number): void {
    const u = this.uniforms,
      back = surfaceOrientation(time, body).invert(),
      turn = new T.Matrix4();
    u.cloudHigh.value = high;
    const at = eye.clone().sub(middle).applyQuaternion(back);
    u.cloudEye.value.set(wrap(at.x, CLOUD_WRAP), wrap(at.y, CLOUD_WRAP), wrap(at.z, CLOUD_WRAP));
    u.cloudNear.value.set(wrap(at.x, CLOUD_NEAR), wrap(at.y, CLOUD_NEAR), wrap(at.z, CLOUD_NEAR));
    u.cloudAxis.value = [at.x, at.y, at.z]
      .map(Math.abs)
      .reduce((best, v, i, all) => (v > (all[best] ?? 0) ? i : best), 0);
    u.cloudFixed.value.setFromMatrix4(turn.makeRotationFromQuaternion(back));
    u.cloudTurn.value.setFromMatrix4(turn.makeRotationFromQuaternion(this.noiseFrame.clone().multiply(back)));
    u.cloudGlow.value.copy(craftGlow);
    // Lightning, some tens of kilometres round about.
    const up = eye.clone().sub(middle).normalize(),
      {far, round, bright} = farLightning(time),
      aside = new T.Vector3(0.3, 1, 0.2).cross(up).normalize().applyAxisAngle(up, round);
    aside
      .multiplyScalar(far / body.radius)
      .add(up)
      .normalize();
    u.cloudFlash.value.set(aside.x, aside.y, aside.z, 0.34 * bright);
    const f = state.flight;
    if (!f) return;
    at.copy(vesselCenter(f)).sub(eye);
    u.cloudCraft.value.set(at.x, at.y, at.z, Math.max(0.6, 0.55 * f.world.collisionRadius()));
    u.cloudRest.value.set(standing.foot > 0 ? standing.settled : 0, standing.foot);
    const rush = f.vel.clone().sub(surfaceVelocity(f.pos, time, body)),
      fast = rush.length();
    rush.multiplyScalar(1 / Math.max(1, fast)).applyQuaternion(back);
    u.cloudRush.value.set(rush.x, rush.y, rush.z, Math.min(1.6, fast / 120));
    // The two lamps of a probe made for this place: they burn from the foot of the cloud down, as long as it measures, and
    // light the ground: one that lies in the body of an aircraft, its lamps to the sky, keeps them dark.
    const lit = high < CLOUD.foot + 1500 && soundingOf(f) ? f.parts.find(p => spec(p).vault) : undefined;
    for (const [i, side] of [-1, 1].entries()) {
      const lamp = u.cloudLamp.value[i],
        beam = u.cloudBeam.value[i];
      if (!lamp || !beam) continue;
      lamp.w = 0;
      if (!lit) continue;
      const way = new T.Vector3(side * LAMP_WAY[0], LAMP_WAY[1], LAMP_WAY[2])
        .applyEuler(new T.Euler(...lit.r))
        .applyQuaternion(f.q);
      at.set(...lit.p)
        .applyQuaternion(f.q)
        .add(f.pos)
        .sub(eye)
        .addScaledVector(way, LAMP_OUT);
      lamp.set(at.x, at.y, at.z, LAMP * T.MathUtils.smoothstep(-way.dot(up), 0.1, 0.5));
      beam.set(way.x, way.y, way.z, LAMP_HALF);
    }
  }
  /** In the scene the plain environment map is made of (`low`): this sky, or away with it. */
  mirrored(scene: T.Scene, shown: boolean): void {
    if (this.mirror?.scene !== scene) {
      const mesh = new T.Mesh(new T.SphereGeometry(9, 32, 16), this.material(true));
      this.mirror = {scene, mesh};
      scene.add(mesh);
    }
    this.mirror.mesh.visible = shown;
  }
}
