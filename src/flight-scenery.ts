// What a flight is seen against: the sky dome (atmosphere, sun, clouds from below, Milky Way, the view
// under water), the stars, the materials of the planet and the Moon, and the light that reaches the craft
// (sun colour through the air, sky ambient, an environment map rendered from the same sky).
// Nothing here needs a renderer until syncEnvironment is given one: the tests build it in Node.
import * as T from 'three';
import {PLANET, center} from './planet.js';
import {MOON, bodyState} from './celestial.js';
import {SUN_DIRECTION, inEclipse} from './power.js';
import {overWater, seaCenter, seaRadius, surfaceOrientation} from './surface-frame.js';
import {
  atmosphereGLSL,
  skyAmbient,
  skyAmbientGLSL,
  skyAmbientTexture,
  skyGain,
  skyRadiance,
  sunTransmittance
} from './atmosphere.js';
import {currentEnvironment} from './hangar-environment.js';
import {noiseTextures} from './sky-noise.js';
import {coastGLSL} from './coast.js';
import {
  DETAIL_PERIOD,
  WAVE_PERIOD,
  bodyParsGLSL,
  cloudGLSL,
  craterGLSL,
  moonGLSL,
  noiseGLSL,
  planetGLSL,
  reliefParsGLSL,
  reliefVertexGLSL,
  skyFragmentGLSL,
  skyVertexGLSL,
  waterGLSL
} from './surface-shaders.js';
import type {RenderTier} from './render-quality.js';

/**
 * Shader cost per render tier: march samples, noise octaves, optional cloud passes, star count. The
 * environment map keeps the workshop map's size on every tier: another size would recompile every
 * craft material when a flight starts and again when it ends.
 */
const DETAIL: Record<
  RenderTier,
  {
    sky: number;
    surface: number;
    terrain: number;
    clouds: number;
    cloudLight: boolean;
    cloudShadows: boolean;
    stars: number;
    environment: number;
  }
> = {
  low: {
    sky: 6,
    surface: 3,
    terrain: 6,
    clouds: 3,
    cloudLight: false,
    cloudShadows: false,
    stars: 3500,
    environment: 256
  },
  medium: {
    sky: 8,
    surface: 4,
    terrain: 6,
    clouds: 3,
    cloudLight: false,
    cloudShadows: true,
    stars: 6000,
    environment: 256
  },
  high: {
    sky: 12,
    surface: 6,
    terrain: 8,
    clouds: 4,
    cloudLight: true,
    cloudShadows: true,
    stars: 9000,
    environment: 256
  }
};
const defines = (steps: number, tier: RenderTier, clouds: boolean): string =>
  `#define ATMO_STEPS ${steps}\n#define TERRAIN_OCTAVES ${DETAIL[tier].terrain}\n#define CLOUD_OCTAVES ${DETAIL[tier].clouds}\n` +
  (clouds ? '#define CLOUDS\n' : '') +
  (clouds && DETAIL[tier].cloudLight ? '#define CLOUD_LIGHT\n' : '') +
  (clouds && DETAIL[tier].cloudShadows ? '#define CLOUD_SHADOWS\n' : '');

export type BodyKind = 'planet' | 'moon';
export interface BodyMaterialOptions {
  tier?: RenderTier;
  /** The whole-body sphere, which steps aside under the exact surface patch (see setSurfacePatch). */
  globe?: boolean;
  /** No cloud layer: the orbit map shows the ground. */
  clouds?: boolean;
  /** A surface cap centred on the craft (flight-world.ts): its far rings rise into hills. */
  relief?: boolean;
}
interface BodyUniforms {
  kind: BodyKind;
  surfaceRotation: T.IUniform<T.Matrix3>;
  cloudFrame: T.IUniform<T.Matrix3>;
  planetRel: T.IUniform<T.Vector3>;
  moonRel: T.IUniform<T.Vector3>;
  camDetail: T.IUniform<T.Vector3>;
  patchDir: T.IUniform<T.Vector3>;
  patchCos: T.IUniform<number>;
  surfaceTime: T.IUniform<number>;
  cloudPhase: T.IUniform<number>;
  waterDepth: T.IUniform<number>;
  waterColor: T.IUniform<T.Color>;
  skyGain: T.IUniform<number>;
  day: T.IUniform<number>;
  hazeColor: T.IUniform<T.Color>;
  hazeDensity: T.IUniform<number>;
  moonDir: T.IUniform<T.Vector3>;
  moonLight: T.IUniform<number>;
}
const bodyUniforms = new WeakMap<T.Material, BodyUniforms>();

function bodyMaterial(
  kind: BodyKind,
  {tier = 'high', globe = false, clouds = true, relief = false}: BodyMaterialOptions
): T.MeshStandardMaterial {
  const material = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    side: kind === 'planet' ? T.DoubleSide : T.FrontSide,
    fog: false
  });
  const noise = noiseTextures(),
    uniforms: BodyUniforms = {
      kind,
      surfaceRotation: {value: new T.Matrix3()},
      cloudFrame: {value: new T.Matrix3()},
      planetRel: {value: center.clone()},
      moonRel: {value: bodyState(MOON, 0).position},
      camDetail: {value: new T.Vector3()},
      patchDir: {value: new T.Vector3(0, 1, 0)},
      patchCos: {value: 2},
      surfaceTime: {value: 0},
      cloudPhase: {value: 0},
      waterDepth: {value: 0},
      waterColor: {value: new T.Color(0, 0, 0)},
      skyGain: {value: skyGain(0)},
      day: {value: 1},
      hazeColor: {value: new T.Color(0, 0, 0)},
      hazeDensity: {value: 0},
      moonDir: {value: new T.Vector3(0, 1, 0)},
      moonLight: {value: 0}
    };
  bodyUniforms.set(material, uniforms);
  const planet = kind === 'planet',
    cloudy = planet && clouds;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      surfaceRotation: uniforms.surfaceRotation,
      cloudFrame: uniforms.cloudFrame,
      planetRel: uniforms.planetRel,
      moonRel: uniforms.moonRel,
      camDetail: uniforms.camDetail,
      patchDir: uniforms.patchDir,
      patchCos: uniforms.patchCos,
      surfaceTime: uniforms.surfaceTime,
      cloudPhase: uniforms.cloudPhase,
      waterDepth: uniforms.waterDepth,
      waterColor: uniforms.waterColor,
      skyGain: uniforms.skyGain,
      day: uniforms.day,
      hazeColor: uniforms.hazeColor,
      hazeDensity: uniforms.hazeDensity,
      moonDir: uniforms.moonDir,
      moonLight: uniforms.moonLight,
      sunDir: {value: SUN_DIRECTION},
      seaCenter: {value: seaCenter.clone().applyQuaternion(NOISE_FRAME)},
      north: {value: new T.Vector3(1, 0, 0).applyQuaternion(NOISE_FRAME)},
      noiseToFixed: {
        value: new T.Matrix3().setFromMatrix4(
          new T.Matrix4().makeRotationFromQuaternion(NOISE_FRAME.clone().invert())
        )
      },
      seaChord: {value: 2 * Math.sin(seaRadius / (2 * PLANET.radius))},
      noiseA: {value: noise.gradient},
      noiseB: {value: noise.cell},
      skyAmbientMap: {value: skyAmbientTexture()}
    });
    shader.fragmentShader =
      defines(DETAIL[tier].surface, tier, cloudy) +
      (globe ? '#define BODY_GLOBE\n' : '') +
      bodyParsGLSL +
      noiseGLSL +
      atmosphereGLSL +
      skyAmbientGLSL +
      (planet ? cloudGLSL + waterGLSL + coastGLSL : craterGLSL) +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        (planet ? planetGLSL : moonGLSL) + '#include <opaque_fragment>'
      );
    if (relief)
      shader.vertexShader =
        reliefParsGLSL(planet) +
        (planet ? coastGLSL : '') +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n' + reliefVertexGLSL(planet)
        );
  };
  material.customProgramCacheKey = () => ['body', kind, tier, globe, cloudy, relief].join('-');
  return material;
}
/** The planet's surface: land, sea and (unless switched off) the cloud layer seen from above. */
export const surfaceMaterial = (options: BodyMaterialOptions = {}): T.MeshStandardMaterial =>
  bodyMaterial('planet', options);
export const moonMaterial = (options: BodyMaterialOptions = {}): T.MeshStandardMaterial =>
  bodyMaterial('moon', options);

/** Tells a globe material where the exact surface patch is (cosine of its angular radius), or that there is none. */
export function setSurfacePatch(material: T.Material, up: T.Vector3 | null, cosine = 2): void {
  const uniforms = bodyUniforms.get(material);
  if (!uniforms) return;
  if (up) uniforms.patchDir.value.copy(up);
  uniforms.patchCos.value = up ? cosine : 2;
}
/**
 * A fixed oblique turn between the body-fixed frame and the frame the noise is looked up in: the launch
 * site sits on an axis of the body-fixed frame, where level ground would slice the noise lattice along its
 * own planes and show it.
 */
const NOISE_FRAME = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 2, 3).normalize(), 1.1);
/** What the eye looks through, besides the air model: water it is in, low haze, moonlight. */
export interface BodyMedium {
  depth: number;
  color: T.Color;
  day: number;
  hazeColor: T.Color;
  hazeDensity: number;
  moonDir: T.Vector3;
  moonLight: number;
}
const wrap = (v: number, period: number): number => ((v % period) + period) % period;
/**
 * Points a body material at an eye (world position) and a time: body centres relative to the eye, the
 * body-fixed frame, the wrapped detail origin and the clocks of waves and clouds.
 */
export function viewBody(
  material: T.Material,
  eye: T.Vector3,
  time: number,
  water: BodyMedium | null = null
): void {
  const uniforms = bodyUniforms.get(material);
  if (!uniforms) return;
  const moon = bodyState(MOON, time).position;
  uniforms.planetRel.value.copy(center).sub(eye);
  uniforms.skyGain.value = skyGain(eye.distanceTo(center) - PLANET.radius);
  uniforms.moonRel.value.copy(moon).sub(eye);
  uniforms.waterDepth.value = water?.depth ?? 0;
  if (water) {
    uniforms.waterColor.value.copy(water.color);
    uniforms.day.value = water.day;
    uniforms.hazeColor.value.copy(water.hazeColor);
    uniforms.moonDir.value.copy(water.moonDir);
  }
  uniforms.hazeDensity.value = water?.hazeDensity ?? 0;
  uniforms.moonLight.value = water?.moonLight ?? 0;
  // The Moon does not turn in this frame; the planet does.
  const body = uniforms.kind === 'moon' ? moon : center,
    inverse = NOISE_FRAME.clone().multiply(
      uniforms.kind === 'moon' ? new T.Quaternion() : surfaceOrientation(time).invert()
    ),
    fixed = eye.clone().sub(body).applyQuaternion(inverse);
  uniforms.surfaceRotation.value.setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(inverse));
  uniforms.camDetail.value.set(
    wrap(fixed.x, DETAIL_PERIOD),
    wrap(fixed.y, DETAIL_PERIOD),
    wrap(fixed.z, DETAIL_PERIOD)
  );
  if (uniforms.kind === 'moon') return;
  uniforms.surfaceTime.value = wrap(time, WAVE_PERIOD);
  const clouds = cloudClock(time);
  uniforms.cloudFrame.value.copy(clouds.frame);
  uniforms.cloudPhase.value = clouds.phase;
}
/** The cloud layer drifts east about the planet's axis and slowly changes shape. */
function cloudClock(time: number): {frame: T.Matrix3; phase: number} {
  const drift = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), wrap(time * 2.2e-5, 2 * Math.PI));
  return {
    frame: new T.Matrix3().setFromMatrix4(
      new T.Matrix4().makeRotationFromQuaternion(surfaceOrientation(time).multiply(drift).invert())
    ),
    // The noise tile is 8 cells and the finest octave moves 27 times faster: wrap where all of them tile.
    phase: wrap(time * 1e-4, 8)
  };
}

/** Sky dome shader uniforms shared with the environment map's copy of the sky. */
export interface SkyUniforms {
  waterDepth: T.IUniform<number>;
  sunDir: T.IUniform<T.Vector3>;
  up: T.IUniform<T.Vector3>;
  air: T.IUniform<number>;
  day: T.IUniform<number>;
  planetRel: T.IUniform<T.Vector3>;
  moonRel: T.IUniform<T.Vector3>;
  skyGain: T.IUniform<number>;
  hazeColor: T.IUniform<T.Color>;
  hazeDensity: T.IUniform<number>;
  waterColor: T.IUniform<T.Color>;
  starVis: T.IUniform<number>;
  skyTime: T.IUniform<number>;
  cloudFrame: T.IUniform<T.Matrix3>;
  cloudPhase: T.IUniform<number>;
  noiseA: T.IUniform<T.Data3DTexture>;
  noiseB: T.IUniform<T.Data3DTexture>;
  skyAmbientMap: T.IUniform<T.DataTexture>;
}
function skyMaterial(uniforms: SkyUniforms, tier: RenderTier, environment: boolean): T.ShaderMaterial {
  return new T.ShaderMaterial({
    side: T.BackSide,
    depthTest: false,
    depthWrite: false,
    uniforms: {...uniforms},
    vertexShader: skyVertexGLSL,
    fragmentShader:
      defines(environment ? 6 : DETAIL[tier].sky, tier, !environment) +
      (environment ? '#define ENV_PASS\n' : '') +
      noiseGLSL +
      atmosphereGLSL +
      skyAmbientGLSL +
      cloudGLSL +
      waterGLSL +
      skyFragmentGLSL
  });
}

const STAR_DISTANCE = 9000000;
/** Stars by magnitude: many faint, few bright, crowded toward the Milky Way's plane, tinted by temperature. */
function starField(count: number): T.BufferGeometry {
  let seed = 87231;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const galaxy = new T.Vector3(0.4122, 0.3533, -0.8398),
    tints = [
      [0.68, 0.78, 1],
      [0.86, 0.91, 1],
      [1, 1, 1],
      [1, 0.93, 0.76],
      [1, 0.78, 0.52],
      [1, 0.62, 0.42]
    ],
    positions: number[] = [],
    colors: number[] = [],
    sizes: number[] = [];
  while (sizes.length < count) {
    const y = random() * 2 - 1,
      a = random() * Math.PI * 2,
      r = Math.sqrt(1 - y * y),
      direction = new T.Vector3(Math.cos(a) * r, y, Math.sin(a) * r),
      latitude = direction.dot(galaxy),
      keep = random(),
      magnitude = random(),
      tint = tints[Math.floor(random() ** 1.4 * tints.length)];
    if (keep > 0.3 + 0.7 * Math.exp(-latitude * latitude * 14)) continue;
    // Brightness follows a power law; the brightest few exceed 1 and pick up bloom.
    const brightness = Math.min(2.4, 0.085 / (magnitude + 0.002) ** 0.7);
    positions.push(direction.x * STAR_DISTANCE, direction.y * STAR_DISTANCE, direction.z * STAR_DISTANCE);
    colors.push(brightness * tint[0], brightness * tint[1], brightness * tint[2]);
    sizes.push(Math.min(2.6, 0.9 + Math.sqrt(brightness)));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('magnitude', new T.Float32BufferAttribute(sizes, 1));
  return geometry;
}

/** The renderer and scene whose environment map follows the sky during a flight. */
export interface SkyView {
  renderer: T.WebGLRenderer;
  scene: T.Scene;
}
const WORKSHOP_SUN = new T.Color('#fff0d8');

export class FlightScenery {
  declare sky: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  declare stars: T.Points<T.BufferGeometry, T.PointsMaterial>;
  declare uniforms: SkyUniforms;
  declare waterFog: T.FogExp2;
  /** The low haze over the ground, for every material that takes three.js fog. */
  declare airFog: T.FogExp2;
  declare moonlight: T.DirectionalLight;
  declare tier: RenderTier;
  /** Body materials followed besides the ones handed to update (the Moon's). */
  declare tracked: T.Material[];
  declare environment: {
    scene: T.Scene | null;
    generator: T.PMREMGenerator | null;
    target: T.WebGLRenderTarget | null;
    /** What the scene had before the flight, restored by leave(). */
    saved: {map: T.Texture | null} | null;
    /** State the current map was rendered for: sun height, air, up and depth. */
    key: {mu: number; air: number; up: T.Vector3; depth: number; at: number} | null;
    /** The canvas listened to for a restored WebGL context, and the listener; removed by leave(). */
    restored: {canvas: HTMLCanvasElement; listener: () => void} | null;
  };
  constructor(group: T.Object3D, tier: RenderTier = 'high') {
    this.tier = tier;
    this.tracked = [];
    this.environment = {scene: null, generator: null, target: null, saved: null, key: null, restored: null};
    // The planet and the Moon shade themselves. What is left on layer 1 is the night's fill light for
    // everything: three.js selects lights by the camera's layers, so these reach the craft as well.
    const moonlight = new T.DirectionalLight(0x8ca5cc, 0.03);
    this.moonlight = moonlight;
    moonlight.layers.set(1);
    moonlight.position.copy(center).addScaledVector(SUN_DIRECTION, 1000000);
    moonlight.target.position.copy(center);
    group.add(moonlight, moonlight.target);
    const starlight = new T.AmbientLight(0x8ca5cc, 0.1);
    starlight.layers.set(1);
    group.add(starlight);
    this.waterFog = new T.FogExp2('#073a49', 0.012);
    this.airFog = new T.FogExp2('#9fbdc5', 0);
    const noise = noiseTextures(),
      uniforms: SkyUniforms = {
        waterDepth: {value: 0},
        sunDir: {value: SUN_DIRECTION.clone()},
        up: {value: new T.Vector3(0, 1, 0)},
        air: {value: 1},
        day: {value: 1},
        planetRel: {value: center.clone()},
        moonRel: {value: bodyState(MOON, 0).position},
        skyGain: {value: skyGain(0)},
        hazeColor: {value: new T.Color(0, 0, 0)},
        hazeDensity: {value: 0},
        waterColor: {value: new T.Color(0, 0, 0)},
        starVis: {value: 0},
        skyTime: {value: 0},
        cloudFrame: {value: new T.Matrix3()},
        cloudPhase: {value: 0},
        noiseA: {value: noise.gradient},
        noiseB: {value: noise.cell},
        skyAmbientMap: {value: skyAmbientTexture()}
      };
    this.uniforms = uniforms;
    this.sky = new T.Mesh(new T.SphereGeometry(10000000, 48, 24), skyMaterial(uniforms, tier, false));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    group.add(this.sky);
    const starsMaterial = new T.PointsMaterial({
      size: 1.5,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      blending: T.AdditiveBlending,
      depthTest: true,
      depthWrite: false
    });
    // Transparent stars render after opaque surfaces. Treat their depth as infinity
    // so terrain, vessels and even bodies beyond the star sphere occlude them. Each star dims with the
    // air its sight line crosses, so stars sink into the haze at the horizon and at the planet's limb.
    starsMaterial.onBeforeCompile = shader => {
      shader.uniforms.planetRel = uniforms.planetRel;
      shader.vertexShader =
        'attribute float magnitude;uniform vec3 planetRel;varying float starFade;\n' +
        shader.vertexShader.replace(
          'gl_PointSize = size;',
          `gl_PointSize = size * magnitude;
          vec3 starDir=normalize(position),eye=-planetRel;
          float along=dot(eye,starDir),height=length(eye);
          float lowest=(along<0.?length(eye-starDir*along):height)-${PLANET.radius.toFixed(1)};
          starFade=exp(-.3*exp(-max(lowest,0.)/7500.)*(along<0.?24.:1./(along/height+.08)));`
        );
      shader.fragmentShader =
        'varying float starFade;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            '#include <color_fragment>\n diffuseColor.a*=starFade*smoothstep(.5,.12,length(gl_PointCoord-.5));'
          )
          .replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>\n gl_FragDepth=1.0;');
    };
    starsMaterial.customProgramCacheKey = () => 'stars-infinite-depth-v2';
    this.stars = new T.Points(starField(DETAIL[tier].stars), starsMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -999;
    group.add(this.stars);
  }
  /** Body materials to follow each frame in addition to those passed to update. */
  track(...materials: T.Material[]): void {
    this.tracked.push(...materials);
  }
  update(
    camera: T.Camera,
    time: number,
    light: T.Light,
    ambient: T.Light,
    materials: Iterable<T.Material | null | undefined>,
    view: SkyView | null = null
  ): T.FogExp2 {
    const radial = camera.position.clone().sub(center),
      alt = radial.length() - PLANET.radius,
      up = radial.normalize();
    const depth = alt < 0 && overWater(camera.position, time) ? -alt : 0;
    const mu = up.dot(SUN_DIRECTION),
      day = T.MathUtils.smoothstep(mu, -0.16, 0.18),
      air = Math.exp(-Math.max(0, alt) / 16000);
    const u = this.uniforms;
    u.waterDepth.value = depth;
    u.up.value.copy(up);
    u.air.value = air;
    u.day.value = day;
    u.planetRel.value.copy(center).sub(camera.position);
    u.moonRel.value.copy(bodyState(MOON, time).position).sub(camera.position);
    u.skyGain.value = skyGain(alt);
    u.skyTime.value = wrap(time, WAVE_PERIOD);
    const clouds = cloudClock(time);
    u.cloudFrame.value.copy(clouds.frame);
    u.cloudPhase.value = clouds.phase;
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.stars.material.opacity = u.starVis.value = depth > 0 ? 0 : 1 - air * day;
    // Water takes red first, then green: the deep is blue-black.
    this.waterFog.color
      .setRGB(0.02 * Math.exp(-depth / 18), 0.13 * Math.exp(-depth / 90), 0.19 * Math.exp(-depth / 160))
      .multiplyScalar(0.25 + 0.75 * day);
    u.waterColor.value.copy(this.waterFog.color);
    // Low haze: the horizon sky's colour off to the side of the sun, a little whitened, thinning with height.
    const height = Math.max(alt, 2),
      horizon = skyRadiance(
        [0, PLANET.radius + height, 0],
        [0, 0.026, 0.99966],
        [Math.sqrt(Math.max(0, 1 - mu * mu)), mu, 0],
        8
      ),
      gain = skyGain(height),
      grey = (0.18 * (horizon[0] + horizon[1] + horizon[2])) / 3;
    this.airFog.color.setRGB(
      gain * (0.82 * horizon[0] + grey),
      gain * (0.82 * horizon[1] + grey),
      gain * (0.82 * horizon[2] + grey)
    );
    this.airFog.density = depth > 0 ? 0 : 2e-4 * Math.exp(-height / 3000);
    u.hazeColor.value.copy(this.airFog.color);
    u.hazeDensity.value = this.airFog.density;
    // Moonlight: from where the Moon is, by its phase; no shadows. A trace stays when it is down.
    const moonDir = bodyState(MOON, time).position.sub(center).normalize(),
      phase = 0.5 * (1 - moonDir.dot(SUN_DIRECTION)),
      moonUp = T.MathUtils.smoothstep(up.dot(moonDir), -0.05, 0.2);
    this.moonlight.position.copy(camera.position).addScaledVector(moonDir, 1000000);
    this.moonlight.target.position.copy(camera.position);
    this.moonlight.intensity = 0.012 + 0.2 * phase * moonUp * Math.exp(-depth / 40);
    const water: BodyMedium = {
      depth,
      color: this.waterFog.color,
      day,
      hazeColor: this.airFog.color,
      hazeDensity: this.airFog.density,
      moonDir,
      moonLight: 0.07 * phase
    };
    for (const m of materials) if (m) viewBody(m, camera.position, time, water);
    for (const m of this.tracked) viewBody(m, camera.position, time, water);
    const attenuation = Math.exp(-depth / 40);
    // The shadow-casting sun carries all of the sunlight as an HDR colour (intensity stays the workshop's
    // 2.4): warm and dim through a long path of air, white above it.
    const through = sunTransmittance(alt, mu);
    light.intensity = inEclipse(camera.position, time) ? 0 : 2.4 * attenuation;
    // An eclipsed sun lights nothing, so its shadow map is not redrawn (the pass is 1.1 ms on the pad,
    // Radeon 780M). It keeps casting, so no lit program changes at dusk.
    if (light.shadow) light.shadow.autoUpdate = light.intensity > 0;
    light.color.setRGB(2 * through[0] ** 0.6, 2 * through[1] ** 0.6, 2 * through[2] ** 0.6);
    // The hemisphere light is a small fill in the sky's own colour; most ambient comes from the
    // environment map below. Above the air the "ground" side is the sunlit planet.
    const irradiance = skyAmbient(mu),
      peak = Math.max(irradiance[0], irradiance[1], irradiance[2], 1e-6);
    ambient.intensity = (0.11 + 0.25 * air * day) * Math.max(0.08, attenuation);
    ambient.color.setRGB(
      0.55 + (0.45 * irradiance[0]) / peak,
      0.55 + (0.45 * irradiance[1]) / peak,
      0.55 + (0.45 * irradiance[2]) / peak
    );
    if (ambient instanceof T.HemisphereLight)
      ambient.groundColor.setRGB(0.42 * through[0] ** 0.6, 0.38 * through[1] ** 0.6, 0.3 * through[2] ** 0.6);
    // On and near the Moon the sunlit regolith is the only fill there is.
    const moonHeight = u.moonRel.value.length() - MOON.radius;
    if (moonHeight < MOON.radius) {
      ambient.intensity = 0.35 * (1 - moonHeight / MOON.radius);
      ambient.color.setRGB(0.05, 0.06, 0.08);
      if (ambient instanceof T.HemisphereLight) ambient.groundColor.setRGB(1, 0.97, 0.93);
    }
    if (view) this.syncEnvironment(view, {mu, air, up, depth});
    return depth > 0 ? this.waterFog : this.airFog;
  }
  /**
   * Replaces the scene's environment map by one rendered from the sky, so the craft reflects the sky and
   * the planet instead of the workshop. Re-rendered only when the sun's height, the air density, the
   * direction of the planet or the water state changed visibly, and at most every 1.5 s.
   */
  syncEnvironment(
    {renderer, scene}: SkyView,
    state: {mu: number; air: number; up: T.Vector3; depth: number}
  ): void {
    // Near the Moon the planet's direction hardly matters; the Moon's own does.
    if (this.uniforms.moonRel.value.length() < 2 * MOON.radius)
      state = {...state, up: this.uniforms.moonRel.value.clone().normalize().negate()};
    const e = this.environment,
      now = performance.now();
    e.saved ??= {map: scene.environment};
    // A lost context empties the map and the generator's targets: both are made again at the next frame.
    if (!e.restored) {
      const listener = () => {
        e.generator = e.target = e.key = null;
      };
      e.restored = {canvas: renderer.domElement, listener};
      renderer.domElement.addEventListener('webglcontextrestored', listener);
    }
    const key = e.key;
    if (
      key &&
      (now - key.at < 1500 ||
        (Math.abs(key.mu - state.mu) < 0.015 &&
          Math.abs(key.air - state.air) < 0.04 &&
          key.up.dot(state.up) > 0.9992 &&
          key.depth > 0 === state.depth > 0 &&
          Math.abs(key.depth - state.depth) < 5))
    )
      return;
    if (!e.scene) {
      e.scene = new T.Scene();
      // The copy shares the dome's uniform objects, so it always shows the current sky.
      e.scene.add(new T.Mesh(new T.SphereGeometry(10, 32, 16), skyMaterial(this.uniforms, this.tier, true)));
    }
    e.generator ??= new T.PMREMGenerator(renderer);
    const target = e.generator.fromScene(e.scene, 0.03, 0.1, 100, {size: DETAIL[this.tier].environment});
    scene.environment = target.texture;
    e.target?.dispose();
    e.target = target;
    e.key = {...state, up: state.up.clone(), at: now};
  }
  /** Ends a flight: the workshop's environment map and light colours come back. */
  leave(scene: T.Scene, light: T.Light, ambient: T.Light): void {
    const e = this.environment;
    if (e.saved) scene.environment = currentEnvironment(e.saved.map);
    e.target?.dispose();
    e.generator?.dispose();
    e.restored?.canvas.removeEventListener('webglcontextrestored', e.restored.listener);
    e.target = e.generator = e.key = e.saved = e.restored = null;
    light.color.copy(WORKSHOP_SUN);
    if (light.shadow) light.shadow.autoUpdate = true;
    ambient.color.set(0xc7e8ff);
    if (ambient instanceof T.HemisphereLight) ambient.groundColor.set(0x414346);
  }
}
