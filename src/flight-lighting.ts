// Exposure and light balance of a flight, by situation. flight-scenery.ts works out the physical light
// (the sun's colour through the air, the sky's ambient colour, the environment map rendered from the sky)
// every frame; this module then does what a camera operator and a gaffer do with it:
//  - EXPOSURE. One number per situation, set through pipeline.setExposure (so every tier agrees): stopped
//    down toward a low sun so the sky keeps its colour instead of clipping to cream, opened up through
//    twilight into the night so that lamp-lit and moonlit ground reads, stopped down on the airless Moon
//    for hard, high-contrast light, a little down in orbit where sunlit cloud tops would clip.
//  - BALANCE. The sky dome is brighter against the ground than a camera would see it at dusk (the sun is
//    dimmed by its long path through the air, the dome is not). Instead of darkening the dome, the sun, the
//    sky fill and the environment map are raised by the same stops the exposure went down, plus a little:
//    the ground at dusk gets a warm low sun and a blue fill from above, not black.
// Content shaders that light themselves (vegetation cards, particles, water) read `flightLight` instead of
// guessing: it holds this frame's sun and sky light exactly as the standard materials receive them.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {PLANET, center} from './planet.js';
import {nearestMoon} from './celestial.js';
import {SUNLIGHT} from './sunlight.js';
import {overWater} from './surface-frame.js';
import {groundHeight} from './terrain.js';
import {contentTier} from './render-quality.js';
import {hallLight} from './hall-light.js';
import {glare} from './reentry-fx.js';
import type {RenderPipeline} from './render-pipeline.js';

export type FlightLook = {
  /** Tone-mapping exposure. */
  exposure: number;
  /** Multipliers on what flight-scenery set: the sun's intensity, the hemisphere fill, the environment map. */
  sun: number;
  fill: number;
  environment: number;
};
// Keys over the sine of the sun's elevation, in thick air: night, deep twilight, sunset, low sun, afternoon, day.
const KEYS: readonly (readonly [number, number, number, number, number])[] = [
  //  mu   exposure  sun  fill  environment
  // Night: the sky's fill stays up (it is all the open country has), the environment map comes down, so
  // lamp light on the pad stands in pools against dark concrete instead of being levelled by ambient.
  [-0.3, 1.0, 1, 2.3, 1.0],
  [-0.12, 1.15, 1, 2.1, 1.1],
  [-0.03, 1.0, 1.5, 2.1, 1.5],
  [0.06, 0.74, 1.8, 1.9, 1.45],
  [0.2, 0.9, 1.25, 1.3, 1.15],
  [0.45, 1, 1, 1, 1]
];
const SPACE: FlightLook = {exposure: 0.92, sun: 1, fill: 1, environment: 1},
  LUNAR: FlightLook = {exposure: 0.74, sun: 1.12, fill: 0.55, environment: 1};
const mix = (a: FlightLook, b: FlightLook, t: number): FlightLook => ({
  exposure: a.exposure * (b.exposure / a.exposure) ** t,
  sun: a.sun + (b.sun - a.sun) * t,
  fill: a.fill + (b.fill - a.fill) * t,
  environment: a.environment + (b.environment - a.environment) * t
});
/**
 * The look for a place: `mu` is the sine of the sun's elevation there, `air` the air density relative to
 * the ground (0 in space), `moon` how close the Moon's surface is (1 on it, 0 a radius above and beyond).
 */
export function flightLook(mu: number, air: number, moon: number): FlightLook {
  let i = 0;
  while (i < KEYS.length - 2 && mu > KEYS[i + 1][0]) i++;
  const a = KEYS[i],
    b = KEYS[i + 1],
    t = Math.min(1, Math.max(0, (mu - a[0]) / (b[0] - a[0]))),
    s = t * t * (3 - 2 * t),
    ground = mix(
      {exposure: a[1], sun: a[2], fill: a[3], environment: a[4]},
      {exposure: b[1], sun: b[2], fill: b[3], environment: b[4]},
      s
    );
  return mix(mix(SPACE, ground, Math.min(1, Math.max(0, air))), LUNAR, Math.min(1, Math.max(0, moon)));
}
/**
 * This frame's light as the standard materials get it, for shaders that light themselves. Linear,
 * scene-referred (multiply an albedo by `sun` for a surface facing the sun, add `sky` for one facing up and
 * `ground` for one facing down); `exposure` is what the tone mapper applies afterwards. Updated by
 * lightFlight() before the frame is drawn; in the workshop it holds the last flight's values.
 */
export const flightLight = {
  /** Sun colour times intensity (0 in eclipse and under deep water). */
  sun: new T.Color(1, 1, 1),
  /** Hemisphere fill from above and from below, times intensity. */
  sky: new T.Color(0, 0, 0),
  ground: new T.Color(0, 0, 0),
  /** Sine of the sun's elevation at the camera, air density there (1 at the ground), Moon proximity. */
  sunElevation: 1,
  air: 1,
  moon: 0,
  exposure: 1,
  environment: 1
};
// Ambient occlusion by place (`high` only). Outdoors it reaches a metre and widens with distance, so a
// building far away still stands on its ground. In the hall it is a contact effect only: a hand's breadth,
// not widening, or every column and girder draws a soft dark halo on the wall behind it.
const FLIGHT_OCCLUSION = {aoRadius: 0.9, aoRadiusRef: 14, aoIntensity: 4.2},
  HALL_OCCLUSION = {aoRadius: 0.13, aoRadiusRef: 40, aoIntensity: 2.2};
const luminance = (c: T.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** Sunlight bounced into the shadows by day: tint of the sky side and of the ground side toward the sun's colour, and the gain. */
const SHADOW_BOUNCE = {tint: 0.4, ground: 0.5, gain: 0.7, mirrored: 0.1};
const tint = new T.Color();
const radial = new T.Vector3(),
  upright = new T.Vector3(),
  NOWHERE = new T.Vector3(),
  beneath = new T.Vector3(),
  /** The entry's light on the hull at its height. */
  GLARE = 4;
/** Applies the look to a flight frame. Call after FlightScenery.update(), before the frame is drawn. */
export function lightFlight(
  pipeline: RenderPipeline,
  scene: T.Scene,
  sun: T.DirectionalLight,
  ambient: T.HemisphereLight,
  camera: T.Camera,
  time: number,
  focus?: T.Vector3
): void {
  radial.copy(camera.position).sub(center);
  const distance = radial.length(),
    // Same measures as the sky's: the air thins with a 16 km scale height.
    air = Math.exp(-Math.max(0, distance - PLANET.radius) / 16000),
    mu = radial.dot(SUNLIGHT) / Math.max(distance, 1),
    near = nearestMoon(camera.position, time),
    moon = 1 - near.height / near.moon.radius,
    look = flightLook(mu, air, moon);
  sun.intensity *= look.sun;
  ambient.intensity *= look.fill;
  // What fills a shadow by day is not the blue of the zenith alone: sunlight comes back off the ground,
  // the haze and the clouds. flight-scenery gives the hemisphere the sky's own colour; here it is pulled
  // toward the sun's colour of this hour and raised, in proportion to how much sun there is, so a shadow
  // on the pad is a cool grey at noon, warmer at a low sun, and the sky's deep blue only in twilight.
  const bounce =
      Math.min(1, Math.max(0, (mu - 0.02) / 0.3)) * Math.min(1, air) * (1 - Math.min(1, Math.max(0, moon))),
    peak = Math.max(sun.color.r, sun.color.g, sun.color.b, 1e-3);
  tint.copy(sun.color).multiplyScalar(1 / peak);
  ambient.color.lerp(tint, SHADOW_BOUNCE.tint * bounce);
  ambient.groundColor.lerp(tint.multiplyScalar(0.55), SHADOW_BOUNCE.ground * bounce);
  // (Where the environment map holds the sunlit ground itself, that light is in it already.)
  ambient.intensity *= 1 + (contentTier() === 'low' ? SHADOW_BOUNCE.gain : SHADOW_BOUNCE.mirrored) * bounce;
  scene.environmentIntensity = look.environment;
  pipeline.setExposure(look.exposure);
  Object.assign(pipeline, FLIGHT_OCCLUSION);
  pipeline.bloomLimit = 64;
  // Contact shadow: as dark as the sun's share of the light on level ground, none without a sun.
  const direct = luminance(sun.color) * sun.intensity * Math.max(0, mu),
    diffuse = luminance(ambient.color) * ambient.intensity * (1 + 2 * look.environment);
  pipeline.contactShadow = direct > 0 ? 0.75 * (direct / (direct + diffuse)) : 0;
  pipeline.contactReach = 0.5;
  pipeline.contactLight.copy(SUNLIGHT);
  flightLight.sun.copy(sun.color).multiplyScalar(sun.intensity);
  flightLight.sky.copy(ambient.color).multiplyScalar(ambient.intensity);
  flightLight.ground.copy(ambient.groundColor).multiplyScalar(ambient.intensity);
  flightLight.sunElevation = mu;
  flightLight.air = air;
  flightLight.moon = Math.min(1, Math.max(0, moon));
  flightLight.exposure = look.exposure;
  flightLight.environment = look.environment;
  plumePool(scene, time);
  const home = distance - PLANET.radius < near.height;
  upright
    .copy(home ? radial : camera.position)
    .sub(home ? NOWHERE : near.center)
    .normalize();
  if (focus)
    nightFill(
      camera,
      focus,
      ambient,
      upright,
      home ? distance - PLANET.radius : near.height - groundHeight(camera.position, time, near.moon),
      home
    );
  else ambient.position.copy(upright);
  // Air that glows before the shield lights the hull behind it, from that side.
  if (glare.amount > 0)
    withFill(ambient, beneath.copy(ambient.position), glare.from, glare.color, GLARE * glare.amount);
}
// On the night side a craft would be a black shape against the stars: attitude and stage could be read off
// the instruments only. While no sunlight reaches it a faint cool light falls on it from beside the camera. The same
// where the camera looks into the sun above the air: the side it sees has no light at all.
//  - It is no light of its own (each costs every lit pixel) and has no part in the engines' lamp: it goes into the
//    hemisphere light, which can hold two directions at once (withFill). So an engine that is lit or goes out changes
//    nothing in it. Planet, clouds and stars draw with shaders of their own and stay as they are.
//  - It never comes or goes at once, whatever the reason: it glides (GLIDE).
const NIGHT_FILL = 1.15,
  BACKLIT_FILL = 0.6,
  NIGHT_FILL_COLOR = new T.Color(0.72, 0.84, 1),
  /** Heights (m) over the ground of home between which it comes: below, the ground's own lamps are the light. */
  HOME_LAMPS = [2000, 5000] as const,
  /** Heights (m) over any body between which the light against the sun comes: below, the sunlit ground gives its own. */
  GROUND_LIGHT = [2000, 12000] as const,
  /** Seconds in which two thirds of a change have come about: nearly all of it within one. */
  GLIDE = 0.35;
/** How much fill there should be: `sun` and `sky` are what falls on the craft, `against` how far one looks into the sun. */
export function fillWanted(
  sun: number,
  sky: number,
  against: number,
  thinAir: boolean,
  height: number,
  home: boolean
): number {
  const night = 1 - Math.min(1, (sun + Math.max(0, sky - 0.12)) / 0.05),
    backlit = thinAir
      ? T.MathUtils.smoothstep(against, 0.15, 0.65) *
        BACKLIT_FILL *
        T.MathUtils.smoothstep(height, ...GROUND_LIGHT)
      : 0;
  return Math.max(night, backlit) * (home ? T.MathUtils.smoothstep(height, ...HOME_LAMPS) : 1);
}
/** One step of `dt` seconds from `now` toward `wanted`. */
export const glide = (now: number, wanted: number, dt: number): number =>
  wanted + (now - wanted) * Math.exp(-Math.max(0, dt) / GLIDE);
const skyPart = new T.Color(),
  groundPart = new T.Color(),
  lean = new T.Vector3();
/**
 * Adds a light from a direction (`from`, unit) to a hemisphere light that stands along `up` (unit): what a hemisphere
 * light gives is a mean plus a part that goes with the cosine to its direction, and two of those are one again.
 */
export function withFill(
  light: T.HemisphereLight,
  up: T.Vector3,
  from: T.Vector3,
  fill: T.Color,
  amount: number
): void {
  light.position.copy(up);
  if (!(amount > 1e-4)) return;
  skyPart.copy(light.color).multiplyScalar(light.intensity);
  groundPart.copy(light.groundColor).multiplyScalar(light.intensity);
  const mean = [0, 1, 2].map(i => {
      const own = (skyPart.toArray()[i] + groundPart.toArray()[i]) / 2;
      return own + (fill.toArray()[i] * amount) / 2;
    }),
    own = (luminance(skyPart) - luminance(groundPart)) / 2,
    added = (luminance(fill) * amount) / 2;
  lean.copy(up).multiplyScalar(own).addScaledVector(from, added);
  const swing = lean.length(),
    level = Math.max(1e-6, 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]),
    share = Math.min(1, swing / level);
  if (swing > 1e-9) light.position.copy(lean).divideScalar(swing);
  light.intensity = 1;
  light.color.setRGB(mean[0] * (1 + share), mean[1] * (1 + share), mean[2] * (1 + share));
  light.groundColor.setRGB(mean[0] * (1 - share), mean[1] * (1 - share), mean[2] * (1 - share));
}
const toCamera = new T.Vector3(),
  aside = new T.Vector3(),
  /** The fill as it is now; none before the first picture of a flight. */
  filled: {amount: number; at: number | null} = {amount: 0, at: null};
function nightFill(
  camera: T.Camera,
  focus: T.Vector3,
  ambient: T.HemisphereLight,
  up: T.Vector3,
  height: number,
  home: boolean
): void {
  toCamera.copy(camera.position).sub(focus);
  const against = -toCamera.dot(SUNLIGHT) / Math.max(1e-3, toCamera.length()),
    wanted = fillWanted(
      luminance(flightLight.sun),
      luminance(flightLight.sky),
      against,
      flightLight.air < 0.01,
      height,
      home
    ),
    now = performance.now() / 1000;
  filled.amount =
    filled.at === null || now - filled.at > 2 ? wanted : glide(filled.amount, wanted, now - filled.at);
  filled.at = now;
  // From above and to the right of the camera, so that the hull keeps its shape.
  aside.set(0.5, 0.7, 1).applyQuaternion(camera.quaternion).normalize();
  withFill(ambient, up, aside, NIGHT_FILL_COLOR, NIGHT_FILL * filled.amount);
}
// The plume's light on open ground. The engines' lamp (flight-fx.ts: the one PointLight that is a direct
// child of the scene) lights the pad, the craft and every standard material, but the terrain, the grass
// and the runway draw with their own shaders and take no point lights: without this a night launch burns
// over black ground. One additive sheet on the ground under the lamp shows what that light would give
// grass-coloured ground (Lambert, inverse square), following the planet's curve; under the pad's apron
// it is hidden by the apron itself, which the real light already reaches.
const POOL_ALBEDO = [0.1, 0.115, 0.07] as const,
  POOL_HEIGHT = 0.016;
let pool: T.Mesh<T.PlaneGeometry, T.ShaderMaterial> | null = null,
  lamp: T.PointLight | null = null;
const poolUniforms = {
  lampColor: {value: new T.Color(0, 0, 0)},
  // Half the sheet's side and the lamp's height above the ground, metres.
  lampReach: {value: new T.Vector2(1, 1)}
};
const upward = new T.Vector3(),
  WORLD_UP = new T.Vector3(0, 1, 0);
/** The mesh that carries the light of the exhaust on the ground, made when it is first asked for: its program is made ahead. */
export function flamePool(): T.Mesh {
  if (!pool) {
    pool = new T.Mesh(
      new T.PlaneGeometry(2, 2, 24, 24).rotateX(-Math.PI / 2),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        ...ADDED_LIGHT,
        uniforms: poolUniforms,
        vertexShader: `uniform vec2 lampReach; varying vec2 vPool;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() {
            vPool = position.xz * lampReach.x;
            vec3 p = vec3(vPool.x, ${POOL_HEIGHT} - dot(vPool, vPool) / ${(2 * PLANET.radius).toFixed(1)}, vPool.y);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `uniform vec3 lampColor; uniform vec2 lampReach; varying vec2 vPool;
          #include <logdepthbuf_pars_fragment>
          void main() {
            #include <logdepthbuf_fragment>
            float d2 = dot(vPool, vPool) + lampReach.y * lampReach.y,
              edge = 1. - smoothstep(.55, 1., length(vPool) / lampReach.x);
            gl_FragColor = vec4(lampColor * lampReach.y / (d2 * sqrt(d2)) * edge, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      })
    );
    pool.name = 'Plume light on the ground';
    pool.frustumCulled = false;
    pool.renderOrder = 6;
  }
  return pool;
}
function plumePool(scene: T.Scene, time: number): void {
  if (!lamp || lamp.parent !== scene)
    lamp = scene.children.find((o): o is T.PointLight => o instanceof T.PointLight) ?? null;
  const height = lamp ? upward.copy(lamp.position).sub(center).length() - PLANET.radius : 0,
    lit = !!lamp && lamp.visible && lamp.intensity > 0 && height < 400 && !overWater(lamp.position, time);
  if (!lamp || !lit) {
    if (pool) pool.visible = false;
    return;
  }
  const light = flamePool();
  if (!light.parent) scene.add(light);
  const lift = Math.max(1.5, height),
    reach = Math.min(600, 40 + 6 * lift);
  upward.normalize();
  light.visible = true;
  light.position.copy(center).addScaledVector(upward, PLANET.radius);
  light.quaternion.setFromUnitVectors(WORLD_UP, upward);
  poolUniforms.lampReach.value.set(reach, lift);
  poolUniforms.lampColor.value
    .setRGB(...POOL_ALBEDO)
    .multiply(lamp.color)
    .multiplyScalar(lamp.intensity / Math.PI);
}
/** The workshop's exposure and environment strength (its lights are set by workshop-bay.ts). */
export function lightWorkshop(pipeline: RenderPipeline, scene: T.Scene): void {
  Object.assign(pipeline, HALL_OCCLUSION);
  // The studio rim light is mirrored by flat polished edges (a nozzle's lip) at several hundred: let
  // such an edge glow like the hall's lamps do, not like a welding arc.
  pipeline.bloomLimit = 5;
  // Where a pipe meets its flange and a bracket the skin: a narrow dark line toward the key light, whose own
  // shadow map leaves a few millimetres open there (its direction comes from workshop-bay.ts).
  pipeline.contactShadow = 0.6;
  pipeline.contactReach = 0.07;
  if (pool) pool.visible = false;
  if (pipeline.exposure !== 1) pipeline.setExposure(1);
  // (Lane D: the light the finished craft is looked at in.)
  scene.environmentIntensity = hallLight().mirrored;
}
