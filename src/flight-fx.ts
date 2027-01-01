// Per-frame effects of a flight on top of the plume meshes: the light the exhaust casts, smoke (the ground
// cloud under a low engine and the trail behind a climbing one), the re-entry sheath with its sparks and
// the glow of hot parts, and the flash of an explosion. Reads the flight, writes only visuals.
//  - Everything runs on the flight's own clock (universalTime): a paused flight freezes the effects, and
//    under time warp nothing is emitted (what is in the air simply ages out).
//  - The objects live under the scene, not testWorld (buildTestWorld disposes what it does not know), and
//    are kept for the next flight: the two lights stay in the scene at intensity 0 so that igniting an
//    engine never changes the light count, which would recompile every lit material.
//  - Budgets (particles alive, emission rates) come from the render tier.
import * as T from 'three';
import type {Flight} from './core.js';
import {clearWake, updateWake} from './ship-wake.js';
import {bodyState, referenceBody} from './celestial.js';
import {hasAir, satelliteById, type SatelliteSurface} from './bodies.js';
import {groundHeight} from './terrain.js';
import {bodyAir} from './planet.js';
import {surfaceVelocity} from './surface-frame.js';
import {flightLight} from './flight-lighting.js';
import {SUNLIGHT} from './sunlight.js';
import {spec, typeOnly} from './catalog.js';
import {BurstPieces, Shock, burstPuffs, fireLight, type Burst} from './burst-fx.js';
import type {FailureEvent} from './failure-events.js';
import {BurstShow} from './burst-show.js';
import {blastsOf} from './grain-blast.js';
import {GrainScatter} from './grain-scatter.js';
import {readLivery} from './livery-plan.js';
import {fleet} from './fleet.js';
import type {RenderTier} from './render-quality.js';
import {sceneCore, objects} from './scene.js';
import {exhaust, debrisVisuals} from './flight-visuals.js';
import {failureEnvelope} from './failure-visuals.js';
import {
  isPlume,
  plumeBurnout,
  plumePower,
  plumeExpansion,
  plumeLight,
  releasePlume,
  setPlumeAmbient,
  setPlumeGain,
  updateEnginePlume,
  type PlumeMesh
} from './engine-plume.js';
import {CLOUD_NIGHT, cloudDay, cloudDaylight} from './cloud-air.js';
import {craftGlow} from './fx-glow.js';
import {landingDust, sweptDust} from './landing-dust.js';
import {FxParticles, particleSpawn} from './fx-particles.js';
import {warmPuffsInBackground} from './fx-noise.js';
import {
  ReentrySheath,
  clearPartGlow,
  fitShock,
  incandescence,
  setPartGlow,
  shockShape
} from './reentry-fx.js';
import {partPointToVessel} from './part-frame.js';
import {THERMAL} from './thermal.js';
import {entryGlow, hypersonic} from './entry-glow.js';

/** Particles alive at once and emitted per second (trail, ground cloud, re-entry sparks) by tier. */
const BUDGET: Record<RenderTier, {capacity: number; trail: number; ground: number; sparks: number}> = {
  // Few, large puffs: the fill a cloud costs is its screen area times its layers, and a puff shaded as
  // billows covers what a dozen small balls did. Rate × longest life (a solid motor's trail at speed:
  // ×1.5 puffs, ×4 life) stays below the capacity, or the ring buffer would eat the old end of the trail.
  low: {capacity: 512, trail: 18, ground: 12, sparks: 30},
  medium: {capacity: 1536, trail: 44, ground: 36, sparks: 70},
  high: {capacity: 3072, trail: 64, ground: 56, sparks: 160}
};
const SEA_LEVEL_DENSITY = 1.225;
/** Seconds a spent solid motor's casing keeps smoking. */
const SMOULDER = 5;

interface Effects {
  tier: RenderTier;
  particles: FxParticles;
  sheath: ReentrySheath;
  pieces: BurstPieces;
  shock: Shock;
  /** Grains that went off, and grains that only flew apart. */
  bursts: BurstShow;
  scatter: GrainScatter;
  /** Light of the burning engines, or of the newest explosion when that is brighter. */
  lamp: T.PointLight;
  /** The explosion's light as computed; not in the scene (every point light costs each lit pixel). */
  flash: T.PointLight;
}
// The smoke puffs take tens of milliseconds to bake: a little at a time between frames after boot, instead
// of all in the first frame of the first flight.
warmPuffsInBackground();
let effects: Effects | null = null,
  lastTime: number | null = null,
  clock = 0;
const emission = new WeakMap<T.Object3D, {trail: number; ground: number; lit: number; seen: number}>();
const seenBursts = new Set<string>();
let sparkDebt = 0,
  smoulderDebt = 0,
  glowActive = false,
  extentParts: Flight['parts'] | null = null;
const extent: {points: T.Vector3[]; centre: T.Vector3} = {points: [], centre: new T.Vector3()},
  entryShape = shockShape();

function create(): Effects {
  const {scene, pipeline} = sceneCore(),
    tier = pipeline.quality.tier,
    particles = new FxParticles(BUDGET[tier].capacity),
    sheath = new ReentrySheath(),
    pieces = new BurstPieces(tier),
    shock = new Shock(),
    bursts = new BurstShow(tier, document.getElementById('viewport')),
    scatter = new GrainScatter(tier),
    lamp = new T.PointLight('#ffffff', 0, 0, 2),
    flash = new T.PointLight('#ffd9a0', 0, 0, 2);
  scene.add(particles.mesh, sheath.mesh, pieces.group, shock.mesh, bursts.group, scatter.points, lamp);
  return {tier, particles, sheath, pieces, shock, bursts, scatter, lamp, flash};
}

const spawn = particleSpawn(),
  nozzle = new T.Vector3(),
  axis = new T.Vector3(),
  up = new T.Vector3(),
  air = new T.Vector3(),
  relative = new T.Vector3(),
  tangentA = new T.Vector3(),
  tangentB = new T.Vector3(),
  lampAt = new T.Vector3(),
  lampColor = new T.Color(),
  sunColor = new T.Color(),
  ambientColor = new T.Color(),
  greyColor = new T.Color(),
  local = new T.Vector3(),
  inverse = new T.Quaternion(),
  point = new T.Vector3(),
  side = new T.Vector3(),
  zero = new T.Vector3(),
  UNIT_X = new T.Vector3(1, 0, 0),
  UNIT_Y = new T.Vector3(0, 1, 0);
const SMOKE: Record<string, {color: readonly [number, number, number]; opacity: number}> = {
  kerosene: {color: [0.8, 0.78, 0.76], opacity: 0.55},
  hydrogen: {color: [0.95, 0.96, 0.98], opacity: 0.32},
  // Aluminium oxide: a thick, bright white trail.
  solid: {color: [0.9, 0.89, 0.87], opacity: 0.9}
};
/** The loose dust of the planets one can land on under air (linear). */
const RED_DUST = [0.62, 0.32, 0.18] as const,
  DIM_DUST = [0.5, 0.4, 0.29] as const;
/** The light from all sides under Oboro's cloud, on what the smoke's shader draws. */
function underCloud(high: number, mu: number): readonly [number, number, number] {
  const day = 1.4 * (cloudDay(mu) + CLOUD_NIGHT),
    [r, g, b] = cloudDaylight(high);
  return [r * day, g * day, b * day];
}
const smokeOf = (mesh: T.Object3D) => {
  const kind: unknown = mesh.userData.plume;
  return (typeof kind === 'string' ? SMOKE[kind] : undefined) ?? SMOKE.kerosene;
};
/** The light of air in the beam of a light drive. */
const BURNING_AIR = [1, 0.88, 0.94] as const;
const random = (from: number, to: number) => from + (to - from) * Math.random();

/** Every engine plume of the flight, burning or not. */
function allPlumes(): PlumeMesh[] {
  const list: PlumeMesh[] = exhaust.map(e => e.mesh);
  for (const group of debrisVisuals.values())
    if (group.visible)
      for (const o of group.children) {
        const flame: unknown = o.userData.debrisFlame;
        if (flame instanceof T.Object3D && isPlume(flame) && o.visible) list.push(flame);
      }
  return list;
}
/** The engines' plumes that burn this frame: the controlled vessel's and those of separated stages. */
function burningPlumes(): PlumeMesh[] {
  const list: PlumeMesh[] = [];
  for (const e of exhaust) if (e.mesh.visible) list.push(e.mesh);
  for (const group of debrisVisuals.values())
    if (group.visible)
      for (const o of group.children) {
        const flame: unknown = o.userData.debrisFlame;
        if (flame instanceof T.Object3D && isPlume(flame) && flame.visible && o.visible) list.push(flame);
      }
  return list;
}
/** Thrust (N) a burning plume stands for. */
function plumeThrust(mesh: PlumeMesh): number {
  const nominal: unknown = mesh.userData.nominalThrust;
  return (typeof nominal === 'number' ? nominal : 0) * plumePower(mesh);
}

const dusts = new WeakMap<SatelliteSurface, readonly [number, number, number]>();
/** The colour of a moon's loose dust (linear albedo). */
function dustOf(surface: SatelliteSurface): readonly [number, number, number] {
  let dust = dusts.get(surface);
  if (!dust) {
    const [r, g, b] = surface.tint[0],
      light = 6 * Math.min(0.35, surface.albedo[0]);
    dusts.set(surface, (dust = [r * light, g * light, b * light]));
  }
  return dust;
}

/** The longest a puff is drawn out along the trail, in its own sizes. */
const LONGEST_STREAK = 14;
/**
 * How much of a liquid engine's trail shows. High up and fast the puffs lie further apart than the longest streak
 * reaches: each was a white cloud that flashed for one picture under the flame. There the trail fades out; low down,
 * where the air is thick, it stands behind the craft whatever its speed. `apart`: from puff to puff, in puffs.
 */
export function trailShows(apart: number, haze: number): number {
  const loose = T.MathUtils.smoothstep(apart, LONGEST_STREAK * 0.4, LONGEST_STREAK),
    thin = 1 - T.MathUtils.smoothstep(haze, 0.3, 0.6);
  return 1 - loose * thin;
}
/**
 * Smoke of one burning engine for `dt` seconds: the trail it leaves in the air and, when the exhaust
 * reaches the ground, the cloud that spreads from where it lands. `share` is the engine's part of the
 * emission budget, `thick` the air density relative to sea level, `height` the nozzle's above the ground.
 */
function emitSmoke(
  fx: Effects,
  mesh: PlumeMesh,
  dt: number,
  share: number,
  thick: number,
  height: number,
  speed: number
): void {
  const budget = BUDGET[fx.tier],
    look = smokeOf(mesh),
    radius = mesh.scale.x,
    length = mesh.scale.y,
    power = plumePower(mesh),
    light = plumeLight(mesh),
    // A solid motor is the smokiest thing on a rocket: more puffs, born at the nozzle, that last.
    solid = mesh.userData.plume === 'solid',
    dense = solid ? 1.5 : 1,
    lasting = solid ? 2.3 : 1,
    long = fx.tier === 'low' ? 0.7 : fx.tier === 'medium' ? 0.8 : 1,
    // Clouds grow with the engine, by the root of its size: a big engine fills the pad, not the sky.
    scale = Math.sqrt(radius / 0.36);
  let debt = emission.get(mesh);
  if (!debt) emission.set(mesh, (debt = {trail: 0, ground: 0, lit: 0, seen: -1}));
  // Seconds this engine has burnt without a pause: ignition throws up most of the cloud at once.
  debt.lit = clock - debt.seen < 0.5 ? debt.lit + dt : 0;
  debt.seen = clock;
  const ignition = 1 + 4 * Math.max(0, 1 - debt.lit / 0.5);
  const haze = Math.min(1, thick ** 0.45);
  // Trail: left behind in the air, so it carries little of the vessel's speed and some of the jet's.
  const down = -axis.dot(up),
    // A liquid engine's flame reaches the ground clean; a solid motor smokes from the nozzle down.
    landing = !solid && down > 0.2 && height / down < length * 0.7,
    // Thin air thins the smoke (its opacity) more than it spaces the puffs out.
    rate = budget.trail * dense * share * (0.45 + 0.55 * haze) * (0.35 + 0.65 * power),
    // A vessel at speed strings its puffs out, far from the camera: they can last, and the trail stands
    // behind it for a kilometre. Near the pad they would pile up in front of the viewer instead.
    persist = 1 + Math.min(0.75, speed / 240);
  if (landing) debt.trail = 0;
  // Uneven emission: a steady rate would lay the puffs out like beads.
  else debt.trail += rate * dt * random(0.3, 1.7);
  for (; debt.trail >= 1; debt.trail--) {
    const back = Math.random() * dt;
    // Born narrow inside the flame's end, so the column starts where the flame stops; at speed the gap
    // to the next puff is closed by its streak, which reaches back along the trail only.
    const gap = speed / Math.max(4, rate);
    spawn.size = radius * random(1.7, 2.6);
    const column = solid ? 1 : trailShows((0.9 * gap) / (radius * 2.15), haze);
    if (column <= 0) continue;
    spawn.age = back;
    spawn.position
      .copy(nozzle)
      .addScaledVector(axis, length * (solid ? random(0.15, 0.5) : random(0.2, 0.55)))
      .addScaledVector(relative, -back);
    spawn.position.x += random(-1, 1) * radius;
    spawn.position.y += random(-1, 1) * radius;
    spawn.position.z += random(-1, 1) * radius;
    spawn.velocity.copy(relative).multiplyScalar(0.1).addScaledVector(axis, random(8, 26));
    spawn.velocity.x += random(-5, 5);
    spawn.velocity.y += random(-5, 5);
    spawn.velocity.z += random(-5, 5);
    spawn.drag = 2.2;
    // The column widens behind the vessel as it mixes with the air, a solid motor's most of all.
    spawn.endSize =
      spawn.size * 1.3 +
      (radius * random(3.5, 7.5) * (solid ? 1.4 : 1) + Math.min(20, speed * 0.025)) * (0.5 + 0.5 * haze);
    // In thin air smoke disperses sooner: a short dense trail, not a long ghost of faint balloons.
    spawn.life = random(3.2, 5.4) * long * lasting * persist * (0.4 + 0.6 * haze);
    spawn.color = look.color;
    spawn.opacity = Math.min(1, look.opacity * 1.2) * (0.7 + 0.3 * haze) * column;
    spawn.erosion = 0.3 * (1 - haze);
    // A jet's thin haze barely catches the flame.
    const warm = look.opacity / 0.55;
    spawn.glow = [light[0] * 0.5 * warm, light[1] * 0.34 * warm, light[2] * 0.2 * warm];
    // Cools within a few metres of the flame: further down the column is lit by the sky alone.
    // (Within a few metres whatever the speed: at a kilometre a second, a twentieth of a second is fifty.)
    spawn.cooling = 22 + 0.5 * speed;
    // Seen from a vessel that leaves them behind, young puffs smear into a continuous column: each
    // streak reaches over the next puff and a little further.
    spawn.stretch = Math.min(LONGEST_STREAK, Math.max(0.5, (0.9 * gap) / spawn.size));
    spawn.buoyancy = random(0.5, 2);
    fx.particles.spawn(spawn);
    spawn.age = 0;
  }
  // Ground cloud: where the exhaust lands it turns outward along the ground and billows up.
  const reach = 22 + 70 * radius;
  if (down < 0.2 || height / down > reach) {
    debt.ground = 0;
    return;
  }
  const distance = Math.max(0, height) / down,
    strength = 1 - distance / reach;
  debt.ground +=
    budget.ground *
    dense *
    share *
    Math.sqrt(strength) *
    (0.3 + 0.7 * power) *
    haze *
    ignition *
    dt *
    random(0.3, 1.7);
  for (; debt.ground >= 1; debt.ground--) {
    const angle = Math.random() * Math.PI * 2,
      // The jet turns along the ground and runs out fast, low and thin; it slows within a few metres,
      // where the smoke piles up, rolls over and rises. Some of it goes further than the rest.
      gust = Math.random(),
      outward = (9 + 27 * gust * gust) * (0.45 + strength) * Math.sqrt(0.3 + power) * scale;
    side.copy(tangentA).multiplyScalar(Math.cos(angle)).addScaledVector(tangentB, Math.sin(angle));
    spawn.position
      .copy(nozzle)
      .addScaledVector(axis, distance)
      .addScaledVector(side, scale * random(0.9, 3))
      .addScaledVector(up, 0.3);
    spawn.velocity.copy(side).multiplyScalar(outward).addScaledVector(up, random(0.2, 2.2));
    spawn.drag = random(2, 3.1);
    // Born small in the jet, grown large where it comes to rest (the shader makes one in ten several
    // times the others, and thinner).
    spawn.size = radius * random(2.8, 4.4);
    // The plain tier pays most per covered pixel: its cloud keeps the area it had (count x life x size^2).
    spawn.endSize =
      scale * random(1.9, 3.2) * (0.7 + 0.5 * strength) * (solid ? 1.5 : 1) * (fx.tier === 'low' ? 0.8 : 1);
    spawn.life = random(3, 5.4) * long;
    spawn.color = look.color;
    spawn.opacity = Math.min(1, look.opacity * 1.35);
    // What stays near the flame glows with it: the warm wash at the foot of a lift-off.
    const hot = strength * (1.6 - gust);
    spawn.glow = [light[0] * 0.5 * hot, light[1] * 0.3 * hot, light[2] * 0.2 * hot];
    spawn.cooling = 3.5;
    spawn.stretch = 0;
    spawn.erosion = 0;
    // What went furthest stays low; what stopped near the flame is hot and climbs.
    spawn.buoyancy = random(0.05, 0.35) + 1.1 * (1 - gust) * Math.random() ** 2;
    fx.particles.spawn(spawn);
  }
}

/** The sun on a cloud that may stand far from the craft. */
const burstSun = new T.Color();
const partColors = new Map<string, readonly T.Color[]>(),
  METAL = new T.Color('#a9adb0');
/** What the skin of a part is painted in, and bare metal. */
function colorsOf(paint: string | undefined): readonly T.Color[] {
  const key = paint ?? '';
  let colors = partColors.get(key);
  if (!colors) {
    const livery = readLivery(paint)?.livery;
    colors = livery
      ? [livery.base, livery.second, livery.accent].map(c => new T.Color(c)).concat(METAL)
      : [new T.Color('#dcdcd6'), METAL];
    if (partColors.size > 64) partColors.clear();
    partColors.set(key, colors);
  }
  return colors;
}
/** Shows the failures that have just happened, all together: they share what may be drawn. */
function showBursts(fx: Effects, flight: Flight, fresh: FailureEvent[], place: BurstPlace): void {
  const painted = fresh.length
    ? new Map(fleet(flight).flatMap(v => v.parts.map(p => [p.id, p] as const)))
    : null;
  const recent = (crowd = crowd.filter(t => clock - t < 0.6)).length + fresh.filter(e => e.fuel > 0).length;
  for (const e of fresh) {
    const part = painted?.get(e.partId),
      size = (spec(part ?? typeOnly(e.type)) ?? {size: [1, 1, 1]}).size,
      at = new T.Vector3(...e.position).addScaledVector(local.fromArray(e.velocity), place.time - e.time),
      burst: Burst = {
        at,
        velocity: local.clone().sub(place.air),
        fuel: e.effect === 'fuel-burst' ? e.fuel : 0,
        reach: Math.max(...size) / 2,
        girth: Math.max(0.15, Math.min(size[0], size[2]) / 2),
        thick: place.thick,
        up: place.up.clone(),
        height: at.dot(place.up) - place.ground,
        colors: colorsOf(part?.paint),
        share: 1 / Math.max(1, recent)
      };
    burstPuffs(fx.particles, fx.tier, burst);
    fx.pieces.add(burst, place.gravity);
    fx.shock.fire(burst);
    // (Burnt open, its grains are gone in a flash; knocked open they fly.)
    if (spec(typeOnly(e.type))?.grains && spec(typeOnly(e.type)).fuel && e.cause !== 'thermal')
      fx.scatter.open(at, local.fromArray(e.velocity));
    if (burst.fuel > 0) crowd.push(clock);
  }
}
interface BurstPlace {
  time: number;
  air: T.Vector3;
  thick: number;
  up: T.Vector3;
  /** Height of the ground along `up`, in the scene. */
  ground: number;
  gravity: number;
}
/** When fires were lit lately (this module's clock). */
let crowd: number[] = [];

/** Points on the vessel's hull in its own frame, for the glowing air to stand before (cached per part list). */
function vesselExtent(flight: Flight): readonly T.Vector3[] {
  if (extentParts !== flight.parts) {
    extentParts = flight.parts;
    extent.points.length = 0;
    extent.centre.set(0, 0, 0);
    for (const p of flight.parts) {
      const [x, y, z] = spec(p).size;
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 4;
        extent.points.push(
          partPointToVessel(p, [(Math.cos(a) * x) / 2, k < 8 ? y / 2 : -y / 2, (Math.sin(a) * z) / 2])
        );
      }
      extent.centre.add(partPointToVessel(p, [0, 0, 0]));
    }
    extent.centre.divideScalar(Math.max(1, flight.parts.length));
  }
  return extent.points;
}

/**
 * Updates every effect of the flight for the frame; call it once the vessels' objects are placed. Also
 * drives the controlled vessel's plume meshes (delivered thrust → length and brightness).
 */
export function updateFlightEffects(flight: Flight): void {
  const fx = (effects ??= create()),
    {camera, sun, pipeline} = sceneCore(),
    // Thin new emissions only: existing puffs age out naturally when the budget changes.
    smokeRate = pipeline.lightEffects ? 0.6 : 1,
    time = flight.universalTime,
    step = lastTime === null ? 0 : time - lastTime,
    dt = Math.min(0.1, Math.max(0, step)),
    // A warped or rewound clock: let the cloud age, emit nothing.
    steady = step > 0 && step < 0.25,
    before = lastTime;
  fx.lamp.visible = true;
  updateWake(flight, sceneCore().scene, camera.position);
  lastTime = time;
  clock += dt;
  const body = referenceBody(flight.pos, time),
    centre = bodyState(body, time).position,
    height = up.copy(flight.pos).sub(centre).length() - body.radius,
    // The ground under the craft, from the body's centre.
    level = body.radius + groundHeight(flight.pos, time, body),
    gas = hasAir(body) ? (flight.telemetry.atmosphere ?? bodyAir(body, height)) : null,
    pressure = gas?.pressure ?? 0,
    thick = (gas?.density ?? 0) / SEA_LEVEL_DENSITY;
  up.normalize();
  air.copy(surfaceVelocity(flight.pos, time, body));
  relative.copy(flight.vel).sub(air);
  const speed = relative.length();
  // Ground under the vessel: sea level of the body (the pad and the runway lie on it).
  setPlumeAmbient(clock, pressure, point.copy(centre).addScaledVector(up, level), up);
  const gain = pipeline.hdr ? 1 : 0.5;
  setPlumeGain(gain);
  for (const e of exhaust) updateEnginePlume(e.mesh, flight.engineThrust.get(e.id) || 0, flight.crashed);

  const {particles, lamp, flash, sheath} = fx;
  if (step > 1 || step < 0) particles.clear();
  particles.advance(dt, air);
  if (particles.origin.distanceToSquared(flight.pos) > 4000 ** 2) particles.rebase(flight.pos);

  const surface = satelliteById(body.id)?.surface,
    look = surface?.look,
    // The dust of a body without air.
    ground = surface && !hasAir(body) ? dustOf(surface) : null;
  landingDust(particles, fx.tier, flight, {
    dt,
    steady,
    relative,
    up,
    height: height + body.radius - level,
    thick,
    colour: look === 'red' ? RED_DUST : look === 'cloud' ? DIM_DUST : null,
    glow: look === 'cloud' ? underCloud(height, up.dot(SUNLIGHT)) : undefined
  });

  // Exhaust: one light for all engines at their thrust-weighted middle, and their smoke.
  const plumes = burningPlumes();
  let thrust = 0,
    dim = 0;
  lampAt.set(0, 0, 0);
  lampColor.setRGB(0, 0, 0);
  for (const mesh of plumes) thrust += plumeThrust(mesh);
  tangentA.crossVectors(up, Math.abs(up.x) < 0.9 ? point.set(1, 0, 0) : point.set(0, 0, 1)).normalize();
  tangentB.crossVectors(up, tangentA);
  for (const mesh of plumes) {
    const weight = thrust > 0 ? plumeThrust(mesh) / thrust : 0,
      jet = mesh.userData.plume === 'jet',
      // Light leaves no smoke and stirs nothing by itself. The air in its way burns white; without air a face glows red.
      beam = mesh.userData.plume === 'light',
      burning = beam ? 1 - plumeExpansion(pressure) : 0,
      light = burning > 0.02 ? BURNING_AIR : plumeLight(mesh);
    mesh.updateWorldMatrix(true, false);
    nozzle.setFromMatrixPosition(mesh.matrixWorld);
    axis.setFromMatrixColumn(mesh.matrixWorld, 1).normalize().negate();
    // A jet's flame is inside its pipe: its light stays at the nozzle.
    lampAt
      .addScaledVector(nozzle, weight)
      .addScaledVector(axis, weight * (beam ? 4 : mesh.scale.y * (jet ? 0.03 : 0.18)));
    dim += weight * (beam ? 0.03 + 3 * burning : jet ? 0.3 : mesh.userData.plume === 'solid' ? 1.5 : 1);
    lampColor.r += light[0] * weight;
    lampColor.g += light[1] * weight;
    lampColor.b += light[2] * weight;
    if (steady && !beam && weight > 0 && ground && thick < 0.004 && axis.dot(up) < -0.5)
      sweptDust(particles, fx.tier, {
        dt: dt * weight,
        up,
        nozzle,
        height: nozzle.dot(up) - centre.dot(up) - level,
        thrust,
        colour: ground,
        // (By night the flame alone shows it.)
        light: 0.2 + 0.8 * T.MathUtils.smoothstep(up.dot(SUNLIGHT), -0.02, 0.1)
      });
    // (A jet leaves no smoke to see: its near-clear haze was paid for in every frame and showed in none.)
    if (steady && thick > 0.004 && !jet && !beam)
      emitSmoke(fx, mesh, dt, weight * smokeRate, thick, nozzle.dot(up) - centre.dot(up) - level, speed);
  }
  // A spent solid motor smoulders: thin smoke drifts from the casing for a few seconds.
  if (steady && thick > 0.004)
    for (const mesh of allPlumes()) {
      const spent = plumeBurnout(mesh);
      if (spent === null || spent > SMOULDER) continue;
      smoulderDebt +=
        smokeRate * BUDGET[fx.tier].trail * 0.2 * (1 - spent / SMOULDER) * Math.min(1, thick ** 0.45) * dt;
      mesh.updateWorldMatrix(true, false);
      nozzle.setFromMatrixPosition(mesh.matrixWorld);
      axis.setFromMatrixColumn(mesh.matrixWorld, 1).normalize().negate();
      for (; smoulderDebt >= 1; smoulderDebt--) {
        spawn.position.copy(nozzle).addScaledVector(relative, -Math.random() * dt);
        spawn.velocity.copy(relative).multiplyScalar(0.1).addScaledVector(axis, random(2, 8));
        spawn.drag = 2;
        // Never wider than the casing by much: the way to the next puff is closed by its streak, or stays open. (Made
        // as large as that way, one wisp behind a fast casing was a cloud of fifty metres, torn into a honeycomb.)
        spawn.size = mesh.scale.x * random(0.8, 1.6);
        spawn.endSize = spawn.size + mesh.scale.x * random(2, 4);
        spawn.life = random(3, 6);
        spawn.color = SMOKE.solid.color;
        spawn.opacity = 0.4 * (1 - spent / SMOULDER);
        spawn.glow = [0, 0, 0];
        spawn.cooling = 0;
        spawn.stretch = Math.min(40, 5 + speed / 15);
        spawn.erosion = 0;
        spawn.buoyancy = random(0.3, 1.2);
        fx.particles.spawn(spawn);
      }
    }
  const vacuum = plumeExpansion(pressure),
    flicker = 0.86 + 0.09 * Math.sin(clock * 41) + 0.05 * Math.sin(clock * 97 + 1);
  // Compressed and capped: thirty large engines must not outshine the sun a hundredfold.
  lamp.intensity =
    thrust > 0 ? Math.min(1800, 42 * (thrust / 1000) ** 0.6 * dim) * (1 - 0.6 * vacuum) * flicker : 0;
  if (thrust > 0) {
    lamp.position.copy(lampAt);
    lamp.color.copy(lampColor);
  }

  // Explosions: the light of the brightest fire, and what flies when one has just begun.
  let brightest = 0;
  const fresh: FailureEvent[] = [];
  for (const vessel of fleet(flight))
    for (const event of vessel.failureEvents ?? []) {
      // (Of what is vapour there are no pieces to be seen.)
      if (blastsOf(flight).some(b => b.vapour.has(event.partId))) continue;
      const envelope = failureEnvelope(event, time);
      if (!envelope.alive) continue;
      // (A craft that lights a light drive in the air is gone before one has seen it burn: what is seen is the flash.)
      const byLight = event.origin?.by === 'light' && thick > 0.0005,
        glare =
          event.effect === 'fuel-burst'
            ? fireLight(event.fuel, envelope.age)
            : byLight
              ? 9000 * Math.exp(-4 * envelope.age)
              : 0;
      if (glare > brightest) {
        brightest = glare;
        // (It stays behind with the fire, which the air stops.)
        flash.position
          .fromArray(event.position)
          .addScaledVector(
            local.fromArray(event.velocity).lerp(air, Math.min(1, thick * envelope.age)),
            envelope.age
          );
      }
      if (steady && envelope.age < 0.3 && !seenBursts.has(event.id)) {
        if (seenBursts.size > 256) seenBursts.clear();
        seenBursts.add(event.id);
        fresh.push(event);
      }
    }
  if (fresh.length)
    showBursts(fx, flight, fresh, {
      time,
      air,
      thick,
      up,
      ground: centre.dot(up) + level,
      gravity: body.mu / Math.max(1, level) ** 2
    });
  if (step > 1 || step < 0) {
    fx.pieces.clear();
    fx.shock.clear();
    fx.scatter.clear();
  }
  fx.pieces.update(dt, air, steady && thick > 0.01 ? particles : null);
  fx.shock.update(dt, air);
  fx.scatter.update(dt, {
    ...{up, air, thick, gain},
    pull: body.mu / Math.max(1, height + body.radius) ** 2,
    pixels: pipeline.renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360))
  });
  flash.intensity = brightest;

  // Re-entry: the sheath and sparks follow the highest heat flux on the vessel; parts glow by temperature.
  const readings = flight.telemetry.thermal?.parts;
  let flux = 0,
    hottest = 0;
  if (readings && !flight.crashed)
    for (const r of readings.values()) {
      if (r.flux > flux) flux = r.flux;
      if (r.temperature > hottest) hottest = r.temperature;
    }
  const climb = relative.dot(up),
    heat = entryGlow(flux, speed, climb);
  if (heat > 0.01) {
    const direction = side.copy(relative).divideScalar(speed);
    local.copy(direction).applyQuaternion(inverse.copy(flight.q).invert());
    fitShock(entryShape, vesselExtent(flight), extent.centre, local);
    const {front, back, radius} = entryShape;
    point.copy(extent.centre).applyQuaternion(flight.q).add(flight.pos);
    sheath.update(point, flight.q, entryShape, heat, speed, clock, gain);
    if (steady) {
      sparkDebt += BUDGET[fx.tier].sparks * heat * dt;
      for (; sparkDebt >= 1; sparkDebt--) {
        const angle = Math.random() * Math.PI * 2,
          ring = radius * random(0.5, 1.1);
        tangentA.crossVectors(direction, Math.abs(direction.y) < 0.9 ? UNIT_Y : UNIT_X);
        tangentA.normalize();
        tangentB.crossVectors(direction, tangentA);
        spawn.position
          .copy(point)
          .addScaledVector(direction, random(-back, front))
          .addScaledVector(tangentA, Math.cos(angle) * ring)
          .addScaledVector(tangentB, Math.sin(angle) * ring);
        spawn.velocity.copy(relative).multiplyScalar(random(0.72, 0.95));
        spawn.velocity.addScaledVector(tangentA, Math.cos(angle) * random(0, 25));
        spawn.velocity.addScaledVector(tangentB, Math.sin(angle) * random(0, 25));
        spawn.drag = random(1.5, 4);
        // Hair-thin, short, uneven, orange: glowing flecks torn off the hull. Wider or whiter, the one or
        // two in view read as a stray lens-shaped blob beside the vessel instead of as sparks.
        spawn.size = random(0.005, 0.013) * (1 + radius * 0.2);
        spawn.endSize = spawn.size * 0.3;
        spawn.life = random(0.1, 0.28);
        spawn.color = [0, 0, 0];
        spawn.opacity = 0;
        spawn.glow = [random(3, 6) * heat, random(1, 2.2) * heat, random(0.15, 0.5) * heat];
        spawn.cooling = 3;
        spawn.stretch = random(24, 60);
        spawn.erosion = 0;
        spawn.buoyancy = 0;
        fx.particles.spawn(spawn);
      }
    }
  } else sheath.hide();
  // Skin temperature: the part's own, or what the flux alone would hold a surface at (radiative balance),
  // whichever shows more; the latter discounted since only the windward skin sees it.
  const skin = 0.5 * hypersonic(speed, climb) * (flux / (THERMAL.emissivity * THERMAL.sigma)) ** 0.25;
  if (readings && (glowActive || incandescence(Math.max(hottest, skin)) > 0)) {
    glowActive = false;
    for (const [id, r] of readings) {
      const object = objects.get(id);
      if (!object) continue;
      const balance =
          0.5 *
          hypersonic(speed, climb) *
          (Math.max(0, r.flux) / (THERMAL.emissivity * THERMAL.sigma)) ** 0.25,
        level = flight.crashed ? 0 : incandescence(Math.max(r.temperature, balance));
      setPartGlow(object, level);
      if (level >= 0.02) glowActive = true;
    }
  }

  // Lighting of the smoke: the scene's own sun and sky light, as the scenery set them this frame.
  // The scenery keeps the sun lit for the far side of the planet too: smoke near the ground is in the
  // planet's shadow once the sun is below the local horizon.
  const daylight = T.MathUtils.smoothstep(up.dot(SUNLIGHT), -0.12, 0.08);
  sunColor.copy(sun.color).multiplyScalar(sun.intensity * 0.62 * daylight);
  ambientColor
    // (As the sky gives it: not the light that lets one see the craft by night.)
    .copy(flightLight.sky)
    .lerp(flightLight.ground, 0.4)
    .multiplyScalar(0.75);
  // At night the sky light on smoke is dim and grey: only the flame colours the column, and only near it.
  const grey = (ambientColor.r + ambientColor.g + ambientColor.b) / 3;
  ambientColor
    .lerp(greyColor.setRGB(grey, grey, grey * 1.1), 1 - daylight)
    .multiplyScalar(0.18 + 0.82 * daylight);
  // Moonlit floor: without it night smoke is lit by the flame alone and reads orange however far it is.
  ambientColor.r += 0.028 * (1 - daylight);
  ambientColor.g += 0.034 * (1 - daylight);
  ambientColor.b += 0.05 * (1 - daylight);
  // (The shader gives the sky's light more weight than it had, for daylight: the night keeps its level.)
  ambientColor.multiplyScalar(0.45 + 0.55 * daylight);
  // Without the HDR path the puffs are tone-mapped one by one and blended in display space, where sunlit
  // white smoke clips and loses its form: it is lit a little lower there.
  if (!pipeline.hdr) {
    sunColor.multiplyScalar(0.5);
    ambientColor.multiplyScalar(0.72);
  }
  lampColor.multiplyScalar(lamp.intensity * 0.1);
  if (flash.intensity > 0) {
    // One lamp for the scene and the particle shader: whichever light is stronger.
    if (flash.intensity > lamp.intensity) {
      lampAt.copy(flash.position);
      lampColor.copy(flash.color).multiplyScalar(flash.intensity * 0.16);
      lamp.position.copy(flash.position);
      lamp.color.copy(flash.color);
      lamp.intensity = flash.intensity;
    }
  }
  const burst = fx.bursts.update({
    ...{bursts: blastsOf(flight), time, last: before, craft: flight.pos, body, camera, gain},
    sun: burstSun.copy(sun.color).multiplyScalar(sun.intensity * (pipeline.hdr ? 0.62 : 0.31)),
    now: performance.now() / 1000
  });
  if (burst && burst.intensity > lamp.intensity) {
    lamp.position.copy(burst.position);
    lamp.color.setRGB(1, 1, 1);
    lamp.intensity = burst.intensity;
  }
  craftGlow
    .copy(lamp.color)
    .multiplyScalar(Math.min(1.1, lamp.intensity / 1600))
    .add(greyColor.setRGB(1.5 * heat, 0.62 * heat, 0.24 * heat));
  // The camera follows the vessel, so sparks streak by its velocity through the air.
  particles.commit(
    camera,
    up,
    particles.origin.dot(up) - centre.dot(up) - level,
    speed > 20 ? relative : zero,
    SUNLIGHT,
    sunColor,
    ambientColor,
    lampAt,
    lampColor,
    pipeline.sceneDepthReadableInScene ? pipeline.sceneDepth : null,
    gain * gain
  );
}

/**
 * Ends the effects of the flight that is being left or rebuilt: releases the controlled vessel's plumes,
 * gives glowing parts their materials back and empties the air. The effect objects stay for the next flight.
 */
export function releaseFlightEffects(): void {
  for (const e of exhaust) releasePlume(e.mesh);
  exhaust.length = 0;
  clearPartGlow();
  clearWake();
  glowActive = false;
  extentParts = null;
  lastTime = null;
  sparkDebt = 0;
  seenBursts.clear();
  crowd = [];
  craftGlow.setRGB(0, 0, 0);
  if (!effects) return;
  effects.particles.clear();
  effects.sheath.hide();
  effects.pieces.clear();
  effects.shock.clear();
  effects.bursts.clear();
  effects.scatter.clear();
  effects.lamp.intensity = 0;
  effects.flash.intensity = 0;
  // (Out of the hall: another number of lights is another program for everything in it.)
  effects.lamp.visible = false;
}
