// Reads off the flight, and off the hall, what there is to hear: once a frame, against the frame before. Writes nothing
// to either. The words for it (levels, files) are in sound-mix.ts. No DOM, no import-time side effects.
import * as T from 'three';
import type {Flight, FlightPart} from './core.js';
import type {FailureRecord} from './failure-feedback.js';
import type {EngineKind, Sounding} from './sound-files.js';
import type {PartType} from './catalog.js';
import {spec} from './catalog.js';
import {fleet} from './fleet.js';
import {referenceBody} from './celestial.js';
import {tornOff} from './test-flight.js';
import {SUBMERGED, waterDepth} from './dive-record.js';
import {runwayApproach, RUNWAY} from './runway-navigation.js';
import {isFolded} from './solar-wings.js';
import {hasRetractableGear} from './landing-gear.js';
import {entryGlow} from './entry-glow.js';
import {blastsOf} from './grain-blast.js';
import {generatorOf} from './grain-power.js';
import {blastArrives, blastLevel, intoAir, kilotons} from './grain-burst.js';
import {fixedToInertial, inertialToFixed, overWater} from './surface-frame.js';
import {
  blastHits,
  burstHits,
  chuteHits,
  crashHits,
  gearHits,
  hallHits,
  ignitionHits,
  separationHits,
  shutdownHits,
  splashHits,
  tearHits,
  touchdownHits,
  wingHits,
  type EngineHeard,
  type Hearing,
  type Hit
} from './sound-mix.js';

/** Which sound an engine has; null: a ship's screw, which is heard as the ship. */
export function engineKind(p: Parameters<typeof spec>[0]): EngineKind | null {
  const d = spec(p);
  if (!d.thrust || d.thrustMedium === 'water') return null;
  if (d.motor) return 'electric';
  if (d.thrustMedium === 'air') return d.screwBlades ? 'propeller' : 'jet';
  return d.grains ? 'light' : d.solidMotor ? 'solid' : 'liquid';
}
/** What of a craft can be heard at all: its files come first. */
export function soundingOf(parts: readonly FlightPart[]): Sounding {
  const of = parts.map(p => spec(p));
  return {
    engines: new Set(parts.flatMap(p => engineKind(p) ?? [])),
    wheels: of.some(d => d.wheel),
    rcs: of.some(d => d.rcsThrust),
    chute: of.some(d => d.parachute),
    gear: hasRetractableGear(parts),
    ship: of.some(d => d.thrustMedium === 'water')
  };
}
/** Farther off than this (m) nothing of another craft is heard. */
const FAR = 900;
/** Rolling at a walking pace makes no noise worth a file. */
const along = (f: Flight): number => f.telemetry.surfaceSpeed ?? 0;
const onRunway = (f: Flight): boolean => {
  const at = runwayApproach(f.pos, f.universalTime);
  return (
    !!at &&
    Math.abs(at.crossTrack) < RUNWAY.width / 2 + 2 &&
    at.remaining > -60 &&
    at.remaining < RUNWAY.length + 60
  );
};
/** A short stop and a relight are one burn to the ear (s). */
const PAUSE = 0.8,
  /** In the air for so long (s) before a touch is a landing. */
  FLOWN = 0.6;
interface Burn {
  thrust: number;
  /** Universal time of the last frame it burnt in, and of the first. */
  last: number;
  since: number;
}
export interface Heard {
  hearing: Hearing;
  hits: Hit[];
}
export interface EarInput {
  failures: readonly FailureRecord[];
  /** 0 to 1, as game-audio.ts soundState reads it off the wheels. */
  rolling: number;
  eye: number;
  warp: number;
}
export class FlightEar {
  private flight: Flight | null = null;
  private time = 0;
  private burns = new Map<EngineKind, Burn>();
  private known = new Set<Flight>();
  private separations = 0;
  private turn = 0;
  private touchedAt = 0;
  private wetAt = 0;
  private falling = 0;
  private chutes = new Map<string, string>();
  private gear = true;
  private folded = 0;
  private crashedAt = -9;
  private wrecked = false;
  /** The next frame is the first: what is there already makes no noise. */
  forget(): void {
    this.flight = null;
  }
  read(f: Flight, {failures, rolling, eye, warp}: EarInput): Heard {
    // (There is none before the first step.)
    const orbit: Flight['orbit'] | undefined = f.orbit,
      {altitude, vertical} = orbit ?? {altitude: 0, vertical: 0},
      now = f.universalTime,
      fresh = f !== this.flight || now < this.time || now - this.time > 5,
      hits: Hit[] = [],
      blasts: Hit[] = [],
      density = f.telemetry.atmosphere?.density ?? 0,
      home = referenceBody(f.pos, now),
      low = altitude < 60,
      sea = low && overWater(f.pos, now, home),
      depth = low ? waterDepth(f) : 0,
      wet = sea && !f.telemetry.groundContact && altitude < 4,
      touching = f.telemetry.contacts > 0 || !!f.telemetry.groundContact;
    if (fresh) {
      this.flight = f;
      this.burns = new Map();
      this.known = new Set(fleet(f));
      this.separations = f.separationCount;
      this.touchedAt = touching ? now : -Infinity;
      this.wetAt = wet ? now : -Infinity;
      this.chutes = new Map([...f.chutes].map(([id, c]) => [id, c.status]));
      this.gear = f.gearDeployed;
      this.folded = f.parts.filter(isFolded).length;
      this.crashedAt = -9;
      this.wrecked = f.crashed;
    }
    const engines = this.engines(f, density, now, hits, fresh);
    if (!fresh) {
      if (f.separationCount > this.separations) {
        const free = fleet(f).filter(v => !this.known.has(v));
        if (free.some(v => !tornOff(v.vesselName))) hits.push(...separationHits(this.turn++, density));
      }
      this.failed(f, failures, density, now, hits);
      this.blasts(f, density, now, blasts);
      if (touching && now - this.touchedAt > FLOWN && now - this.crashedAt > 0.3) {
        const wheels = f.telemetry.wheelContacts?.length;
        // (Of a wreck a piece falls over, no craft comes down.)
        hits.push(...touchdownHits(f.crashed ? this.falling / 6 : this.falling, !!wheels, along(f), density));
      }
      if (wet && now - this.wetAt > 1) hits.push(...splashHits(Math.hypot(this.falling, 0.4 * along(f))));
      for (const [id, {status}] of f.chutes) {
        const was = this.chutes.get(id);
        if (status !== was && (status === 'reefed' || status === 'open'))
          hits.push(...chuteHits(status === 'open', density));
      }
      if (f.gearDeployed !== this.gear && hasRetractableGear(f.parts)) hits.push(...gearHits(density));
      // (Fewer parts are no wing that has moved.)
      if (f.parts.length === this.parts && f.parts.filter(isFolded).length !== this.folded)
        hits.push(...wingHits(density));
    }
    if (f.separationCount !== this.separations || fleet(f).length !== this.known.size)
      this.known = new Set(fleet(f));
    this.separations = f.separationCount;
    if (touching) this.touchedAt = now;
    if (wet) this.wetAt = now;
    this.falling = Math.min(0, vertical);
    if (f.chutes.size) this.chutes = new Map([...f.chutes].map(([id, c]) => [id, c.status]));
    this.gear = f.gearDeployed;
    this.folded = f.parts.filter(isFolded).length;
    this.parts = f.parts.length;
    this.time = now;
    let flux = 0;
    const made = generatorOf(f);
    if (!f.crashed) for (const r of f.telemetry.thermal?.parts.values() ?? []) flux = Math.max(flux, r.flux);
    const speed = density > 0 ? along(f) : 0;
    return {
      // (A blast is a blow and its roll: not one in a chorus.)
      hits: [...chorus(hits), ...blasts],
      hearing: {
        density,
        speed,
        engines,
        jets: f.crashed ? 0 : f.rcsJets.reduce((n, j) => n + j.level, 0),
        // (A wreck that slides scrapes along as wheels would on rough ground.)
        rolling: f.crashed && touching ? Math.min(0.8, along(f) / 20) : rolling,
        soft: f.crashed || (rolling > 0 && !onRunway(f)),
        entry: entryGlow(flux, speed, vertical),
        chute: Math.max(
          0,
          ...[...f.chutes.values()].map(c => (c.status === 'open' || c.status === 'reefed' ? c.fraction : 0))
        ),
        sailing: wet && depth <= SUBMERGED ? along(f) : null,
        under: depth > SUBMERGED,
        pad: touching && !f.started && f.environment === 'land' && home.id === 'planet' && along(f) < 1,
        ...(made && !f.crashed && {generator: made.rate / made.rated}),
        eye,
        warp
      }
    };
  }
  private parts = 0;
  /** What burns, near enough to be heard, and the moments in which it began and ended. */
  private engines(f: Flight, density: number, now: number, hits: Hit[], fresh: boolean): EngineHeard[] {
    const found: EngineHeard[] = [],
      sum = new Map<EngineKind, number>();
    for (const v of fleet(f)) {
      if (v.crashed || !v.engineThrust.size) continue;
      const distance = v === f ? 0 : v.pos.distanceTo(f.pos);
      if (distance > FAR) continue;
      for (const p of v.parts) {
        const thrust = v.engineThrust.get(p.id) ?? 0,
          kind = thrust > 1 ? engineKind(p) : null;
        if (!kind) continue;
        found.push({kind, thrust, rated: spec(p).thrust ?? thrust, own: v === f, distance});
        if (v === f) sum.set(kind, (sum.get(kind) ?? 0) + thrust);
      }
    }
    for (const [kind, thrust] of sum) {
      const was = this.burns.get(kind);
      if (!was || now - was.last > PAUSE) {
        if (!fresh) hits.push(...ignitionHits(kind, thrust, density));
        this.burns.set(kind, {thrust, last: now, since: now});
      } else Object.assign(was, {thrust, last: now});
    }
    for (const [kind, burn] of this.burns)
      if (!sum.has(kind) && burn.thrust > 0) {
        if (now - burn.since > 0.4 && !f.crashed) hits.push(...shutdownHits(kind, burn.thrust, density));
        burn.thrust = 0;
      }
    return found;
  }
  /** The blast of grains that went off in air, when it has come as far as the craft. */
  private blasts(f: Flight, density: number, now: number, hits: Hit[]) {
    for (const b of blastsOf(f)) {
      const energy = intoAir(b);
      if (!(energy > 0) || b.body.id !== referenceBody(f.pos, now).id) continue;
      const at = inertialToFixed(new T.Vector3(b.at.x, b.at.y, b.at.z), b.time, b.body),
        distance = fixedToInertial(at, now, b.body).distanceTo(f.pos),
        there = b.time + blastArrives(distance);
      // (A cloud's width away it is the end of the craft: that is heard at once.)
      if (there > this.time && there <= now)
        hits.push(...blastHits(blastLevel(kilotons(energy), distance), density));
    }
  }
  private failed(f: Flight, failures: readonly FailureRecord[], density: number, now: number, hits: Hit[]) {
    for (const e of failures) {
      const own = !e.owner,
        distance = Math.hypot(...e.position.map((n, i) => n - f.pos.getComponent(i)));
      if (distance > FAR) continue;
      if (e.effect === 'fuel-burst') hits.push(...burstHits(e.fuel, distance, density, own));
      else if (e.cause === 'impact' || e.cause === 'scrape')
        hits.push(...crashHits(this.wrecked ? e.speed / 3 : e.speed, density, own, distance));
      else hits.push(...tearHits(density, own, distance));
      if (own) this.crashedAt = now;
    }
    // A wreck without a record of what broke.
    if (f.crashed && !this.wrecked && !f.failureEvents.length) hits.push(...crashHits(30, density, true, 0));
    this.wrecked = f.crashed;
  }
}
/** Of what breaks in one moment the loudest of each kind is heard, a little louder for the others. */
export function chorus(hits: readonly Hit[]): Hit[] {
  const by = new Map<string, Hit & {power: number}>();
  for (const h of hits) {
    const was = by.get(h.name);
    if (!was) by.set(h.name, {...h, power: h.level ** 2});
    else {
      const power = was.power + h.level ** 2;
      by.set(h.name, {...(h.level > was.level ? h : was), power});
    }
  }
  return [...by.values()].map(({power, ...h}) => ({...h, level: Math.min(1.5 * h.level, Math.sqrt(power))}));
}

/** What the hall shows of building. */
export interface HallSeen {
  placing: PartType | null;
  parts: readonly FlightPart[];
}
const massOf = (parts: readonly FlightPart[]): number => parts.reduce((n, p) => n + spec(p).mass, 0);
/** Building, by what is on the bench and in the hand: whichever key, finger or menu has done it. */
export class HallEar {
  private seen: HallSeen | null = null;
  private ids: ReadonlySet<string> = new Set();
  private mass = 0;
  forget(): void {
    this.seen = null;
  }
  read({placing, parts}: HallSeen): Hit[] {
    const was = this.seen;
    // (Parts are also put on the list they stand in.)
    if (was && was.placing === placing && was.parts === parts && this.ids.size === parts.length) return [];
    const {ids, mass} = this;
    this.seen = {placing, parts};
    this.ids = new Set(parts.map(p => p.id));
    this.mass = massOf(parts);
    if (!was) return [];
    const added = parts.filter(p => !ids.has(p.id)),
      stay = parts.length - added.length;
    // Another craft on the bench is no part set down.
    if (added.length && !stay && (ids.size || !was.placing)) return [];
    if (added.length) return hallHits('place', massOf(added));
    if (stay < ids.size) return hallHits('remove', mass - this.mass);
    if (placing && placing !== was.placing) return hallHits('pick');
    // What was taken off the craft goes back on it, elsewhere.
    return was.placing && !placing && was.parts !== parts ? hallHits('place', MOVED) : [];
  }
}
/** A part that is only moved is set down as one of middle size (kg). */
const MOVED = 300;
