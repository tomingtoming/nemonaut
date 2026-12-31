// What grains that went off (grain-blast.ts) have done to the ground of home: how far the light has burnt it and the wave has
// laid low what stood there. Only to be seen: the ground stays where it is for whatever touches it. It belongs to the
// flight it happened in: kept beside it, written with its record, gone with it. Pure; scorch-view.ts shows it.
//
// The limits, each compared with what comes there (J/m² of light, Pa over the air's own pressure):
//   light  40 MJ/m² sand and soil melt to black glass · 0.6 MJ/m² grass and trees burn · 0.15 MJ/m² grass is singed
//   wave  500 kPa nothing is left standing · 35 kPa (BREAKS, as for craft) buildings and woods are laid low ·
//          14 kPa every other tree · 7 kPa panels and lamps go
import * as T from 'three';
import {PRIMARY} from './bodies.js';
import type {Flight} from './core.js';
import {BLAST_SHARE, BREAKS, blastPressure, blastsOf} from './grain-blast.js';
import {blastArrives, fireballRadius, intoAir, kilotons} from './grain-burst.js';
import {AIR_TAKES} from './light-burns.js';
import {PLANET, bodyAir} from './planet.js';
import {inertialToFixed} from './surface-frame.js';

export const LIGHT = {glass: 40e6, burns: 0.6e6, singes: 0.15e6} as const;
export const WAVE = {clears: 5e5, breaks: BREAKS, fells: 14e3, rattles: 7e3} as const;

/** One that went off, as it is kept: when, where on home as it turns (m from its middle), and how much (J). */
export interface Scar {
  readonly time: number;
  readonly at: readonly [number, number, number];
  readonly energy: number;
}
/** How far (m along the ground from the place under it) each thing reaches; 0: nowhere. */
export interface Reach {
  readonly clears: number;
  readonly breaks: number;
  readonly fells: number;
  readonly rattles: number;
  readonly glass: number;
  readonly burns: number;
  readonly singes: number;
  readonly crater: number;
}
const KEPT = 6,
  /** From higher (m) even the greatest does nothing to the ground. */
  HIGH = 2e6,
  FARTHEST = 6e5;
const heightOf = (s: Scar): number => Math.max(0, Math.hypot(...s.at) - PLANET.radius);
const airOver = (height: number) =>
  height < PLANET.atmosphereTop ? bodyAir(PRIMARY, height) : {pressure: 0, density: 0};
/** kg/m² of air on a straight way of `long` metres from the ground up to `height`. */
function airOn(height: number, long: number): number {
  const top = Math.min(height, PLANET.atmosphereTop),
    steps = 24;
  if (top < 1) return airOver(0).density * long;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += airOver(((i + 0.5) / steps) * top).density;
  return ((sum / steps) * long * top) / height;
}
/** What comes to the ground at `away` metres from the place under it: J/m² and Pa. */
export function harmAt(scar: Scar, away: number): {light: number; pressure: number} {
  const height = heightOf(scar);
  if (height > HIGH || away > FARTHEST) return {light: 0, pressure: 0};
  const {pressure, density} = airOver(height),
    air = intoAir({energy: scar.energy, density}),
    r = PLANET.radius,
    // It shines from the middle of its fire, which stands higher than a tank on the ground.
    from = Math.max(height, air > 0 ? 0.7 * fireballRadius(kilotons(air)) : 2),
    arc = away / r,
    slant = (h: number) => Math.sqrt((h - r * (Math.cos(arc) - 1)) ** 2 + (r * Math.sin(arc)) ** 2),
    // Below the horizon it lights nothing.
    seen = arc < Math.acos(r / (r + from)),
    far = Math.max(1, slant(from)),
    // (Aslant the ground takes the less of it; but what stands on it turns its side to the light.)
    light = seen
      ? ((scar.energy - air) * Math.exp(-AIR_TAKES * airOn(from, far))) / (4 * Math.PI * far * far)
      : 0;
  return {
    light,
    pressure:
      air > 0 ? blastPressure(air, Math.max(1, slant(height)), Math.sqrt(pressure * airOver(0).pressure)) : 0
  };
}
/** The same for a whole wood at once: read between places worked out beforehand, a fifteenth of the way apart. */
const STEPS = 160,
  APART = 15;
const charts = new WeakMap<Scar, Float64Array>();
export function harmNear(scar: Scar, away: number): {light: number; pressure: number} {
  let chart = charts.get(scar);
  if (!chart) {
    chart = new Float64Array(2 * (STEPS + 1));
    for (let i = 0; i <= STEPS; i++) {
      const {light, pressure} = harmAt(scar, Math.exp(i / APART));
      chart.set([light, pressure], 2 * i);
    }
    charts.set(scar, chart);
  }
  const at = Math.min(STEPS - 1e-6, APART * Math.log(Math.max(1, away))),
    i = 2 * Math.floor(at),
    share = at % 1;
  return {
    light: chart[i] + (chart[i + 2] - chart[i]) * share,
    pressure: chart[i + 1] + (chart[i + 3] - chart[i + 1]) * share
  };
}
/** The farthest place at which `there` still holds, which it does from the middle outwards. */
function edge(there: (away: number) => boolean): number {
  if (!there(0)) return 0;
  let low = 0,
    high = FARTHEST;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (there(middle)) low = middle;
    else high = middle;
  }
  return low;
}
const reaches = new WeakMap<Scar, Reach>();
export function reachOf(scar: Scar): Reach {
  let reach = reaches.get(scar);
  if (reach) return reach;
  const light = (least: number) => edge(d => harmAt(scar, d).light > least),
    wave = (least: number) => edge(d => harmAt(scar, d).pressure > least),
    // A shallow bowl, as wide as those of real ones on the ground (30 m of a kiloton); none under one well up in the air.
    bowl = 30 * kilotons(BLAST_SHARE * scar.energy) ** 0.3;
  reach = {
    clears: wave(WAVE.clears),
    breaks: wave(WAVE.breaks),
    fells: wave(WAVE.fells),
    rattles: wave(WAVE.rattles),
    glass: light(LIGHT.glass),
    burns: light(LIGHT.burns),
    singes: light(LIGHT.singes),
    crater: bowl > 1 ? bowl * T.MathUtils.clamp(1 - heightOf(scar) / (0.6 * bowl), 0, 1) : 0
  };
  reaches.set(scar, reach);
  return reach;
}
/** The place under it, on the ground of home as it turns. */
export const footOf = (s: Scar): T.Vector3 => new T.Vector3(...s.at).setLength(PLANET.radius);
/** How long after it the wave is there (s): with the front that is seen and the sound that is heard. */
export const waveAfter = (away: number): number => blastArrives(away);

const kept = new WeakMap<Flight, {scars: Scar[]; blasts: number}>(),
  none: readonly Scar[] = [];
const keptOf = (f: Flight) => {
  let own = kept.get(f);
  if (!own) kept.set(f, (own = {scars: [], blasts: 0}));
  return own;
};
/** All that has left its mark in this flight, the greatest first. */
export function scarsOf(f: Flight): readonly Scar[] {
  const blasts = blastsOf(f);
  if (!blasts.length && !kept.has(f)) return none;
  const own = keptOf(f);
  if (own.blasts < blasts.length) {
    for (const b of blasts.slice(own.blasts)) {
      if (b.body !== PRIMARY) continue;
      const scar: Scar = {
        time: b.time,
        at: inertialToFixed(b.at, b.time, PRIMARY).toArray(),
        energy: b.energy
      };
      if (Object.values(reachOf(scar)).some(r => r > 0)) own.scars.push(scar);
    }
    own.blasts = blasts.length;
    own.scars = [...own.scars].sort((a, b) => b.energy - a.energy).slice(0, KEPT);
  }
  return own.scars;
}
/** The world goes on with another of its craft in hand. */
export function carryScars(from: Flight, to: Flight): void {
  const scars = scarsOf(from);
  if (from !== to && scars.length) kept.set(to, {scars: [...scars], blasts: blastsOf(to).length});
}
/** For the record of a flight; nothing where there is nothing. */
export const savedScars = (f: Flight): {scorch?: Scar[]} => {
  const scars = scarsOf(f);
  return scars.length ? {scorch: scars.map(s => ({...s}))} : {};
};
const isScar = (v: unknown, now: number): v is Scar => {
  if (typeof v !== 'object' || v === null || !('time' in v && 'at' in v && 'energy' in v)) return false;
  const {time, at, energy} = v;
  return (
    typeof time === 'number' &&
    time >= 0 &&
    time <= now &&
    typeof energy === 'number' &&
    energy > 0 &&
    energy < 1e21 &&
    Array.isArray(at) &&
    at.length === 3 &&
    at.every(n => Number.isFinite(n) && Math.abs(n) < 1e7) &&
    Math.hypot(...at) > 0.9 * PLANET.radius
  );
};
/** From a record; what is not whole in it is left out (it is only a picture). */
export function recallScars(f: Flight, saved: unknown): void {
  if (!Array.isArray(saved)) return;
  const scars = saved.slice(0, KEPT).filter(v => isScar(v, f.universalTime));
  if (scars.length)
    kept.set(f, {
      scars: scars.map(({time, at, energy}) => ({time, at: [at[0], at[1], at[2]], energy})),
      blasts: blastsOf(f).length
    });
}
