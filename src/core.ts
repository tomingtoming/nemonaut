import {startAtMoon} from './flight-environments.js';
import {validateShape, validateCuts} from './shape-check.js';
import {randomId} from './random-id.js';
import {withinLegacyPositionLimit} from './part-save-frame.js';
import {instrumentForward, instrumentRotation, usesAxialControls} from './command-frame.js';
import {isParked} from './ground-rest.js';
import {fractureVessel, copyPartState} from './fracture.js';
import {stepVaults, vaultState} from './vault.js';
import {VESSEL_HEAT, vesselHeatStep, overheatVictim, type VesselHeatReading} from './vessel-heat.js';
import {recordFailure, type FailureEvent} from './failure-events.js';
import {cargoReleaseAllowed, cargoReleaseDirection} from './cargo-access.js';
import {createPartColliders, type PartCollider} from './part-colliders.js';
import {attitudeCommands} from './flight-input.js';
import {updateNavigationFrame, type NavigationFrame} from './navigation-frame.js';
import {sasTrim, handOverSasTrim, type SasTrimAxes} from './sas-trim.js';
import {followBankHeading, manualAttitudeTarget} from './sas-attitude.js';
import {
  CAPTURE_RATE,
  FOLLOW_LIMIT,
  brakingTime,
  controlAcceleration,
  heavyCommand,
  weakness
} from './sas-gain.js';
import {
  createObservations,
  observationDemand,
  advanceObservations,
  type ObservationMap
} from './observation.js';
import {createBodyAerodynamics, bodyDrag, type BodyAerodynamics} from './body-drag.js';
import {foldedGearCenter, gearMassCenter, gearRetracted, suspensionTravel} from './landing-gear.js';
import {separationName} from './separation-name.js';
import {mediumDensity, submergedFraction} from './buoyancy.js';
import {WaterGeometry} from './water-loads.js';
import {engineSubmersion} from './engine-medium.js';
import {angularMomentum, angularVelocity} from './angular-momentum.js';
import {transferFuel} from './fuel-transfer.js';
import {advanceWorldPhysics} from './world-physics.js';
import {fleet, canControl} from './fleet.js';
import {stagePressRuns} from './vessel-controls.js';
import {probeRelease} from './probe-release.js';
import {
  launchSiteOrientation,
  overWater,
  shoreline,
  frozenSurfaceState,
  surfaceAngularVelocity,
  surfaceOrientation,
  surfaceVelocity,
  surfaceRelativeVelocity,
  rotatingFrameCorrection
} from './surface-frame.js';
import {GRIP, groundHeight, groundUnder} from './terrain.js';
import {
  lunarTransferSeed,
  createTransferGuide,
  advanceTransferGuide,
  type TransferGuide
} from './lunar-transfer.js';
import {validateAttachments} from './attachment-nodes.js';
import {flightThermalStep, forgetThermalShape} from './flight-thermal.js';
import {createThermal, type ThermalMap, type ThermalStepResult} from './thermal.js';
import {portGuidance, portTranslation, type PortVessel} from './port-navigation.js';
import {relativeState, resolveTargets, type DockingPortPair} from './relative-navigation.js';
import {rcsLayout, mixRCS, burnRCS, type RcsJet, type RcsLayout} from './rcs.js';
import {createCharge, powerStep, type ChargeMap, type PowerReading} from './power.js';
import {maneuverDirection, advanceManeuver, type ManeuverNodeRecord} from './maneuver-node.js';
import {validateSymmetry} from './symmetry.js';
import * as T from 'three';
import {isPartType, PARTS, spec, type Part} from './catalog.js';
import {shroudedEngines} from './engine-shrouds.js';
import RAPIER from './physics.js';
import {wingLoads} from './wing-loads.js';
import {AOA_LIMIT, mainWings, protectPitch, wingAngleOfAttack} from './aoa-protection.js';
import {loadLimit} from './load-limit.js';
import {wingSections, deflected, sectionCamberLift, spoilerTarget, type SpoilerMode} from './wing-section.js';
import {
  sectionSound,
  wingAspects,
  wingSurfaces,
  panelAspect,
  wingThickness,
  type WingSurface
} from './wing-aspect.js';
import {
  boxCenter,
  partRotation,
  partMass,
  partCenter,
  aeroPoint,
  aeroAnalysis,
  flapDeflection,
  flapSetting,
  surfaceForceScale,
  controlDeflection,
  type AeroPart,
  type MassPart,
  type AeroAnalysis
} from './aero.js';
import {PLANET, bodyAir, type atmosphere} from './planet.js';
import {SUN_FIRE} from './bodies.js';
import {
  referenceBody,
  bodyState,
  bodyAltitude,
  bodyUp,
  bodyGravity,
  bodyOrbitState,
  advanceCelestialOrbit,
  moonTrial,
  type OrbitState
} from './celestial.js';
import {parachuteStep, parachuteDrag, type ParachuteState} from './recovery.js';
import {navDirections, attitudeTarget, type NavDirections} from './navigation.js';
import {
  createFuel,
  fuelNetworks,
  engineBurn,
  engineMaxThrust,
  vacuumIsp,
  type FuelMap,
  type FuelNetworks,
  type ResourcePart
} from './resources.js';
import {centerOfMass} from './center-of-mass.js';
import {takeoffStabilizer} from './landing-trim.js';
import {
  hasStabilizerTrim,
  autoStabilizerTarget,
  stabilizerEquivalent,
  stabilizerDeflection,
  clampStabilizer,
  protectTail,
  STABILIZER_RATE
} from './stabilizer-trim.js';
import {scrapes, scrapeStep, type ScrapeContact} from './belly-scrape.js';
import {validateActionGroups} from './action-groups.js';
import {isPaintId} from './paint.js';
await RAPIER.init();
/** Where a docked part came from: its vessel name and mission epoch (kept through dock/undock). */
export interface MissionOrigin {
  name: string;
  epoch: number;
}
/** A craft part as validateCraft accepts it and Flight holds it: the catalog Part plus the per-part settings. */
export interface FlightPart extends Part {
  fuelLoad?: number;
  thrustLimit?: number;
  controlLimit?: number;
  controlPitch?: boolean;
  controlYaw?: boolean;
  controlRoll?: boolean;
  fuelCrossfeed?: boolean;
  missionOrigin?: MissionOrigin;
}
/** A saved or designed craft before validation (untyped callers pass any parts and get them back as any). */
export interface CraftRecord<A extends FlightPart[] = FlightPart[]> {
  version?: unknown;
  parts?: A;
}
/** The part fields statistics reads. */
export type StatisticsPart = AeroPart &
  MassPart &
  Pick<ResourcePart, 'thrustLimit'> & {parent?: string | null};
/** Mass, propulsion and aerodynamic summary of a set of parts (statistics). */
export interface FlightStats {
  mass: number;
  dry: number;
  fuel: number;
  thrust: number;
  com: T.Vector3;
  twr: number;
  dv: number;
  aero: AeroAnalysis;
}
/** Pilot input for one step; omitted axes are zero. */
export interface FlightInput {
  assemblyAttitude?: {pitch?: number; yaw?: number; roll?: number};
  pitch?: number;
  yaw?: number;
  roll?: number;
  precision?: boolean;
  drive?: number;
  translateX?: number;
  translateY?: number;
  translateZ?: number;
  portForward?: number;
  portRight?: number;
  portUp?: number;
  /** The THS trim switch (stabilizer-trim.ts): +1 trims nose up, -1 nose down, at the stabilizer's rate. */
  stabilizerTrim?: number;
}
/** Wheel animation and suspension state per wheel part (plain data: structured-cloned, never a Vector3). */
export interface WheelMotion {
  angle: number;
  speed: number;
  steer: number;
  extension?: number;
  /** Where a braked tyre grips the ground, in the reference body's fixed frame; absent while it rolls or slides. */
  anchor?: [number, number, number];
  readonly isVector3?: never;
}
// A braked tyre that has all but stopped (below the grip speed, m/s) grips the ground as static friction
// does: a damped spring (per kilogram carried: 1/s² and 1/s) ties it to the point where it stopped and holds
// any force below the grip limit, which a force proportional to speed alone cannot do without creeping.
// The damping keeps the explicit force stable at 60 Hz steps for a craft that rocks on its gear.
/** How fast the flaps travel (stages a second): five seconds a stage, fifteen out to the landing setting. */
export const FLAP_TRAVEL = 0.2;
const TYRE_GRIP_STIFFNESS = 160,
  TYRE_GRIP_DAMPING = 16,
  TYRE_GRIP_SPEED = 0.01;
/** A wheel touching the ground during a step. */
export interface WheelContact {
  id: string;
  point: T.Vector3Tuple;
  halfAxle: T.Vector3Tuple;
  time: number;
}
/** What stepBody reports about the last step (empty until the first step). */
export interface FlightTelemetry {
  thermal: ThermalStepResult;
  force: T.Vector3;
  /** About the centre of mass: the applied forces' moments and the body's aerodynamic moment (not the reaction wheels). */
  torque: T.Vector3;
  engineForce: T.Vector3;
  power: PowerReading;
  stallCount: number;
  contacts: number;
  wheelContacts: WheelContact[];
  wheelImpactSpeed: number;
  commands: ReturnType<typeof attitudeCommands>;
  engine: string;
  atmosphere?: ReturnType<typeof atmosphere>;
  surfaceSpeed?: number;
  groundContact?: boolean;
}
/** The navigation target as stepBody reads it: a vessel or a start-of-step snapshot of one. */
export type FlightTarget = PortVessel;
/** Share of the speed a stage is thrown off with that its turn may take from any point of it. */
const TURN_SHARE = 0.7;
/** How much of a declared spin a stage may have so that every point of it still moves `away`, at `speed` with its middle. */
function gentleSpin(
  child: {parts: readonly Part[]; stats: {com: T.Vector3}; q: T.Quaternion},
  away: T.Vector3,
  spin: T.Vector3,
  speed: number
): number {
  const arm = new T.Vector3();
  let back = 0;
  for (const p of child.parts) {
    const half = new T.Vector3(...spec(p).size).multiplyScalar(0.5),
      turn = partRotation(p);
    for (let i = 0; i < 8; i++) {
      arm
        .set(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z)
        .applyQuaternion(turn)
        .add(new T.Vector3(...p.p))
        .sub(child.stats.com)
        .applyQuaternion(child.q);
      back = Math.max(back, -spin.clone().cross(arm).dot(away));
    }
  }
  return back > 0 ? Math.min(1, (TURN_SHARE * Math.max(0, speed)) / back) : 1;
}
/** Per-part state maps that separation copies: a value is a Vector3 (cloned) or plain data (structured-cloned). */
/** Throws for state the flight must hold (a lookup that cannot miss for a valid craft). */
function missing(what: string, id: string): never {
  throw Error(what + 'が見つかりません: ' + id);
}
/** A mode that points along the velocity: bobbing at the surface flips it end over end, so it holds there. */
function velocityMode(mode: string): boolean {
  return mode === 'prograde' || mode === 'retrograde' || mode === 'normal' || mode === 'antinormal';
}
/** The NavDirections entry an SAS mode names, or undefined for the other modes. */
function navDirection(d: NavDirections, mode: string): T.Vector3 | null | undefined {
  return mode === 'radial' ||
    mode === 'antiradial' ||
    mode === 'prograde' ||
    mode === 'retrograde' ||
    mode === 'normal' ||
    mode === 'antinormal'
    ? d[mode]
    : undefined;
}
export function validateCraft<A extends FlightPart[] = FlightPart[]>(
  value: CraftRecord<A> | null | undefined
): A {
  if (
    !value ||
    value.version !== 1 ||
    !Array.isArray(value.parts) ||
    !value.parts.length ||
    value.parts.length > 400
  )
    throw Error('機体形式または部品数が不正です（1〜400部品）。');
  const ids = new Set();
  for (const p of value.parts) {
    if (
      !isPartType(p.type) ||
      typeof p.id !== 'string' ||
      ids.has(p.id) ||
      !(['p', 'r'] as const).every(
        k =>
          Array.isArray(p[k]) &&
          p[k].length === 3 &&
          p[k].every(n => Number.isFinite(n) && (k === 'p' || Math.abs(n) < 10000))
      ) ||
      !withinLegacyPositionLimit(p) ||
      !Number.isInteger(p.stage) ||
      p.stage < 0 ||
      p.stage > 9
    )
      throw Error('部品データが不正です。');
    validateShape(p);
    if (
      p.referenceDirection !== undefined &&
      (!spec(p).commandFrame ||
        !Number.isInteger(p.referenceDirection) ||
        p.referenceDirection < 0 ||
        p.referenceDirection > 3)
    )
      throw Error('操縦基準が不正です');
    for (const key of [
      'cargoOpen',
      'solarOpen',
      'reactionEnabled',
      'steeringEnabled',
      'steeringReverse',
      'driveEnabled',
      'controlEnabled',
      'gimbalEnabled',
      'controlPitch',
      'controlYaw',
      'controlRoll',
      'fuelCrossfeed',
      'fuelEnabled'
    ] as const)
      if (p[key] !== undefined && typeof p[key] !== 'boolean') throw Error('部品の操作設定が不正です。');
    if (p.solarOpen !== undefined && !spec(p).solarPanels)
      throw Error('太陽翼の開閉は折りたたみ式の太陽翼の設定です。');
    if (p.steeringReverse !== undefined && !spec(p).steer)
      throw Error('逆向き操舵は操舵する車輪の設定です。');
    if (p.cargoOpen !== undefined && !spec(p).cargoBay) throw Error('貨物扉は貨物胴体の設定です。');
    if (p.fuelEnabled !== undefined && !spec(p).fuel && !spec(p).monoprop)
      throw Error('燃料使用は推進剤を持つ部品の設定です。');
    if (p.fuelCrossfeed !== undefined && !spec(p).docking && !spec(p).decoupler)
      throw Error('燃料通過はポートと分離リングの設定です。');
    if (
      p.fuelLoad !== undefined &&
      (!(spec(p).fuel || spec(p).monoprop) ||
        !Number.isFinite(p.fuelLoad) ||
        p.fuelLoad < 0 ||
        p.fuelLoad > 1)
    )
      throw Error('燃料搭載量は0〜100%です。');
    if (
      p.thrustLimit !== undefined &&
      (!spec(p).thrust || !Number.isFinite(p.thrustLimit) || p.thrustLimit < 0 || p.thrustLimit > 1)
    )
      throw Error('推力上限は0〜100%です。');
    if (
      p.controlLimit !== undefined &&
      (!spec(p).controlAxis || !Number.isFinite(p.controlLimit) || p.controlLimit < 0 || p.controlLimit > 1)
    )
      throw Error('舵角上限が不正です。');
    if (p.paint !== undefined && !isPaintId(p.paint)) throw Error('塗装の指定が不正です。');
    validateActionGroups(p);
    if (p.missionOrigin !== undefined) {
      const m = p.missionOrigin;
      if (
        !m ||
        typeof m.name !== 'string' ||
        m.name.length > 80 ||
        !Number.isFinite(m.epoch) ||
        Math.abs(m.epoch) > 1e12
      )
        throw Error('機体のミッション情報が不正です。');
    }
    ids.add(p.id);
  }
  for (const p of value.parts) {
    if (p.parent && !ids.has(p.parent)) throw Error('接続先が見つかりません。');
    const seen = new Set([p.id]);
    let n = p;
    while (n.parent) {
      if (seen.has(n.parent)) throw Error('接続に循環があります。');
      seen.add(n.parent);
      const next = value.parts.find(x => x.id === n.parent);
      if (!next) throw Error('接続先が見つかりません。');
      n = next;
    }
  }
  for (const p of value.parts)
    if (p.dockPartner !== undefined) {
      const partner = value.parts.find(x => x.id === p.dockPartner);
      if (
        typeof p.dockPartner !== 'string' ||
        !spec(p).docking ||
        !partner ||
        partner === p ||
        !spec(partner).docking ||
        partner.dockPartner !== p.id ||
        (p.parent !== partner.id && partner.parent !== p.id)
      )
        throw Error('ドッキング接続が不正です。');
    }
  validateSymmetry(value.parts);
  validateCuts(value.parts);
  validateAttachments(value.parts);
  return structuredClone(value.parts);
}
export function descendants(parts: readonly {id: string; parent?: string | null}[], id: string): Set<string> {
  const set = new Set([id]);
  let change = true;
  while (change) {
    change = false;
    for (const p of parts)
      if (p.parent != null && set.has(p.parent) && !set.has(p.id)) {
        set.add(p.id);
        change = true;
      }
  }
  return set;
}
export function statistics(
  parts: readonly StatisticsPart[],
  fuelRatio: FuelMap | number = 1,
  ballast = 0,
  thermal: ReadonlyMap<string, {ablator?: number}> | null = null,
  gearDeployed = true
): FlightStats {
  let mass = 0,
    dry = 0,
    fuel = 0,
    thrust = 0,
    weightedIsp = 0;
  const com = new T.Vector3();
  for (const p of parts) {
    const d = spec(p),
      m = partMass(p, fuelRatio, ballast, thermal);
    mass += m;
    dry +=
      d.mass +
      (thermal?.get(p.id)?.ablator ?? d.ablator ?? 0) +
      (d.monoprop
        ? fuelRatio instanceof Map
          ? fuelRatio.get(p.id) || 0
          : d.monoprop * fuelRatio * (p.fuelLoad ?? 1)
        : 0);
    fuel += d.fuel || 0;
    thrust += engineMaxThrust(p);
    weightedIsp += engineMaxThrust(p) * (d.isp || 0);
    // Folded gear carries its mass up into the body (landing-gear.ts), as its collider does.
    com.addScaledVector(gearMassCenter(p, parts, gearDeployed), m);
  }
  com.divideScalar(mass || 1);
  const isp = weightedIsp / (thrust || 1);
  return {
    mass,
    dry,
    fuel,
    thrust,
    com,
    twr: thrust / (mass * 9.81),
    dv: fuel
      ? isp * 9.81 * Math.log(mass / (dry + ballast * parts.reduce((s, p) => s + (spec(p).ballast || 0), 0)))
      : 0,
    aero: aeroAnalysis(parts)
  };
}
const up = new T.Vector3(0, 1, 0);
/** Full deflection on one axis, for asking which surfaces answer it. */
const UNIT_COMMANDS = {pitch: {pitch: 1}, yaw: {yaw: 1}, roll: {roll: 1}} as const;
const touchAxes = new T.Matrix4(),
  touchRotation = new T.Quaternion();
function extentY(p: AeroPart, q = new T.Quaternion()) {
  const d = spec(p),
    e = new T.Matrix4().makeRotationFromQuaternion(q.clone().multiply(partRotation(p))).elements;
  return (Math.abs(e[1]) * d.size[0] + Math.abs(e[5]) * d.size[1] + Math.abs(e[9]) * d.size[2]) / 2;
}
export class Flight {
  declare active: Set<string>;
  declare ballast: number;
  declare body: import('./physics.js').RigidBody;
  private waterGeometry?: WaterGeometry;
  /** Whether any water sample was wet on the last step: SAS velocity modes read it before this step's loads. */
  afloat = false;
  /** The pose a held (parked and quiet) step left the vessel in, once a solve has run from that rest. */
  private solvedRest?: {pos: T.Vector3; q: T.Quaternion};
  /** Whether solves have been skipped since the solver last ran. */
  declare bodyAerodynamics: BodyAerodynamics;
  /** Aspect ratio of each wing part's lifting surface, rebuilt with the colliders. */
  declare wingAspect: Map<string, number>;
  /** Lifting surface of each wing part, for the downwash between them, rebuilt with the colliders. */
  declare wingSurface: Map<string, WingSurface>;
  declare brake: boolean;
  declare charge: ChargeMap;
  declare chutes: Map<string, ParachuteState>;
  declare colliderGroups: Map<string, PartCollider[]>;
  declare colliders: Map<string, import('./physics.js').Collider>;
  declare crashed: boolean;
  declare deflections: Map<string, number>;
  declare detached: Flight[];
  declare dockingPorts: DockingPortPair | null;
  declare driveEnabled: boolean;
  declare engineThrust: Map<string, number>;
  declare environment: string;
  declare failureDynamics: boolean;
  /** Abrasion of each part's hull by ground sliding (J/kg); see belly-scrape.ts. */
  declare scrapeWear: Map<string, number>;
  declare failureEvents: FailureEvent[];
  declare floor: number;
  declare fuel: FuelMap;
  /** Landing gear down: one switch for the vessel's retractable gear, deployed at launch. */
  flapStage = 0;
  /**
   * Where the flaps stand, in stages: they travel to the selected stage at FLAP_TRAVEL stages a second, as
   * an airliner's flaps take some fifteen seconds to run out to the landing setting.
   */
  flapPosition = 0;
  /**
   * Spoilers (wing-section.ts): retracted; armed, to deploy as ground spoilers when the wheels touch with
   * the throttle at idle; or extended as speedbrakes. `spoilers` is how far they stand out (0 to 1).
   */
  spoilerMode: SpoilerMode = 'retracted';
  spoilers = 0;
  /**
   * The trimmable horizontal stabilizer (stabilizer-trim.ts): its incidence (degrees, leading edge up
   * positive) and the setting it moves to at its rate.
   */
  stabilizer = 0;
  stabilizerTarget = 0;
  declare gearDeployed: boolean;
  declare gimbals: Map<string, T.Vector3>;
  declare ground: import('./physics.js').Collider | undefined;
  declare holdQ: T.Quaternion;
  declare landed: boolean;
  declare landedTime: number;
  declare lastThrust: number;
  declare maneuver: ManeuverNodeRecord | null;
  declare maxAltitude: number;
  declare navigationAuto: boolean;
  declare navigationFrame: NavigationFrame;
  declare navigationTarget: Flight | null;
  declare networks: FuelNetworks<FlightPart>;
  declare observations: ObservationMap;
  declare omega: T.Vector3;
  declare orbit: OrbitState;
  declare parts: FlightPart[];
  declare physicsOrigin: T.Vector3 | null;
  declare portTranslationEnabled: boolean;
  declare pos: T.Vector3;
  declare q: T.Quaternion;
  declare rcsEnabled: boolean;
  declare rcsJets: RcsJet[];
  declare reactionEnabled: boolean;
  get instrumentRotation() {
    return instrumentRotation(this.parts, this.rocketAxes, PARTS);
  }
  private rcsLayout?: RcsLayout;
  // Staging and fracture replace the part list on the surviving Flight instance.
  private axisParts?: FlightPart[];
  private axialControls = false;
  get rocketAxes(): boolean {
    if (this.axisParts !== this.parts) {
      this.axialControls = usesAxialControls(this.parts, PARTS);
      this.axisParts = this.parts;
    }
    return this.axialControls;
  }
  declare sas: boolean;
  /** After the stick is let go: the attitude that follows the turn while it is stopped, and by when (s). */
  private capture: {hold: T.Quaternion; until: number | null} | null = null;
  /** The direction the SAS followed at the last step, for the rate at which it turns. */
  private followed: {mode: string; direction: T.Vector3; time: number} | null = null;
  declare sasMode: string;
  declare separationCount: number;
  declare stage: number;
  declare started: boolean;
  declare stats: FlightStats;
  declare steeringEnabled: boolean;
  declare targetPartId: string | null;
  declare telemetry: Partial<FlightTelemetry> & Pick<FlightTelemetry, 'contacts'>;
  declare thermal: ThermalMap;
  /** Temperature (K) of the vessel's heat loop and its last reading; see vessel-heat.ts. */
  declare loopTemperature: number;
  declare heat: VesselHeatReading | null;
  declare throttle: number;
  declare time: number;
  declare trim: number;
  declare universalTime: number;
  declare vel: T.Vector3;
  declare vesselId: string;
  declare vesselName: string;
  declare wheelMotion: Map<string, WheelMotion>;
  declare world: import('./physics.js').World;
  declare transferGuide: TransferGuide | null;
  declare orbitalAscentSettings: ReturnType<
    typeof import('./orbital-ascent-settings.js').orbitalAscentSettings
  > | null;
  declare cruiseSettings: import('./cruise-pilot.js').CruiseSettings | null;
  declare runwayEnd: import('./runway-selection.js').RunwayEnd;
  constructor(parts: FlightPart[], environment: string, universalTime = 0) {
    this.vesselId = randomId();
    this.parts = structuredClone(parts);
    this.vesselName = '';
    this.separationCount = 0;
    this.failureEvents = [];
    this.failureDynamics = false;
    this.scrapeWear = new Map();
    this.environment = environment;
    this.physicsOrigin = null;
    this.q = new T.Quaternion();
    this.pos = new T.Vector3();
    this.vel = new T.Vector3();
    this.omega = new T.Vector3();
    this.fuel = createFuel(this.parts);
    this.charge = createCharge(this.parts);
    this.observations = createObservations(this.parts);
    this.thermal = createThermal(this.parts);
    this.loopTemperature = VESSEL_HEAT.initial;
    this.heat = null;
    this.networks = fuelNetworks(this.parts);
    this.engineThrust = new Map<string, number>();
    this.rcsEnabled = false;
    this.rcsJets = [];
    this.ballast = 0;
    this.throttle = 0;
    this.sas = true;
    this.sasMode = 'hold';
    this.navigationFrame = 'orbit';
    this.navigationAuto = true;
    this.maneuver = null;
    this.transferGuide = null;
    this.targetPartId = null;
    this.dockingPorts = null;
    this.portTranslationEnabled = false;
    this.navigationTarget = null;
    this.brake = true;
    this.gearDeployed = true;
    this.time = 0;
    this.universalTime = universalTime;
    this.stage = -1;
    this.crashed = false;
    this.started = false;
    this.maxAltitude = 0;
    this.stats = statistics(parts);
    this.floor = -Math.min(...parts.map(p => boxCenter(p).y - extentY(p)));
    this.pos.y = environment === 'water' ? -0.35 : this.floor + 0.1;
    this.active = new Set<string>();
    this.lastThrust = 0;
    this.detached = [];
    this.deflections = new Map<string, number>();
    this.wheelMotion = new Map<string, WheelMotion>();
    this.gimbals = new Map<string, T.Vector3>();
    this.telemetry = {contacts: 0};
    this.chutes = new Map<string, ParachuteState>(
      this.parts.filter(p => spec(p).parachute).map(p => [p.id, {status: 'stowed', fraction: 0}])
    );
    this.landed = false;
    this.landedTime = 0;
    this.trim = 0;
    this.reactionEnabled = true;
    this.steeringEnabled = true;
    this.driveEnabled = true;
    this.world = new RAPIER.World({x: 0, y: -9.81, z: 0});
    this.world.numSolverIterations = 8;
    // Rapier JS 0.21 does not expose normalized_max_linear_velocity (default 400).
    // Raise its velocity scale to 40 km/s, preserving meter-sized contact tolerances.
    this.world.integrationParameters.lengthUnit = 100;
    this.world.integrationParameters.normalizedAllowedLinearError = 0.005 / 100;
    this.world.integrationParameters.normalizedPredictionDistance = 0.02 / 100;
    this.ground = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setFriction(GRIP.ball)
    );
    this.body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(this.pos.x, this.pos.y, this.pos.z)
        .setCanSleep(false)
        .setCcdEnabled(true)
    );
    this.colliders = new Map();
    this.buildColliders();
    // On the runway the crew sets the trimmable stabilizer before the taxi: balanced at the rotation speed
    // in the ground attitude, so the stick rotates the craft and it does not lift its nose wheel by itself
    // (the take-off pilot sets its own, for the rotation attitude: takeoff-prototype.ts).
    if (environment === 'runway' && hasStabilizerTrim(this.parts))
      this.stabilizer = this.stabilizerTarget = takeoffStabilizer(this, {alpha: 0});
    if (environment === 'entry') {
      this.vel.set(0, -80, 2200);
      this.q.setFromUnitVectors(up, this.vel.clone().normalize().negate());
      this.pos.set(0, 45000, 0).sub(this.stats.com.clone().applyQuaternion(this.q));
      this.sasMode = 'retrograde';
    }
    if (environment === 'drop') {
      this.pos.set(0, 1000, 0).sub(this.stats.com);
      this.vel.set(0, -50, 0);
    }
    if (environment === 'orbit') {
      this.q.setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
      this.pos.set(0, 80000, 0).sub(this.stats.com.clone().applyQuaternion(this.q));
      this.vel.set(0, 0, Math.sqrt(PLANET.mu / 680000));
    }
    if (environment === 'transfer') {
      const engines = parts.filter(
          p => spec(p).thrust && spec(p).thrustMedium === 'independent' && p.stage === 0
        ),
        thrust = engines.reduce((s, p) => s + engineMaxThrust(p), 0),
        isp = thrust / engines.reduce((s, p) => s + engineMaxThrust(p) / vacuumIsp(p), 0);
      const seed = lunarTransferSeed(universalTime, {
        mass: this.stats.mass,
        thrust: thrust || 45000,
        isp: isp || 300,
        preparation: 60
      });
      this.q.setFromUnitVectors(up, seed.direction);
      this.pos.copy(seed.position).sub(this.stats.com.clone().applyQuaternion(this.q));
      this.vel.copy(seed.velocity);
      this.sasMode = 'prograde';
      this.transferGuide = createTransferGuide(seed);
    }
    const start = startAtMoon(environment);
    if (start?.place === 'surface') {
      const moon = bodyState(start.moon, universalTime);
      this.pos.copy(moon.position).add(new T.Vector3(0, start.moon.radius + this.floor + 0.1, 0));
      this.pos.y += groundHeight(this.pos, universalTime, start.moon);
      this.vel.copy(surfaceVelocity(centerOfMass(this), universalTime, start.moon));
      this.omega.copy(surfaceAngularVelocity(start.moon));
      this.sasMode = 'radial';
    }
    if (start?.place === 'orbit') {
      const trial = moonTrial(start.moon, universalTime, start.moon.guide.start),
        // A ship whose next press lets a probe go faces back along its orbit: the probe leaves the way it brakes.
        back = probeRelease(parts, this.stage) === this.stage + 1;
      this.q.setFromAxisAngle(new T.Vector3(1, 0, 0), back ? -Math.PI / 2 : Math.PI / 2);
      if (back) this.sasMode = 'retrograde';
      this.pos.copy(trial.pos).sub(this.stats.com.clone().applyQuaternion(this.q));
      this.vel.copy(trial.vel);
    }
    if (['land', 'runway', 'water', 'drop', 'entry'].includes(environment)) {
      const orientation = surfaceOrientation(universalTime).multiply(launchSiteOrientation(environment)),
        primaryCenter = bodyState({id: 'planet'}, universalTime).position;
      this.pos.sub(primaryCenter).applyQuaternion(orientation).add(primaryCenter);
      this.q.premultiply(orientation);
      this.vel.applyQuaternion(orientation).add(surfaceVelocity(centerOfMass(this), universalTime));
      this.omega.copy(surfaceAngularVelocity());
    }
    updateNavigationFrame(this, {reset: true});
  }
  get fuelRatio(): number {
    const capacity = this.parts.reduce((s, p) => s + (spec(p).fuel || 0), 0);
    return capacity
      ? this.parts.reduce((s, p) => s + (spec(p).fuel ? this.fuel.get(p.id) || 0 : 0), 0) / capacity
      : 1;
  }
  set fuelRatio(value: number) {
    for (const p of this.parts) {
      const fuel = spec(p).fuel;
      if (fuel) this.fuel.set(p.id, fuel * Math.max(0, Math.min(1, value)));
    }
  }
  /** The statistics of this vessel's parts and state, the gear position included. */
  vesselStats(): FlightStats {
    return statistics(this.parts, this.fuel, this.ballast, this.thermal, this.gearDeployed);
  }
  buildColliders(): void {
    this.waterGeometry = undefined;
    this.solvedRest = undefined;
    // Retracted gear is inside the body: no drag of its own.
    this.wingAspect = wingAspects(this.parts);
    this.wingSurface = wingSurfaces(this.parts);
    const nextDrag = createBodyAerodynamics(this.parts, this.gearDeployed);
    this.bodyAerodynamics?.dispose();
    this.bodyAerodynamics = nextDrag;
    for (const group of this.colliderGroups?.values() || [])
      for (const {collider} of group) this.world.removeCollider(collider, true);
    this.colliders.clear();
    this.colliderGroups = new Map();
    for (const p of this.parts) {
      const group = createPartColliders(
        this.world,
        this.body,
        p,
        partMass(p, this.fuel, this.ballast, this.thermal),
        {folded: gearRetracted(p, this.gearDeployed) ? foldedGearCenter(p, this.parts) : undefined}
      );
      this.colliderGroups.set(p.id, group);
      this.colliders.set(p.id, group[0].collider);
    }
    this.body.recomputeMassPropertiesFromColliders();
  }
  updateColliderMasses() {
    for (const p of this.parts) {
      const mass = partMass(p, this.fuel, this.ballast, this.thermal);
      for (const {collider, weight} of this.colliderGroups.get(p.id) ?? missing('部品のコライダー', p.id))
        collider.setMass(mass * weight);
    }
    this.body.recomputeMassPropertiesFromColliders();
  }

  transferFuel(from: string, to: string, amount: number): number {
    const before = this.vesselStats();
    this.updateColliderMasses();
    const momentum = angularMomentum(this.body, this.q, this.omega),
      moved = transferFuel(this, from, to, amount);
    if (!moved) return 0;
    this.stats = this.vesselStats();
    // In free flight internal redistribution must not teleport the world-space COM.
    if (!this.landed) this.pos.add(before.com.clone().sub(this.stats.com).applyQuaternion(this.q));
    this.updateColliderMasses();
    if (!this.landed) this.omega.copy(angularVelocity(this.body, this.q, momentum));
    this.orbit = bodyOrbitState(centerOfMass(this), this.vel, this.universalTime);
    return moved;
  }
  armParachutes() {
    for (const state of this.chutes.values()) if (state.status === 'stowed') state.status = 'armed';
  }
  /** Breaks the given parts away (vessel-collision calls this so that it does not need the Flight class or statistics). */
  fractureParts(ids: readonly string[]): void {
    fractureVessel(this, ids, (parts, environment, time) => new Flight(parts, environment, time), statistics);
  }
  dispose() {
    for (const child of this.detached) child.dispose();
    this.bodyAerodynamics.dispose();
    forgetThermalShape(this.world);
    this.world.free();
  }
  /**
   * Starts the flight or fires the next stage. The first press releases the wheel brake unless keepBrake is
   * set: the player's Space and stage button keep it (B toggles it), while scripted starts roll at once.
   */
  stageNext({keepBrake = false}: {keepBrake?: boolean} = {}) {
    if (!this.started && !keepBrake) this.brake = false;
    this.started = true;
    // The first press starts the flight at stage 0 even with nothing staged. After that the number stops
    // at the last staged part: it is saved, and a save rejects a runaway value.
    if (!stagePressRuns(this.parts, this.stage)) return new Set<string>();
    this.stage++;
    for (const p of this.parts)
      if (spec(p).parachute && p.stage === this.stage) {
        const chute = this.chutes.get(p.id);
        if (chute?.status === 'stowed') chute.status = 'armed';
      }
    for (const p of this.parts) if (p.stage === this.stage && spec(p).thrust) this.active.add(p.id);
    return this.separateRoots(
      this.parts.filter(p => p.parent && spec(p).decoupler && p.stage === this.stage)
    );
  }
  canDecouplePart(id: string): boolean {
    const p = this.parts.find(p => p.id === id);
    return !!(
      canControl(this) &&
      p?.parent &&
      spec(p).decoupler &&
      cargoReleaseAllowed(this.parts, p) &&
      !this.thermal.get(id)?.failed
    );
  }
  decouplePart(id: string): Set<string> {
    if (!this.canDecouplePart(id)) return new Set<string>();
    const part = this.parts.find(p => p.id === id);
    if (!part) throw Error('分離する部品が見つかりません: ' + id);
    return this.separateRoots([part]);
  }
  separateRoots(roots: FlightPart[]): Set<string> {
    roots = roots.filter(p => cargoReleaseAllowed(this.parts, p));
    // A declared separation (fairing halves part sideways) replaces the line between the mass centres.
    const declared = roots.map(p => spec(p).separation),
      releaseDirections = roots.map(
        (p, i) =>
          cargoReleaseDirection(this.parts, p) ??
          (declared[i] ? new T.Vector3(...declared[i].direction).applyQuaternion(partRotation(p)) : null)
      );
    const remove = new Set<string>();
    for (const p of roots) for (const id of descendants(this.parts, p.id)) remove.add(id);
    if (remove.size) {
      this.transferGuide = null;
      const before = this.vesselStats(),
        originalVelocity = this.vel.clone(),
        oldCOM = before.com.clone().applyQuaternion(this.q);
      const children: Flight[] = [];
      for (const root of roots) {
        const ids = descendants(this.parts, root.id);
        for (const other of roots)
          if (other.id !== root.id && ids.has(other.id))
            for (const id of descendants(this.parts, other.id)) ids.delete(id);
        const branch = this.parts
            .filter(p => ids.has(p.id))
            .map(p => ({...structuredClone(p), parent: p.id === root.id ? null : p.parent})),
          child = new Flight(branch, this.environment);
        child.navigationFrame = this.navigationFrame;
        child.navigationAuto = this.navigationAuto;
        child.transferGuide = null;
        child.fuel = new Map([...this.fuel].filter(([id]) => ids.has(id)));
        child.charge = new Map([...this.charge].filter(([id]) => ids.has(id)));
        child.pos.copy(this.pos);
        child.q.copy(this.q);
        child.omega.copy(this.omega);
        child.time = this.time;
        child.universalTime = this.universalTime;
        child.vesselName = separationName(this.vesselName, ++this.separationCount);
        child.stage = this.stage;
        child.started = this.started;
        child.throttle = this.throttle;
        child.ballast = this.ballast;
        child.trim = this.trim;
        child.brake = this.brake;
        child.gearDeployed = this.gearDeployed;
        child.flapStage = this.flapStage;
        child.flapPosition = this.flapPosition;
        child.spoilerMode = this.spoilerMode;
        child.spoilers = this.spoilers;
        child.stabilizer = this.stabilizer;
        child.stabilizerTarget = this.stabilizerTarget;
        child.sas = branch.some(p => spec(p).control) && this.sas;
        child.holdQ = this.q.clone();
        for (const key of ['reactionEnabled', 'driveEnabled', 'steeringEnabled', 'rcsEnabled'] as const)
          child[key] = this[key];
        child.active = new Set([...this.active].filter(id => ids.has(id)));
        child.thermal = copyPartState(this.thermal, ids);
        child.loopTemperature = this.loopTemperature;
        child.chutes = copyPartState(this.chutes, ids);
        child.deflections = copyPartState(this.deflections, ids);
        child.gimbals = copyPartState(this.gimbals, ids);
        child.wheelMotion = copyPartState(this.wheelMotion, ids);
        child.observations = copyPartState(this.observations, ids);
        child.stats = child.vesselStats();
        child.vel
          .copy(originalVelocity)
          .add(this.omega.clone().cross(child.stats.com.clone().applyQuaternion(this.q).sub(oldCOM)));
        child.buildColliders();
        children.push(child);
      }
      this.detached.push(...children);
      this.parts = this.parts.filter(p => !remove.has(p.id));
      for (const p of this.parts) if (p.parent != null && remove.has(p.parent)) p.parent = null;
      for (const id of remove) {
        this.active.delete(id);
        this.fuel.delete(id);
        this.charge.delete(id);
        this.observations.delete(id);
        this.thermal.delete(id);
        this.chutes.delete(id);
        this.deflections.delete(id);
        this.gimbals.delete(id);
        this.wheelMotion.delete(id);
      }
      this.networks = fuelNetworks(this.parts);
      this.buildColliders();
      const remaining = this.vesselStats();
      this.vel
        .copy(originalVelocity)
        .add(this.omega.clone().cross(remaining.com.clone().applyQuaternion(this.q).sub(oldCOM)));
      const ways: T.Vector3[] = [],
        pushes: T.Vector3[] = [],
        recoil = new T.Vector3();
      for (const child of children) {
        const direction = (
          releaseDirections[children.indexOf(child)] || child.stats.com.clone().sub(remaining.com)
        )
          .clone()
          .applyQuaternion(this.q);
        if (direction.lengthSq() < 1e-8) direction.set(0, -1, 0).applyQuaternion(this.q);
        direction.normalize();
        ways.push(direction.clone());
        const speed = declared[children.indexOf(child)]?.speed ?? 0.5,
          impulse = direction.multiplyScalar(speed / (1 / child.stats.mass + 1 / remaining.mass));
        child.vel.addScaledVector(impulse, 1 / child.stats.mass);
        this.vel.addScaledVector(impulse, -1 / remaining.mass);
        pushes.push(impulse.clone().divideScalar(child.stats.mass));
        recoil.addScaledVector(impulse, -1 / remaining.mass);
      }
      for (const [i, child] of children.entries()) {
        const {spin, speed} = declared[i] ?? {};
        if (spin) {
          const turn = new T.Vector3(...spin).applyQuaternion(partRotation(roots[i])).applyQuaternion(this.q);
          // Thrown off by motors, a long booster turns slower: its foot leaves too, and does not swing into the bell.
          // (In a pair the core stays where it is, and each leaves it slower than one alone.)
          if (speed)
            turn.multiplyScalar(gentleSpin(child, ways[i], turn, pushes[i].sub(recoil).dot(ways[i])));
          child.omega.add(turn);
        }
        child.orbit = bodyOrbitState(centerOfMass(child), child.vel, child.universalTime);
      }
    }
    this.stats = this.vesselStats();
    return remove;
  }
  step(dt: number, input: FlightInput = {}): number {
    resolveTargets(this);
    return advanceWorldPhysics(fleet<Flight>(this), this.universalTime, dt, this.vesselId, input);
  }
  /** Carried round with the ground for `dt` seconds up to its own clock, nothing else. */
  lieStill(dt: number): void {
    const frozen = frozenSurfaceState(this, this.universalTime - dt, dt);
    this.pos.copy(frozen.pos);
    this.q.copy(frozen.q);
    this.vel.copy(frozen.vel);
    this.omega.copy(frozen.omega);
    if (this.holdQ) this.holdQ.premultiply(frozen.turn).normalize();
    this.orbit = bodyOrbitState(centerOfMass(this), this.vel, this.universalTime);
  }
  stepBody(
    dt: number,
    input: FlightInput = {},
    navigationTarget: FlightTarget | null = this.navigationTarget,
    /** The air of the cargo bay this vessel stands in (bay-shelter.ts); undefined out in the wind. */
    shelter?: import('./bay-shelter.js').BayShelter
  ): void {
    if (!this.parts.some(p => spec(p).control)) input = {};
    updateNavigationFrame(this, {time: this.universalTime - dt});
    const startTime = this.universalTime - dt,
      reference = referenceBody(this.pos, startTime),
      startBody = bodyState(reference, startTime),
      endBody = bodyState(reference, this.universalTime);
    if (this.crashed && !this.failureDynamics) {
      this.lieStill(dt);
      return;
    }
    if (!this.parts.length) return;
    this.time += dt;
    const failedParts = new Set<string>(),
      resting = isParked(this) ? frozenSurfaceState(this, startTime, dt) : null;
    const altitude = (p: T.Vector3) => bodyAltitude(p, startTime, reference),
      localUp = (p: T.Vector3) => bodyUp(p, startTime, reference),
      gravity = (p: T.Vector3) => bodyGravity(p, startTime, reference),
      // Nothing below changes parts, fuel, ballast, ablator or gear before the forces are summed.
      st = this.vesselStats(),
      startCOM = this.pos.clone().add(st.com.clone().applyQuaternion(this.q)),
      spin = surfaceAngularVelocity(reference),
      relativeOmega = this.omega.clone().sub(spin),
      relativeVelocity = surfaceRelativeVelocity(startCOM, this.vel, startTime, reference);
    let craftRadius = 0;
    for (const p of this.parts) {
      const size = spec(p).size;
      craftRadius = Math.max(
        craftRadius,
        Math.sqrt(p.p[0] * p.p[0] + p.p[1] * p.p[1] + p.p[2] * p.p[2]) + Math.max(size[0], size[1], size[2])
      );
    }
    // Floating local physics origin: the solver never sees planet-scale coordinates.
    // (Where the ground is no ball the solver stands on its tangent plane under the craft; a wheel feels its own.)
    const normal = localUp(this.pos),
      overBall = altitude(this.pos),
      ground = groundUnder(this.pos, startTime, reference),
      height = ground ? overBall - ground.height : overBall,
      upright = ground ? ground.normal : normal,
      freeFlight = (ground ? height * normal.dot(upright) : height) > craftRadius + 25;
    // Large length units also enlarge internal contact tolerances. Use metre-scale
    // contact at low speed, keeping headroom above the solver's velocity limit.
    const solverScale = freeFlight ? 100 : Math.min(100, Math.max(1, relativeVelocity.length() / 100));
    this.world.integrationParameters.lengthUnit = solverScale;
    this.world.integrationParameters.normalizedAllowedLinearError = 0.001 / solverScale;
    this.world.integrationParameters.normalizedPredictionDistance = 0.005 / solverScale;
    // The origin is the vessel's own position at the start of every step. Solver coordinates are
    // single precision: a kilometre from the origin they resolve only 0.06 mm, which a vessel
    // standing on the ground would pick up as movement on every step.
    this.physicsOrigin = this.pos.clone();
    const origin = this.physicsOrigin;
    this.world.gravity = freeFlight
      ? {x: 0, y: 0, z: 0}
      : gravity(startCOM).add(rotatingFrameCorrection(startCOM, relativeVelocity, startTime, reference));
    const coast = !freeFlight && reference.id === 'planet' ? shoreline(this.pos, startTime) : null;
    const nearShore = !!coast && Math.abs(coast.distance) <= craftRadius;
    const waterAt = (point: T.Vector3) =>
      nearShore ? overWater(point, startTime, reference) : !!coast && coast.distance < 0;
    const waterClearance = (p: FlightPart, time: number) => {
      const point = partCenter(p).applyQuaternion(this.q).add(this.pos),
        radial = bodyUp(point, time, reference),
        level = new T.Quaternion().setFromUnitVectors(radial, up).multiply(this.q);
      return bodyAltitude(point, time, reference) - extentY(p, level);
    };
    // Track entry before water forces slow the body. Already submerged parts
    // must not register another impact when diving or launching underwater.
    const waterEntries =
      this.failureDynamics || !coast || coast.distance > craftRadius
        ? []
        : this.parts.flatMap(p => {
            const point = partCenter(p).applyQuaternion(this.q).add(this.pos),
              velocity = relativeVelocity
                .clone()
                .add(relativeOmega.clone().cross(point.clone().sub(startCOM))),
              speed = -velocity.dot(localUp(point));
            return speed > 9 && waterAt(point) && waterClearance(p, startTime) > 0 ? [{p, speed}] : [];
          });
    if (this.ground) {
      const enabled = !freeFlight && (!coast || coast.distance >= -craftRadius);
      if (!enabled) this.ground.setEnabled(false);
      else {
        const center = this.pos
          .clone()
          .sub(origin)
          .addScaledVector(normal, ground ? -height : -height - 1);
        if (ground) center.addScaledVector(upright, -1);
        const rotation = new T.Quaternion().setFromUnitVectors(up, upright);
        if (coast && coast.distance < craftRadius) {
          // Put the near edge of the 4 km ground box at the coastline.
          center.addScaledVector(coast.inland, 2000 - coast.distance);
          rotation.setFromRotationMatrix(
            new T.Matrix4().makeBasis(coast.inland, normal, coast.inland.clone().cross(normal))
          );
        }
        this.ground.setEnabledPose(center, rotation, ground ? GRIP.relief : GRIP.ball);
      }
    }
    this.body.setTranslation(this.pos.clone().sub(origin), true);
    this.body.setRotation(this.q, true);
    this.body.setLinvel(freeFlight ? {x: 0, y: 0, z: 0} : relativeVelocity, true);
    this.body.setAngvel(freeFlight ? this.omega : relativeOmega, true);
    this.updateColliderMasses();
    this.stats = st;
    const mass = st.mass,
      com = st.com.clone().applyQuaternion(this.q).add(this.pos),
      air = bodyAir(reference, overBall),
      density = air.density;
    this.body.resetForces(true);
    this.body.resetTorques(true);
    const force = new T.Vector3(),
      torque = new T.Vector3(),
      engineForce = new T.Vector3();
    const apply = (f: T.Vector3, point: T.Vector3) => {
      // A zero force at a finite point changes neither sum nor the solver's accumulators.
      if (
        f.x === 0 &&
        f.y === 0 &&
        f.z === 0 &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.y) &&
        Number.isFinite(point.z)
      )
        return;
      force.add(f);
      torque.add(point.clone().sub(com).cross(f));
      this.body.addForceAtPoint(f, point.clone().sub(origin), true);
    };
    const commands = attitudeCommands(input, this.rocketAxes);
    const controlRotation = this.instrumentRotation;
    const steering = new T.Vector3(commands.pitch, commands.yaw, commands.roll).applyQuaternion(
      controlRotation
    );
    // Aircraft guidance already works in assembly coordinates. Only replace axes it owns.
    const guided = input.assemblyAttitude;
    if (guided) {
      const scale = input.precision ? 0.25 : 1;
      if (guided.pitch !== undefined) steering.x = guided.pitch * scale;
      if (guided.yaw !== undefined) steering.y = guided.yaw * scale;
      if (guided.roll !== undefined) steering.z = guided.roll * scale;
    }
    commands.pitch = steering.x;
    commands.yaw = steering.y;
    commands.roll = steering.z;
    const manual = steering.lengthSq() > 0.0001;
    const shrouded = shroudedEngines(this.parts);
    // Craft heavy for their actuators get gains of their own (sas-gain.ts): rockets anywhere and any craft
    // above the air. In the air an aircraft keeps its law, trims and protections.
    let alpha: T.Vector3 | null = null;
    if (this.sas && (this.rocketAxes || density === 0) && !this.telemetry.groundContact) {
      const i = this.body.principalInertia(),
        f = this.body.principalInertiaLocalFrame(),
        a = controlAcceleration({
          parts: this.parts,
          com: st.com,
          wheels: this.reactionEnabled
            ? this.parts.reduce(
                (s, p) => s + (p.reactionEnabled === false ? 0 : spec(p).reactionTorque || 0),
                0
              ) * (this.telemetry.power?.ratio ?? 1)
            : 0,
          thrusters: this.rcsEnabled
            ? (this.rcsLayout = rcsLayout(this.rcsLayout, this.parts, PARTS)).thrusters.filter(
                t => (this.fuel.get(t.id) || 0) > 0
              )
            : [],
          thrust: this.engineThrust,
          shrouded,
          dynamicPressure: (density * relativeVelocity.lengthSq()) / 2,
          principal: new T.Vector3(i.x, i.y, i.z),
          frame: new T.Quaternion(f.x, f.y, f.z, f.w)
        });
      if (weakness(a.x) || weakness(a.y) || weakness(a.z)) alpha = a;
    }
    if (!this.holdQ || !this.sas || (manual && (this.rocketAxes || alpha || this.sasMode !== 'hold'))) {
      this.holdQ = this.q.clone();
      this.capture = {hold: this.holdQ, until: null};
    } else if (manual) this.holdQ = manualAttitudeTarget(this.q, this.holdQ, steering);
    else if (this.capture) {
      // The stick was let go: stop the turn first and hold where it ends. Whoever has set another
      // attitude or direction meanwhile takes over at once.
      const rate = (freeFlight ? this.omega : relativeOmega).clone().applyQuaternion(this.q.clone().invert());
      // In moving air the nose is not let go: an unstable rocket would turn over before its rate is gone.
      if (
        this.capture.hold !== this.holdQ ||
        this.sasMode !== 'hold' ||
        !alpha ||
        (density * relativeVelocity.lengthSq()) / 2 > 50
      )
        this.capture = null;
      else {
        const until = (this.capture.until ??= this.time + brakingTime(rate, alpha, dt));
        this.holdQ = this.q.clone();
        this.capture = rate.length() < CAPTURE_RATE || this.time >= until ? null : {hold: this.holdQ, until};
      }
    }
    if (manual) this.sasMode = 'hold';
    let following: T.Vector3 | null = null;
    if (this.sas && this.sasMode !== 'hold') {
      const guide = this.dockingPorts
        ? portGuidance(this, this.dockingPorts.own, navigationTarget, this.dockingPorts.target)
        : null;
      const target =
          this.sasMode === 'dock'
            ? guide?.desiredNormal
            : this.sasMode === 'target'
              ? relativeState(this, navigationTarget)?.direction
              : this.sasMode === 'relativeRetrograde'
                ? relativeState(this, navigationTarget)?.braking
                : this.sasMode === 'maneuver'
                  ? maneuverDirection(this.maneuver)
                  : this.afloat &&
                      this.navigationFrame === 'surface' &&
                      velocityMode(this.sasMode) &&
                      relativeVelocity.length() < 2
                    ? null
                    : navDirection(
                        navDirections(com, this.vel, startTime, this.navigationFrame),
                        this.sasMode
                      ),
        forward =
          this.sasMode === 'dock' && guide
            ? new T.Vector3(0, 1, 0).applyQuaternion(partRotation(guide.own.part))
            : instrumentForward(this.rocketAxes, controlRotation);
      if (target) {
        const held = attitudeTarget(this.q, forward, target);
        if (held) this.holdQ = held;
        if (alpha) following = target.clone().normalize();
      }
    }
    // How fast the followed direction turns itself (prograde: once per orbit). Without it a heavy craft,
    // whose approach slows down early, would trail behind it by degrees.
    const turning = new T.Vector3();
    if (following) {
      const last = this.followed;
      if (last?.mode === this.sasMode && this.time - last.time < dt * 1.5)
        turning.copy(last.direction).cross(following).divideScalar(dt);
      if (turning.length() > FOLLOW_LIMIT) turning.set(0, 0, 0);
      this.followed = {mode: this.sasMode, direction: following, time: this.time};
    } else this.followed = null;
    const banking =
      this.sas &&
      this.sasMode === 'hold' &&
      !this.rocketAxes &&
      st.aero.area > 0 &&
      !this.telemetry.groundContact &&
      (density * relativeVelocity.lengthSq()) / 2 > 50 &&
      Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(this.q).dot(normal)) > Math.sin((5 * Math.PI) / 180);
    if (banking) this.holdQ = followBankHeading(this.q, this.holdQ, normal);
    if (this.sas) {
      const error = this.holdQ.clone().multiply(this.q.clone().invert());
      if (error.w < 0) {
        error.x *= -1;
        error.y *= -1;
        error.z *= -1;
      }
      const inverse = this.q.clone().invert(),
        localError = new T.Vector3(error.x, error.y, error.z).applyQuaternion(inverse),
        correction = new T.Vector3(error.x, error.y, error.z)
          .multiplyScalar(4)
          .addScaledVector(freeFlight ? this.omega : relativeOmega, -1.5)
          .applyQuaternion(inverse);
      if (alpha) {
        const half = localError.length(),
          angle = half > 1e-12 ? (2 * Math.asin(Math.min(1, half))) / half : 2,
          rate = (
            following
              ? this.omega.clone().sub(turning)
              : freeFlight
                ? this.omega.clone()
                : relativeOmega.clone()
          ).applyQuaternion(inverse);
        for (const axis of ['x', 'y', 'z'] as const) {
          const share = weakness(alpha[axis]);
          // A steered axis keeps the feel of the stick: it is damped as before and turns as fast.
          if (!share || Math.abs(steering[axis]) > 0.01) continue;
          const plain = T.MathUtils.clamp(correction[axis], -1, 1),
            heavy = T.MathUtils.clamp(
              heavyCommand(localError[axis] * angle, rate[axis], alpha[axis], dt),
              -1,
              1
            );
          correction[axis] = plain + (heavy - plain) * share;
        }
      }
      const trimmed = (name: 'pitch' | 'yaw' | 'roll', axis: 'x' | 'y' | 'z'): boolean =>
        !this.rocketAxes &&
        Math.abs(steering[axis]) < 0.01 &&
        this.parts.some(
          p => spec(p).controlAxis && Math.abs(controlDeflection(p, st.com, UNIT_COMMANDS[name])) > 1e-6
        );
      const axes: SasTrimAxes = {x: trimmed('pitch', 'x'), y: trimmed('yaw', 'y'), z: trimmed('roll', 'z')};
      if (banking) axes.y = false;
      const bias = sasTrim(
        this,
        localError,
        correction.clone().add(new T.Vector3(this.trim, 0, 0)),
        axes,
        dt,
        !this.rocketAxes && !this.telemetry.groundContact && (density * relativeVelocity.lengthSq()) / 2 > 50
      );
      correction.add(bias);
      for (const [name, axis] of [
        ['pitch', 'x'],
        ['yaw', 'y'],
        ['roll', 'z']
      ] as const)
        commands[name] = T.MathUtils.clamp(commands[name] + correction[axis], -1, 1);
    } else this.trim = handOverSasTrim(this, this.trim);
    commands.pitch = T.MathUtils.clamp(commands.pitch + this.trim, -1, 1);
    // Spoilers move to their setting in about a second. The wing sections follow the flaps as they stand
    // (a flaperon droops at once with its setting, its roll deflection apart) and the spoilers.
    this.flapPosition += T.MathUtils.clamp(
      this.flapStage - this.flapPosition,
      -FLAP_TRAVEL * dt,
      FLAP_TRAVEL * dt
    );
    this.spoilers += T.MathUtils.clamp(
      spoilerTarget(this.spoilerMode, this.telemetry.contacts > 0, this.throttle) - this.spoilers,
      -dt,
      dt
    );
    const sections = wingSections(
      this.parts,
      p =>
        spec(p).controlAxis
          ? flapSetting(p, this.flapPosition)
          : T.MathUtils.radToDeg(Math.abs(this.deflections.get(p.id) ?? 0)),
      this.spoilers,
      this.wingAspect
    );
    // Angle-of-attack protection while SAS or an autopilot flies a winged craft through the air: the pitch
    // command eases off before the main wing stalls (aoa-protection.ts). With SAS off the stick is raw.
    if (
      (this.sas || guided) &&
      !this.rocketAxes &&
      st.aero.weight > 0 &&
      (density * relativeVelocity.lengthSq()) / 2 > 50
    ) {
      const inverse = this.q.clone().invert(),
        wings = mainWings(this.parts);
      if (wings.length)
        commands.pitch = protectPitch(
          commands.pitch,
          wingAngleOfAttack(wings, relativeVelocity.clone().applyQuaternion(inverse)),
          -relativeOmega.clone().applyQuaternion(inverse).x,
          // Flaps stall the wing earlier: the limit keeps its margin under the flapped stall.
          Math.min(
            AOA_LIMIT + Math.min(0, ...wings.map(p => sections.get(p.id)?.stallShift ?? 0)),
            loadLimit(wings, (density * relativeVelocity.lengthSq()) / 2, sections)
          )
        );
      // A trimmed tail keeps its elevators under their stall (stabilizer-trim.ts).
      if (hasStabilizerTrim(this.parts))
        commands.pitch = protectTail(
          this.parts,
          st.com,
          relativeVelocity.clone().applyQuaternion(inverse),
          this.stabilizer,
          commands,
          -relativeOmega.clone().applyQuaternion(inverse).x,
          {aspects: this.wingAspect, surfaces: this.wingSurface, sections}
        );
    }
    // The trimmable stabilizer: the trim switch moves it at its rate; with SAS holding the attitude it trims
    // itself to carry the elevators' steady load (not while the pilot holds the stick, which would wind it
    // to the stop; the aircraft autopilots trim it themselves, stabilizer-trim.ts autopilotTrim); with SAS
    // off it takes over the pitch trim, so the
    // elevators come back to neutral as it moves. Either way it then moves to its setting at its rate.
    if (hasStabilizerTrim(this.parts)) {
      const flying =
        !this.rocketAxes && !this.telemetry.groundContact && (density * relativeVelocity.lengthSq()) / 2 > 50;
      if (input.stabilizerTrim)
        this.stabilizerTarget = clampStabilizer(
          this.stabilizer - T.MathUtils.clamp(input.stabilizerTrim, -1, 1) * STABILIZER_RATE * dt
        );
      else if (flying && this.sas && !guided && !(Math.abs(input.pitch ?? 0) > 0.01))
        this.stabilizerTarget = autoStabilizerTarget(this.parts, st.com, this.stabilizer, commands.pitch, dt);
      else if (!this.sas && this.trim) {
        const carried = stabilizerEquivalent(this.parts, st.com, this.trim),
          moved = clampStabilizer(
            this.stabilizer + T.MathUtils.clamp(carried, -STABILIZER_RATE * dt, STABILIZER_RATE * dt)
          );
        if (carried) {
          this.trim *= 1 - (moved - this.stabilizer) / carried;
          if (Math.abs(this.trim) < 1e-4) this.trim = 0;
          this.stabilizerTarget = moved;
        }
      }
      this.stabilizer += T.MathUtils.clamp(
        this.stabilizerTarget - this.stabilizer,
        -STABILIZER_RATE * dt,
        STABILIZER_RATE * dt
      );
    }
    this.engineThrust = engineBurn(
      this.networks,
      this.fuel,
      this.started ? this.active : new Set(),
      this.throttle,
      air.oxygen,
      dt,
      air.pressure,
      p => 1 - engineSubmersion(this, p, startTime),
      relativeVelocity.length(),
      air.soundSpeed
    );
    const wheelContacts: WheelContact[] = [],
      anchor = new T.Vector3();
    let surfaceTurn: {toInertial: T.Quaternion; toFixed: T.Quaternion} | undefined;

    const shapedCraft = this.parts.some(p => p.shape);
    let stallCount = 0,
      contacts = 0,
      wheelImpactSpeed = 0,
      // A steered, driven wheel on the ground: the craft is a ground vehicle steering with its wheels.
      groundSteering = false;
    // Steering input eases off with speed, as a driver steers: full lock when slow, a few degrees fast.
    const steerScale = 1 / (1 + relativeVelocity.lengthSq() / 9);
    this.lastThrust = 0;
    // Every surface feels water for the part of it that is submerged: fins, rudders and wings
    // alike, with the flow relative to the water at rest on the surface.
    const surfaceSubmersion = (p: FlightPart, point: T.Vector3) => {
      if (!waterAt(point)) return 0;
      const level = new T.Quaternion().setFromUnitVectors(localUp(point), up).multiply(this.q);
      return submergedFraction(altitude(point), extentY(p, level));
    };
    // Retracted gear neither touches the ground nor shares the load.
    const onWheels = (p: FlightPart) => !!spec(p).wheel && !gearRetracted(p, this.gearDeployed),
      wheelCount = this.parts.filter(onWheels).length,
      partsById = new Map(this.parts.map(p => [p.id, p])),
      surfaces = this.parts
        .filter(p => spec(p).wing)
        .map(p => {
          const d = spec(p);
          // A flaperon rolls about its drooped setting; its droop cambers the section instead of
          // turning its panel (wing-section.ts), as does a slotted flap's.
          const droop = d.fowler ? flapDeflection(p, this.flapPosition) : 0;
          // The trimmable stabilizer and the elevators on it stand at its incidence.
          const target =
            (d.controlAxis
              ? d.fowler
                ? controlDeflection(p, st.com, commands) + droop
                : controlDeflection(p, st.com, commands)
              : d.flapAngles
                ? flapDeflection(p, this.flapPosition)
                : controlDeflection(p, st.com, commands)) +
            stabilizerDeflection(p, partsById, this.stabilizer);
          const previous = this.deflections.get(p.id) || 0;
          const angle = previous + T.MathUtils.clamp(target - previous, -dt * 1.6, dt * 1.6);
          this.deflections.set(p.id, angle);
          const orientation = this.q.clone().multiply(partRotation(p));
          const point = aeroPoint(p).applyQuaternion(this.q).add(this.pos);
          const velocity = relativeVelocity.clone().add(relativeOmega.clone().cross(point.clone().sub(com)));
          const sub = surfaceSubmersion(p, point);
          if (shelter && !sub) velocity.sub(shelter.part(p.id, point));
          const wake = this.wingSurface.get(p.id),
            toWorld = (v: T.Vector3) => v.clone().applyQuaternion(this.q).add(this.pos);
          return {
            orientation,
            point,
            velocity,
            sub,
            medium: mediumDensity(density, sub),
            // A surface in water feels no compressibility.
            soundSpeed: sub > 0 ? Infinity : sectionSound(p, air.soundSpeed),
            ...deflected(
              p,
              d.fowler ? (d.controlAxis ? angle - droop : 0) : angle,
              sections.get(p.id),
              (mediumDensity(density, sub) * velocity.lengthSq()) / 2
            ),
            area: d.wing ?? 0,
            aspect: this.wingAspect.get(p.id) ?? panelAspect(p),
            thickness: wingThickness(p),
            surface: wake && {
              index: wake.index,
              point,
              root: toWorld(wake.root),
              tip: toWorld(wake.tip),
              core: wake.core
            }
          };
        }),
      loads = wingLoads(surfaces),
      submergedSurfaces = surfaces.filter(s => s.sub > 0).length,
      // Surfaces sharing the stability limit: those in water when any is, otherwise all of them.
      surfaceShare = submergedSurfaces || surfaces.length;
    let surfaceIndex = 0;
    // Craft inertia in the world frame, read once per step from the solver for the surface force limit.
    let principal: {inertia: T.Vector3; toPrincipal: T.Quaternion} | null = null;
    const inverseEffectiveMass = (point: T.Vector3, direction: T.Vector3): number => {
      if (!principal) {
        const i = this.body.principalInertia(),
          f = this.body.principalInertiaLocalFrame();
        principal = {
          inertia: new T.Vector3(i.x, i.y, i.z),
          toPrincipal: this.q
            .clone()
            .multiply(new T.Quaternion(f.x, f.y, f.z, f.w))
            .invert()
        };
      }
      const w = point.clone().sub(com).cross(direction).applyQuaternion(principal.toPrincipal),
        inertia = principal.inertia,
        turn = (a: number, b: number) => (b > 1e-9 ? (a * a) / b : 0);
      return 1 / mass + turn(w.x, inertia.x) + turn(w.y, inertia.y) + turn(w.z, inertia.z);
    };
    const water =
      coast && coast.distance <= craftRadius
        ? (this.waterGeometry ??= new WaterGeometry(this.parts)).update(
            {
              pos: this.pos,
              q: this.q,
              com,
              relativeVelocity,
              relativeOmega,
              waterAt,
              altitude,
              localUp,
              gravity,
              inverseEffectiveMass
            },
            dt
          )
        : null;
    this.afloat = !!water?.some(part => part.samples.some(sample => sample.wet));
    let waterIndex = 0;
    for (const p of this.parts) {
      const waterPart = water?.[waterIndex++],
        d = spec(p),
        orientation =
          waterPart?.orientation ??
          (d.wing ? surfaces[surfaceIndex].orientation : this.q.clone().multiply(partRotation(p))),
        wp = waterPart?.worldCenter ?? partCenter(p).applyQuaternion(this.q).add(this.pos),
        r = wp.clone().sub(com),
        pv = relativeVelocity.clone().add(relativeOmega.clone().cross(r));
      if (d.gimbal) {
        const localIntent = new T.Vector3(commands.pitch, commands.yaw, commands.roll).applyQuaternion(
            partRotation(p).invert()
          ),
          lever = partCenter(p)
            .sub(st.com)
            .dot(up.clone().applyQuaternion(partRotation(p))),
          max = (d.gimbal * Math.PI) / 180;
        const target = new T.Vector3(localIntent.x, 0, localIntent.z).multiplyScalar(
          // Under a cover the bell is locked: it cannot swing through the interstage around it.
          Math.sign(lever) * max * (p.gimbalEnabled === false || shrouded.has(p.id) ? 0 : 1)
        );
        if (target.length() > max) target.setLength(max);
        const current = this.gimbals.get(p.id) || new T.Vector3();
        const delta = target.sub(current);
        if (delta.length() > dt * 1.2) delta.setLength(dt * 1.2);
        current.add(delta);
        this.gimbals.set(p.id, current);
      }
      if (
        this.started &&
        d.thrust &&
        this.active.has(p.id) &&
        (d.thrustMedium === 'water' || (this.engineThrust.get(p.id) ?? 0) > 0)
      ) {
        let f =
          d.thrustMedium === 'water' ? engineMaxThrust(p) * this.throttle : this.engineThrust.get(p.id) || 0;
        if (d.thrustMedium === 'water') {
          f *= engineSubmersion(this, p, startTime);
          this.engineThrust.set(p.id, f);
        }
        const g = this.gimbals.get(p.id),
          gq = g ? new T.Quaternion().setFromEuler(new T.Euler(g.x, 0, g.z)) : new T.Quaternion();
        const point = d.gimbal
          ? new T.Vector3()
              .fromArray(d.gimbalPivot ?? missing('ジンバル支点', p.type))
              .applyQuaternion(orientation)
              .add(wp)
          : wp;
        const thrustVector = up.clone().applyQuaternion(gq).applyQuaternion(orientation).multiplyScalar(f);
        engineForce.add(thrustVector);
        apply(thrustVector, point);
        this.lastThrust += f;
      }
      if (d.parachute) {
        const state = this.chutes.get(p.id) ?? missing('パラシュート状態', p.id);
        parachuteStep(
          state,
          {
            altitude: height,
            speed: relativeVelocity.length(),
            vertical: relativeVelocity.dot(normal),
            density,
            landed: this.landed,
            afloat: this.afloat
          },
          dt
        );
        const through = shelter ? pv.clone().sub(shelter.part(p.id, wp)) : pv;
        apply(parachuteDrag(through, density, d.parachute, state.fraction, mass, dt), wp);
      }
      if (d.wing) {
        const {point, velocity, medium, section} = surfaces[surfaceIndex];
        const aero = loads[surfaceIndex++];
        const scale =
          aero.force.lengthSq() > 0
            ? surfaceForceScale(
                medium,
                velocity.length(),
                d.wing,
                inverseEffectiveMass(point, new T.Vector3(0, 0, 1).applyQuaternion(orientation)),
                dt,
                surfaceShare
              )
            : 1;
        if (aero.force.lengthSq() > 0) aero.force.multiplyScalar(scale);
        apply(aero.force, point);
        // A cambered section's added lift acts a quarter chord behind the panel's aerodynamic centre.
        if (section?.camber && aero.force.lengthSq() > 0) {
          const lift = sectionCamberLift(section, medium, d.wing, orientation, velocity).multiplyScalar(
            scale
          );
          apply(lift, new T.Vector3(0, -0.25 * (d.chord || 1), 0).applyQuaternion(orientation).add(point));
          apply(lift.negate(), point);
        }
        if (!this.failureDynamics && p.parent && aero.force.length() > d.wing * (d.breakPressure ?? 60000)) {
          failedParts.add(p.id);
          recordFailure(this, p, 'structural', {speed: velocity.length(), position: point});
        }
        if (density > 1e-8 && aero.stalled && velocity.length() > 5) stallCount++;
      }
      const wetLoads = waterPart?.samples;
      if (wetLoads)
        for (const load of wetLoads) {
          if (!load.wet) continue;
          apply(load.buoyancy, load.point);
          apply(load.resistance, load.point);
          if (load.planing.lengthSq() > 0) apply(load.planing, load.point);
        }
      // A wheel may overlap the bank before its axle crosses the shoreline.
      // An axle below the bank still cannot climb the vertical edge.
      const wheelEdge = onWheels(p) && nearShore ? shoreline(wp, startTime) : null,
        edgeDirection = wheelEdge?.inland.clone().applyQuaternion(orientation.clone().invert()),
        rimOnLand =
          wheelEdge &&
          edgeDirection &&
          altitude(wp) > 0 &&
          wheelEdge.distance +
            (Math.hypot(edgeDirection.y, edgeDirection.z) * d.size[1]) / 2 +
            (Math.abs(edgeDirection.x) * d.size[0]) / 2 >
            0;
      if (onWheels(p) && (!waterAt(wp) || rimOnLand)) {
        const travel = suspensionTravel(p.type),
          radius = d.size[1] / 2,
          braked = this.brake && !d.unbraked,
          steer =
            d.steer && this.steeringEnabled && p.steeringEnabled !== false
              ? T.MathUtils.clamp(input.yaw || 0, -1, 1) *
                (p.steeringReverse ? -d.steer : d.steer) *
                steerScale
              : 0;
        // The visual steers about part-local Y and rolls about the steered local X axle.
        const axle = new T.Vector3(Math.cos(steer), 0, -Math.sin(steer)).applyQuaternion(orientation);
        const under = ground && height < craftRadius + 25 ? groundUnder(wp, startTime, reference) : null,
          normal = under ? under.normal : upright;
        const rollingDirection = axle.clone().cross(normal).normalize();
        const motion = this.wheelMotion.get(p.id) || {angle: 0, speed: 0, steer: 0};
        const bottom = (under ? (altitude(wp) - under.height) * under.up.dot(normal) : altitude(wp)) - radius;
        motion.extension = T.MathUtils.clamp(bottom, 0, travel);
        motion.steer = steer;
        motion.speed =
          bottom < travel
            ? pv.dot(rollingDirection) / radius
            : motion.speed * Math.exp(-dt * (braked ? 12 : 0.3));
        motion.angle = (motion.angle + motion.speed * dt) % (2 * Math.PI);
        this.wheelMotion.set(p.id, motion);
        if (bottom >= travel) delete motion.anchor;
        else {
          contacts++;
          if (steer !== 0 && d.poweredWheel === true) groundSteering = true;
          wheelImpactSpeed = Math.min(wheelImpactSpeed, pv.dot(normal));
          const share = mass / Math.max(1, wheelCount),
            spring = Math.max(0, (travel - bottom) * share * 150 - pv.dot(normal) * share * 12);
          apply(normal.clone().multiplyScalar(spring), wp);
          const forward = rollingDirection;
          const side = normal.clone().cross(forward),
            load = Math.max(spring, share * gravity(wp).length() * 0.25),
            limit = load * 0.8,
            // A tyre holds the craft sideways by the load on it. Were every wheel to hold alike, a lightly loaded nose
            // wheel far ahead would swing the craft round at speed. (Stock craft keep equal shares until they retire.)
            sideShare = shapedCraft ? load / gravity(wp).length() : share,
            point = wp.clone().addScaledVector(normal, -radius),
            sideSpeed = pv.dot(side),
            forwardSpeed = pv.dot(forward),
            rolling = braked ? 8 : 0.012;
          wheelContacts.push({
            id: p.id,
            point: point.toArray(),
            halfAxle: axle.multiplyScalar(d.size[0] / 2).toArray(),
            time: startTime
          });
          let sideStretch = 0,
            forwardStretch = 0;
          // The hold ends with the brake, and where the sliding tyre's own resistance reaches the grip limit.
          if (
            !braked ||
            Math.abs(sideSpeed) * sideShare * 6 >= limit ||
            Math.abs(forwardSpeed) * share * rolling >= limit
          )
            delete motion.anchor;
          else if (motion.anchor || Math.hypot(sideSpeed, forwardSpeed) < TYRE_GRIP_SPEED) {
            const frame = (surfaceTurn ??= {
                toInertial: surfaceOrientation(startTime, reference),
                toFixed: surfaceOrientation(startTime, reference).invert()
              }),
              place = point.clone().sub(startBody.position).applyQuaternion(frame.toFixed);
            if (motion.anchor) {
              const stretch = place
                  .clone()
                  .sub(anchor.fromArray(motion.anchor))
                  .applyQuaternion(frame.toInertial),
                reach = limit / (share * TYRE_GRIP_STIFFNESS);
              sideStretch = T.MathUtils.clamp(stretch.dot(side), -reach, reach);
              forwardStretch = T.MathUtils.clamp(stretch.dot(forward), -reach, reach);
              // Past the grip limit the tyre slides and takes the hold along.
              if (sideStretch !== stretch.dot(side) || forwardStretch !== stretch.dot(forward))
                motion.anchor = place
                  .sub(
                    stretch
                      .copy(side)
                      .multiplyScalar(sideStretch)
                      .addScaledVector(forward, forwardStretch)
                      .applyQuaternion(frame.toFixed)
                  )
                  .toArray();
            } else motion.anchor = place.toArray();
          }
          const gripped = !!motion.anchor,
            tyreForce = (speed: number, stretch: number, rate: number, held = share) =>
              T.MathUtils.clamp(
                gripped
                  ? -share * (speed * TYRE_GRIP_DAMPING + stretch * TYRE_GRIP_STIFFNESS)
                  : -speed * held * rate,
                -limit,
                limit
              );
          apply(side.multiplyScalar(tyreForce(sideSpeed, sideStretch, 6, sideShare)), point);
          apply(forward.clone().multiplyScalar(tyreForce(forwardSpeed, forwardStretch, rolling)), point);
          // Powered wheels drive whenever the brake is off, without the Space start;
          // without a drive input they follow the throttle only once started, as engines do.
          if (spec(p).poweredWheel === true && this.driveEnabled && p.driveEnabled !== false && !this.brake) {
            const drive = T.MathUtils.clamp(input.drive ?? (this.started ? this.throttle : 0), -1, 1);
            apply(
              forward.multiplyScalar(drive * share * 3 * Math.max(0, 1 - Math.abs(pv.dot(forward)) / 18)),
              wp
            );
          }
        }
      } else if (d.wheel) {
        // A wheel that is folded away or afloat holds nothing.
        const motion = this.wheelMotion.get(p.id);
        if (motion) delete motion.anchor;
      }
    }
    const thrusters = this.rcsEnabled
      ? (this.rcsLayout = rcsLayout(this.rcsLayout, this.parts, PARTS)).thrusters.filter(
          t => (this.fuel.get(t.id) || 0) > 0
        )
      : [];
    const rotation = new T.Vector3(commands.pitch, commands.yaw, commands.roll),
      translation = new T.Vector3(input.translateX || 0, input.translateY || 0, input.translateZ || 0);
    if (this.portTranslationEnabled && this.dockingPorts) {
      const guide = portGuidance(this, this.dockingPorts.own, navigationTarget, this.dockingPorts.target);
      translation.copy(
        portTranslation(guide, this.q, {
          forward: input.portForward || 0,
          right: input.portRight || 0,
          up: input.portUp || 0
        })
      );
    }
    const levels = mixRCS(thrusters, st.com, rotation, translation);
    this.rcsJets = burnRCS(thrusters, levels, this.fuel, dt);
    for (const jet of this.rcsJets) {
      // An idle jet adds nothing.
      if (jet.force.x === 0 && jet.force.y === 0 && jet.force.z === 0) continue;
      apply(
        jet.force.clone().applyQuaternion(this.q),
        jet.position.clone().applyQuaternion(this.q).add(this.pos)
      );
    }
    // Body drag and lift at COM with their moment about it (the normal forces act at their parts);
    // wing drag and lift above act at individual aerodynamic centers.
    this.bodyAerodynamics.burning(this.engineThrust);
    const bodyAero = bodyDrag(
      this.bodyAerodynamics,
      this.q,
      shelter ? relativeVelocity.clone().sub(shelter.body(com)) : relativeVelocity,
      density,
      air.soundSpeed,
      st.com,
      {omega: this.omega, dt}
    );
    apply(bodyAero.force, com);
    const bodyMoment = bodyAero.moment;
    // A zero torque leaves the solver's accumulator as it is.
    if (bodyMoment.x !== 0 || bodyMoment.y !== 0 || bodyMoment.z !== 0) {
      torque.add(bodyMoment);
      this.body.addTorque(bodyMoment, true);
    }
    const reaction = this.parts.reduce(
      (s, p) => s + (p.reactionEnabled === false ? 0 : spec(p).reactionTorque || 0),
      0
    );
    const power = powerStep(
      this.parts,
      this.charge,
      com,
      this.q,
      commands,
      this.reactionEnabled,
      dt,
      startTime,
      observationDemand(this)
    );
    advanceObservations(this, this.observations, power, dt, startTime);
    if (this.reactionEnabled && reaction) {
      // A ground vehicle's yaw follows its steering: at speed a full reaction-wheel yaw slews the body
      // past what the tyres hold, and a rover at full lock tipped over at 15 m/s.
      const wheels = new T.Vector3(
        commands.pitch,
        commands.yaw * (groundSteering ? steerScale : 1),
        commands.roll
      )
        .multiplyScalar(reaction * power.ratio)
        .applyQuaternion(this.q);
      // A zero torque leaves the solver's accumulator as it is.
      if (wheels.x !== 0 || wheels.y !== 0 || wheels.z !== 0) this.body.addTorque(wheels, true);
    }

    advanceTransferGuide(
      this.transferGuide,
      engineForce,
      this.vel.clone().sub(startBody.velocity),
      mass,
      dt,
      startTime
    );
    const maneuverWasComplete = this.maneuver?.complete;
    advanceManeuver(this.maneuver, engineForce.clone().multiplyScalar(dt / mass));
    if (!maneuverWasComplete && this.maneuver?.complete && this.maneuver.stopAtTarget === true)
      this.throttle = 0;
    const thermal = flightThermalStep(
      this.world,
      this.parts,
      this.thermal,
      this.q,
      relativeVelocity,
      air,
      dt
    );
    this.telemetry = {
      thermal,
      force,
      torque,
      engineForce,
      power,
      stallCount,
      contacts,
      wheelContacts,
      wheelImpactSpeed,
      commands,
      engine: 'Rust Rapier 0.21'
    };
    const impactSpeed = relativeVelocity.dot(upright);
    // A settled unpowered body stays at rest instead of acquiring solver jitter.
    // Manual/SAS/RCS commands and any produced thrust wake it immediately.
    const held =
      !!resting &&
      this.lastThrust === 0 &&
      !this.rcsJets.length &&
      Object.values(commands).every(n => Math.abs(n) < 1e-6) &&
      !Object.values(input).some(n => typeof n === 'number' && n !== 0);
    // A held vessel discards what the solver returns and keeps only its ground contacts, which a
    // solve from the same rest on the same colliders finds again. So the solver runs once per rest
    // and is skipped while nothing else has moved the vessel since.
    const skip =
      held && !!this.solvedRest && this.pos.equals(this.solvedRest.pos) && this.q.equals(this.solvedRest.q);
    this.world.timestep = dt;
    if (skip) {
      // The solver brings the mass properties up to date before it steps.
      this.body.recomputeMassPropertiesFromColliders();
    } else {
      this.world.step();
    }
    this.q.copy(this.body.rotation()).normalize();
    this.omega.copy(this.body.angvel());
    if (freeFlight) {
      const next = advanceCelestialOrbit(com, this.vel, force.clone().divideScalar(mass), dt, startTime);
      this.pos.copy(next.pos).sub(st.com.clone().applyQuaternion(this.q));
      this.vel.copy(next.vel);
    } else {
      const turn = surfaceOrientation(dt, reference);
      this.q.premultiply(turn).normalize();
      this.omega.applyQuaternion(turn).add(spin);
      this.pos
        .copy(origin)
        .add(this.body.translation())
        .sub(startBody.position)
        .applyQuaternion(turn)
        .add(endBody.position);
      const endCOM = this.pos.clone().add(st.com.clone().applyQuaternion(this.q));
      this.vel
        .copy(this.body.linvel())
        .applyQuaternion(turn)
        .add(surfaceVelocity(endCOM, this.universalTime, reference));
      if (this.holdQ) this.holdQ.premultiply(turn).normalize();
    }
    if (held && resting) {
      this.pos.copy(resting.pos);
      this.q.copy(resting.q);
      const c = this.pos.clone().add(st.com.clone().applyQuaternion(this.q));
      this.vel.copy(surfaceVelocity(c, this.universalTime, reference));
      this.omega.copy(spin);
      this.solvedRest = {pos: this.pos.clone(), q: this.q.clone()};
    } else this.solvedRest = undefined;
    this.orbit = bodyOrbitState(
      this.pos.clone().add(st.com.clone().applyQuaternion(this.q)),
      this.vel,
      this.universalTime
    );
    for (const {p, speed} of waterEntries) {
      const point = partCenter(p).applyQuaternion(this.q).add(this.pos);
      if (overWater(point, this.universalTime, reference) && waterClearance(p, this.universalTime) <= 0) {
        failedParts.add(p.id);
        recordFailure(this, p, 'impact', {speed, position: point});
        this.crashed = true;
      }
    }
    const endRelativeVelocity = surfaceRelativeVelocity(
      this.pos.clone().add(st.com.clone().applyQuaternion(this.q)),
      this.vel,
      this.universalTime,
      reference
    );
    this.telemetry.atmosphere = air;
    this.telemetry.surfaceSpeed = endRelativeVelocity.length();
    // (Over the plane the solver stood on, asked for once: every part of a craft is measured by it.)
    const here = ground && !freeFlight ? groundUnder(this.pos, this.universalTime, reference) : null,
      foot =
        here &&
        this.pos
          .clone()
          .addScaledVector(here.up, here.height - bodyAltitude(this.pos, this.universalTime, reference));
    const overGround = (point: T.Vector3) =>
      here && foot
        ? point.clone().sub(foot).dot(here.normal)
        : bodyAltitude(point, this.universalTime, reference);
    // Suspension contact already establishes support, including on a hard touchdown.
    const supported = contacts > 0 || (!freeFlight && !!this.ground && this.world.groundSupported());
    // Suspension may absorb a hard touchdown over several solver steps.
    // Measure incoming contact-point speed before spring/solver impulses too.
    if (
      (!coast || coast.distance > craftRadius || supported) &&
      !freeFlight &&
      (wheelImpactSpeed < -9 || (impactSpeed < -9 && endRelativeVelocity.dot(upright) > impactSpeed * 0.4))
    ) {
      this.crashed = true;
      const candidates = this.parts.map(p => {
        const point = boxCenter(p).applyQuaternion(this.q).add(this.pos),
          rotation = this.q.clone().multiply(partRotation(p)),
          localNormal = upright.clone().applyQuaternion(rotation.invert()),
          size = spec(p).size;
        const clearance =
          overGround(point) -
          (Math.abs(localNormal.x) * size[0] +
            Math.abs(localNormal.y) * size[1] +
            Math.abs(localNormal.z) * size[2]) /
            2;
        let impulse = 0;
        if (this.ground)
          for (const {collider} of this.colliderGroups.get(p.id) ?? missing('部品のコライダー', p.id))
            this.world.contactPair(collider, this.ground, m => {
              for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i);
            });
        return {p, point, clearance, impulse};
      });
      candidates.sort((a, b) => b.impulse - a.impulse || a.clearance - b.clearance);
      const hit = candidates[0];
      failedParts.add(hit.p.id);
      recordFailure(this, hit.p, 'impact', {
        speed: Math.max(-wheelImpactSpeed, -impactSpeed, 0),
        position: hit.point
      });
    }
    // A hull sliding on the ground wears through (belly-scrape.ts); wheels and legs are not worn.
    if (supported && !skip && !freeFlight && this.ground && !this.failureDynamics) {
      const endCOM = this.pos.clone().add(st.com.clone().applyQuaternion(this.q)),
        endOmega = this.omega.clone().sub(spin),
        scraping: ScrapeContact[] = [];
      for (const p of this.parts) {
        if (!scrapes(p) || failedParts.has(p.id)) continue;
        let impulse = 0;
        for (const {collider} of this.colliderGroups.get(p.id) ?? missing('部品のコライダー', p.id))
          this.world.contactPair(collider, this.ground, m => {
            for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i);
          });
        if (!(impulse > 0)) continue;
        const arm = partCenter(p).applyQuaternion(this.q).add(this.pos).sub(endCOM),
          velocity = endRelativeVelocity.clone().add(endOmega.clone().cross(arm));
        scraping.push({
          id: p.id,
          load: impulse / dt,
          slide: velocity.addScaledVector(upright, -velocity.dot(upright)).length(),
          mass: partMass(p, this.fuel, this.ballast, this.thermal)
        });
      }
      for (const id of scrapeStep(this.scrapeWear, scraping, dt)) {
        const p = this.parts.find(p => p.id === id) ?? missing('擦り切れた部品', id);
        failedParts.add(id);
        recordFailure(this, p, 'scrape', {
          speed: scraping.find(c => c.id === id)?.slide ?? 0,
          position: partCenter(p).applyQuaternion(this.q).add(this.pos)
        });
      }
    }
    // Only read where support is not already established.
    const touching =
      !freeFlight &&
      !supported &&
      this.parts.some(p => {
        const point = boxCenter(p).applyQuaternion(this.q).add(this.pos),
          axes = touchAxes.makeRotationFromQuaternion(
            touchRotation.copy(this.q).multiply(partRotation(p))
          ).elements,
          d = spec(p),
          extent =
            (Math.abs(upright.x * axes[0] + upright.y * axes[1] + upright.z * axes[2]) * d.size[0] +
              Math.abs(upright.x * axes[4] + upright.y * axes[5] + upright.z * axes[6]) * d.size[1] +
              Math.abs(upright.x * axes[8] + upright.y * axes[9] + upright.z * axes[10]) * d.size[2]) /
            2;
        return !overWater(point, this.universalTime, reference) && overGround(point) - extent < 0.1;
      });
    this.telemetry.groundContact = touching || supported;
    this.landedTime =
      (touching || supported) && endRelativeVelocity.length() < 0.8 && this.lastThrust === 0
        ? this.landedTime + dt
        : 0;
    this.landed = this.landedTime > 0.5;
    // The vessel's heat loop: engines, sunlight and consumed electricity in, hull and radiators out.
    this.heat = vesselHeatStep(this.parts, this.loopTemperature, dt, {
      thrust: this.engineThrust,
      consumption: power.consumption,
      eclipse: power.eclipse,
      density,
      airTemperature: air.temperature,
      failed: id => !!this.thermal.get(id)?.failed
    });
    this.loopTemperature = this.heat.temperature;
    const cooked = overheatVictim(this.parts, this.loopTemperature, id => !!this.thermal.get(id)?.failed),
      cookedState = cooked ? this.thermal.get(cooked) : undefined;
    if (cooked && cookedState) {
      cookedState.failed = true;
      thermal.failed.push(cooked);
    }
    for (const id of stepVaults(this.parts, this.thermal, dt)) {
      const s = this.thermal.get(id);
      if (s) s.failed = true;
      thermal.failed.push(id);
    }
    this.heat.state = vaultState(this.parts, this.thermal) ?? this.heat.state;
    if (this.orbit.bodyId === 'sun' && this.orbit.altitude < SUN_FIRE && !this.crashed)
      thermal.failed.push(...this.parts.slice(0, 1).map(p => p.id));
    if (thermal.failed.length) {
      for (const id of thermal.failed) {
        failedParts.add(id);
        const p = this.parts.find(p => p.id === id) ?? missing('故障した部品', id);
        recordFailure(this, p, 'thermal', {position: partCenter(p).applyQuaternion(this.q).add(this.pos)});
      }
      this.crashed = true;
      this.throttle = 0;
    }
    if (this.orbit.bodyId !== 'sun')
      this.maxAltitude = Math.max(this.maxAltitude, bodyAltitude(this.pos, this.universalTime) - this.floor);
    if (failedParts.size && !this.failureDynamics)
      fractureVessel(
        this,
        [...failedParts],
        (parts, environment, time) => new Flight(parts, environment, time),
        statistics
      );
  }
}
