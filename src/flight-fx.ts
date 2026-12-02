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
import {bodyState, referenceBody} from './celestial.js';
import {atmosphere} from './planet.js';
import {surfaceVelocity} from './surface-frame.js';
import {SUN_DIRECTION} from './power.js';
import {PARTS} from './catalog.js';
import {fleet} from './fleet.js';
import type {RenderTier} from './render-quality.js';
import {sceneCore, objects} from './scene.js';
import {exhaust, debrisVisuals} from './flight-visuals.js';
import {failureEnvelope} from './failure-visuals.js';
import {
  isPlume,
  plumeBurnout,
  plumeExpansion,
  plumeLight,
  releasePlume,
  setPlumeAmbient,
  setPlumeGain,
  updateEnginePlume,
  type PlumeMesh
} from './engine-plume.js';
import {FxParticles, particleSpawn} from './fx-particles.js';
import {ReentrySheath, clearPartGlow, incandescence, setPartGlow} from './reentry-fx.js';
import {THERMAL} from './thermal.js';

/** Particles alive at once and emitted per second (trail, ground cloud, re-entry sparks) by tier. */
const BUDGET: Record<RenderTier, {capacity: number; trail: number; ground: number; sparks: number}> = {
  low: {capacity: 512, trail: 30, ground: 26, sparks: 30},
  medium: {capacity: 1536, trail: 60, ground: 64, sparks: 70},
  high: {capacity: 3072, trail: 120, ground: 110, sparks: 160}
};
/** Heat flux (W/m²) at which the sheath starts to show and at which it is at full strength. */
const SHEATH_FLUX = [25e3, 320e3] as const;
const SEA_LEVEL_DENSITY = 1.225;
/** Speeds through the air (m/s) between which the plasma effects fade in. */
const HYPERSONIC = [1300, 1900] as const;
/** Climb rates (m/s) between which the plasma effects fade out. */
const CLIMB = [20, 120] as const;
/** Seconds a spent solid motor's casing keeps smoking. */
const SMOULDER = 5;

interface Effects {
  tier: RenderTier;
  particles: FxParticles;
  sheath: ReentrySheath;
  /** Light of the burning engines, or of the newest explosion when that is brighter. */
  lamp: T.PointLight;
  /** The explosion's light as computed; not in the scene (every point light costs each lit pixel). */
  flash: T.PointLight;
}
let effects: Effects | null = null,
  lastTime: number | null = null,
  clock = 0;
const emission = new WeakMap<T.Object3D, {trail: number; ground: number}>();
const seenBursts = new Set<string>();
let sparkDebt = 0,
  smoulderDebt = 0,
  glowActive = false,
  extentParts: Flight['parts'] | null = null;
const extent: {center: T.Vector3; radius: number}[] = [];

function create(): Effects {
  const {scene, pipeline} = sceneCore(),
    tier = pipeline.quality.tier,
    particles = new FxParticles(BUDGET[tier].capacity),
    sheath = new ReentrySheath(),
    lamp = new T.PointLight('#ffffff', 0, 0, 2),
    flash = new T.PointLight('#ffd9a0', 0, 0, 2);
  scene.add(particles.mesh, sheath.mesh, lamp);
  return {tier, particles, sheath, lamp, flash};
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
  solid: {color: [0.95, 0.94, 0.92], opacity: 0.9},
  jet: {color: [0.6, 0.6, 0.62], opacity: 0.06}
};
const smokeOf = (mesh: T.Object3D) => {
  const kind: unknown = mesh.userData.plume;
  return (typeof kind === 'string' ? SMOKE[kind] : undefined) ?? SMOKE.kerosene;
};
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
  const nominal: unknown = mesh.userData.nominalThrust,
    power: unknown = mesh.material.uniforms.uPower.value;
  return (typeof nominal === 'number' ? nominal : 0) * (typeof power === 'number' ? power : 0);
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
    power: number = mesh.material.uniforms.uPower.value,
    light = plumeLight(mesh),
    // A solid motor is the smokiest thing on a rocket: more puffs, born at the nozzle, that last.
    solid = mesh.userData.plume === 'solid',
    dense = solid ? 1.7 : 1,
    lasting = solid ? 2.3 : 1,
    long = fx.tier === 'low' ? 0.6 : fx.tier === 'medium' ? 0.8 : 1,
    // Clouds grow with the engine, by the root of its size: a big engine fills the pad, not the sky.
    scale = Math.sqrt(radius / 0.36);
  let debt = emission.get(mesh);
  if (!debt) emission.set(mesh, (debt = {trail: 0, ground: 0}));
  const haze = Math.min(1, thick ** 0.45);
  // Trail: left behind in the air, so it carries little of the vessel's speed and some of the jet's.
  const down = -axis.dot(up),
    landing = down > 0.2 && height / down < length * 1.2;
  if (landing) debt.trail = 0;
  // Uneven emission: a steady rate would lay the puffs out like beads.
  else debt.trail += budget.trail * dense * share * haze * (0.35 + 0.65 * power) * dt * random(0.3, 1.7);
  for (; debt.trail >= 1; debt.trail--) {
    const back = Math.random() * dt;
    spawn.position
      .copy(nozzle)
      .addScaledVector(axis, length * (solid ? random(0.1, 0.6) : random(0.45, 0.8)))
      .addScaledVector(relative, -back);
    spawn.position.x += random(-1, 1) * radius;
    spawn.position.y += random(-1, 1) * radius;
    spawn.position.z += random(-1, 1) * radius;
    spawn.velocity.copy(relative).multiplyScalar(0.12).addScaledVector(axis, random(25, 70));
    spawn.velocity.x += random(-4, 4);
    spawn.velocity.y += random(-4, 4);
    spawn.velocity.z += random(-4, 4);
    spawn.drag = 2.2;
    // Puffs at least as large as the gap the vessel's speed leaves between them: a continuous column.
    spawn.size = Math.max(radius * random(1.6, 2.4), (1.1 * speed) / (budget.trail * dense * share + 1));
    // A fast vessel spaces its puffs out: they grow to close the gaps.
    spawn.endSize = spawn.size + radius * random(2.5, 4.5) * (solid ? 1.5 : 1) + Math.min(14, speed * 0.012);
    spawn.life = random(2.6, 4.4) * long * lasting;
    spawn.color = look.color;
    spawn.opacity = look.opacity * 0.8 * (0.25 + 0.75 * haze);
    // A jet's thin haze barely catches the flame.
    const warm = look.opacity / 0.55;
    spawn.glow = [light[0] * 0.5 * warm, light[1] * 0.34 * warm, light[2] * 0.2 * warm];
    // Cools within a few metres of the flame: further down the column is lit by the sky alone.
    spawn.cooling = 22;
    // Seen from a vessel that leaves them behind, young puffs smear into a continuous column.
    spawn.stretch = 5;
    spawn.buoyancy = random(0.5, 2);
    fx.particles.spawn(spawn);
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
    budget.ground * share * Math.sqrt(strength) * (0.3 + 0.7 * power) * haze * dt * random(0.3, 1.7);
  for (; debt.ground >= 1; debt.ground--) {
    const angle = Math.random() * Math.PI * 2,
      outward = random(4, 13) * (0.45 + strength) * Math.sqrt(0.3 + power) * scale;
    side.copy(tangentA).multiplyScalar(Math.cos(angle)).addScaledVector(tangentB, Math.sin(angle));
    spawn.position
      .copy(nozzle)
      .addScaledVector(axis, distance)
      .addScaledVector(side, scale * random(0.8, 2.6))
      .addScaledVector(up, 0.4);
    spawn.velocity.copy(side).multiplyScalar(outward).addScaledVector(up, random(0.2, 1.6));
    spawn.drag = random(1, 1.5);
    // Many small puffs, not a few large ones: their overlap hides the sprite, at less fill.
    spawn.size = radius * random(1.4, 2.2);
    spawn.endSize = 1.5 * scale * random(0.75, 1.3);
    spawn.life = random(3, 5) * long;
    spawn.color = look.color;
    spawn.opacity = look.opacity * 0.45;
    spawn.glow = [light[0] * 0.5 * strength, light[1] * 0.3 * strength, light[2] * 0.2 * strength];
    spawn.cooling = 5;
    spawn.stretch = 0;
    // Kept low: the cloud hugs the pad and rolls outward instead of rising into the view.
    spawn.buoyancy = random(0.05, 0.6);
    fx.particles.spawn(spawn);
  }
}

/** Fire, smoke and sparks of a fuel explosion at `at`, moving with `velocity` relative to the air. */
function emitBurst(fx: Effects, at: T.Vector3, velocity: T.Vector3, radius: number): void {
  const count = fx.tier === 'low' ? 0.4 : fx.tier === 'medium' ? 0.7 : 1;
  for (let i = 0; i < 26 * count; i++) {
    side.set(random(-1, 1), random(-1, 1), random(-1, 1)).normalize();
    spawn.position.copy(at).addScaledVector(side, radius * 0.15);
    spawn.velocity.copy(velocity).addScaledVector(side, radius * random(0.6, 2.4));
    spawn.drag = random(1.6, 2.6);
    spawn.size = radius * random(0.15, 0.25);
    spawn.endSize = radius * random(0.5, 0.85);
    spawn.life = random(3, 6.5);
    spawn.color = [0.16, 0.15, 0.14];
    spawn.opacity = 0.8;
    spawn.glow = [random(5, 7.5), random(2, 3.2), random(0.4, 0.8)];
    spawn.cooling = random(1.6, 3);
    spawn.stretch = 0;
    spawn.buoyancy = random(1, 4);
    fx.particles.spawn(spawn);
  }
  for (let i = 0; i < 70 * count; i++) {
    side.set(random(-1, 1), random(-1, 1), random(-1, 1)).normalize();
    spawn.position.copy(at);
    spawn.velocity.copy(velocity).addScaledVector(side, radius * random(6, 22));
    spawn.drag = random(0.5, 1.4);
    spawn.size = random(0.04, 0.1) * (1 + radius * 0.15);
    spawn.endSize = spawn.size * 0.4;
    spawn.life = random(0.7, 2.2);
    spawn.color = [0, 0, 0];
    spawn.opacity = 0;
    spawn.glow = [9, random(4, 6), random(1, 2)];
    spawn.cooling = 1.2;
    spawn.stretch = 14;
    spawn.buoyancy = -random(1, 5);
    fx.particles.spawn(spawn);
  }
}

/** Where the vessel's parts are in its own frame, for the sheath to wrap around (cached per part list). */
function vesselExtent(flight: Flight): typeof extent {
  if (extentParts !== flight.parts) {
    extentParts = flight.parts;
    extent.length = 0;
    for (const p of flight.parts) {
      const size = PARTS[p.type].size;
      extent.push({center: new T.Vector3(...p.p), radius: Math.hypot(...size) * 0.5});
    }
  }
  return extent;
}

/**
 * Updates every effect of the flight for the frame; call it once the vessels' objects are placed. Also
 * drives the controlled vessel's plume meshes (delivered thrust → length and brightness).
 */
export function updateFlightEffects(flight: Flight): void {
  const fx = (effects ??= create()),
    {camera, sun, ambient, pipeline} = sceneCore(),
    time = flight.universalTime,
    step = lastTime === null ? 0 : time - lastTime,
    dt = Math.min(0.1, Math.max(0, step)),
    // A warped or rewound clock: let the cloud age, emit nothing.
    steady = step > 0 && step < 0.25;
  lastTime = time;
  clock += dt;
  const body = referenceBody(flight.pos, time),
    centre = bodyState(body, time).position,
    height = up.copy(flight.pos).sub(centre).length() - body.radius,
    gas = body.id === 'planet' ? (flight.telemetry.atmosphere ?? atmosphere(height)) : null,
    pressure = gas?.pressure ?? 0,
    thick = (gas?.density ?? 0) / SEA_LEVEL_DENSITY;
  up.normalize();
  air.copy(surfaceVelocity(flight.pos, time, body));
  relative.copy(flight.vel).sub(air);
  const speed = relative.length();
  // Ground under the vessel: sea level of the body (the pad and the runway lie on it).
  setPlumeAmbient(clock, pressure, point.copy(centre).addScaledVector(up, body.radius), up);
  const gain = pipeline.hdr ? 1 : 0.5;
  setPlumeGain(gain);
  for (const e of exhaust) updateEnginePlume(e.mesh, flight.engineThrust.get(e.id) || 0, flight.crashed);

  const {particles, lamp, flash, sheath} = fx;
  if (step > 1 || step < 0) particles.clear();
  particles.advance(dt, air);
  if (particles.origin.distanceToSquared(flight.pos) > 4000 ** 2) particles.rebase(flight.pos);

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
      light = plumeLight(mesh);
    mesh.updateWorldMatrix(true, false);
    nozzle.setFromMatrixPosition(mesh.matrixWorld);
    axis.setFromMatrixColumn(mesh.matrixWorld, 1).normalize().negate();
    // A jet's flame is inside its pipe: its light stays at the nozzle.
    lampAt.addScaledVector(nozzle, weight).addScaledVector(axis, weight * mesh.scale.y * (jet ? 0.03 : 0.18));
    dim += weight * (jet ? 0.3 : mesh.userData.plume === 'solid' ? 1.5 : 1);
    lampColor.r += light[0] * weight;
    lampColor.g += light[1] * weight;
    lampColor.b += light[2] * weight;
    if (steady && thick > 0.004)
      emitSmoke(fx, mesh, dt, weight, thick, nozzle.dot(up) - centre.dot(up) - body.radius, speed);
  }
  // A spent solid motor smoulders: thin smoke drifts from the casing for a few seconds.
  if (steady && thick > 0.004)
    for (const mesh of allPlumes()) {
      const spent = plumeBurnout(mesh);
      if (spent === null || spent > SMOULDER) continue;
      smoulderDebt += BUDGET[fx.tier].trail * 0.2 * (1 - spent / SMOULDER) * Math.min(1, thick ** 0.45) * dt;
      mesh.updateWorldMatrix(true, false);
      nozzle.setFromMatrixPosition(mesh.matrixWorld);
      axis.setFromMatrixColumn(mesh.matrixWorld, 1).normalize().negate();
      for (; smoulderDebt >= 1; smoulderDebt--) {
        spawn.position.copy(nozzle).addScaledVector(relative, -Math.random() * dt);
        spawn.velocity.copy(relative).multiplyScalar(0.1).addScaledVector(axis, random(2, 8));
        spawn.drag = 2;
        spawn.size = Math.max(
          mesh.scale.x * random(0.8, 1.2),
          (1.1 * speed) / (BUDGET[fx.tier].trail * 0.2 + 1)
        );
        spawn.endSize = spawn.size + mesh.scale.x * random(2, 4);
        spawn.life = random(3, 6);
        spawn.color = SMOKE.solid.color;
        spawn.opacity = 0.4 * (1 - spent / SMOULDER);
        spawn.glow = [0, 0, 0];
        spawn.cooling = 0;
        spawn.stretch = 5;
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

  // Explosions: a flash of light and a burst of fire for the newest fuel fire.
  let brightest = 0;
  for (const vessel of fleet(flight))
    for (const event of vessel.failureEvents ?? []) {
      if (event.effect !== 'fuel-burst') continue;
      const envelope = failureEnvelope(event, time);
      if (!envelope.alive) continue;
      point.fromArray(event.position).addScaledVector(local.fromArray(event.velocity), envelope.age);
      const glare = envelope.flash ** 2 * envelope.radius;
      if (glare > brightest) {
        brightest = glare;
        flash.position.copy(point);
      }
      if (steady && envelope.age < 0.3 && !seenBursts.has(event.id)) {
        seenBursts.add(event.id);
        if (seenBursts.size > 256) seenBursts.clear();
        emitBurst(fx, point, local.sub(air), envelope.radius);
      }
    }
  flash.intensity = 60 * brightest;

  // Re-entry: the sheath and sparks follow the highest heat flux on the vessel; parts glow by temperature.
  const readings = flight.telemetry.thermal?.parts;
  let flux = 0,
    hottest = 0;
  if (readings && !flight.crashed)
    for (const r of readings.values()) {
      if (r.flux > flux) flux = r.flux;
      if (r.temperature > hottest) hottest = r.temperature;
    }
  // Air glows only behind a strong shock: plasma belongs to hypersonic flight. The thermal model's flux is
  // also high at an ascent's maximum dynamic pressure (dense air, Mach 1–3), where a real rocket shows no
  // glow at all, so the sheath and the flux-driven skin glow fade in between about Mach 4 and Mach 6.
  // A climbing vessel is leaving the air that heats it: an ascent passes the same speeds as a shallow
  // entry on this small planet, and must not light up, so the effect also fades out with the climb rate.
  const hypersonic =
    T.MathUtils.smoothstep(speed, HYPERSONIC[0], HYPERSONIC[1]) *
    (1 - T.MathUtils.smoothstep(relative.dot(up), CLIMB[0], CLIMB[1]));
  const heat =
    T.MathUtils.clamp((flux - SHEATH_FLUX[0]) / (SHEATH_FLUX[1] - SHEATH_FLUX[0]), 0, 1) ** 0.7 * hypersonic;
  if (heat > 0.01) {
    const direction = side.copy(relative).divideScalar(speed);
    local.copy(direction).applyQuaternion(inverse.copy(flight.q).invert());
    let front = -Infinity,
      back = -Infinity,
      radius = 0.3;
    point.set(0, 0, 0);
    const parts = vesselExtent(flight);
    for (const p of parts) point.add(p.center);
    point.divideScalar(Math.max(1, parts.length));
    for (const p of parts) {
      const along =
          (p.center.x - point.x) * local.x +
          (p.center.y - point.y) * local.y +
          (p.center.z - point.z) * local.z,
        across = Math.sqrt(Math.max(0, p.center.distanceToSquared(point) - along * along));
      front = Math.max(front, along + p.radius);
      back = Math.max(back, -along + p.radius);
      radius = Math.max(radius, across + p.radius);
    }
    point.applyQuaternion(flight.q).add(flight.pos);
    sheath.update(point, direction, front, back, radius, heat, speed, clock, gain);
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
        // Thin, short, uneven: glowing flecks torn off the hull, not rods across the frame.
        spawn.size = random(0.012, 0.032) * (1 + radius * 0.2);
        spawn.endSize = spawn.size * 0.3;
        spawn.life = random(0.1, 0.28);
        spawn.color = [0, 0, 0];
        spawn.opacity = 0;
        spawn.glow = [random(4, 9) * heat, random(1.6, 4) * heat, random(0.3, 1) * heat];
        spawn.cooling = 3;
        spawn.stretch = random(10, 28);
        spawn.buoyancy = 0;
        fx.particles.spawn(spawn);
      }
    }
  } else sheath.hide();
  // Skin temperature: the part's own, or what the flux alone would hold a surface at (radiative balance),
  // whichever shows more; the latter discounted since only the windward skin sees it.
  const skin = 0.5 * hypersonic * (flux / (THERMAL.emissivity * THERMAL.sigma)) ** 0.25;
  if (readings && (glowActive || incandescence(Math.max(hottest, skin)) > 0)) {
    glowActive = false;
    for (const [id, r] of readings) {
      const object = objects.get(id);
      if (!object) continue;
      const balance = 0.5 * hypersonic * (Math.max(0, r.flux) / (THERMAL.emissivity * THERMAL.sigma)) ** 0.25,
        level = flight.crashed ? 0 : incandescence(Math.max(r.temperature, balance));
      setPartGlow(object, level);
      if (level >= 0.02) glowActive = true;
    }
  }

  // Lighting of the smoke: the scene's own sun and sky light, as the scenery set them this frame.
  // The scenery keeps the sun lit for the far side of the planet too: smoke near the ground is in the
  // planet's shadow once the sun is below the local horizon.
  const daylight = T.MathUtils.smoothstep(up.dot(SUN_DIRECTION), -0.12, 0.08);
  sunColor.copy(sun.color).multiplyScalar(sun.intensity * 0.62 * daylight);
  ambientColor
    .copy(ambient.color)
    .lerp(ambient.groundColor, 0.4)
    .multiplyScalar(ambient.intensity * 0.75);
  // At night the sky light on smoke is dim and grey: only the flame colours the column, and only near it.
  const grey = (ambientColor.r + ambientColor.g + ambientColor.b) / 3;
  ambientColor
    .lerp(greyColor.setRGB(grey, grey, grey * 1.1), 1 - daylight)
    .multiplyScalar(0.18 + 0.82 * daylight);
  // Moonlit floor: without it night smoke is lit by the flame alone and reads orange however far it is.
  ambientColor.r += 0.01 * (1 - daylight);
  ambientColor.g += 0.013 * (1 - daylight);
  ambientColor.b += 0.021 * (1 - daylight);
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
  // The camera follows the vessel, so sparks streak by its velocity through the air.
  particles.commit(
    camera,
    up,
    particles.origin.dot(up) - centre.dot(up) - body.radius,
    speed > 20 ? relative : zero,
    SUN_DIRECTION,
    sunColor,
    ambientColor,
    lampAt,
    lampColor,
    pipeline.sceneDepthReadableInScene ? pipeline.sceneDepth : null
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
  glowActive = false;
  extentParts = null;
  lastTime = null;
  sparkDebt = 0;
  seenBursts.clear();
  if (!effects) return;
  effects.particles.clear();
  effects.sheath.hide();
  effects.lamp.intensity = 0;
  effects.flash.intensity = 0;
}
