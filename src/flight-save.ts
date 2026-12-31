import type {SpoilerMode} from './wing-section.js';
import {STABILIZER_NOSE_UP, STABILIZER_NOSE_DOWN} from './stabilizer-trim.js';
import {saveKind, isSaveKind} from './app-id.js';
import {SAVED_PART_FRAME, convertSavedPartFrame} from './part-save-frame.js';
import {validateFailureEvents, type FailureEvent} from './failure-events.js';
import {orbitalAscentSettings} from './orbital-ascent-settings.js';
import {
  askedLunarLaunch,
  restoreLunarLaunch,
  savedLunarLaunch,
  type LunarLaunchSettings
} from './lunar-launch-settings.js';
import {askedLanding, restoreLanding, savedLanding, type LandingSettings} from './lander-settings.js';
import {runwayEnd} from './runway-selection.js';
import {cruiseSettings} from './cruise-pilot.js';
import {updateNavigationFrame, type NavigationFrame} from './navigation-frame.js';
import {copyObservationQuality} from './observation-quality.js';
import {DELIVERY_SITE, deliverySite} from './delivery-sites.js';
import {createObservations, type ObservationState, type ObservationMap} from './observation.js';
import {readSounding} from './sounding.js';
import {greatestDepth, restoreDepth, savedDepth} from './dive-record.js';
import {restoreSeparationCounters} from './separation-name.js';
/** Saved state is in the frame of the rotating home planet; saves from before it are not read. */
export const PHYSICS_MODEL = 'rotating-primary-v1';
import {validUniversalTime, setUniversalTime} from './universal-time.js';
import {fleet} from './fleet.js';
import {recallScars} from './scorch.js';
import {restoreBuilts, savedBuilts, type SavedBuilt} from './as-built.js';
import {setDown} from './set-down.js';
import {createThermal, type ThermalState} from './thermal.js';
import {resolveTargets, type DockingPortPair} from './relative-navigation.js';
import {createCharge} from './power.js';
import {validateManeuverNode, type ManeuverNodeRecord} from './maneuver-node.js';
import {restoreChain, savedChain, type SavedChain} from './maneuver-chain.js';
import {homeParts, restoreTether, savedTether, type SavedTether} from './tether.js';
import {restoreWorld, worldTarget} from './world-target.js';
import {restoreSteering, savedSteering, type Steering} from './steered-attitude.js';
import * as T from 'three';
import {isGone, lastWay, vanish, wholeOf} from './gone.js';
import {validateTransferGuide, type TransferGuide} from './lunar-transfer.js';
import {Flight, statistics, validateCraft, type FlightPart, type WheelMotion} from './core.js';
import {suspensionTravel} from './landing-gear.js';
import {spec} from './catalog.js';
import {bodyOrbitState, referenceBody} from './celestial.js';
import {groundPrint} from './terrain.js';
import {SAS_MODES} from './navigation.js';
import {centerOfMass} from './center-of-mass.js';
import {FLIGHT_ENVIRONMENTS} from './flight-environments.js';
const flags = [
  'started',
  'crashed',
  'landed',
  'sas',
  'brake',
  'reactionEnabled',
  'steeringEnabled',
  'driveEnabled'
] as const;
const numberKeys = ['time', 'stage', 'throttle', 'ballast', 'trim', 'maxAltitude', 'landedTime'] as const;
type FlagKey = (typeof flags)[number];
type NumberKey = (typeof numberKeys)[number];
const numbers: Readonly<Record<NumberKey, readonly [number, number]>> = {
  time: [0, 1e12],
  stage: [-1, 1000],
  throttle: [0, 1],
  ballast: [0, 1],
  trim: [-0.6, 0.6],
  maxAltitude: [0, 1e12],
  landedTime: [0, 1e12]
};
/** Saved flight flags and numbers (validated against flags/numbers on load). */
export type SavedFlightState = Record<FlagKey, boolean> & Record<NumberKey, number>;
/** Extra data stored with a saved flight (name, pilot, ...). */
export type SavedFlightMeta = Record<string, unknown>;
/** A flight in the save format written by saveFlight; loadFlight validates every field at runtime because saves are untrusted. */
export interface SavedFlight {
  kind: string;
  version: number;
  /** Missing in legacy saves: authored datum. Applies only to parts[].p. */
  partFrame?: string;
  vesselId?: string;
  physicsModel?: string;
  universalTime?: number;
  vesselName?: string;
  separationCount?: number;
  failureEvents?: FailureEvent[];
  failureDynamics?: boolean;
  /** Nothing is left of it; its parts are recorded as they were (gone.ts). Older builds find it broken. */
  gone?: boolean;
  parts: FlightPart[];
  environment: string;
  pos: import('three').Vector3Tuple;
  vel: number[];
  q: import('three').QuaternionTuple;
  omega: number[];
  holdQ: number[] | null;
  sasMode: string;
  /** The heading and pitch, or the like, the SAS is kept on (absent in older saves; their readers hold `holdQ`). */
  steeredAttitude?: Steering;
  /** Parted at its winch ring (tether.ts); its parts are recorded as they stand closed. Older builds pass over it. */
  tether?: SavedTether;
  navigationFrame?: NavigationFrame;
  navigationAuto?: boolean;
  orbitalAscentSettings?: Parameters<typeof orbitalAscentSettings>[0] | null;
  runwayEnd?: string;
  /** What the player asked of the automatic landing (lander-settings.ts); absent: nothing. */
  landing?: LandingSettings;
  /** The orbit asked of the automatic ascent from the Moon (lunar-launch-settings.ts); absent: the usual one. */
  moonAscent?: LunarLaunchSettings;
  cruiseSettings?: Parameters<typeof cruiseSettings>[0];
  targetPartId?: string | null;
  /** The world that is the target in place of a craft (world-target.ts); absent: none. Older builds pass over it. */
  targetWorld?: string;
  dockingPorts?: DockingPortPair | null;
  portTranslationEnabled?: boolean;
  maneuver?: ManeuverNodeRecord | null;
  /** The plans after `maneuver`; absent where it stands alone, and in older saves (their readers skip it). */
  maneuverChain?: SavedChain;
  transferGuide?: TransferGuide | null;
  state: SavedFlightState;
  /** The mark of the ground it stands on (terrain.ts groundPrint), where that is no ball; absent in older saves. */
  ground?: string;
  /** The greatest depth under water, m (dive-record.ts); absent in older saves and where it has not dived. */
  maxDepth?: number;
  /** Landing gear down; saves written before it load with the gear down. */
  gearDeployed?: boolean;
  flapStage?: number;
  /** Where the flaps stand on their way to the stage (core.ts flapPosition); absent in older saves: at it. */
  flapPosition?: number;
  /** Spoiler mode and how far the spoilers stand (wing-section.ts); absent in older saves: retracted. */
  spoilerMode?: SpoilerMode;
  spoilers?: number;
  /** The trimmable stabilizer's incidence and setting (stabilizer-trim.ts, degrees); absent in older saves: 0. */
  stabilizer?: number;
  stabilizerTarget?: number;
  rcsEnabled?: boolean;
  fuel: [string, number][];
  charge?: [string, number][];
  observations?: [string, ObservationState][];
  thermal?: [string, ThermalState][];
  /** Heat-loop temperature, K; absent in saves from before the loop existed. */
  loopTemperature?: number;
  active: string[];
  deflections: [string, number][];
  gimbals: [string, number[]][];
  wheelMotion: [string, WheelMotion & {travel?: number}][];
  chutes: [string, import('./recovery.js').ParachuteState][];
  /** The craft that its vessels were built as, where a part of one is gone (as-built.ts); absent in older saves. */
  built?: SavedBuilt[];
  detached?: SavedFlight[];
  meta?: SavedFlightMeta;
}
/** Shared limits while loading a flight and its detached vessels. */
export interface FlightLoadBudget {
  count: number;
  ids: Set<string>;
  vesselIds: Set<string>;
}
export interface FlightLoadOptions {
  depth?: number;
  budget?: FlightLoadBudget;
}
/** What a save tells of craft as they were built, wherever in it that stands. */
const builtsIn = (value: SavedFlight): unknown[] => [
  ...(Array.isArray(value.built) ? value.built : []),
  ...(value.detached ?? []).flatMap(builtsIn)
];
/** The ground each vessel of a save stood on, by its id. */
function groundsOf(value: SavedFlight, out = new Map<string, string>()): Map<string, string> {
  if (value.vesselId !== undefined && value.ground !== undefined) out.set(value.vesselId, value.ground);
  for (const child of value.detached ?? []) groundsOf(child, out);
  return out;
}
const check: (ok: unknown) => asserts ok = ok => {
  if (!ok) throw Error('飛行保存データの形式または値が不正です');
};
const vector = (a: unknown, n: number, limit: number): number[] => {
  check(Array.isArray(a) && a.length === n && a.every(v => Number.isFinite(v) && Math.abs(v) <= limit));
  return a;
};
const quaternion = (a: readonly number[]): readonly number[] => {
  vector(a, 4, 1.01);
  check(Math.abs(a.reduce((s, v) => s + v * v, 0) - 1) < 0.01);
  return a;
};
/** A copied observation quality has both periods (copyObservationQuality throws otherwise); this states it in the type. */
function completeQuality(
  q: ReturnType<typeof copyObservationQuality>
): Required<NonNullable<ReturnType<typeof copyObservationQuality>>> | undefined {
  if (!q) return undefined;
  const {day, night} = q;
  check(day && night);
  return {day, night};
}
/** The part a validated save entry names (entries() only admits ids of the craft's parts). */
function savedPart(byId: ReadonlyMap<string, FlightPart>, id: string): FlightPart {
  const p = byId.get(id);
  check(p);
  return p;
}
function entries<V, R>(
  values: readonly (readonly [string, V])[] | undefined,
  allowed: ReadonlySet<string>,
  read: (v: V, id: string) => R
): Map<string, R> {
  check(Array.isArray(values) && values.length <= 400);
  const out = new Map<string, R>();
  for (const row of values) {
    check(Array.isArray(row) && row.length === 2 && allowed.has(row[0]) && !out.has(row[0]));
    out.set(row[0], read(row[1], row[0]));
  }
  return out;
}
const standingOn = (f: Flight): string =>
  f.landed ? groundPrint(referenceBody(f.pos, f.universalTime).id) : '';
export function saveFlight(f: Flight, meta: SavedFlightMeta = {}): SavedFlight {
  const built = savedBuilts(fleet(f).map(v => v.parts)),
    saved = saveVessel(f, meta);
  return built.length ? {...saved, built} : saved;
}
function saveVessel(f: Flight, meta: SavedFlightMeta = {}): SavedFlight {
  const chain = savedChain(f),
    steeredAttitude = savedSteering(f),
    tether = savedTether(f),
    // (Of one that is gone, what it was: gone.ts.)
    whole = wholeOf(f);
  const state: SavedFlightState = {
    started: f.started,
    crashed: f.crashed,
    landed: f.landed,
    sas: f.sas,
    brake: f.brake,
    reactionEnabled: f.reactionEnabled,
    steeringEnabled: f.steeringEnabled,
    driveEnabled: f.driveEnabled,
    time: f.time,
    stage: f.stage,
    throttle: f.throttle,
    ballast: f.ballast,
    trim: f.trim,
    maxAltitude: f.maxAltitude,
    landedTime: f.landedTime
  };
  return structuredClone({
    kind: saveKind('flight'),
    version: 2,
    partFrame: SAVED_PART_FRAME,
    vesselId: f.vesselId,
    physicsModel: PHYSICS_MODEL,
    universalTime: f.universalTime,
    vesselName: f.vesselName,
    separationCount: f.separationCount,
    failureEvents: f.failureEvents ?? [],
    failureDynamics: f.failureDynamics === true,
    parts: structuredClone(isGone(f) ? whole.parts : homeParts(f)),
    ...(isGone(f) ? {gone: true} : {}),
    environment: f.environment,
    pos: f.pos.toArray(),
    vel: lastWay(f).toArray(),
    q: f.q.toArray(),
    omega: f.omega.toArray(),
    holdQ: f.holdQ?.toArray() || null,
    sasMode: f.sasMode,
    ...(steeredAttitude ? {steeredAttitude} : {}),
    ...(tether ? {tether} : {}),
    navigationFrame: f.navigationFrame ?? 'orbit',
    navigationAuto: f.navigationAuto !== false,
    orbitalAscentSettings: f.orbitalAscentSettings ? orbitalAscentSettings(f.orbitalAscentSettings) : null,
    runwayEnd: runwayEnd(f.runwayEnd),
    ...(askedLanding(f) ? {landing: askedLanding(f) ?? undefined} : {}),
    ...(askedLunarLaunch(f) ? {moonAscent: askedLunarLaunch(f) ?? undefined} : {}),
    cruiseSettings: f.cruiseSettings ? cruiseSettings(f.cruiseSettings) : null,
    targetPartId: f.targetPartId,
    ...(worldTarget(f) && !f.targetPartId ? {targetWorld: worldTarget(f)?.id} : {}),
    dockingPorts: f.dockingPorts,
    portTranslationEnabled: f.portTranslationEnabled,
    maneuver: f.maneuver || null,
    ...(chain ? {maneuverChain: chain} : {}),
    transferGuide: f.transferGuide || null,
    state,
    ...(standingOn(f) ? {ground: standingOn(f)} : {}),
    ...(greatestDepth(f) ? {maxDepth: greatestDepth(f)} : {}),
    gearDeployed: f.gearDeployed,
    flapStage: f.flapStage,
    flapPosition: f.flapPosition,
    spoilerMode: f.spoilerMode,
    spoilers: f.spoilers,
    stabilizer: f.stabilizer,
    stabilizerTarget: f.stabilizerTarget,
    rcsEnabled: f.rcsEnabled,
    fuel: [...whole.fuel],
    charge: [...whole.charge],
    observations: [...whole.observations],
    thermal: [...whole.thermal],
    loopTemperature: f.loopTemperature,
    active: [...whole.active],
    deflections: [...whole.deflections],
    gimbals: [...whole.gimbals].map(([k, v]) => [k, v.toArray()]),
    wheelMotion: whole.parts.flatMap((p): SavedFlight['wheelMotion'] => {
      const motion = whole.wheelMotion.get(p.id);
      return motion ? [[p.id, {...motion, travel: suspensionTravel(p.type)}]] : [];
    }),
    chutes: [...whole.chutes],
    detached: f.detached.map(child => saveVessel(child)),
    meta
  });
}
export function loadFlight(
  value: SavedFlight,
  {depth = 0, budget = {count: 0, ids: new Set(), vesselIds: new Set()}}: FlightLoadOptions = {}
): Flight {
  check(depth <= 32);
  check(isSaveKind(value?.kind, 'flight') && (value.version === 1 || value.version === 2));
  // Version 2 prevents older readers from treating centre coordinates as authored
  // coordinates. Version 1 with a marker was written during the migration.
  check(value.partFrame === SAVED_PART_FRAME || (value.version === 1 && value.partFrame === undefined));
  check(value.physicsModel === PHYSICS_MODEL);
  const parts = validateCraft({
      version: 1,
      parts: value.partFrame === SAVED_PART_FRAME ? value.parts : convertSavedPartFrame(value.parts, 'encode')
    }),
    byId = new Map<string, FlightPart>(parts.map(p => [p.id, p]));
  check(parts.filter(p => !p.parent).length === 1);
  const vesselId = value.vesselId === undefined ? 'legacy:' + parts[0].id : value.vesselId;
  check(
    typeof vesselId === 'string' &&
      vesselId.length > 0 &&
      vesselId.length <= 256 &&
      !budget.vesselIds.has(vesselId)
  );
  budget.vesselIds.add(vesselId);
  budget.count += parts.length;
  check(budget.count <= 400);
  for (const p of parts) {
    check(!budget.ids.has(p.id));
    budget.ids.add(p.id);
  }
  const children = value.detached ?? [];
  check(Array.isArray(children) && children.length <= 400);
  check(FLIGHT_ENVIRONMENTS.includes(value.environment));
  vector(value.pos, 3, 1e12);
  vector(value.vel, 3, 1e6);
  vector(value.omega, 3, 1e4);
  quaternion(value.q);
  if (value.holdQ !== null) quaternion(value.holdQ);
  check(Object.hasOwn(SAS_MODES, value.sasMode));
  check(value.navigationAuto === undefined || typeof value.navigationAuto === 'boolean');
  check(value.navigationFrame === undefined || ['orbit', 'surface'].includes(value.navigationFrame));
  check(value.gearDeployed === undefined || typeof value.gearDeployed === 'boolean');
  check(
    value.flapStage === undefined ||
      (Number.isInteger(value.flapStage) && value.flapStage >= 0 && value.flapStage <= 3)
  );
  check(
    value.flapPosition === undefined ||
      (Number.isFinite(value.flapPosition) && value.flapPosition >= 0 && value.flapPosition <= 3)
  );
  check(value.spoilerMode === undefined || ['retracted', 'armed', 'extended'].includes(value.spoilerMode));
  check(
    value.spoilers === undefined ||
      (typeof value.spoilers === 'number' && value.spoilers >= 0 && value.spoilers <= 1)
  );
  for (const key of ['stabilizer', 'stabilizerTarget'] as const)
    check(
      value[key] === undefined ||
        (Number.isFinite(value[key]) &&
          value[key] >= STABILIZER_NOSE_UP &&
          value[key] <= STABILIZER_NOSE_DOWN)
    );
  check(value.state && typeof value.state === 'object');
  for (const k of flags) check(typeof value.state[k] === 'boolean');
  for (const k of numberKeys) {
    const [min, max] = numbers[k];
    check(Number.isFinite(value.state[k]) && value.state[k] >= min && value.state[k] <= max);
  }
  check(Number.isInteger(value.state.stage));
  const ids = new Set(byId.keys()),
    tankIds = new Set(parts.filter(p => spec(p).fuel || spec(p).monoprop).map(p => p.id));
  const fuel = entries(value.fuel, tankIds, (v, id) => {
    const d = spec(savedPart(byId, id)),
      capacity = d.fuel || d.monoprop;
    check(capacity !== undefined && Number.isFinite(v) && v >= 0 && v <= capacity);
    return v;
  });
  check(fuel.size === tankIds.size);
  check(
    Array.isArray(value.active) &&
      value.active.length <= 400 &&
      new Set(value.active).size === value.active.length &&
      value.active.every(id => {
        const p = byId.get(id);
        return p !== undefined && !!spec(p).thrust;
      })
  );
  const deflections = entries(value.deflections, ids, v => {
      check(Number.isFinite(v) && Math.abs(v) <= Math.PI);
      return v;
    }),
    gimbals = entries(value.gimbals, ids, v => new T.Vector3(...vector(v, 3, Math.PI))),
    wheelMotion = entries(
      value.wheelMotion,
      new Set(parts.filter(p => spec(p).wheel).map(p => p.id)),
      (v, id) => {
        check(
          v &&
            (['angle', 'speed', 'steer'] as const).every(k => Number.isFinite(v[k]) && Math.abs(v[k]) < 1e6)
        );
        const savedTravel = v.travel === undefined ? 0.18 : v.travel, // All legacy wheels used 0.18 m.
          anchor = v.anchor === undefined ? undefined : vector(v.anchor, 3, 1e12);
        check(Number.isFinite(savedTravel) && savedTravel > 0);
        const travel = suspensionTravel(savedPart(byId, id).type);
        check(
          v.extension === undefined ||
            (Number.isFinite(v.extension) && v.extension >= 0 && v.extension <= savedTravel)
        );
        return {
          angle: v.angle,
          speed: v.speed,
          steer: v.steer,
          ...(v.extension === undefined
            ? {}
            : {extension: savedTravel === travel ? v.extension : (v.extension / savedTravel) * travel}),
          ...(anchor ? {anchor: [anchor[0], anchor[1], anchor[2]] satisfies WheelMotion['anchor']} : {})
        };
      }
    ),
    chuteIds = new Set(parts.filter(p => spec(p).parachute).map(p => p.id)),
    chutes = entries(value.chutes, chuteIds, v => {
      check(
        v &&
          ['stowed', 'armed', 'reefed', 'open', 'landed', 'cut'].includes(v.status) &&
          Number.isFinite(v.fraction) &&
          v.fraction >= 0 &&
          v.fraction <= 1
      );
      return {status: v.status, fraction: v.fraction};
    });
  check(chutes.size === chuteIds.size);
  const observationIds = new Set(parts.filter(p => spec(p).surfaceObservation === true).map(p => p.id)),
    observations =
      value.observations === undefined
        ? createObservations(parts)
        : entries(value.observations, observationIds, (s): ObservationState => {
            check(
              s &&
                typeof s.enabled === 'boolean' &&
                (['day', 'night'] as const).every(k => Number.isFinite(s[k]) && s[k] >= 0 && s[k] <= 1e12)
            );
            if (s.sites !== undefined) {
              check(s.sites && typeof s.sites === 'object' && !Array.isArray(s.sites));
              for (const [id, data] of Object.entries(s.sites)) {
                check(
                  id !== DELIVERY_SITE.id &&
                    !!deliverySite(id) &&
                    data &&
                    (['day', 'night'] as const).every(
                      k => Number.isFinite(data[k]) && data[k] >= 0 && data[k] <= 1e12
                    )
                );
                copyObservationQuality(data.quality, data);
              }
            }
            const quality = completeQuality(copyObservationQuality(s.quality, s));
            const sounding = s.sounding === undefined ? undefined : readSounding(s.sounding);
            check(sounding !== null);
            return {
              enabled: s.enabled,
              day: s.day,
              night: s.night,
              ...(quality ? {quality} : {}),
              ...(s.sites ? {sites: structuredClone(s.sites)} : {}),
              ...(sounding ? {sounding} : {})
            };
          });
  check(observations.size === observationIds.size);
  const batteryIds = new Set(parts.filter(p => spec(p).battery).map(p => p.id)),
    charge =
      value.charge === undefined
        ? createCharge(parts)
        : entries(value.charge, batteryIds, (v, id) => {
            const battery = spec(savedPart(byId, id)).battery;
            check(battery !== undefined && Number.isFinite(v) && v >= 0 && v <= battery);
            return v;
          });
  check(charge.size === batteryIds.size);
  const maneuver = validateManeuverNode(value.maneuver),
    transferGuide = validateTransferGuide(value.transferGuide);
  check(value.sasMode !== 'maneuver' || maneuver !== null);
  check(value.rcsEnabled === undefined || typeof value.rcsEnabled === 'boolean');
  check(
    value.targetPartId === undefined ||
      value.targetPartId === null ||
      (typeof value.targetPartId === 'string' && value.targetPartId.length <= 200)
  );
  {
    const ports = value.dockingPorts;
    check(
      ports === undefined ||
        ports === null ||
        (typeof ports === 'object' &&
          (['own', 'target'] as const).every(k => typeof ports[k] === 'string' && ports[k].length <= 200))
    );
  }
  check(value.portTranslationEnabled === undefined || typeof value.portTranslationEnabled === 'boolean');
  const thermal =
    value.thermal === undefined
      ? createThermal(parts)
      : entries(value.thermal, ids, (v, id) => {
          const d = spec(savedPart(byId, id));
          check(
            v &&
              Number.isFinite(v.temperature) &&
              v.temperature >= 0 &&
              v.temperature <= 1e9 &&
              Number.isFinite(v.ablator) &&
              v.ablator >= 0 &&
              v.ablator <= (d.ablator || 0) &&
              typeof v.failed === 'boolean'
          );
          check(v.core === undefined || (Number.isFinite(v.core) && v.core >= 3 && v.core < 5000));
          check(v.melted === undefined || (Number.isFinite(v.melted) && v.melted >= 0 && v.melted <= 1));
          return {
            temperature: v.temperature,
            ablator: v.ablator,
            failed: v.failed,
            ...(d.vault && v.core !== undefined ? {core: v.core} : {}),
            ...(d.vault && v.melted !== undefined ? {melted: v.melted} : {})
          };
        });
  check(thermal.size === ids.size);
  check(![...thermal.values()].some(s => s.failed) || value.state.crashed);
  check(
    value.vesselName === undefined || (typeof value.vesselName === 'string' && value.vesselName.length <= 80)
  );
  check(
    value.separationCount === undefined ||
      (Number.isSafeInteger(value.separationCount) &&
        value.separationCount >= 0 &&
        value.separationCount <= 1e9)
  );
  if (value.universalTime !== undefined) validUniversalTime(value.universalTime);
  check(savedDepth(value.maxDepth));
  check(value.ground === undefined || (typeof value.ground === 'string' && value.ground.length <= 20));
  check(value.failureDynamics === undefined || typeof value.failureDynamics === 'boolean');
  check(!value.failureDynamics || value.state.crashed);
  check(value.gone === undefined || (value.gone === true && value.state.crashed));
  const failureEvents = validateFailureEvents(value.failureEvents);
  const ascent = value.orbitalAscentSettings ? orbitalAscentSettings(value.orbitalAscentSettings) : null;
  const arrivalEnd = runwayEnd(value.runwayEnd);
  const cruise = value.cruiseSettings ? cruiseSettings(value.cruiseSettings) : null;
  const landing = value.landing === undefined ? null : savedLanding(value.landing);
  check(landing !== undefined);
  const moonAscent = value.moonAscent === undefined ? null : savedLunarLaunch(value.moonAscent);
  check(moonAscent !== undefined);
  const f = new Flight(parts, value.environment);
  if (landing) restoreLanding(f, landing);
  if (moonAscent) restoreLunarLaunch(f, moonAscent);
  f.failureEvents = failureEvents;
  f.failureDynamics = value.failureDynamics ?? false;
  f.orbitalAscentSettings = ascent;
  f.cruiseSettings = cruise;
  f.runwayEnd = arrivalEnd;
  f.vesselId = vesselId;
  f.separationCount = value.separationCount ?? 0;
  f.universalTime = value.universalTime ?? value.state.time;
  f.vesselName =
    value.vesselName ?? (typeof value.meta?.name === 'string' ? value.meta.name.slice(0, 80) : '機体');
  f.thermal = thermal;
  if (value.loopTemperature !== undefined) {
    check(
      Number.isFinite(value.loopTemperature) && value.loopTemperature >= 3 && value.loopTemperature < 5000
    );
    f.loopTemperature = value.loopTemperature;
  }
  f.dockingPorts = value.dockingPorts ? structuredClone(value.dockingPorts) : null;
  f.portTranslationEnabled = value.portTranslationEnabled ?? false;
  f.targetPartId = value.targetPartId ?? null;
  if (!f.targetPartId) restoreWorld(f, value.targetWorld);
  f.rcsEnabled = value.rcsEnabled ?? false;
  f.maneuver = maneuver;
  restoreChain(f, value.maneuverChain);
  f.transferGuide = transferGuide;
  const s = value.state;
  f.started = s.started;
  f.crashed = s.crashed;
  f.landed = s.landed;
  f.sas = s.sas;
  f.brake = s.brake;
  f.gearDeployed = value.gearDeployed ?? true;
  f.flapStage = value.flapStage ?? 0;
  f.flapPosition = value.flapPosition ?? f.flapStage;
  f.spoilerMode = value.spoilerMode ?? 'retracted';
  f.spoilers = value.spoilers ?? 0;
  f.stabilizer = value.stabilizer ?? 0;
  f.stabilizerTarget = value.stabilizerTarget ?? f.stabilizer;
  f.reactionEnabled = s.reactionEnabled;
  f.steeringEnabled = s.steeringEnabled;
  f.driveEnabled = s.driveEnabled;
  f.time = s.time;
  f.stage = s.stage;
  f.throttle = s.throttle;
  f.ballast = s.ballast;
  f.trim = s.trim;
  f.maxAltitude = s.maxAltitude;
  restoreDepth(f, value.maxDepth);
  f.landedTime = s.landedTime;
  f.pos.fromArray(value.pos);
  f.vel.fromArray(value.vel);
  f.q.fromArray(value.q).normalize();
  f.omega.fromArray(value.omega);
  f.holdQ = value.holdQ ? new T.Quaternion().fromArray(value.holdQ).normalize() : f.q.clone();
  f.sasMode = value.sasMode;
  restoreSteering(f, value.steeredAttitude);
  f.navigationFrame = value.navigationFrame ?? 'orbit';
  f.navigationAuto = value.navigationAuto ?? true;
  f.fuel = fuel;
  f.charge = charge;
  f.observations = observations;
  f.active = new Set(value.active);
  f.deflections = deflections;
  f.gimbals = gimbals;
  f.wheelMotion = wheelMotion;
  f.chutes = chutes;
  restoreTether(f, value.tether);
  f.buildColliders();
  f.stats = statistics(f.parts, f.fuel, f.ballast, f.thermal, f.gearDeployed);
  if (value.gone) vanish(f, true);
  f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  try {
    for (const child of children) f.detached.push(loadFlight(child, {depth: depth + 1, budget}));
    if (depth === 0) {
      recallScars(f, value.meta?.scorch);
      const all = fleet(f),
        time = value.universalTime ?? Math.max(...all.map(v => v.universalTime));
      const checkTimes = (r: SavedFlight): void => {
        if (r.universalTime !== undefined && r.universalTime !== time)
          throw Error('機体間の共通時刻が一致しません');
        for (const child of r.detached ?? []) checkTimes(child);
      };
      if (value.universalTime !== undefined) checkTimes(value);
      setUniversalTime(f, time);
      restoreSeparationCounters(all);
      setDown(all, groundsOf(value));
      for (const v of all) v.orbit = bodyOrbitState(centerOfMass(v), v.vel, time);
      for (const v of all) updateNavigationFrame(v);
      resolveTargets(f, {strict: true});
      restoreBuilts(
        builtsIn(value),
        all.map(v => v.parts),
        text => validateCraft({version: 1, parts: JSON.parse(text)})
      );
    }
  } catch (error) {
    f.dispose();
    throw error;
  }
  return f;
}
