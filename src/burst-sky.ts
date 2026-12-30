// The light of grains that go off (grain-burst.ts): a star where it happens, for a moment the lit side of the worlds about it,
// and a soft white veil over the picture when it is near. Runs on the player's clock, so that fast time does not swallow it.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import type {CelestialBody} from './bodies.js';
import {FlashVeil, veilOf} from './grain-burst.js';

/** The shine of a flash at an age (s of the player's clock): there in a blink, gone in two, an ember for one more. */
export const shine = (age: number): number =>
  age < 0
    ? 0
    : Math.min(1, age / 0.08) * (0.94 * Math.exp(-age / 0.45) + 0.06 * Math.max(0, 1 - age / FlashVeil.OVER));
/** Whoever has asked his system for little motion gets little of it. */
export const calm = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches;

const starVertex = /* glsl */ `
uniform vec2 uSize;
varying vec2 vAt;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vAt = uv * 2. - 1.;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(0., 0., 0., 1.);
  gl_Position.xy += vAt * uSize * gl_Position.w;
  #include <logdepthbuf_vertex>
}`;
const starFragment = /* glsl */ `
uniform float uLight;
varying vec2 vAt;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vAt);
  if (r > 1.) discard;
  float light = 14. * smoothstep(.16, .02, r) + .9 * pow(1. - r, 4.);
  gl_FragColor = vec4(vec3(.96, .98, 1.) * light * uLight, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const worldVertex = /* glsl */ `
varying vec3 vNormalAt;
varying vec3 vPlace;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vNormalAt = normalize(mat3(modelMatrix) * position);
  vPlace = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  #include <logdepthbuf_vertex>
}`;
// `uFrom`: the flash from the middle of the world, in its radii.
const worldFragment = /* glsl */ `
uniform vec3 uFrom;
uniform float uLight;
varying vec3 vNormalAt;
varying vec3 vPlace;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vNormalAt), to = uFrom - n;
  float d2 = max(dot(to, to), 1e-6), facing = max(0., dot(n, to) / sqrt(d2));
  float light = uLight * facing / d2;
  light = light / (1. + light * .4);
  gl_FragColor = vec4(vec3(.34, .35, .37) * light, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export interface LitWorld {
  position: T.Vector3;
  radius: number;
}
/** A flash that is being shown. */
export interface Shown {
  at: T.Vector3;
  /** J. */
  energy: number;
  /** Of the player's clock (s). */
  since: number;
  /** There a fire follows it. */
  air: boolean;
  /** The worlds it may light, or be hidden by. */
  bodies: readonly CelestialBody[];
}
const WORLDS = 2,
  FARTHEST = 4e9;
export class BurstSky {
  readonly group = new T.Group();
  readonly veil = new FlashVeil();
  private readonly star: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  private readonly worlds: T.Mesh<T.SphereGeometry, T.ShaderMaterial>[] = [];
  private readonly cover: HTMLElement | null;
  private running = false;
  constructor(viewport: HTMLElement | null) {
    const glow = {transparent: true, depthWrite: false, ...ADDED_LIGHT};
    this.star = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        ...glow,
        uniforms: {uSize: {value: new T.Vector2()}, uLight: {value: 0}},
        vertexShader: starVertex,
        fragmentShader: starFragment
      })
    );
    this.star.renderOrder = 7;
    this.group.add(this.star);
    const ball = new T.SphereGeometry(1, 72, 48);
    for (let i = 0; i < WORLDS; i++) {
      const world = new T.Mesh(
        ball,
        new T.ShaderMaterial({
          ...glow,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
          uniforms: {uFrom: {value: new T.Vector3()}, uLight: {value: 0}},
          vertexShader: worldVertex,
          fragmentShader: worldFragment
        })
      );
      world.renderOrder = 6;
      this.worlds.push(world);
      this.group.add(world);
    }
    this.group.traverse(o => {
      o.frustumCulled = false;
      if (o !== this.group) o.visible = false;
    });
    this.cover = viewport?.ownerDocument.createElement('div') ?? null;
    if (viewport && this.cover) {
      this.cover.id = 'lightVeil';
      this.cover.setAttribute('aria-hidden', 'true');
      viewport.querySelector('canvas')?.after(this.cover);
    }
  }
  /** A flash has just reached the eye: `suns` bright, `ahead` 1 in the view, 0 beside or behind it; `now` as performance.now(), in s. */
  dazzle(suns: number, ahead: number, now: number): void {
    const still = calm();
    // (Behind one's back the cabin lights up, no more.)
    this.veil.flash(veilOf(suns * (0.02 + 0.98 * ahead), still), now, still);
    if (this.cover && !this.running && this.veil.level(now + 0.1) > 0) {
      this.running = true;
      this.fade();
    }
  }
  /** By itself, whatever becomes of the flight: the veil must never stay. */
  private readonly fade = (): void => {
    const veil = this.veil.level(performance.now() / 1000),
      left = this.veil.level(performance.now() / 1000 + 0.1);
    if (this.cover) {
      this.cover.style.opacity = veil.toFixed(3);
      this.cover.style.visibility = veil > 0 ? 'visible' : 'hidden';
    }
    this.running = veil > 0 || left > 0;
    if (this.running) requestAnimationFrame(this.fade);
  };
  /** One picture. `brightest`: the flash shown now, or null; `now` of the player's clock (s). */
  update(
    brightest: Shown | null,
    suns: number,
    worlds: readonly LitWorld[],
    camera: T.PerspectiveCamera,
    now: number,
    gain: number
  ): void {
    const light = brightest ? shine(now - brightest.since) * (calm() ? 0.25 : 1) : 0;
    this.star.visible = !!brightest && light > 0.002 && suns > 0;
    if (brightest && this.star.visible) {
      const away = brightest.at.clone().sub(camera.position),
        far = away.length(),
        // So many pixels of a thousand: a point from another world, a sun and more from close by.
        wide = 0.012 + 0.03 * Math.max(0, Math.log10(suns) + 9);
      this.star.position
        .copy(camera.position)
        .addScaledVector(away, Math.min(1, FARTHEST / Math.max(1, far)));
      const size = wide * (0.5 + 0.5 * light ** 0.3);
      this.star.material.uniforms.uSize.value.set(size / camera.aspect, size);
      this.star.material.uniforms.uLight.value = gain * light ** 0.6 * Math.min(1, 0.25 + suns * 1e5);
    }
    for (const [i, mesh] of this.worlds.entries()) {
      const world = worlds[i];
      mesh.visible = !!world && !!brightest && light > 0.01;
      if (!world || !brightest || !mesh.visible) continue;
      const {uFrom, uLight} = mesh.material.uniforms;
      mesh.position.copy(world.position);
      mesh.scale.setScalar(world.radius);
      uFrom.value.copy(brightest.at).sub(world.position).divideScalar(world.radius);
      // Suns at one radius off, times what a sunlit ground gives back.
      uLight.value =
        gain * light * Math.min(1e6, (2.4 * brightest.energy) / (4 * Math.PI * world.radius ** 2 * 680));
      if (uLight.value / Math.max(1e-6, uFrom.value.length() - 1) ** 2 < 0.01) mesh.visible = false;
    }
  }
  clear(): void {
    this.veil.clear();
    for (const o of this.group.children) o.visible = false;
    if (this.cover) this.cover.style.visibility = 'hidden';
  }
}
