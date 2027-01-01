// What a flight is seen against: the sky dome (atmosphere, sun, clouds from below, Milky Way, the view
// under water), the stars, the materials of the planet and the Moon, and the light that reaches the craft
// (sun colour through the air, sky ambient, an environment map rendered from the same sky).
// Nothing here needs a renderer until syncEnvironment is given one: the tests build it in Node.
import {mainDepthEncoding} from './scene-depth.js';
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {PLANET, center} from './planet.js';
import {MOON, type Satellite} from './bodies.js';
import {bodyState, nearestMoon} from './celestial.js';
import {inEclipse} from './power.js';
import {SUNLIGHT} from './sunlight.js';
import {overWater, seaCenter, seaRadius, surfaceOrientation} from './surface-frame.js';
import {
  atmosphereGLSL,
  skyAmbient,
  skyAmbientGLSL,
  skyAmbientTexture,
  skyGain,
  SUN_LIGHT,
  skyRadiance,
  sunTransmittance
} from './atmosphere.js';
import {MIRRORED_LAYER, PlaceEnvironment, type PlaceView} from './place-environment.js';
import {iceGLSL, iceParsGLSL} from './ice-ground.js';
import {cloudBallGLSL} from './cloud-ground.js';
import {
  CLOUD,
  CLOUD_NIGHT,
  cloudDay,
  cloudDaylight,
  cloudSeaGLSL,
  cloudSun,
  cloudThick,
  cloudUnderGLSL
} from './cloud-air.js';
import {CloudDome, cloudMoment} from './cloud-dome.js';
import {dimGroundGLSL, dimParsGLSL, dimVertexGLSL, dimVertexParsGLSL} from './dim-ground.js';
import {HAZE, dustBefore, dustSun} from './red-air.js';
import {redGLSL, redParsGLSL, redVertexGLSL, redVertexParsGLSL} from './red-ground.js';
import {currentEnvironment} from './hangar-environment.js';
import {craterTable, noiseTextures} from './sky-noise.js';
import {coastGLSL} from './coast.js';
import {
  DETAIL_PERIOD,
  WAVE_PERIOD,
  bodyParsGLSL,
  cloudGLSL,
  craterGLSL,
  airlessGLSL,
  noiseGLSL,
  planetGLSL,
  moonGroundCutGLSL,
  moonGroundParsGLSL,
  moonReliefSlopeGLSL,
  planetReliefSlopeGLSL,
  reliefParsGLSL,
  reliefVertexGLSL,
  skyFragmentGLSL,
  skyVertexGLSL,
  waterGLSL,
  groundDetailGLSL,
  meadowGLSL
} from './surface-shaders.js';
import {terrainView} from './terrain-view.js';
import {flightLight, flightLook} from './flight-lighting.js';
import {groundTextures} from './ground-texture.js';
import {siteGroundGLSL} from './site-ground.js';
import {eyesScorch, groundScorch, scorchParsGLSL, viewScorch} from './scorch-ground.js';
import {canopyGLSL, canopyTexture} from './scenery-vegetation.js';
import type {RenderTier} from './render-quality.js';
import {CloudPass, cloudMapped, cloudPassSteps, cloudView} from './cloud-pass.js';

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
    /** Cloud octaves in the dome, where the layer is seen from close below (a lookup most of the sky skips). */
    skyClouds: number;
    cloudLight: boolean;
    /**
     * The sea: 0 three wave bands and plain foam; 1 a fourth band, the wandering waterline, wet sand, the
     * bed through the shallows and rollers; 2 foam lace from the cell volume; 3 a fifth band and caustics.
     */
    water: number;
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
    skyClouds: 3,
    cloudLight: false,
    water: 0,
    cloudShadows: false,
    stars: 3500,
    environment: 256
  },
  medium: {
    sky: 8,
    surface: 4,
    terrain: 6,
    clouds: 3,
    skyClouds: 3,
    cloudLight: false,
    water: 1,
    cloudShadows: true,
    stars: 6000,
    environment: 256
  },
  high: {
    sky: 12,
    surface: 6,
    terrain: 8,
    clouds: 4,
    skyClouds: 4,
    cloudLight: true,
    water: 3,
    cloudShadows: true,
    stars: 9000,
    environment: 256
  }
};
const defines = (steps: number, tier: RenderTier, clouds: boolean, sky = false): string =>
  `#define ATMO_STEPS ${steps}\n#define TERRAIN_OCTAVES ${DETAIL[tier].terrain}\n#define WATER_DETAIL ${DETAIL[tier].water}\n#define CLOUD_OCTAVES ${sky ? DETAIL[tier].skyClouds : DETAIL[tier].clouds}\n` +
  (clouds ? '#define CLOUDS\n' : '') +
  (clouds && DETAIL[tier].cloudLight ? '#define CLOUD_LIGHT\n' : '') +
  (clouds && cloudMapped(tier) ? '#define CLOUD_MAP\n' : '') +
  (clouds && cloudPassSteps(tier) ? '#define CLOUD_PASS\n' : '') +
  (clouds && DETAIL[tier].cloudShadows ? '#define CLOUD_SHADOWS\n' : '');
/**
 * Settlement lights on the planet's night side seen from orbit and on the orbit map: sparse, warm, near
 * temperate coasts. One switch for the owner to rule on: false removes them entirely.
 */
export const CITY_LIGHTS = true;
/** Tiers whose ground takes the 2D detail tiles, and how many scales of them. */
const GROUND_DETAIL: Record<RenderTier, number> = {low: 0, medium: 1, high: 2};

/** Edges to a side of the tiles of a solid ground (solid-ground.ts). */
export const SOLID_EDGES: Record<RenderTier, number> = {low: 12, medium: 16, high: 20};

export type BodyKind = 'planet' | 'moon';
export interface BodyMaterialOptions {
  tier?: RenderTier;
  /** The whole-body sphere, which steps aside under the exact surface patch (see setSurfacePatch). */
  globe?: boolean;
  /** No cloud layer: the orbit map shows the ground. */
  clouds?: boolean;
  /** A surface cap centred on the craft (flight-world.ts): its far rings rise into hills. */
  relief?: boolean;
  /** The Moon's ground as a mesh that stands still on it (body-ground.ts), which gives way to the cap. */
  ground?: boolean;
  /** Which body without air (moonMaterial); the first moon when left out. */
  moon?: Satellite;
}
interface BodyUniforms {
  kind: BodyKind;
  moon: Satellite;
  surfaceRotation: T.IUniform<T.Matrix3>;
  cloudFrame: T.IUniform<T.Matrix3>;
  planetRel: T.IUniform<T.Vector3>;
  moonRel: T.IUniform<T.Vector3>;
  camDetail: T.IUniform<T.Vector3>;
  patchDir: T.IUniform<T.Vector3>;
  patchCos: T.IUniform<number>;
  reliefLod: T.IUniform<number>;
  groundFold: T.IUniform<number>;
  groundCut: T.IUniform<number>;
  reliefNear: T.IUniform<T.Vector4>;
  reliefShade: T.IUniform<T.Vector3>;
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
  camTile: T.IUniform<T.Vector3>;
  /** What the dusty air of a planet puts before one of its moons: light, and the share that comes through. */
  throughDust: T.IUniform<T.Vector4>;
  siteEye: T.IUniform<T.Vector3>;
  /** Burnt places from the eye (scorch-ground.ts). */
  scorchAt: T.IUniform<T.Vector4[]>;
}
/**
 * The mip level (of a lookup at one cell per radius) at which the Moon's standing ground reads its hills from
 * close by, and the eye's height in metres from which on it reads them coarser, by a level each time the
 * height doubles: as fine as its mesh for that height (body-ground.ts) carries.
 */
const GROUND_LOD = -4,
  GROUND_THIN_FROM = 12000;
/** The numbers of a body without air for its shader: one program draws them all. */
const airlessUniforms = ({radius, surface: s}: Satellite) => ({
  // (Of a closed cloud one sees the top.)
  bodyR: {value: radius + (s.look === 'cloud' ? CLOUD.top : 0)},
  bodyHills: {value: new T.Vector3(...s.hills)},
  bodySwells: {value: new T.Vector3(...s.swells)},
  bodyPlains: {value: new T.Vector3(...s.plains, s.level)},
  bodyAlbedo: {value: new T.Vector2(...s.albedo)},
  bodyLoose: {value: new T.Vector2(s.craters, s.rocks)},
  bodyTintA: {value: new T.Vector3(...s.tint[0])},
  bodyTintB: {value: new T.Vector3(...s.tint[1])},
  bodyTintC: {value: new T.Vector4(...s.plainTint)}
});
const bodyUniforms = new WeakMap<T.Material, BodyUniforms>();

const scorched = new WeakSet<T.Material>();
/**
 * Gives the ground of home its burnt places, or takes them away: a program of its own, since a phone pays a fifth more for
 * every picture of the ground with them in it, burnt or not.
 */
export function scorchGround(material: T.Material, burnt: boolean): void {
  if (scorched.has(material) === burnt) return;
  if (burnt) scorched.add(material);
  else scorched.delete(material);
  material.needsUpdate = true;
}
function bodyMaterial(
  kind: BodyKind,
  {
    tier = 'high',
    globe = false,
    clouds = true,
    relief = false,
    ground = false,
    moon = MOON
  }: BodyMaterialOptions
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
      moon,
      surfaceRotation: {value: new T.Matrix3()},
      cloudFrame: {value: new T.Matrix3()},
      planetRel: {value: center.clone()},
      moonRel: {value: bodyState(moon, 0).position},
      camDetail: {value: new T.Vector3()},
      patchDir: {value: new T.Vector3(0, 1, 0)},
      patchCos: {value: 2},
      reliefLod: {value: 0},
      groundFold: {value: 0},
      groundCut: {value: 0},
      reliefNear: {value: new T.Vector4()},
      reliefShade: {value: new T.Vector3()},
      surfaceTime: {value: 0},
      cloudPhase: {value: 0},
      waterDepth: {value: 0},
      waterColor: {value: new T.Color(0, 0, 0)},
      skyGain: {value: skyGain(0)},
      day: {value: 1},
      hazeColor: {value: new T.Color(0, 0, 0)},
      hazeDensity: {value: 0},
      moonDir: {value: new T.Vector3(0, 1, 0)},
      moonLight: {value: 0},
      camTile: {value: new T.Vector3()},
      throughDust: {value: new T.Vector4(0, 0, 0, 1)},
      siteEye: {value: new T.Vector3(0, 1e9, 0)},
      scorchAt: {value: eyesScorch()}
    };
  bodyUniforms.set(material, uniforms);
  const planet = kind === 'planet',
    ice = !planet && moon.surface.look === 'ice',
    // Hills that are there for the physics too: a mesh of its own (solid-ground.ts) and nothing of the Moon's relief.
    red = !planet && moon.surface.look === 'red',
    cloud = !planet && moon.surface.look === 'cloud',
    // (Of the clouded planet the second material is its ground, the first the top of its cloud.)
    dim = cloud && relief,
    cloudy = planet && clouds,
    // The globes are only seen from far above: the tiles' mipmaps would have faded to nothing there.
    // (On `low` the other bodies take one scale in place of the finest noise, which costs more; the home planet none.)
    detail =
      globe || (cloud && !dim)
        ? 0
        : dim && tier !== 'low'
          ? 2
          : Math.min(planet ? GROUND_DETAIL[tier] : Math.max(1, GROUND_DETAIL[tier]), ice || red ? 1 : 2),
    // The shade of the woods around the launch site (scenery-vegetation.ts): not on `low`, which draws few trees.
    canopied = planet && !globe && tier !== 'low';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      surfaceRotation: uniforms.surfaceRotation,
      cloudFrame: uniforms.cloudFrame,
      planetRel: uniforms.planetRel,
      moonRel: uniforms.moonRel,
      camDetail: uniforms.camDetail,
      patchDir: uniforms.patchDir,
      patchCos: uniforms.patchCos,
      reliefLod: uniforms.reliefLod,
      groundFold: uniforms.groundFold,
      groundCut: uniforms.groundCut,
      reliefNear: uniforms.reliefNear,
      reliefShade: uniforms.reliefShade,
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
      camTile: uniforms.camTile,
      throughDust: uniforms.throughDust,
      siteEye: uniforms.siteEye,
      lookGain: terrainView.look,
      ...cloudView,
      sunDir: {value: SUNLIGHT},
      seaCenter: {value: SEA},
      north: {value: NORTH},
      noiseToFixed: {
        value: new T.Matrix3().setFromMatrix4(
          new T.Matrix4().makeRotationFromQuaternion(NOISE_FRAME.clone().invert())
        )
      },
      seaChord: {value: 2 * Math.sin(seaRadius / (2 * PLANET.radius))},
      noiseA: {value: noise.gradient},
      noiseB: {value: noise.cell},
      ...(planet ? {} : {craterMap: {value: craterTable()}, ...airlessUniforms(moon)}),
      skyAmbientMap: {value: skyAmbientTexture()}
    });
    if (scorched.has(material)) Object.assign(shader.uniforms, groundScorch, {scorchAt: uniforms.scorchAt});
    if (canopied) shader.uniforms.canopyMap = {value: canopyTexture()};
    if (detail) {
      const tiles = groundTextures();
      shader.uniforms.turfMap = {value: tiles.turf};
      shader.uniforms.earthMap = {value: dim || red ? tiles.chips : planet ? tiles.earth : tiles.regolith};
    }
    shader.fragmentShader =
      defines(DETAIL[tier].surface, tier, cloudy) +
      (globe ? '#define BODY_GLOBE\n' : '') +
      (scorched.has(material) ? '#define SCORCHED\n' : '') +
      (planet && tier === 'medium' ? '#define NOISE_SOFT\n' : '') +
      (planet && CITY_LIGHTS ? '#define CITY_LIGHTS\n' : '') +
      (detail ? `#define GROUND_DETAIL ${detail}\n` : '') +
      (ice ? '#define ICE_GROUND\n' : '') +
      (canopied ? '#define CANOPY_SHADE\n' : '') +
      ((relief || ground) && !red && !cloud && tier !== 'low' ? '#define BODY_RELIEF\n' : '') +
      // The rims' shadows in the Moon's craters; `low` keeps its old cost there.
      (!planet && tier !== 'low' ? '#define CRATER_SHADOWS\n' : '') +
      bodyParsGLSL +
      noiseGLSL +
      groundDetailGLSL +
      atmosphereGLSL +
      skyAmbientGLSL +
      (planet
        ? cloudGLSL +
          waterGLSL +
          coastGLSL +
          siteGroundGLSL +
          (scorched.has(material) ? scorchParsGLSL : '') +
          meadowGLSL
        : craterGLSL +
          (ice
            ? iceParsGLSL
            : red
              ? redParsGLSL
              : cloud
                ? cloudSeaGLSL(moon.radius, tier) + (dim ? cloudUnderGLSL + dimParsGLSL : '')
                : '')) +
      (canopied ? canopyGLSL : '') +
      ((relief || ground) && !red && !cloud && tier !== 'low'
        ? planet
          ? planetReliefSlopeGLSL
          : moonReliefSlopeGLSL
        : '') +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        (planet
          ? planetGLSL
          : ice
            ? iceGLSL
            : red
              ? redGLSL
              : dim
                ? dimGroundGLSL
                : cloud
                  ? cloudBallGLSL
                  : airlessGLSL) + '#include <opaque_fragment>'
      );
    if (dim) {
      Object.assign(shader.uniforms, cloudMoment);
      shader.vertexShader =
        dimVertexParsGLSL(SOLID_EDGES[tier]) +
        shader.vertexShader.replace('#include <project_vertex>', dimVertexGLSL(SOLID_EDGES[tier]));
      return;
    }
    if (red) {
      shader.vertexShader =
        redVertexParsGLSL(SOLID_EDGES[tier]) +
        shader.vertexShader.replace('#include <project_vertex>', redVertexGLSL(SOLID_EDGES[tier]));
      return;
    }
    if (ground && mainDepthEncoding() !== 'reversed')
      shader.fragmentShader =
        'uniform float groundCut;\n' +
        shader.fragmentShader.replace('void main() {', 'void main() {' + moonGroundCutGLSL);
    if (relief || ground)
      shader.vertexShader =
        reliefParsGLSL(planet, tier !== 'low', ice) +
        (planet ? coastGLSL : '') +
        (ground ? moonGroundParsGLSL(tier !== 'low') : '') +
        shader.vertexShader
          .replace(
            '#include <beginnormal_vertex>',
            ground
              ? 'vec3 objectNormal=normalize(cornerA*position.x+cornerB*position.y+cornerC*position.z);'
              : '#include <beginnormal_vertex>'
          )
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n' + reliefVertexGLSL(planet, tier !== 'low', ground)
          );
  };
  material.customProgramCacheKey = () =>
    [
      'body',
      kind,
      ice ? 'ice' : red ? 'red' : cloud ? 'cloud' : '',
      tier,
      globe,
      cloudy,
      relief,
      ground,
      CITY_LIGHTS,
      ...(scorched.has(material) ? ['scorched'] : [])
    ].join('-');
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
/** Tells the Moon's standing ground where the craft is over it and how far its cap reaches (0: there is none). */
export function setMoonCap(material: T.Material, up: T.Vector3 | null, reach: number): void {
  const uniforms = bodyUniforms.get(material);
  if (!uniforms) return;
  if (up) uniforms.patchDir.value.copy(up);
  uniforms.groundCut.value = up ? reach : 0;
}
/** The noise-frame direction at which the Moon's broad highlands are read for the eye, and its offsets. */
const highlandAt = new T.Vector3(),
  highlandSide = new T.Vector3(),
  highlandOver = new T.Vector3();
/** How much a place (noise frame) belongs to the broad plains of the ground, 0 to 1, as the shader has it. */
function plainAt(p: T.Vector3, {plains}: Satellite['surface']): number {
  const broad = noiseAt(1.1 * p.x + 0.2, 1.1 * p.y + 0.6, 1.1 * p.z + 0.4)[0],
    fine = noiseAt(9 * p.x + 4.4, 9 * p.y + 1.2, 9 * p.z + 7.7)[0];
  return T.MathUtils.smoothstep(broad + (fine - 0.5) * 0.18, plains[0], plains[1]);
}
/** The same for a direction from a moon's centre: 1 is the middle of a basin, level ground where one lands. */
export const plainShare = (moon: Satellite, up: T.Vector3): number =>
  plainAt(up.clone().applyMatrix3(MOON_NOISE_FRAME).normalize(), moon.surface);
/** Mean height (metres) of the Moon's broad highlands about a direction from its centre: see reliefHeight. */
function moonHighland(up: T.Vector3, {radius, surface}: Satellite): number {
  highlandAt.copy(up).applyMatrix3(MOON_NOISE_FRAME).normalize();
  highlandSide.set(highlandAt.z, highlandAt.x, highlandAt.y).cross(highlandAt).normalize();
  highlandOver.crossVectors(highlandAt, highlandSide);
  let sum = 0;
  // The place itself and six round it, five kilometres off.
  for (let k = 0; k < 7; k++) {
    const r = k && 5000 / radius,
      c = r * Math.cos((k * Math.PI) / 3),
      s = r * Math.sin((k * Math.PI) / 3),
      at = (axis: 'x' | 'y' | 'z') =>
        9 * (highlandAt[axis] + c * highlandSide[axis] + s * highlandOver[axis]);
    sum += T.MathUtils.smoothstep(noiseAt(at('x') + 4.4, at('y') + 1.2, at('z') + 7.7)[0], 0.4, 0.8);
  }
  return ((surface.hills[0] * sum) / 7) * (1 - surface.level * plainAt(highlandAt, surface));
}
/**
 * Tells the materials that draw the Moon's hills where the eye is: its direction from the Moon's centre (in the
 * Moon's own axes) and
 * its height, and the height of the craft it follows, which counts instead where the two are together
 * (metres); `fold` is what the standing ground's view() gave. From a few kilometres up everything here depends on heights alone, so a craft that flies level
 * leaves the hills as they are; see moonReliefVertexGLSL for what the numbers do.
 */
export function setMoonRelief(
  materials: readonly T.Material[],
  up: T.Vector3,
  eye: number,
  craft: number,
  fold: number
): void {
  const step = T.MathUtils.smoothstep,
    h = Math.max(0, Math.abs(craft - eye) < 200 ? craft : eye),
    // The hills under the craft rise with the square of the height: seen from there, at an even pace.
    stand = Math.min(1, Math.max(0, h - 100) / 2900) ** 2,
    // From here down the highland below counts as level ground.
    level = 1 - step(h, 2500, 7000),
    [first] = materials,
    moon = bodyUniforms.get(first)?.moon ?? MOON,
    highland = level > 0 ? level * moonHighland(up, moon) : 0;
  for (const material of materials) {
    const u = bodyUniforms.get(material);
    if (!u) continue;
    u.reliefLod.value =
      GROUND_LOD + Math.log2(Math.max(1, eye / ((GROUND_THIN_FROM * moon.radius) / MOON.radius)));
    u.groundFold.value = fold;
    u.reliefNear.value.set(stand, highland, stand * moon.surface.hillMean, step(h, 300, 1200));
    u.reliefShade.value.set(step(h, 100, 900), 1 - step(h, 3000, 7000), highland * step(h, 100, 1500));
  }
}
/**
 * A fixed oblique turn between the body-fixed frame and the frame the noise is looked up in: the launch
 * site sits on an axis of the body-fixed frame, where level ground would slice the noise lattice along its
 * own planes and show it.
 */
const NOISE_FRAME = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 2, 3).normalize(), 1.1);
/** World axes to the frame the Moon's shader looks its noise up in (the Moon does not turn in the world's frame). */
export const MOON_NOISE_FRAME = new T.Matrix3().setFromMatrix4(
  new T.Matrix4().makeRotationFromQuaternion(NOISE_FRAME)
);
const NORTH = new T.Vector3(1, 0, 0).applyQuaternion(NOISE_FRAME),
  SEA = seaCenter.clone().applyQuaternion(NOISE_FRAME);
/** What the eye looks through, besides the air model: water it is in, low haze, moonlight. */
export interface BodyMedium {
  depth: number;
  color: T.Color;
  day: number;
  hazeColor: T.Color;
  hazeDensity: number;
  moonDir: T.Vector3;
  moonLight: number;
  /** The eye is under dusty air: straight up there, the eye's height, the sun's (sine). */
  dust?: {up: T.Vector3; high: number; mu: number; body: string} | null;
}
/**
 * A body's centre from the eye, for a shader. Its single precision loses a planet's limb from a million
 * kilometres on; from there it is drawn a little nearer than it is, a point of light of one or two pixels.
 */
const FAR_OFF = 8e8;
function fromEye(v: T.Vector3, body: T.Vector3, eye: T.Vector3): void {
  if (v.copy(body).sub(eye).lengthSq() > FAR_OFF ** 2) v.setLength(FAR_OFF);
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
  const moon = bodyState(uniforms.moon, time).position;
  fromEye(uniforms.planetRel.value, center, eye);
  uniforms.skyGain.value = skyGain(eye.distanceTo(center) - PLANET.radius);
  fromEye(uniforms.moonRel.value, moon, eye);
  uniforms.waterDepth.value = water?.depth ?? 0;
  if (water) {
    uniforms.waterColor.value.copy(water.color);
    uniforms.day.value = water.day;
    uniforms.hazeColor.value.copy(water.hazeColor);
    uniforms.moonDir.value.copy(water.moonDir);
  }
  uniforms.hazeDensity.value = water?.hazeDensity ?? 0;
  uniforms.moonLight.value = water?.moonLight ?? 0;
  const body = uniforms.kind === 'moon' ? moon : center,
    inverse = NOISE_FRAME.clone().multiply(
      surfaceOrientation(time, uniforms.kind === 'moon' ? uniforms.moon : undefined).invert()
    ),
    fixed = eye.clone().sub(body).applyQuaternion(inverse);
  uniforms.surfaceRotation.value.setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(inverse));
  uniforms.camDetail.value.set(
    wrap(fixed.x, DETAIL_PERIOD),
    wrap(fixed.y, DETAIL_PERIOD),
    wrap(fixed.z, DETAIL_PERIOD)
  );
  // The same eye in body-fixed axes (the noise frame is turned against them): wrapped for the 2D tiles,
  // and from the launch site, which stands on the body-fixed y axis.
  const own = fixed.applyQuaternion(NOISE_FRAME.clone().invert());
  uniforms.camTile.value.set(
    wrap(own.x, DETAIL_PERIOD),
    wrap(own.y, DETAIL_PERIOD),
    wrap(own.z, DETAIL_PERIOD)
  );
  uniforms.siteEye.value.set(
    own.x,
    own.y - (uniforms.kind === 'moon' ? uniforms.moon.radius : PLANET.radius),
    own.z
  );
  if (uniforms.kind === 'moon') {
    const dust = water?.dust;
    uniforms.throughDust.value.set(0, 0, 0, 1);
    if (dust && uniforms.moon.id !== dust.body) {
      const to = moon.clone().sub(eye).normalize(),
        {light, through} = dustBefore(to.dot(dust.up), dust.high, dust.mu, to.dot(SUNLIGHT));
      const [r, g, b] = light.map(v => v * SUN_LIGHT);
      uniforms.throughDust.value.set(r, g, b, through);
    }
    return;
  }
  viewScorch(own, uniforms.scorchAt.value);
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

let noiseData: ArrayLike<number> | undefined;
/** The gradient noise volume read on the CPU as the shaders read it at its finest level: value and slope. */
function noiseAt(x: number, y: number, z: number): [number, number, number, number] {
  noiseData ??= noiseTextures().gradient.image.data ?? [];
  const n = Math.round(Math.cbrt(noiseData.length / 4)),
    at = (v: number) => {
      const t = v * 0.125 * n - 0.5,
        i = Math.floor(t);
      return [((i % n) + n) % n, (((i + 1) % n) + n) % n, t - i];
    },
    [x0, x1, fx] = at(x),
    [y0, y1, fy] = at(y),
    [z0, z1, fz] = at(z),
    out: [number, number, number, number] = [0, 0, 0, 0];
  for (const [zi, wz] of [
    [z0, 1 - fz],
    [z1, fz]
  ])
    for (const [yi, wy] of [
      [y0, 1 - fy],
      [y1, fy]
    ])
      for (const [xi, wx] of [
        [x0, 1 - fx],
        [x1, fx]
      ]) {
        const i = 4 * (xi + n * (yi + n * zi)),
          w = wx * wy * wz;
        for (let c = 0; c < 4; c++) out[c] += (w * noiseData[i + c]) / 255;
      }
  return [out[0], (out[1] - 0.5) * 8, (out[2] - 0.5) * 8, (out[3] - 0.5) * 8];
}
const step = T.MathUtils.smoothstep,
  blend = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
/**
 * The planet shader's biome at a point of the noise frame (unit vector), evaluated on the CPU: the land's
 * colour before the field-scale drifts, the dry-grass colour, and how much of it is meadow. It mirrors the
 * first lines of the land branch of planetGLSL (n1 to n4, coast, moist, mount); the grass takes its colour
 * from here, so a change there belongs here too.
 */
function landBiome(p: T.Vector3, sea: T.Vector3) {
  const k = (scale: number, [ox, oy, oz]: number[], q = p) =>
      noiseAt(q.x * scale + ox, q.y * scale + oy, q.z * scale + oz),
    n1 = k(1.43, [0.31, 0.77, 0.12]),
    warped = p
      .clone()
      .addScaledVector(new T.Vector3().crossVectors(p, new T.Vector3(n1[1], n1[2], n1[3])), 0.012),
    n2 = k(11.7, [3.1, 7.9, 1.7], warped),
    n3 = k(95, [8.3, 2.2, 5.9]),
    n4 = k(770, [1.9, 4.4, 7.3]),
    siteM = (p.distanceTo(sea) - 2 * Math.sin(seaRadius / (2 * PLANET.radius))) * PLANET.radius,
    coast = 1 - step(siteM + (n2[0] - 0.5) * 90000 + (n3[0] - 0.5) * 30000, 0, 90000);
  let e = n1[0] * 0.5 + n2[0] * 0.3 + n3[0] * 0.14 + n4[0] * 0.06;
  e += (0.42 + (n3[0] - 0.5) * 0.12 - e) * coast * 0.9;
  let moist = T.MathUtils.clamp(0.5 + n1[2] * 0.3 + n2[3] * 0.14 + n3[1] * 0.06, 0, 1);
  moist += (0.52 + (n2[0] - 0.5) * 0.5 + (n3[0] - 0.5) * 0.3 - moist) * coast;
  const mount = step(e, 0.57, 0.72),
    grass = blend([0.2, 0.22, 0.075], [0.1, 0.15, 0.05], n4[0]),
    forest = blend([0.028, 0.065, 0.026], [0.05, 0.095, 0.03], n4[0]),
    savanna = blend([0.37, 0.31, 0.15], [0.29, 0.28, 0.12], n3[0]),
    desert = blend([0.58, 0.46, 0.3], [0.47, 0.33, 0.21], step(n2[0], 0.35, 0.7)),
    arid = 1 - step(moist, 0.2, 0.4),
    land = blend(
      blend(desert, savanna, 1 - arid),
      blend(grass, forest, step(moist + (n3[0] - 0.5) * 0.25, 0.54, 0.72)),
      step(moist + (n4[0] - 0.5) * 0.14, 0.36, 0.54)
    ),
    lat = Math.abs(p.dot(NORTH)),
    temp = 1 - lat * lat * 1.25 - mount * 0.32 + (n2[0] - 0.5) * 0.16;
  // Meadow where the shader's `green` is, less what it turns to tundra and snow.
  return {
    land,
    savanna,
    green: (1 - mount) * step(moist, 0.34, 0.5) * step(temp, 0.2, 0.36),
    n3: n3[0],
    n4: n4[0]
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
  /** What the lit ground of that moon sends back (linear RGB), and its radius squared. */
  moonGlow: T.IUniform<T.Vector4>;
  skyGain: T.IUniform<number>;
  hazeColor: T.IUniform<T.Color>;
  hazeDensity: T.IUniform<number>;
  /** The eye's height over a near ball with dusty air, and its radius; radius 0 where there is none. */
  redAir: T.IUniform<T.Vector2>;
  waterColor: T.IUniform<T.Color>;
  starVis: T.IUniform<number>;
  skyTime: T.IUniform<number>;
  cloudFrame: T.IUniform<T.Matrix3>;
  cloudPhase: T.IUniform<number>;
  noiseA: T.IUniform<T.Data3DTexture>;
  noiseB: T.IUniform<T.Data3DTexture>;
  skyAmbientMap: T.IUniform<T.DataTexture>;
}
const greyed = new T.Color();
const skyDrawnLast = (environment: boolean): boolean => !environment;
function skyMaterial(uniforms: SkyUniforms, tier: RenderTier, environment: boolean): T.ShaderMaterial {
  // The dome sits on the far plane and is drawn after the opaque scene with the depth test on, so the sky
  // is only shaded where it shows: clip-space z 0 with the reversed depth buffer, a hair inside w with the
  // logarithmic one (whose other materials write their own depth, always nearer than that). Only the
  // environment pass draws it first and paints over it.
  const last = skyDrawnLast(environment);
  return new T.ShaderMaterial({
    side: T.BackSide,
    depthTest: last,
    depthWrite: false,
    defines: last ? {SKY_LAST: mainDepthEncoding() === 'reversed' ? '0.' : 'gl_Position.w*.9999999'} : {},
    uniforms: {...uniforms, ...cloudView},
    vertexShader: skyVertexGLSL,
    fragmentShader:
      defines(environment ? 6 : DETAIL[tier].sky, tier, !environment, true) +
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
/** The Milky Way's brightness seen from space, against its brightness under a day-lit sky (1). */
const MILKY_WAY_IN_SPACE = 0.55;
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
  lightEffects?: boolean;
  renderer: T.WebGLRenderer;
  scene: T.Scene;
}
/** Where and under what light an environment map was made, and when. */
interface PlaceState {
  mu: number;
  air: number;
  up: T.Vector3;
  depth: number;
  eye: T.Vector3;
  alt: number;
  at: number;
}
const WORLD_UP = new T.Vector3(0, 1, 0);
const WORKSHOP_SUN = new T.Color('#fff0d8');
const idle = (): void => {};

function disposeUnder(mesh: T.Mesh | null): void {
  mesh?.geometry.dispose();
  if (mesh?.material instanceof T.Material) mesh.material.dispose();
}
export class FlightScenery {
  declare sky: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  declare stars: T.Points<T.BufferGeometry, T.PointsMaterial>;
  declare uniforms: SkyUniforms;
  declare waterFog: T.FogExp2;
  /** The low haze over the ground, for every material that takes three.js fog. */
  declare airFog: T.FogExp2;
  declare moonlight: T.DirectionalLight;
  /** The radius of the moon that `moonRel` points at: the nearest one. */
  nearRadius = MOON.radius;
  declare tier: RenderTier;
  /** The cloud layer marched as a volume before each frame; null on tiers that draw the shell only. */
  declare clouds: CloudPass | null;
  /** The scene whose onBeforeRender marches the clouds. */
  declare cloudScene: T.Scene | null;
  /** Body materials followed besides the ones handed to update (the Moon's). */
  declare tracked: T.Material[];
  /** Body-fixed place the biome of terrainView was last read at. */
  declare biomeAt: T.Vector3 | null;
  /** Draws the environment map from the place itself; null on `low`, which mirrors the sky model alone. */
  /** The dome of the clouded planet, from the first time one comes near it; it takes the other's place. */
  private cloudDome: CloudDome | null = null;
  /**
   * Where that dome hangs, there from the start: what comes into the group later is thrown out when the next flight begins
   * (flight-world.ts buildTestWorld), and then a sky was missing from the second flight on.
   */
  private readonly later = new T.Object3D();
  private readonly group: T.Object3D;
  declare place: PlaceEnvironment | null;
  /** A map that is wanted, with the state it is for. */
  declare due: PlaceState | null;
  /** Frames drawn before the first map; frames too late to work on the next; when the last one began. */
  declare settling: number;
  declare waited: number;
  declare lastFrame: number;
  declare environment: {
    scene: T.Scene | null;
    generator: T.PMREMGenerator | null;
    target: T.WebGLRenderTarget | null;
    /** What the scene had before the flight, restored by leave(). */
    saved: {map: T.Texture | null} | null;
    /** State the current map was rendered for: sun height, air, up and depth. */
    key: PlaceState | null;
    /** The canvas listened to for a restored WebGL context, and the listener; removed by leave(). */
    restored: {canvas: HTMLCanvasElement; listener: () => void} | null;
  };
  constructor(group: T.Object3D, tier: RenderTier = 'high') {
    this.group = group;
    group.add(this.later);
    this.tier = tier;
    this.tracked = [];
    this.biomeAt = null;
    this.place = this.due = null;
    this.settling = this.waited = this.lastFrame = 0;
    this.environment = {scene: null, generator: null, target: null, saved: null, key: null, restored: null};
    // The planet and the Moon shade themselves. What is left on layer 1 is the night's fill light for
    // everything: three.js selects lights by the camera's layers, so these reach the craft as well.
    const moonlight = new T.DirectionalLight(0x8ca5cc, 0.03);
    this.moonlight = moonlight;
    moonlight.layers.set(1);
    moonlight.position.copy(center).addScaledVector(SUNLIGHT, 1000000);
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
        sunDir: {value: SUNLIGHT},
        up: {value: new T.Vector3(0, 1, 0)},
        air: {value: 1},
        day: {value: 1},
        planetRel: {value: center.clone()},
        moonRel: {value: bodyState(MOON, 0).position},
        moonGlow: {value: new T.Vector4(...MOON.surface.glow, MOON.radius ** 2)},
        skyGain: {value: skyGain(0)},
        hazeColor: {value: new T.Color(0, 0, 0)},
        hazeDensity: {value: 0},
        redAir: {value: new T.Vector2()},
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
    this.clouds = cloudMapped(tier) ? new CloudPass(tier, uniforms) : null;
    this.cloudScene = null;
    this.sky = new T.Mesh(new T.SphereGeometry(10000000, 48, 24), skyMaterial(uniforms, tier, false));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = skyDrawnLast(false) ? 1000 : -1000;
    group.add(this.sky);
    const starsMaterial = new T.PointsMaterial({
      size: 1.5,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      ...ADDED_LIGHT,
      depthTest: true,
      depthWrite: false,
      // The low haze would paint every star in its own colour: from the ground none was left.
      fog: false
    });
    // Transparent stars render after opaque surfaces. Treat their depth as infinity
    // so terrain, vessels and even bodies beyond the star sphere occlude them. Each star dims with the
    // air its sight line crosses, so stars sink into the haze at the horizon and at the planet's limb.
    starsMaterial.onBeforeCompile = shader => {
      shader.uniforms.planetRel = uniforms.planetRel;
      Object.assign(shader.uniforms, cloudView);
      shader.vertexShader =
        'attribute float magnitude;uniform vec3 planetRel;varying float starFade;uniform sampler2D cloudBuffer;uniform mat4 cloudProj;uniform float cloudPass;\n' +
        shader.vertexShader.replace(
          'gl_PointSize = size;',
          `gl_PointSize = size * magnitude;
          vec3 starDir=normalize(position),eye=-planetRel;
          float along=dot(eye,starDir),height=length(eye);
          float lowest=(along<0.?length(eye-starDir*along):height)-${PLANET.radius.toFixed(1)};
          starFade=exp(-.3*exp(-max(lowest,0.)/7500.)*(along<0.?24.:1./(along/height+.08)));
          // Marched cloud hides the stars behind it.
          if(cloudPass>0.){vec4 cp=cloudProj*vec4(starDir,0.);if(cp.w>0.)starFade*=1.-cloudPass*texture2D(cloudBuffer,cp.xy/cp.w*.5+.5).a;}`
        );
      shader.fragmentShader =
        'varying float starFade;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            '#include <color_fragment>\n diffuseColor.a*=starFade*smoothstep(.5,.12,length(gl_PointCoord-.5));'
          )
          .replace(
            '#include <logdepthbuf_fragment>',
            '#include <logdepthbuf_fragment>\n#ifdef USE_REVERSED_DEPTH_BUFFER\n gl_FragDepth=0.0;\n#else\n gl_FragDepth=1.0;\n#endif'
          );
    };
    starsMaterial.customProgramCacheKey = () => 'stars-infinite-depth-v4';
    this.stars = new T.Points(starField(DETAIL[tier].stars), starsMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -999;
    group.add(this.stars);
  }
  /** Body materials to follow each frame in addition to those passed to update. */
  track(...materials: T.Material[]): void {
    this.tracked.push(...materials);
  }
  /** Near the clouded planet: its dome in place of the other, and where the eye is; null from far off. */
  private nearCloud(
    camera: T.Camera,
    body: Satellite,
    middle: T.Vector3,
    time: number,
    view: SkyView | null
  ): {high: number; mu: number; day: number} | null {
    const from = camera.position.clone().sub(middle),
      high = from.length() - body.radius,
      mu = from.normalize().dot(SUNLIGHT);
    if (high > 30 * body.radius) return null;
    if (!this.cloudDome) {
      const dome = (this.cloudDome = new CloudDome(
        this.uniforms,
        this.tier,
        body.radius,
        this.sky.geometry,
        NOISE_FRAME
      ));
      dome.mesh.renderOrder = this.sky.renderOrder;
      this.later.add(dome.mesh);
      dome.prepare(view?.renderer ?? null, camera, view?.scene);
    }
    this.cloudDome.mesh.position.copy(camera.position);
    this.cloudDome.look(camera.position, middle, body, time, high);
    this.cloudDome.mesh.visible = this.cloudDome.ready;
    this.sky.visible = !this.cloudDome.ready;
    return {high, mu, day: cloudDay(mu)};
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
    const mu = up.dot(SUNLIGHT),
      day = T.MathUtils.smoothstep(mu, -0.16, 0.18),
      air = Math.exp(-Math.max(0, alt) / 16000);
    const u = this.uniforms;
    u.waterDepth.value = depth;
    u.up.value.copy(up);
    u.air.value = air;
    u.day.value = day;
    fromEye(u.planetRel.value, center, camera.position);
    const near = nearestMoon(camera.position, time),
      {radius: nearRadius, surface: nearGround} = near.moon;
    this.nearRadius = nearRadius;
    fromEye(u.moonRel.value, near.center, camera.position);
    u.moonGlow.value.set(...nearGround.glow, nearRadius ** 2);
    u.skyGain.value = skyGain(alt);
    u.skyTime.value = wrap(time, WAVE_PERIOD);
    const clouds = cloudClock(time);
    u.cloudFrame.value.copy(clouds.frame);
    u.cloudPhase.value = clouds.phase;
    this.sky.position.copy(camera.position);
    const cloudy =
      nearGround.look === 'cloud' ? this.nearCloud(camera, near.moon, near.center, time, view) : null;
    // (Said in every frame: the last flight may have ended under the clouds.)
    if (!cloudy) {
      if (this.cloudDome) this.cloudDome.mesh.visible = false;
      this.sky.visible = true;
    }
    this.stars.position.copy(camera.position);
    // The day sky outshines the stars until the air is a tenth of the ground's (about 35 km up).
    this.stars.material.opacity = u.starVis.value =
      depth > 0 ? 0 : 1 - day * T.MathUtils.smoothstep(air, 0, 0.12);
    // By night the eye opens up: the stars and the Milky Way gain two stops where the sun is down, and
    // keep their plain brightness beside a sunlit planet or Moon.
    const dark = 1 + 3 * (1 - day);
    this.stars.material.color.setScalar(dark);
    // The Milky Way gains them only under air: in space the view is exposed for a sunlit planet at any
    // hour (flight-lighting's SPACE look), and a glow that bright reads as fog over the black.
    u.starVis.value *= T.MathUtils.lerp(MILKY_WAY_IN_SPACE, dark, Math.min(1, air * 4));
    // Azuki's dust by day hides them too, up to some 25 km.
    const dusty = nearGround.look === 'red',
      dustHigh = u.moonRel.value.length() - nearRadius,
      dustMu = dusty ? -u.moonRel.value.dot(SUNLIGHT) / u.moonRel.value.length() : 0,
      dustDay = T.MathUtils.smoothstep(dustMu, -0.2, 0.05),
      dustAir = dusty ? Math.exp(-Math.max(dustHigh, 0) / HAZE.height) : 0;
    u.redAir.value.set(dustHigh, dusty ? nearRadius : 0);
    if (dusty) {
      const seen = 1 - dustDay * T.MathUtils.smoothstep(dustAir, 0.004, 0.05);
      this.stars.material.opacity *= seen;
      u.starVis.value *= seen;
    }
    if (cloudy) {
      // The bright air over the cloud hides them by day; from its top down there is no sky at all.
      const seen =
        (1 - cloudy.day * (1 - T.MathUtils.smoothstep(cloudy.high, 42000, 75000))) *
        T.MathUtils.smoothstep(cloudy.high, 39000, 42000);
      this.stars.material.opacity *= seen;
      u.starVis.value *= seen;
    }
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
    if (cloudy && cloudy.high < CLOUD.top) {
      const [r, g, b] = cloudDaylight(cloudy.high);
      this.airFog.color.setRGB(r, g, b).multiplyScalar(cloudy.day + CLOUD_NIGHT);
      this.airFog.density = cloudThick(cloudy.high);
    }
    u.hazeColor.value.copy(this.airFog.color);
    u.hazeDensity.value = this.airFog.density;
    // Moonlight: from where the Moon is, by its phase; no shadows. A trace stays when it is down.
    const moonDir = bodyState(MOON, time).position.sub(center).normalize(),
      phase = 0.5 * (1 - moonDir.dot(SUNLIGHT)),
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
      moonLight: 0.07 * phase,
      dust: dusty
        ? {up: u.moonRel.value.clone().normalize().negate(), high: dustHigh, mu: dustMu, body: near.moon.id}
        : null
    };
    for (const m of materials) if (m) viewBody(m, camera.position, time, water);
    for (const m of this.tracked) viewBody(m, camera.position, time, water);
    this.viewTerrain(camera.position, time, alt, mu, moonDir.dot(up), water.moonLight);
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
    const moonHeight = u.moonRel.value.length() - nearRadius;
    if (moonHeight < nearRadius) {
      ambient.intensity = 0.35 * (1 - moonHeight / nearRadius);
      ambient.color.setRGB(0.05, 0.06, 0.08);
      if (ambient instanceof T.HemisphereLight) ambient.groundColor.setRGB(1, 0.97, 0.93);
      if (dusty) {
        // Under its dust the sky is a lamp as well, tan like the ground's own light. By night both are out.
        ambient.intensity *= 0.25 + 0.75 * dustDay;
        const dim = dustSun(dustMu, Math.max(dustHigh, 0));
        light.color.setRGB(light.color.r * dim[0], light.color.g * dim[1], light.color.b * dim[2]);
        ambient.color.setRGB(
          0.05 + 0.6 * dustAir * dustDay,
          0.06 + 0.4 * dustAir * dustDay,
          0.08 + 0.24 * dustAir * dustDay
        );
        if (ambient instanceof T.HemisphereLight) ambient.groundColor.setRGB(1, 0.62, 0.4);
      }
      if (cloudy) {
        // The sun goes out within a few hundred metres of cloud; from then on light comes from all sides.
        const {high, day: lit} = cloudy,
          direct = cloudSun(high),
          within = 1 - T.MathUtils.smoothstep(high, CLOUD.top - 1500, CLOUD.top + 1500),
          [r, g, b] = cloudDaylight(high);
        light.color.multiplyScalar(direct);
        if (direct < 0.01) light.intensity = 0;
        ambient.intensity = T.MathUtils.lerp(ambient.intensity, 1.1, within) * (0.05 + 0.95 * lit);
        ambient.color.lerp(greyed.setRGB(r, g, b), within);
        if (ambient instanceof T.HemisphereLight)
          ambient.groundColor
            .setRGB(1, 0.9, 0.7)
            .lerp(greyed.setRGB(r, g, b).multiplyScalar(high > CLOUD.foot ? 0.8 : 0.4), within);
      }
    }
    if (view)
      this.syncEnvironment(
        view,
        cloudy
          ? {
              mu: cloudy.mu,
              air: Math.min(1, Math.max(0, cloudy.high) / CLOUD.top),
              up,
              depth,
              eye: camera.position,
              alt: Math.max(200, cloudy.high)
            }
          : dusty
            ? {mu: dustMu, air: dustAir, up, depth, eye: camera.position, alt: dustHigh}
            : {mu, air, up, depth, eye: camera.position, alt}
      );
    if (view && this.clouds) {
      // Marched inside the frame's own render call (as its scene's onBeforeRender), so that whatever
      // times the frame times the clouds too.
      const clouds = this.clouds,
        job = {camera, alt, submerged: depth > 0};
      this.cloudScene = view.scene;
      view.scene.onBeforeRender = (renderer, _scene, eye) => {
        if (eye !== job.camera) return;
        view.scene.onBeforeRender = idle;
        clouds.render(renderer, eye, job.alt, job.submerged, view.lightEffects);
      };
    }
    return depth > 0 ? this.waterFog : this.airFog;
  }
  /**
   * Fills terrainView for the ground under the eye: the light the planet's shader gives level ground
   * there (the same expressions as planetGLSL's sunL, amb and moonL) and the land's colour. The biome is
   * read again only when the eye has moved 30 m.
   */
  viewTerrain(
    eye: T.Vector3,
    time: number,
    alt: number,
    mu: number,
    moonMu: number,
    moonLight: number
  ): void {
    const through = sunTransmittance(2, mu),
      sky = skyAmbient(mu),
      up = T.MathUtils.smoothstep(mu, -0.03, 0.04),
      lift = 1 + 1.6 * (1 - T.MathUtils.smoothstep(mu, -0.12, 0.3)),
      night = [0.012, 0.017, 0.028],
      v = terrainView,
      // The look of the frame before (lightFlight runs after this update): it changes over minutes.
      look = flightLook(flightLight.sunElevation, flightLight.air, flightLight.moon);
    v.look.value.set(look.sun, look.fill);
    v.sun.value
      .set(through[0] ** 0.6, through[1] ** 0.6, through[2] ** 0.6)
      .multiplyScalar((SUN_LIGHT / Math.PI) * up * look.sun);
    v.ambient.value
      .set(sky[0] * lift + night[0], sky[1] * lift + night[1], sky[2] * lift + night[2])
      .multiplyScalar(look.fill);
    v.moon.value.set(0.5, 0.66, 1).multiplyScalar(moonLight * Math.max(moonMu, 0));
    const turn = surfaceOrientation(time).invert(),
      own = eye.clone().sub(center).applyQuaternion(turn),
      fixed = own.clone().applyQuaternion(NOISE_FRAME);
    v.sunDir.value.copy(SUNLIGHT).applyQuaternion(turn);
    v.camDetail.value.set(
      wrap(fixed.x, DETAIL_PERIOD),
      wrap(fixed.y, DETAIL_PERIOD),
      wrap(fixed.z, DETAIL_PERIOD)
    );
    v.siteEye.value.set(own.x, own.y - PLANET.radius, own.z);
    v.toNoise.value.setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(NOISE_FRAME));
    if (alt > 3000 || (this.biomeAt && this.biomeAt.distanceToSquared(own) < 900)) return;
    this.biomeAt = (this.biomeAt ?? new T.Vector3()).copy(own);
    const biome = landBiome(fixed.normalize(), SEA);
    v.land.value.fromArray(biome.land);
    v.savanna.value.fromArray(biome.savanna);
    v.macro.value.set(biome.green, biome.n3, biome.n4);
  }
  /**
   * Replaces the scene's environment map by one rendered from the sky, so the craft reflects the sky and
   * the planet instead of the workshop. Re-rendered only when the sun's height, the air density, the
   * direction of the planet or the water state changed visibly, and at most every 1.5 s.
   */
  syncEnvironment(
    {renderer, scene}: SkyView,
    state: {mu: number; air: number; up: T.Vector3; depth: number; eye: T.Vector3; alt: number}
  ): void {
    // Near the Moon the planet's direction hardly matters; the Moon's own does.
    if (this.uniforms.moonRel.value.length() < 2 * this.nearRadius)
      state = {...state, up: this.uniforms.moonRel.value.clone().normalize().negate()};
    const e = this.environment,
      now = performance.now();
    if (!e.saved) {
      e.saved = {map: scene.environment};
      this.place = this.tier === 'low' ? null : new PlaceEnvironment(renderer);
    }
    // A lost context empties the map and the generator's targets: both are made again at the next frame.
    if (!e.restored) {
      const listener = () => {
        e.generator = e.target = e.key = null;
        this.place = this.tier === 'low' ? null : new PlaceEnvironment(renderer);
      };
      e.restored = {canvas: renderer.domElement, listener};
      renderer.domElement.addEventListener('webglcontextrestored', listener);
    }
    const key = e.key;
    if (
      key &&
      (now - key.at < (this.tier === 'high' ? 4000 : 8000) ||
        (Math.abs(key.mu - state.mu) < 0.03 &&
          Math.abs(key.air - state.air) < 0.08 &&
          key.up.dot(state.up) > 0.9992 &&
          key.depth > 0 === state.depth > 0 &&
          Math.abs(key.depth - state.depth) < 5 &&
          (!this.place || key.eye.distanceTo(state.eye) < 60 + 0.2 * Math.abs(state.alt))))
    )
      return;
    // Where the place itself is drawn (not on `low`), it is drawn at the end of the frame's preparations.
    if (this.place) {
      this.due ??= {...state, up: state.up.clone(), eye: state.eye.clone(), at: now};
      return;
    }
    if (!e.scene) {
      e.scene = new T.Scene();
      // The copy shares the dome's uniform objects, so it always shows the current sky.
      e.scene.add(new T.Mesh(new T.SphereGeometry(10, 32, 16), skyMaterial(this.uniforms, this.tier, true)));
    }
    this.cloudDome?.mirrored(e.scene, !this.sky.visible);
    e.generator ??= new T.PMREMGenerator(renderer);
    const target = e.generator.fromScene(e.scene, 0.03, 0.1, 100, {size: DETAIL[this.tier].environment});
    scene.environment = target.texture;
    e.target?.dispose();
    e.target = target;
    e.key = {...state, up: state.up.clone(), eye: state.eye.clone(), at: now};
  }
  /**
   * Draws the surroundings for the craft to mirror, a face a frame (all at once for a flight that begins).
   * Call when the frame's light is set, before it is drawn.
   */
  mirrorPlace(view: Omit<PlaceView, 'shown'>, world: T.Object3D, now = performance.now()): void {
    const late = now - this.lastFrame > 19;
    this.lastFrame = now;
    const {place, due, environment: e} = this;
    if (!place || (!due && !place.busy)) return;
    // On `medium` it waits for frames with time to spare (a machine that never has any gets a turn now and then).
    const spread = this.tier !== 'high' && e.key ? world : undefined;
    if (spread && late && ++this.waited % 12) return;
    // (the sun's shadow map of this flight has to be there first)
    if (!e.key && this.settling++ < 3) return;
    // Close to the ground most of what lies under a craft is its own shadow, and its lower half mirrors its
    // upper one: a dark patch straight below stands for both.
    const shade = this.underShade();
    shade.position.copy(view.camera.position).addScaledVector(this.uniforms.up.value, -1);
    shade.quaternion.setFromUnitVectors(WORLD_UP, this.uniforms.up.value);
    shade.visible = (due ?? e.key)?.alt !== undefined && Math.abs((due ?? e.key)?.alt ?? 1e9) < 120;
    if (!shade.parent) view.scene.add(shade);
    const shown = [world, shade],
      {cloudPass, cloudMapK, cloudNearK} = cloudView,
      clouds = [cloudPass.value, cloudMapK.value, cloudNearK.value];
    // The marched clouds are a picture of the main view: the faces draw the layer itself.
    cloudPass.value = cloudMapK.value = cloudNearK.value = 0;
    let map: T.Texture | null = null;
    if (due) {
      const first = !e.key;
      e.key = due;
      this.due = null;
      if (first) map = place.now({...view, shown});
      else place.start();
    }
    if (place.busy) map = place.step({...view, shown}, undefined, spread);
    if (map) view.scene.environment = map;
    shade.removeFromParent();
    [cloudPass.value, cloudMapK.value, cloudNearK.value] = clouds;
  }
  private under: T.Mesh | null = null;
  private underShade(): T.Mesh {
    if (this.under) return this.under;
    const mesh = new T.Mesh(
      new T.CircleGeometry(1.6, 40).rotateX(-Math.PI / 2),
      new T.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: T.DoubleSide,
        vertexShader:
          'varying vec2 vAt;void main(){vAt=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:
          'varying vec2 vAt;void main(){gl_FragColor=vec4(0.,0.,0.,.72*(1.-smoothstep(.35,1.55,length(vAt))));}'
      })
    );
    mesh.layers.set(MIRRORED_LAYER);
    mesh.renderOrder = 1000;
    return (this.under = mesh);
  }
  /** Ends a flight: the workshop's environment map and light colours come back. */
  leave(scene: T.Scene, light: T.Light, ambient: T.Light): void {
    const e = this.environment;
    this.clouds?.dispose();
    if (this.cloudScene) this.cloudScene.onBeforeRender = idle;
    this.cloudScene = null;
    if (e.saved) scene.environment = currentEnvironment(e.saved.map);
    this.place?.dispose();
    this.place = this.due = null;
    disposeUnder(this.under);
    this.under = null;
    e.target?.dispose();
    e.generator?.dispose();
    e.restored?.canvas.removeEventListener('webglcontextrestored', e.restored.listener);
    e.target = e.generator = e.key = e.saved = e.restored = null;
    light.color.copy(WORKSHOP_SUN);
    if (light.shadow) light.shadow.autoUpdate = true;
    ambient.color.set(0xc7e8ff);
    if (ambient instanceof T.HemisphereLight) {
      ambient.groundColor.set(0x414346);
      // (In a flight it stands along the local up: flight-lighting.ts.)
      ambient.position.set(0, 1, 0);
    }
  }
}
