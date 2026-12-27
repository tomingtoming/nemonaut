// The dust a craft throws up as it comes down on the bare ground of a planet with air, and how it settles about its foot.
// flight-fx.ts calls it each frame; the ground of Oboro (cloud-dome.ts, dim-ground.ts) reads `standing`.
import * as T from 'three';
import {boxCenter} from './aero.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import type {FxParticles} from './fx-particles.js';
import {particleSpawn} from './fx-particles.js';
import type {RenderTier} from './render-quality.js';

/** How far the dust about the foot of the craft has settled (0: it does not stand, 1: all of it), and the foot's radius (m). */
export const standing = {settled: 0, foot: 0};
/** Seconds the dust takes to come down. */
const SETTLES = 5;
const PUFFS: Record<RenderTier, number> = {low: 9, medium: 18, high: 30};
/** The slowest touch that raises any (m/s), and the one that raises most. */
export const TOUCH = [0.4, 7] as const;

let craft: Flight | null = null,
  parts: Flight['parts'] | null = null,
  stood = true,
  falling = 0;
const spawn = particleSpawn(),
  side = new T.Vector3(),
  other = new T.Vector3();
const random = (from: number, to: number): number => from + (to - from) * Math.random();

/** Radius of the one part a craft stands on, near its axis; 0 for a craft on legs, wheels or on its side. */
export function footRadius(list: Flight['parts']): number {
  let lowest = Infinity;
  const bottoms = list.map(p => {
    const c = boxCenter(p),
      bottom = c.y - spec(p).size[1] / 2;
    lowest = Math.min(lowest, bottom);
    return {bottom, aside: Math.hypot(c.x, c.z), radius: Math.max(spec(p).size[0], spec(p).size[2]) / 2};
  });
  const under = bottoms.filter(b => b.bottom < lowest + 0.12);
  return under.length === 1 && under[0].aside < 0.2 ? under[0].radius : 0;
}

/** From this height of a nozzle over bare ground without air (m) its exhaust begins to sweep it, and streaks per second. */
const SWEEPS = 9,
  STREAKS: Record<RenderTier, number> = {low: 90, medium: 220, high: 450};
let owed = 0;
export interface SweptPlace {
  dt: number;
  up: T.Vector3;
  /** The nozzle, and its height over the ground (m). */
  nozzle: T.Vector3;
  height: number;
  /** Its thrust (N), and what lies there (linear albedo). */
  thrust: number;
  colour: readonly [number, number, number];
  /** The light on it: 1 in the full sun. */
  light: number;
}
/**
 * What a landing engine drives off the ground of a body without air: grains that run out flat and straight in all
 * directions and are gone. Nothing holds them up or turns them over, so there is no cloud. Gives the streaks raised.
 */
export function sweptDust(particles: FxParticles, tier: RenderTier, at: SweptPlace): number {
  const near = 1 - T.MathUtils.smoothstep(at.height, 0.25 * SWEEPS, SWEEPS),
    strong = Math.min(1, at.thrust / 4e4);
  if (!(near * strong > 0.02)) {
    owed = 0;
    return 0;
  }
  let raised = 0;
  owed += STREAKS[tier] * near * at.dt;
  side.set(0.31, 1, 0.17).cross(at.up).normalize();
  for (; owed >= 1; owed--, raised++) {
    other.copy(side).applyAxisAngle(at.up, random(0, 2 * Math.PI));
    spawn.position
      .copy(at.nozzle)
      .addScaledVector(at.up, random(0.08, 0.22) - at.height)
      .addScaledVector(other, random(0.7, 2.6));
    // (A grain's path rises by a degree or two at most.)
    spawn.velocity
      .copy(other)
      .multiplyScalar(random(9, 24) * (0.5 + 0.5 * strong))
      .addScaledVector(at.up, random(0, 0.5));
    spawn.drag = 0.01;
    // Each a grain in its flight, a short thin line, not a puff: a puff here was a cloud, which needs air.
    spawn.size = random(0.012, 0.03);
    spawn.endSize = 1.5 * spawn.size;
    spawn.life = random(0.2, 0.55);
    spawn.color = [0, 0, 0];
    spawn.opacity = 0;
    const shine = random(0.12, 0.5) * near * at.light;
    spawn.glow = [at.colour[0] * shine, at.colour[1] * shine, at.colour[2] * shine];
    spawn.cooling = 1;
    spawn.stretch = random(14, 40);
    spawn.erosion = 0;
    spawn.buoyancy = 0;
    spawn.fire = -1;
    particles.spawn(spawn);
  }
  spawn.stretch = spawn.fire = 0;
  return raised;
}

export interface DustPlace {
  dt: number;
  /** The clock runs as it should: not warped, not wound back. */
  steady: boolean;
  /** The craft's velocity against the ground, and straight up. */
  relative: T.Vector3;
  up: T.Vector3;
  /** Height of the craft's place over the ground (m). */
  height: number;
  /** Air density against sea level at home. */
  thick: number;
  /** What lies there (linear albedo); null where nothing is loose. */
  colour: readonly [number, number, number] | null;
  /** Light on it that the smoke's own sun and sky leave out: that under a cloud. */
  glow?: readonly [number, number, number];
}
/** Each frame. Gives how many puffs it has raised. */
export function landingDust(particles: FxParticles, tier: RenderTier, flight: Flight, at: DustPlace): number {
  const known = craft === flight,
    touching = !flight.crashed && flight.landedTime > 0;
  if (parts !== flight.parts) {
    parts = flight.parts;
    standing.foot = footRadius(flight.parts);
  }
  if (!known) {
    // (One that is found standing has stood there for long.)
    craft = flight;
    stood = touching;
    falling = 0;
    standing.settled = touching ? 1 : 0;
  }
  const {up} = at;
  let raised = 0;
  if (touching && !stood && at.steady && at.colour && at.thick > 0.004 && falling > TOUCH[0]) {
    const strength = Math.min(1, (falling - TOUCH[0]) / (TOUCH[1] - TOUCH[0])),
      foot = standing.foot || 0.5 * flight.world.collisionRadius();
    raised = Math.ceil(PUFFS[tier] * (0.35 + 0.65 * strength));
    side.set(0.31, 1, 0.17).cross(up).normalize();
    for (let i = 0; i < raised; i++) {
      other.copy(side).applyAxisAngle(up, ((i + Math.random()) / raised) * 2 * Math.PI);
      spawn.position
        .copy(flight.pos)
        .addScaledVector(up, 0.12 - at.height)
        .addScaledVector(other, foot * random(0.85, 1.1));
      // Low and outward; thick air stops it within a metre or two, thin air lets it run.
      spawn.velocity
        .copy(other)
        .multiplyScalar(random(1.2, 3.4) * (0.5 + strength))
        .addScaledVector(up, random(0.2, 0.9) * (0.4 + strength));
      spawn.drag = random(1.6, 2.6);
      spawn.size = random(0.1, 0.22) * (0.6 + 0.4 * foot);
      spawn.endSize = random(0.9, 1.9) * (0.5 + 0.5 * strength) * (0.6 + 0.4 * foot);
      spawn.life = random(0.55, 1) * SETTLES;
      spawn.color = at.colour;
      spawn.opacity = 0.3 * (0.45 + 0.55 * strength);
      spawn.erosion = 0.32;
      const {glow} = at;
      spawn.glow = glow
        ? [at.colour[0] * glow[0], at.colour[1] * glow[1], at.colour[2] * glow[2]]
        : [0, 0, 0];
      spawn.cooling = 0;
      // It comes down again.
      spawn.buoyancy = -random(0.03, 0.1);
      particles.spawn(spawn);
    }
  }
  if (!touching) {
    falling = Math.max(0, -at.relative.dot(up));
    standing.settled = 0;
  } else if (!flight.crashed) standing.settled = Math.min(1, standing.settled + at.dt / SETTLES);
  stood = touching;
  return raised;
}
