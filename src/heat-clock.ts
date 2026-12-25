// How long the electronics of a craft last in hot air: the clock of the clouded planet. The vessel's heat loop
// (vessel-heat.ts) and the inside of an insulated body (vault.ts) are run on, on paper, through the air the craft will
// meet: on the ground the air there, on the way down hotter air by the second. For the line in flight and for the
// workshop. Pure: nothing of the flight is touched.
import * as T from 'three';
import {createBodyAerodynamics} from './body-drag.js';
import {hasAir, type CelestialBody} from './bodies.js';
import {spec} from './catalog.js';
import {bodyState, referenceBody} from './celestial.js';
import type {Flight, FlightPart} from './core.js';
import {bodyAir} from './planet.js';
import {groundHeight, plainGround} from './terrain.js';
import {THERMAL, type ThermalState} from './thermal.js';
import {hullRadiation, radiatorRadiation, vesselHeatCapacity, VESSEL_HEAT} from './vessel-heat.js';
import {insideOf, vaultStep, type Vault} from './vault.js';
/** A step on paper (s), and the longest that is looked ahead: beyond it nobody has to hurry. */
const STEP = 2,
  AHEAD = 4 * 3600,
  /** Faster than this (m/s) it is still braking: how it will fall is not to be said yet. */
  BRAKING = 400,
  /** So much warmer (K) than before its entry is the skin of an insulated body behind its shield. */
  ENTRY = 20;
export interface HeatClock {
  /** Seconds until the first of the electronics fails. */
  left: number;
  /** The air about the craft and the electronics now (K). */
  air: number;
  inside: number;
  /** The share of the cold store that is left; null for a craft without one. */
  cold: number | null;
}
interface Run {
  parts: readonly FlightPart[];
  loop: number;
  states: ReadonlyMap<string, ThermalState> | null;
  /** What the entry still ahead adds to the skins (K). */
  entry?: number;
  /** W that come in beside the air. */
  source: number;
  body: CelestialBody;
  height: number;
  /** How fast it sinks at a height (m/s), given the density there. */
  sinks: (height: number, density: number) => number;
  ground: number;
}
/** Runs on until something fails: seconds from now, and from the ground on (NaN: not down by then). */
function run({parts, loop, states, entry = 0, source, body, height, sinks, ground}: Run): {
  left: number;
  stood: number;
} {
  const command = parts.filter(p => spec(p).control),
    open = command.some(p => !spec(p).vault),
    vaults = parts.flatMap(p => {
      const d = spec(p),
        s = states?.get(p.id),
        [x, y, z] = d.size;
      return d.vault
        ? [
            {
              vault: d.vault satisfies Vault,
              at: s ? insideOf(s) : {core: VESSEL_HEAT.initial, melted: 0},
              skin: (s?.temperature ?? VESSEL_HEAT.initial) + entry,
              area: 2 * (x * y + y * z + z * x),
              capacity: Math.max(1, d.mass) * (d.heatCapacity || THERMAL.heatCapacity)
            }
          ]
        : [];
    });
  if (!open && !vaults.length) return {left: Infinity, stood: NaN};
  const capacity = vesselHeatCapacity(parts),
    hull = hullRadiation(parts),
    shines = THERMAL.sigma * (hull.emitting + radiatorRadiation(parts));
  let h = height,
    down = NaN;
  for (let t = 0; t < AHEAD; t += STEP) {
    if (h <= ground && Number.isNaN(down)) down = t;
    const air = bodyAir(body, Math.max(0, h)),
      rate = (at: number) =>
        (source -
          shines * (at ** 4 - air.temperature ** 4) -
          air.density * 10 * hull.area * (at - air.temperature)) /
        capacity;
    loop += rate(loop + (rate(loop) * STEP) / 2) * STEP;
    let over = open && loop > VESSEL_HEAT.limit;
    for (const v of vaults) {
      // The skin follows the air, and high up it glows its heat away.
      const follow =
        ((air.density * 10 +
          4 * THERMAL.sigma * THERMAL.emissivity * Math.max(v.skin, air.temperature) ** 3) *
          v.area) /
        v.capacity;
      v.skin += (air.temperature - v.skin) * (1 - Math.exp(-follow * STEP));
      v.at = vaultStep(v.vault, v.at, v.skin, STEP);
      over ||= v.at.core > VESSEL_HEAT.limit;
    }
    if (over) return {left: t + STEP, stood: Number.isNaN(down) ? NaN : t + STEP - down};
    if (h > ground) h = Math.max(ground, h - sinks(h, air.density) * STEP);
  }
  return {left: Infinity, stood: NaN};
}
/** Whether the air at a body's ground is too hot for electronics that stay in it. */
export const hotGround = (body: CelestialBody): boolean =>
  hasAir(body) && bodyAir(body, 0).temperature > VESSEL_HEAT.limit;
const clocks = new WeakMap<Flight, {at: number; parts: number; clock: HeatClock | null}>();
/** The clock of a flight in such air; null where there is none to run. Worked out once a second. */
export function heatClock(f: Flight): HeatClock | null {
  const kept = clocks.get(f);
  if (kept?.parts === f.parts.length && Math.abs(f.universalTime - kept.at) < 1) return kept.clock;
  const clock = read(f);
  clocks.set(f, {at: f.universalTime, parts: f.parts.length, clock});
  return clock;
}
function read(f: Flight): HeatClock | null {
  const body = referenceBody(f.pos, f.universalTime);
  if (f.crashed || !hotGround(body)) return null;
  const height = f.pos.distanceTo(bodyState(body, f.universalTime).position) - body.radius,
    stands = f.landed || !!f.telemetry.groundContact,
    speed = f.telemetry.surfaceSpeed ?? 0,
    sinking = -(f.orbit?.vertical ?? 0);
  if (height > body.atmosphereTop || (!stands && (speed > BRAKING || sinking < 1))) return null;
  const here = bodyAir(body, Math.max(0, height)),
    {left} = run({
      parts: f.parts,
      loop: f.loopTemperature,
      states: f.thermal,
      source: f.heat ? f.heat.sunlight + f.heat.electrical : 0,
      body,
      height,
      // It falls the slower the thicker the air gets.
      sinks: (_, density) => (stands ? 0 : sinking * Math.sqrt(here.density / density)),
      ground: stands ? height : groundHeight(f.pos, f.universalTime, body)
    });
  if (!Number.isFinite(left)) return null;
  const [vault] = f.parts.filter(p => spec(p).vault).map(p => insideOf(f.thermal.get(p.id) ?? COLD)),
    sheltered = f.parts.every(p => !spec(p).control || spec(p).vault);
  return {
    left,
    air: here.temperature,
    inside: sheltered && vault ? vault.core : f.loopTemperature,
    cold: vault ? 1 - vault.melted : null
  };
}
const COLD: ThermalState = {temperature: VESSEL_HEAT.initial, ablator: 0, failed: false};
/** What comes down of a design: the part with the command that no separation takes away, with all that hangs on it. */
export function landsWith(parts: readonly FlightPart[]): FlightPart[] {
  const near = new Map<string, string[]>(),
    whole = new Map(parts.map(p => [p.id, p])),
    cut = (p: FlightPart) => !!spec(p).decoupler;
  for (const p of parts) {
    const over = p.parent ? whole.get(p.parent) : undefined;
    if (!over || cut(p) || cut(over)) continue;
    near.set(p.id, [...(near.get(p.id) ?? []), over.id]);
    near.set(over.id, [...(near.get(over.id) ?? []), p.id]);
  }
  const commands = parts.filter(p => spec(p).control),
    first = commands.find(p => spec(p).vault) ?? commands[0];
  if (!first) return [];
  const seen = new Set([first.id]);
  for (const id of seen) for (const next of near.get(id) ?? []) seen.add(next);
  return parts.filter(p => seen.has(p.id));
}
/** Weight (N) of what lands of a design, and its drag areas (m²) without and with its parachutes open. */
function falls(parts: FlightPart[], body: CelestialBody): {weight: number; bare: number; open: number} {
  const aero = createBodyAerodynamics(parts, true);
  try {
    const mass = parts.reduce((sum, p) => sum + Math.max(1, spec(p).mass), 0),
      bare = Math.max(0.05, aero.dragArea(new T.Vector3(0, -1, 0), 0.3));
    return {
      weight: (mass * body.mu) / body.radius ** 2,
      bare,
      open: bare + parts.reduce((sum, p) => sum + (spec(p).parachute ?? 0), 0) * 1.5
    };
  } finally {
    aero.dispose();
  }
}
/** How fast (m/s) what lands of a design comes down on the plains, all its parachutes open and no engine lit. */
export function touchdownSpeed(design: readonly FlightPart[], body: CelestialBody): number {
  const parts = landsWith(design);
  if (!parts.length) return 0;
  const {weight, open} = falls(parts, body);
  return Math.sqrt((2 * weight) / (bodyAir(body, plainGround(body)).density * open));
}
/**
 * How long the electronics of a design would work on the ground of a hot planet, after a fall in which the parachute
 * opens fully at 600 m; 0: it is cooked before it is down, null: it would last for hours. `now`: how warm the craft is
 * that flies there (a long way through space cools it); left out for a design, which sets out at room temperature.
 * `ground`: how high (m) it comes to stand; on high ground it is cooler.
 */
export function groundTime(
  design: readonly FlightPart[],
  body: CelestialBody,
  now?: Pick<Flight, 'loopTemperature' | 'thermal'>,
  ground = plainGround(body)
): number | null {
  const parts = landsWith(design);
  if (!parts.length) return null;
  const {weight, bare, open} = falls(parts, body),
    {left, stood} = run({
      parts,
      loop: now?.loopTemperature ?? VESSEL_HEAT.initial,
      states: now?.thermal ?? null,
      entry: ENTRY,
      source: 0,
      body,
      height: 45000,
      sinks: (h, density) =>
        Math.min(300, Math.sqrt((2 * weight) / (density * (h < ground + 600 ? open : bare)))),
      ground
    });
  return Number.isFinite(left) ? (Number.isNaN(stood) ? 0 : stood) : null;
}
