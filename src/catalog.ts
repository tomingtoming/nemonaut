import {randomId} from './random-id.js';
import {installCargoParts} from './cargo-parts.js';
import {installLargeParts} from './large-parts.js';
import * as T from 'three';
import {SKIN_RATIO, bodyTarget, mountPose} from './surface-mount.js';
import type {PartShape, Shaped} from './shape.js';
import {SHAPED_PARTS, bodyNodes, isShapedType, shapedSpec, type ShapedType} from './shape-spec.js';
export {SKIN_RATIO};
/** What a winch ring can do: metres of cable, how many there are, the pull (N) that breaks them all, and its own jets. */
export interface Winch {
  cable: number;
  cables: number;
  breaks: number;
  /** N of one jet, of which a pair stands at each end of the cables, and their impulse (s). They burn the ring's `monoprop`. */
  thrust: number;
  isp: number;
}
/** Catalog entry: base parts below, large variants (large-parts.ts) and the cargo bay (cargo-parts.ts) are installed at load. */
export type PartDefinition = {
  name: string;
  code: string;
  cat: string;
  mass: number;
  size: number[];
  /** The model's own box where it is not drawn as `size` says, which the physics keeps (tests/assets.test.mjs). */
  drawn?: {size: number[]; center: PartVector};
  desc: string;
  fuel?: number;
  shroudSupport?: boolean;
  decoupler?: boolean;
  thrust?: number;
  screwBlades?: string;
  screwPivot?: number[];
  /** Medium required for thrust; independent engines carry their reaction mass. */
  thrustMedium?: 'independent' | 'air' | 'water';
  oxidizerSource?: 'onboard' | 'atmosphere' | 'none';
  isp?: number;
  ispSeaLevel?: number;
  gimbal?: number;
  /** Exits of an engine with several chambers, [x, z, radius]: one plume each (engine-plume.ts). */
  nozzles?: readonly (readonly [number, number, number])[];
  /** Exits that lean outwards, anywhere on the part: [x, y, z, radius, angle from its axis] (engine-plume.ts). */
  cantedNozzles?: readonly (readonly [number, number, number, number, number])[];
  gimbalPivot?: number[];
  battery?: number;
  landingLeg?: boolean;
  heatShield?: boolean;
  /** Body drag approximation: circular faces normal to local Y, independent of thermal protection. */
  bodyDragShape?: 'disc-y';
  shieldRadius?: number;
  shieldNormal?: number[];
  ablator?: number;
  noseRadius?: number;
  maxTemperature?: number;
  /** A pressure-proof, insulated body with a cold store: what is in it has a temperature of its own (vault.ts). */
  vault?: import('./vault.js').Vault;
  docking?: boolean;
  /** A ring at which a ship parts on cables and turns (winch-ring.ts, tether.ts). */
  winch?: Winch;
  dockFace?: number;
  monoprop?: number;
  rcsThrust?: number;
  rcsIsp?: number;
  control?: boolean;
  /** Onboard surface observation instrument; independent of command capability. */
  surfaceObservation?: boolean;
  reactionTorque?: number;
  /** Assembly-local control frame; legacy-auto preserves existing probe craft until explicit frame selection. */
  commandFrame?: 'axial' | 'forward' | 'legacy-auto';
  streamlinedNose?: boolean;
  /**
   * Subsonic drag coefficients of the +Y and -Y faces, on the end's true cross-section (the circle
   * for a round part, the box face otherwise). Overrides streamlinedNose; absent, a face is bluff (0.4).
   */
  axialDrag?: readonly [number, number];
  /**
   * Wave drag basis of the +Y and -Y faces: a faired face's transonic and supersonic rise is that of
   * a face whose subsonic coefficient is this (its fineness), added to axialDrag. Absent, axialDrag.
   * A nose or inlet blended into the body has almost no subsonic pressure drag (skin friction carries
   * it) but still meets the wave drag of its shape.
   */
  axialWaveDrag?: readonly [number, number];
  /** Aerodynamic envelope where the placement box (size) holds more than the body, such as a rotor disc. */
  dragBox?: {size: number[]; center?: number[]};
  /** Node whose outward normal is aligned opposite the target during initial placement. */
  placementNode?: number;
  /** Local Euler rotation after mirror reflection, independent of the part datum. */
  mirrorRotation?: PartVector;
  wing?: number;
  ac?: number[];
  massCenter?: number[];
  chord?: number;
  model?: string;
  flapAngles?: readonly [number, number, number];
  /**
   * A slotted or Fowler flap (wing-section.ts): at each of `flapAngles` the lift coefficient it adds below
   * the stall, the shift of the stall angle (degrees, negative: earlier) and the profile drag it adds, to
   * its own panel and over its span to the wing panel it hangs on. Its panel is not turned into the flow.
   */
  fowler?: {
    camber: readonly [number, number, number];
    stall: readonly [number, number, number];
    drag: readonly [number, number, number];
  };
  /** A wing panel with spoilers on its upper surface (wing-section.ts): lift dump on the ground, speedbrakes in flight. */
  spoilers?: boolean;
  /**
   * A trimmable horizontal stabilizer (stabilizer-trim.ts): laid level, its incidence is the craft's pitch
   * trim, and the elevators hinged on it turn with it.
   */
  trimmable?: boolean;
  controlAxis?: PartControlAxis;
  maxDeflection?: number;
  /** Local control-surface pivot; defaults to the upper Y face. */
  hingePivot?: number[];
  wheel?: boolean;
  suspensionTravel?: number; // metres from the resting axle to full extension
  /** Wheel motor capability, independent of the part name or vessel type. */
  poweredWheel?: boolean;
  /**
   * A driven wheel on swinging arms (rover-wheel.ts): the body's side lies `out` inboard of the wheel's
   * middle, the arms' bracket `up` above it. The part always looks forward; which side is inboard follows from the
   * side of the body it is put on (its own X is never turned about, so that all wheels drive the same way).
   */
  arm?: {out: number; up: number};
  /**
   * A landing gear leg with its own model (gear-legs.ts): the part's place is the middle of its axles, the skin it
   * hangs from lies `reach` above, its trunnion at `pivot`; it folds forward, inward to the craft's
   * middle, or goes straight up. `size` is the wheels' alone.
   */
  leg?: {
    reach: number;
    pivot: number;
    fold: 'forward' | 'inward' | 'up';
    /**
     * Radius (m) of the tyres as they are drawn, where that is more than half the box. They touch the ground where the
     * box does; the axle stands higher, and they reach out fore and aft by as much (tests/assets.test.mjs).
     */
    tyre?: number;
  };
  /** Landing gear that folds away in flight: G toggles it for the whole vessel. */
  retractable?: boolean;
  /** A wheel without a brake, such as a light aircraft's steered nose wheel: B leaves it rolling freely. */
  unbraked?: boolean;
  /** Maximum wheel steering angle in radians at rest. */
  steer?: number;
  parachute?: number;
  solarPower?: number;
  /** Panels of a solar wing that folds (solar-wings.ts). */
  solarPanels?: number;
  volume?: number;
  /** Where the water lifts a shaped body, when its mass centre is not the middle of its volume. */
  volumeCenter?: readonly number[];
  /** Dimensionless resistance multipliers along the part's local X/Y/Z axes. */
  waterResistance?: PartVector;
  /** By how much the resistance along local Y grows with each m/s, as that of water does. */
  waterDrag?: number;
  /** Planing bottom area (m²); the supported face points along local -Z. */
  planingArea?: number;
  ballast?: number;
  attachmentNodes?: readonly AttachmentNode[];
  /**
   * Surface mount: the local point that lands on the parent's surface and the local direction that points
   * from the part into that surface. `surfaceUp` is the local direction laid along the parent's own axis
   * (the parent's local +Y, the nose end; the parent's local +Z on a face square to that axis), which fixes
   * the roll about the normal wherever around the parent the part goes; only its component across the
   * mount direction counts, so a tilted pair makes a part lean (the landing leg). `surfaceEmbed` buries the
   * point that deep (metres) so roots and pads do not float on a curved skin.
   * Defaults when `surfaceMount` is absent: a round stack body (`stackDiameters`) lies alongside the
   * parent, touching by its -Z side at its largest radius with +Y along the parent's axis, and on a face
   * square to that axis it stands in line instead (lower face on a top end, upper face under a bottom end,
   * anywhere on the face: an engine cluster); any other part sits on its lower Y face with +Z along the axis. Wings and fins lay
   * their chord (+Y, the leading edge) along the parent's axis in both attach modes; a declared mount
   * without `surfaceUp` takes the shortest turn. Keep the mount direction and `surfaceUp` in the local YZ plane where the shape allows:
   * a mirrored copy is then exactly what placing on the other side gives. A mount along X needs
   * `mirrorRotation`. On a side node, parts with a declared mount or stack diameters mount this way too.
   * A `decoupler` lying in a skin is a radial seat: a stack body put on its face lies alongside, +Y along
   * the ring's local +Z (so a ring's own `surfaceUp` is +Z and its seat face is +Y).
   */
  surfaceMount?: AttachmentNode;
  surfaceUp?: PartVector;
  surfaceEmbed?: number;
  /**
   * Running gear: in the horizontal bay it hangs along the bay's vertical (local +Y up) whatever the slope
   * of the skin it is put on, its mount point still on the surface.
   */
  surfaceUpright?: boolean;
  /**
   * In the horizontal bay the mount direction keeps to the bay's horizontal (wings, tails: level wherever
   * the root lands on a round fuselage) or vertical (a float's deck), unless the skin is within 20 degrees
   * of the other; the rotate tools give dihedral.
   */
  surfaceLevel?: 'horizontal' | 'vertical';
  /** A shell around a payload: mounts on the parent's axis at the end face hit, facing the side hit. */
  surfaceCentred?: boolean;
  /** The mount a control surface uses on a body that is not a wing: by its root, standing out like a fin. */
  bodyMount?: AttachmentNode;
  /** How a staged separator leaves instead of along the line of mass centres: part-frame direction and spin (rad/s), and how fast (m/s, 0.5 left out). */
  separation?: {direction: PartVector; spin?: PartVector; speed?: number};
  /**
   * The skin of a body of revolution whose side is not the cone between two stack diameters: [height,
   * radius] pairs in the part's frame, lowest first. Surface mounts land on it as on a tank's skin.
   */
  skinProfile?: readonly (readonly [number, number])[];
  /** A body of revolution about local Y without stack diameters: surface normals take the exact radial azimuth. */
  surfaceRound?: boolean;
  /** Circular stack interfaces at node 0 (+Y) and node 1 (-Y), in metres; null and other nodes remain unspecified. */
  stackDiameters?: readonly [number | null, number | null];
  /** Rectangular +Y/-Y interfaces, local X/Z extents in metres. Mutually exclusive with diameters. */
  stackRectangles?: readonly [readonly [number, number] | null, readonly [number, number] | null];
  cargoBay?: {wall: number};
  heatCapacity?: number;
  emissivity?: number;
  breakPressure?: number;
  collisionBoxes?: import('./cargo-geometry.js').CargoBox[];
  /** Burns, or holds, the glowing grains (kompeito.ts): a supply apart from every other propellant. */
  grains?: boolean;
  /** EC/s that it makes from grains at most (grain-power.ts). */
  generator?: number;
  /** Left out of the workshop's catalogue (test articles); it loads, saves and flies like any other part. */
  /** Not on the shelf; 'earned': there once it has been earned (kompeito.ts), and nothing speaks of it before. */
  hidden?: boolean | 'earned';
  /**
   * Solid rocket motor: a part that has both `fuel` (kg of propellant) and `thrust` (N, vacuum) and burns
   * only its own propellant. It is a supply of its own (never joined to a parent's or a child's tanks: no
   * crossfeed, no transfer, not drained by other engines), ignores the throttle (always full), and once
   * lit by staging cannot be stopped, limited or relit; it burns until its propellant is gone. `isp`,
   * `ispSeaLevel` and `gimbal` mean what they mean on liquid engines. The workshop's propellant load
   * (`fuelLoad`) and thrust limit (`thrustLimit`) apply as set before launch.
   */
  solidMotor?: boolean;
  /**
   * Solid motors: thrust as a fraction of `thrust` against the burnt fraction of the loaded propellant,
   * as [burnt 0..1, fraction] points in rising order of `burnt`; linear between points, flat outside
   * them. Absent: constant thrust. Propellant flow follows the thrust, so the curve also sets burn time.
   */
  thrustCurve?: readonly (readonly [number, number])[];
  /**
   * Air-breathing engines (`thrustMedium: 'air'`): airspeed in m/s at which thrust has fallen to half
   * of the static `thrust`: T = thrust / (1 + airspeed / thrustLapseSpeed), on top of the air-density
   * dependence. Fuel flow falls with it. Absent: no fall with speed (jets).
   */
  thrustLapseSpeed?: number;
  /**
   * Air-breathing engines: thrust as a fraction of the density-scaled static `thrust` against the flight
   * Mach number, piecewise linear between [mach, fraction] points (ram rise). Fuel flow follows it.
   * Absent: no change with Mach.
   */
  thrustMachCurve?: readonly (readonly [number, number])[];
  /**
   * EC/s that a propeller turned by electricity draws at most, and the diameter (m) of its disc (electric-motor.ts; it takes
   * no fuel and no oxygen: `oxidizerSource: 'none'`). `thrust` is then what it pulls standing still in home's air.
   */
  motor?: number;
  disc?: number;
  /** Blade-tip speed in m/s of a `screwBlades` rotor at full thrust, for the on-screen spin only; default 12. */
  screwTipSpeed?: number;
  /**
   * Radiator: radiating area in m² (both faces counted). With `emissivity` it sheds heat for the vessel;
   * see the thermal note in core.ts for what exactly it cools.
   */
  radiatorArea?: number;
  // --- Only on the definitions of shaped parts (shape-spec.ts), where the catalogue's rules of thumb do not do.
  /** The shape this definition was made from: its surface is in shape-skin.ts. */
  shape?: PartShape;
  /**
   * The +Y and the -Y end against the part's frontal box: base drag coefficient on the box face when the end
   * faces aft into open air, share of the box's side it spans; the share of the box its sections fill; the share of
   * the box face that is a flat end face (0 under a cap) and the drag coefficient of the ring of skin round it; and
   * the skin's area over that of the box's four sides.
   */
  ends?: {
    base: readonly [number, number];
    span: readonly [number, number];
    share: number;
    face: readonly [number, number];
    ring: readonly [number, number];
    skin: number;
  };
  /** Thickness-to-chord ratio of a wing's section. */
  thicknessRatio?: number;
  /** Sweep (rad) of a wing: its section feels the flow across the span, cos(sweep) of the Mach number. */
  sweep?: number;
  /** Lift coefficient of a cambered section at no angle of attack, positive along the part's +Z. */
  camberLift?: number;
};
/** String-keyed view of PARTS, including the large and cargo parts installed at load. */
export type PartCatalog = Record<string, PartDefinition>;
export type PartControlAxis = 'auto' | 'pitch' | 'roll' | 'yaw';
/**
 * Part type id: a base key of PARTS, a large variant installed by large-parts.ts, the cargo bay, or a part whose
 * instances carry their own shape (shape-spec.ts SHAPED_PARTS; not in PARTS).
 */
export type PartType =
  keyof typeof BASE_PARTS | keyof typeof import('./large-parts.js').LARGE_VARIANTS | 'cargoBay' | ShapedType;
export type PartVector = [number, number, number];
/** Attachment node [x,y,z,nx,ny,nz]; slice(0,3)/slice(3) give the position/normal triples. */
export type AttachmentNode = readonly [number, number, number, number, number, number];
/** Position and outward direction of an attachment node, in part coordinates. */
export const nodePoint = (n: AttachmentNode): PartVector => [n[0], n[1], n[2]];
export const nodeAxis = (n: AttachmentNode): PartVector => [n[3], n[4], n[5]];
export interface PartAttachment {
  mode: 'node' | 'surface' | 'free';
  parentNode?: number;
  ownNode?: number;
}
/** A placed part as created by part() and passed around the workshop, saves and flight. */
export interface Part {
  id: string;
  type: PartType;
  p: PartVector;
  r: PartVector;
  parent: string | null;
  stage: number;
  referenceDirection?: number;
  reactionEnabled?: boolean;
  steeringEnabled?: boolean;
  /** A steered wheel that turns the other way, as the rear ones of a six-wheeler do: a tighter circle. */
  steeringReverse?: boolean;
  fuelEnabled?: boolean;
  fuelCrossfeed?: boolean;
  gimbalEnabled?: boolean;
  driveEnabled?: boolean;
  controlEnabled?: boolean;
  dockPartner?: string;
  attachment?: PartAttachment;
  symmetryGroup?: string;
  symmetryFrame?: number[];
  cargoOpen?: boolean;
  /** A solar wing that folds: false folded, else spread (solar-wings.ts). */
  solarOpen?: boolean;
  /** Fraction 0…1 of the rated thrust (an example may ship an engine limited, as the part settings set it). */
  thrustLimit?: number;
  /** The livery it wears as a code (livery-plan.ts); absent: the design that suits its craft. */
  paint?: string;
  /** Lane C: its place [p, r] in the craft it was painted in, once docking has given it another (docking.ts). */
  paintPose?: number[];
  /** The part's own shape (shape.ts), exactly on the shaped types; change it with reshape.ts. */
  shape: PartShape | undefined;
  /** Action groups: operation id → group numbers 0…9 (action-groups.ts). */
  actionGroups?: Record<string, number[]>;
}
// The literal table keeps its keys for PartType; PARTS is its string-keyed view (the same object).
/** The nodes of a frame that carries `count` stacks of 2.5 m under one: its head, then its feet (generate_hero_hull.py). */
const thrustFeet = (count: 3 | 4): AttachmentNode[] => [
  [0, 0.6, 0, 0, 1, 0],
  ...Array.from({length: count}, (_, i): AttachmentNode => {
    const a = (count === 3 ? Math.PI / 2 : Math.PI / 4) + (2 * Math.PI * i) / count,
      out = 1.265 / Math.sin(Math.PI / count);
    return [out * Math.cos(a), -0.6, out * Math.sin(a), 0, -1, 0];
  })
];
const BASE_PARTS = {
  tankSmall: {
    stackDiameters: [0.625, 0.625],
    shroudSupport: true,
    name: '小型タンク',
    code: 'FT-225',
    cat: '燃料',
    mass: 25,
    fuel: 225,
    size: [0.625, 1, 0.625],
    desc: '直径0.625 m・推進剤225 kg。接続したエンジンへ供給。'
  },
  tankSphere: {
    // A round tank carried outside, on the wall of a stage.
    surfaceMount: [0, -0.475, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '球形タンク 0.92 m',
    code: 'FT-310',
    cat: '燃料',
    mass: 45,
    fuel: 310,
    size: [0.92, 0.95, 0.98],
    desc: '段の側面に支柱で抱える直径0.92 mの球形タンク・推進剤310 kg。両極の配管で中の推進剤と一体に使えます。着陸船の脚の間に。'
  },
  tankLarge: {
    stackDiameters: [2.5, 2.5],
    shroudSupport: true,
    name: '大型タンク',
    code: 'FT-14400',
    cat: '燃料',
    mass: 1200,
    fuel: 14400,
    size: [2.5, 4, 2.5],
    desc: '直径2.5 m・推進剤14400 kg。接続したエンジンへ供給。'
  },
  adapterSmall: {
    stackDiameters: [0.625, 1.25],
    shroudSupport: true,
    name: '異径アダプター 0.625–1.25',
    code: 'AD-125',
    cat: '構造',
    mass: 30,
    size: [1.25, 0.6, 1.25],
    desc: '上面0.625 m／下面1.25 m。燃料は通過。回転して逆向きにも接続可能。'
  },
  adapterLarge: {
    stackDiameters: [1.25, 2.5],
    shroudSupport: true,
    name: '異径アダプター 1.25–2.5',
    code: 'AD-250',
    cat: '構造',
    mass: 120,
    size: [2.5, 1, 2.5],
    desc: '上面1.25 m／下面2.5 m。燃料は通過。回転して逆向きにも接続可能。'
  },
  decouplerSmall: {
    surfaceMount: [0, -0.08, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    // Flat on a 1.25 m skin with a 1.25 m body lying alongside, the ring is buried equally in both.
    surfaceEmbed: 0.066,
    stackDiameters: [0.625, 0.625],
    shroudSupport: true,
    name: '分離リング 0.625 m',
    code: 'DC-62.5',
    cat: '構造',
    mass: 15,
    size: [0.625, 0.16, 0.625],
    decoupler: true,
    desc: '直径0.625 m。ステージで、ここから先を切り離す。燃料通過は設定で切替。'
  },
  decouplerLarge: {
    surfaceMount: [0, -0.16, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceEmbed: 0.08,
    stackDiameters: [2.5, 2.5],
    shroudSupport: true,
    name: '分離リング 2.5 m',
    code: 'DC-250',
    cat: '構造',
    mass: 140,
    size: [2.5, 0.32, 2.5],
    decoupler: true,
    desc: '直径2.5 m。ステージで、ここから先を切り離す。燃料通過は設定で切替。'
  },
  radialDecoupler: {
    // The core side: its rails straddle the skin, its height along the parent's axis. A body on the far
    // face (+X) lies alongside the core by the ordinary rule.
    surfaceMount: [-0.15, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    mirrorRotation: [0, Math.PI, 0],
    attachmentNodes: [
      [-0.15, 0, 0, -1, 0, 0],
      [0.15, 0, 0, 1, 0, 0]
    ],
    name: '側面分離装置',
    code: 'DR-1',
    cat: '構造',
    mass: 25,
    size: [0.3, 0.8, 0.5],
    decoupler: true,
    desc: '胴体側面にブースターを並べて取り付ける分離装置。−X面を胴体へ、+X面にブースター。ステージで分離。押す力は弱く、空のブースターを大気中で放すと風で戻って当たることがあります。その場合はモーター付きを。'
  },
  // The same with small solid motors in it: a booster dropped under way has to be clear of the fins before the core has
  // drawn past them.
  radialDecouplerPush: {
    surfaceMount: [-0.15, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    mirrorRotation: [0, Math.PI, 0],
    attachmentNodes: [
      [-0.15, 0, 0, -1, 0, 0],
      [0.15, 0, 0, 1, 0, 0]
    ],
    name: '側面分離装置（モーター付き）',
    code: 'DM-1',
    cat: '構造',
    mass: 45,
    size: [0.3, 0.8, 0.5],
    decoupler: true,
    // The nose a little faster than the foot, or the wind would swing it back into the core.
    separation: {direction: [1, 0, 0], spin: [0, 0, -0.7], speed: 5},
    desc: '小さな固体モーターでブースターを横へ押しのける側面分離装置。飛びながら切り離すロケットに。ステージで分離。'
  },
  adapterXL: {
    stackDiameters: [2.5, 3.75],
    shroudSupport: true,
    name: '異径アダプター 2.5–3.75',
    code: 'AD-375',
    cat: '構造',
    mass: 270,
    size: [3.75, 1.25, 3.75],
    desc: '上面2.5 m／下面3.75 m。燃料は通過。回転して逆向きにも接続可能。'
  },
  adapterXXL: {
    stackDiameters: [3.75, 6],
    shroudSupport: true,
    name: '異径アダプター 3.75–6',
    code: 'AD-600',
    cat: '構造',
    mass: 700,
    size: [6, 2, 6],
    desc: '上面3.75 m／下面6 m。燃料は通過。回転して逆向きにも接続可能。'
  },
  adapterNacelle: {
    // Brings a 3.75 m fuselage end down to the 1.875 m intake of the large turbofan (jetLarge).
    stackDiameters: [1.875, 3.75],
    shroudSupport: true,
    name: '異径アダプター 1.875–3.75',
    code: 'NA-187.5',
    cat: '構造',
    mass: 300,
    size: [3.75, 1.5, 3.75],
    desc: '上面1.875 m／下面3.75 m。大型ターボファンを3.75 mの胴体へ。燃料は通過。回転して逆向きにも接続可能。'
  },
  decouplerXL: {
    surfaceMount: [0, -0.2, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceEmbed: 0.1,
    stackDiameters: [3.75, 3.75],
    shroudSupport: true,
    name: '分離リング 3.75 m',
    code: 'DC-375',
    cat: '構造',
    mass: 315,
    size: [3.75, 0.4, 3.75],
    decoupler: true,
    desc: '直径3.75 m。ステージで、ここから先を切り離す。燃料通過は設定で切替。'
  },
  decouplerXXL: {
    surfaceMount: [0, -0.25, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceEmbed: 0.12,
    stackDiameters: [6, 6],
    shroudSupport: true,
    name: '分離リング 6 m',
    code: 'DC-600',
    cat: '構造',
    mass: 800,
    size: [6, 0.5, 6],
    decoupler: true,
    desc: '直径6 m。ステージで、ここから先を切り離す。燃料通過は設定で切替。'
  },
  engineSeaSmall: {
    stackDiameters: [0.625, null],
    name: '小型海面用エンジン',
    code: 'SL-34',
    cat: '推進',
    mass: 150,
    thrust: 34000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 310,
    ispSeaLevel: 285,
    size: [0.625, 0.8, 0.625],
    gimbal: 6,
    gimbalPivot: [0, 0.12, 0],
    desc: '直径0.625 m。推力 海面31.3／真空34 kN、比推力 285／310 s。ジンバル6°。'
  },
  engineCluster: {
    // The 270 kN engine's cycle at 0.48 of its size: thrust by area, mass by thrust. Five stand in a 1.8 m base.
    stackDiameters: [0.6, null],
    name: 'クラスター用エンジン',
    code: 'CL-65',
    cat: '推進',
    mass: 260,
    thrust: 65000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 320,
    ispSeaLevel: 290,
    size: [0.6, 0.672, 0.6],
    gimbal: 6,
    gimbalPivot: [0, 0.1008, 0],
    desc: '直径0.6 m。推力 海面58.9／真空65 kN、比推力 290／320 s。底に3〜9基を束ねて使います。ジンバル6°。'
  },
  engineVacSmall: {
    stackDiameters: [0.625, null],
    name: '小型真空用エンジン',
    code: 'VX-6',
    cat: '推進',
    mass: 35,
    thrust: 6000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 350,
    ispSeaLevel: 100,
    size: [0.625, 1, 0.625],
    gimbal: 6,
    gimbalPivot: [0, 0.15, 0],
    desc: '直径0.625 m。推力 海面1.7／真空6 kN、比推力 100／350 s。ジンバル6°。'
  },
  engineSeaMedium: {
    stackDiameters: [1.25, null],
    name: '中型海面用エンジン',
    code: 'SL-270',
    cat: '推進',
    mass: 1100,
    thrust: 270000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 320,
    ispSeaLevel: 290,
    size: [1.25, 1.4, 1.25],
    gimbal: 6,
    gimbalPivot: [0, 0.21, 0],
    desc: '直径1.25 m。推力 海面244.7／真空270 kN、比推力 290／320 s。ジンバル6°。'
  },
  engineVacMedium: {
    stackDiameters: [1.25, null],
    name: '中型真空用エンジン',
    code: 'VX-60',
    cat: '推進',
    mass: 280,
    thrust: 60000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 360,
    ispSeaLevel: 110,
    size: [1.25, 1.8, 1.25],
    gimbal: 6,
    gimbalPivot: [0, 0.27, 0],
    desc: '直径1.25 m。推力 海面18.3／真空60 kN、比推力 110／360 s。ジンバル6°。'
  },
  engineSeaLarge: {
    stackDiameters: [2.5, null],
    name: '大型海面用エンジン',
    code: 'SL-2200',
    cat: '推進',
    mass: 7500,
    thrust: 2200000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 320,
    ispSeaLevel: 285,
    size: [2.5, 2.4, 2.5],
    gimbal: 6,
    gimbalPivot: [0, 0.36, 0],
    desc: '直径2.5 m。推力 海面1959.4／真空2200 kN、比推力 285／320 s。ジンバル6°。'
  },
  engineVacLarge: {
    stackDiameters: [2.5, null],
    name: '大型真空用エンジン',
    code: 'VX-250',
    cat: '推進',
    mass: 1200,
    thrust: 250000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 365,
    ispSeaLevel: 120,
    size: [2.5, 3, 2.5],
    gimbal: 6,
    gimbalPivot: [0, 0.45, 0],
    desc: '直径2.5 m。推力 海面82.2／真空250 kN、比推力 120／365 s。ジンバル6°。'
  },
  engineSeaXL: {
    stackDiameters: [3.75, null],
    name: '超大型海面用エンジン',
    code: 'SL-2600',
    cat: '推進',
    mass: 8800,
    thrust: 2600000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 320,
    ispSeaLevel: 285,
    size: [3.75, 3.6, 3.75],
    gimbal: 6,
    gimbalPivot: [0, 0.54, 0],
    desc: '直径3.75 m。推力 海面2315.6／真空2600 kN、比推力 285／320 s。ジンバル6°。'
  },
  engineVacXL: {
    stackDiameters: [3.75, null],
    name: '超大型真空用エンジン',
    code: 'VX-1000',
    cat: '推進',
    mass: 4800,
    thrust: 1000000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 365,
    ispSeaLevel: 120,
    size: [3.75, 4.5, 3.75],
    gimbal: 6,
    gimbalPivot: [0, 0.675, 0],
    // Four chambers round one turbopump.
    nozzles: [
      [0.6576, 0.6576, 0.775],
      [-0.6576, 0.6576, 0.775],
      [-0.6576, -0.6576, 0.775],
      [0.6576, -0.6576, 0.775]
    ],
    desc: '直径3.75 m。推力 海面328.8／真空1000 kN、比推力 120／365 s。ジンバル6°。'
  },
  battery: {
    surfaceMount: [0, -0.15, 0, 0, -1, 0],
    surfaceUp: [1, 0, 0],
    surfaceEmbed: 0.005,
    name: 'バッテリー',
    code: 'BP-1000',
    cat: '装備',
    mass: 35,
    size: [0.8, 0.3, 0.5],
    battery: 1000,
    desc: '1000 ECの蓄電池。機体全体へ給電し、太陽電池から充電。姿勢制御装置は内蔵しません。'
  },
  landingLeg: {
    // The saddle on the -Z side, between its two rails.
    surfaceMount: [0, 0.4, -0.325, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '固定式着陸脚',
    code: 'LL-16',
    cat: '構造',
    mass: 45,
    size: [0.65, 1.6, 0.65],
    landingLeg: true,
    desc: '幅65 cmの接地パッドと支柱。固定式。四脚で推進器を地面から離し、低速で接地してください。'
  },
  landerLeg: {
    surfaceMount: [0, 0.55, -1.5, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '着陸船の脚',
    code: 'LL-27',
    cat: '構造',
    mass: 240,
    size: [1.85, 2.7, 3.2],
    landingLeg: true,
    // The foot, the strut on its slant and the head bracket, balanced about the middle.
    collisionBoxes: [
      {center: [0, -1.26, 1.14], size: [0.92, 0.18, 0.92]},
      {center: [0, 0, 0], size: [0.24, 2.7187, 0.24], rotation: [-0.73544, 0, 0]},
      {center: [0, 1.26, -1.14], size: [0.92, 0.36, 0.46]}
    ],
    desc: '斜めに張り出す大型の着陸脚。つぶれる緩衝材入りの主支柱と皿形の接地板。直径4 m前後の着陸船の側面へ。'
  },
  landerLegSmall: {
    surfaceMount: [0, 0.27, -0.638, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '小型着陸船の脚',
    code: 'LL-13.5',
    cat: '構造',
    mass: 42,
    size: [0.78, 1.35, 1.4],
    landingLeg: true,
    // The foot, the strut on its slant and the head bracket, balanced about the middle.
    collisionBoxes: [
      {center: [0, -0.632, 0.48], size: [0.44, 0.0861, 0.44]},
      {center: [0, 0, 0], size: [0.1056, 1.2697, 0.1056], rotation: [-0.64958, 0, 0]},
      {center: [0, 0.632, -0.48], size: [0.44, 0.1722, 0.22]}
    ],
    desc: '斜めに張り出す着陸脚。直径1.25〜2.5 mの探査機や着陸船の側面へ。'
  },
  heatShield: {
    surfaceMount: [0, 0.14, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    surfaceRound: true,
    name: '熱シールド',
    code: 'HS-20',
    cat: '構造',
    mass: 70,
    size: [2, 0.28, 2],
    heatShield: true,
    bodyDragShape: 'disc-y',
    shieldRadius: 1,
    shieldNormal: [0, -1, 0],
    ablator: 40,
    noseRadius: 1,
    maxTemperature: 1800,
    desc: '直径2 mの曲面耐熱材。茶色の面（ローカル−Y）を進行方向へ。消耗材40 kgで加熱を吸収。'
  },
  heatShieldSmall: {
    surfaceMount: [0, 0.1, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    surfaceRound: true,
    name: '熱シールド 1.25 m',
    code: 'HS-12.5',
    cat: '構造',
    mass: 27,
    size: [1.25, 0.2, 1.25],
    heatShield: true,
    bodyDragShape: 'disc-y',
    shieldRadius: 0.625,
    shieldNormal: [0, -1, 0],
    ablator: 16,
    noseRadius: 0.625,
    maxTemperature: 1800,
    desc: '直径1.25 mの曲面耐熱材。茶色の面（ローカル−Y）を進行方向へ。消耗材16 kg。'
  },
  heatShieldLarge: {
    surfaceMount: [0, 0.17, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    surfaceRound: true,
    name: '熱シールド 2.5 m',
    code: 'HS-25',
    cat: '構造',
    mass: 110,
    size: [2.5, 0.34, 2.5],
    heatShield: true,
    bodyDragShape: 'disc-y',
    shieldRadius: 1.25,
    shieldNormal: [0, -1, 0],
    ablator: 62,
    noseRadius: 1.25,
    maxTemperature: 1800,
    desc: '直径2.5 mの曲面耐熱材。茶色の面（ローカル−Y）を進行方向へ。消耗材62 kg。'
  },
  dockingPort: {
    surfaceMount: [0, -0.121, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'ドッキングポート',
    code: 'DP-12',
    cat: '構造',
    mass: 55,
    size: [1.25, 0.242, 1.25],
    docking: true,
    dockFace: 0.121,
    desc: '正面はローカル+Y。ポート面を向き合わせて低速で結合。'
  },
  dockingPortSmall: {
    name: 'ドッキングポート 0.625 m',
    code: 'DP-6',
    cat: '構造',
    mass: 14,
    size: [0.625, 0.121, 0.625],
    docking: true,
    dockFace: 0.0605,
    desc: '直径0.625 mの小型ポート。正面はローカル+Y。ポート面を向き合わせて低速で結合。'
  },
  rcs: {
    surfaceMount: [0, -0.24, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'RCSブロック',
    code: 'RCS-6',
    cat: '推進',
    mass: 16,
    monoprop: 12,
    rcsThrust: 120,
    rcsIsp: 65,
    size: [0.48, 0.48, 0.48],
    drawn: {size: [0.29, 0.18, 0.29], center: [0, -0.14, 0]},
    desc: '6方向・各120 N。内蔵単一推進剤12 kg。配置と重心で姿勢制御の効きが変わります。'
  },
  capsule: {
    // Nose first the pod is a blunt cone (about 0.35 on its base circle). Base first it stays a bluff
    // face: the descent rides on the heat shield and the parachute.
    axialDrag: [0.28, 0.4],
    surfaceRound: true,
    name: 'コマンドポッド',
    code: 'CP-1',
    cat: '指令',
    mass: 620,
    size: [1.25, 1.3, 1.25],
    // The pressure hull's own volume (a 1.25 m to 0.6 m frustum): with a heat shield and a parachute the
    // pod floats about a third out of the water after a splashdown.
    volume: 0.9,
    control: true,
    commandFrame: 'axial',
    reactionTorque: 7000,
    battery: 1000,
    desc: '耐熱外殻と姿勢制御を備える有人カプセル。'
  },
  // Lane E: two more pods of the same size, joints, mass and equipment as `capsule`; only their build differs.
  capsuleEarly: {
    // Nose first the pod is a blunt cone (about 0.35 on its base circle). Base first it stays a bluff
    // face: the descent rides on the heat shield and the parachute.
    axialDrag: [0.28, 0.4],
    surfaceRound: true,
    name: '弾道カプセル',
    code: 'EB-1',
    cat: '指令',
    mass: 620,
    size: [1.25, 1.3, 1.25],
    // The pressure hull's own volume (a 1.25 m to 0.6 m frustum): with a heat shield and a parachute the
    // pod floats about a third out of the water after a splashdown.
    volume: 0.9,
    control: true,
    commandFrame: 'axial',
    reactionTorque: 7000,
    battery: 1000,
    desc: '波板の外殻と細い首をもつ、初期の有人カプセル。大きさ・つなぎ口・装備はコマンドポッドと同じ。'
  },
  capsuleWide: {
    // Nose first the pod is a blunt cone (about 0.35 on its base circle). Base first it stays a bluff
    // face: the descent rides on the heat shield and the parachute.
    axialDrag: [0.28, 0.4],
    surfaceRound: true,
    name: '広窓カプセル',
    code: 'EW-1',
    cat: '指令',
    mass: 620,
    size: [1.25, 1.3, 1.25],
    // The pressure hull's own volume (a 1.25 m to 0.6 m frustum): with a heat shield and a parachute the
    // pod floats about a third out of the water after a splashdown.
    volume: 0.9,
    control: true,
    commandFrame: 'axial',
    reactionTorque: 7000,
    battery: 1000,
    desc: '立った壁と丸い肩、大きな窓の新しい有人カプセル。大きさ・つなぎ口・装備はコマンドポッドと同じ。'
  },
  capsuleNose: {
    // Goes on the pod's docking ring and rounds its cone off; the escape tower stands on its flat top.
    stackDiameters: [0.4, 0.625],
    axialDrag: [0.12, 0.4],
    surfaceRound: true,
    name: 'カプセル先端カバー',
    code: 'CN-62.5',
    cat: '装備',
    mass: 85,
    size: [0.625, 0.4, 0.625],
    parachute: 154,
    maxTemperature: 500,
    desc: 'コマンドポッドの先端に載せる滑らかなカバー。中に回収パラシュート。上に緊急脱出塔を立てられます。'
  },
  capsuleRing: {
    // Its wall rises round the dish of the 1.25 m shield, which rests 83 mm below the lip.
    surfaceMount: [0, -0.15, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    attachmentNodes: [
      [0, 0.067, 0, 0, 1, 0],
      [0, -0.15, 0, 0, -1, 0]
    ],
    stackDiameters: [1.25, 1.25],
    shroudSupport: true,
    // How far the shield stands inside the lip, beyond the usual seat.
    surfaceEmbed: 0.06,
    name: 'カプセル分離リング',
    code: 'CR-125',
    cat: '構造',
    mass: 45,
    size: [1.25, 0.3, 1.25],
    decoupler: true,
    desc: '直径1.25 mの熱シールドを縁で包む分離リング。すき間なくつながり、ステージで切り離します。'
  },
  escapeTower: {
    // A solid motor that pulls: it leaves upwards and a little aside, so that the rocket does not catch it up.
    stackDiameters: [null, 0.4],
    axialDrag: [0.12, 0.4],
    name: '緊急脱出塔',
    code: 'ET-3',
    cat: '推進',
    mass: 85,
    fuel: 14,
    solidMotor: true,
    thrust: 14000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 230,
    ispSeaLevel: 215,
    decoupler: true,
    separation: {direction: [0.6, 0.8, 0], spin: [0, 0, -0.1]},
    size: [0.48, 3, 0.48],
    cantedNozzles: [
      [0.192, -0.405, 0, 0.0565, 0.5585],
      [0, -0.405, 0.192, 0.0565, 0.5585],
      [-0.192, -0.405, 0, 0.0565, 0.5585],
      [0, -0.405, -0.192, 0.0565, 0.5585]
    ],
    desc: 'カプセルの先端に立てる脱出塔。ステージで切り離すと同時に固体モーターが点火し、飛び去ります。空気の濃い高度を抜けたら投棄。'
  },
  probe: {
    surfaceRound: true,
    name: '探査コア',
    code: 'OC-4',
    cat: '指令',
    mass: 90,
    size: [1.25, 0.4, 1.25],
    control: true,
    commandFrame: 'legacy-auto',
    surfaceObservation: true,
    reactionTorque: 1200,
    battery: 200,
    desc: '小型無人機のための軽量制御ユニット。'
  },
  // Reaction wheels of their own (lane D). What a kilogram gives: the capsule turns with 7 kN·m, and of its 620 kg wheels can
  // hardly be more than a sixth, 15 kg for each kN·m; the probe core gives 1.2 out of 90 kg with all its electronics. A wheel
  // that is swung on a gimbal, the strongest there is, gives its spin times the rate of the swing: those of the ISS, 4.76
  // kN·m·s in 272 kg, would give 4.8 kN·m at one radian a second, 57 kg for each. So these are as light as the capsule has
  // them and four times lighter than any that flies; the small one carries more casing for its size.
  reactionWheelSmall: {
    stackDiameters: [0.625, 0.625],
    name: 'リアクションホイール 0.625 m',
    code: 'MW-2',
    cat: '推進',
    mass: 40,
    size: [0.625, 0.2, 0.625],
    reactionTorque: 2000,
    desc: '直径0.625 m。電気で回り、機体の向きを変えて保つ。力 2 kN·m。小さな探査機や着陸船に。どこに付けても効き目は同じ。'
  },
  reactionWheel: {
    stackDiameters: [1.25, 1.25],
    name: 'リアクションホイール 1.25 m',
    code: 'MW-8',
    cat: '推進',
    mass: 120,
    size: [1.25, 0.3, 1.25],
    reactionTorque: 8000,
    desc: '直径1.25 m。電気で回り、機体の向きを変えて保つ。力 8 kN·m（コマンドポッドは 7）。どこに付けても効き目は同じ。'
  },
  reactionWheelLarge: {
    stackDiameters: [2.5, 2.5],
    name: 'リアクションホイール 2.5 m',
    code: 'MW-30',
    cat: '推進',
    mass: 400,
    size: [2.5, 0.5, 2.5],
    reactionTorque: 30000,
    desc: '直径2.5 m。電気で回り、機体の向きを変えて保つ。力 30 kN·m。重い宇宙船に。全力では毎秒30 ECを使う。どこに付けても効き目は同じ。'
  },
  probeDeep: {
    // A ball between two short collars, after the landers that stood on Venus: a titanium shell, a hand's breadth of
    // insulation, and 6 kg of a salt that melts at 303 K beside the equipment. Heavy for its size.
    surfaceRound: true,
    stackDiameters: [0.8, 0.8],
    axialDrag: [0.3, 0.3],
    name: '耐圧探査機',
    code: 'DV-1',
    cat: '指令',
    mass: 340,
    size: [1, 1.1, 1],
    noseRadius: 0.5,
    maxTemperature: 1000,
    control: true,
    commandFrame: 'axial',
    surfaceObservation: true,
    reactionTorque: 500,
    battery: 400,
    vault: {conductance: 25, capacity: 40000, melts: 303, store: 1.8e6, load: 40},
    desc: '厚い殻と断熱材の中に機器を入れた、重い無人探査機。まわりが熱くても、中の蓄冷材がとけきるまで機器を冷やす。オボロの地上で40分ほど動く。降りるにはパラシュートが要る。'
  },
  cockpit: {
    // A faired fuselage nose with its canopy. Subsonic, a nose blended into its fuselage has almost
    // no pressure drag (Hoerner ch. 3: about 0.01–0.02 on the frontal area for ogive or elliptic
    // noses); its skin friction and the fuselage's form factor already carry the rest, so 0.02 on
    // the circle. Its wave drag still follows the blunt canopy shape: the transonic rise keeps the
    // basis of a 0.08 face (0.16 at Mach 1.1).
    axialDrag: [0.02, 0.4],
    axialWaveDrag: [0.08, 0.4],
    surfaceRound: true,
    name: 'コックピット',
    code: 'FC-2',
    cat: '指令',
    mass: 510,
    size: [1.25, 2, 1.25],
    control: true,
    commandFrame: 'forward',
    battery: 500,
    desc: '航空機・ローバー向けの広視界キャノピー。'
  },
  lightCabin: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, then the light family's own: the wing roots on the roof shoulders, the nose gear
    // under the front and the main gear under the rear seats, where the replica puts them. The wing root
    // sits 0.85 m behind the cabin's front face, so that the loaded replica's centre of mass falls ahead of
    // its neutral point (about 11 % of the chord with no load); the main gear behind it keeps the tip-back
    // angle near 16° at the most aft centre of mass.
    attachmentNodes: [
      [0, 1.2, 0, 0, 1, 0],
      [0, -1.2, 0, 0, -1, 0],
      [0.625, 0, 0, 1, 0, 0],
      [-0.625, 0, 0, -1, 0, 0],
      [0, 0, 0.625, 0, 0, 1],
      [0, 0, -0.625, 0, 0, -1],
      [-0.575, -0.45, 0.63, -1, 0, 0],
      [0.575, -0.45, 0.63, 1, 0, 0],
      [0, 1.15, -0.85, 0, 0, -1],
      [-0.9, -0.8, -0.85, 0, 0, -1],
      [0.9, -0.8, -0.85, 0, 0, -1]
    ],
    surfaceRound: true,
    name: '軽飛行機キャビン',
    code: 'FC-2.4',
    cat: '指令',
    mass: 280,
    size: [1.25, 2.4, 1.25],
    control: true,
    commandFrame: 'forward',
    battery: 100,
    desc: '高翼機のキャビン。屋根の肩に主翼を載せます。'
  },
  cockpitFighter: {
    surfaceRound: true,
    // As cockpit: little subsonic pressure drag, the wave drag of a 0.08 face.
    axialDrag: [0.02, 0.4],
    axialWaveDrag: [0.08, 0.4],
    name: '戦闘機コックピット',
    code: 'FC-3.3',
    cat: '指令',
    mass: 520,
    size: [1.25, 3.3, 1.25],
    // (Lane B: the canopy stands 8 cm out of the box; contact and drag know nothing of it.)
    drawn: {size: [1.25, 3.3, 1.33], center: [0, 0, 0.04]},
    desc: '水滴型キャノピーの単座コックピット。',
    control: true,
    commandFrame: 'forward',
    battery: 300
  },
  tank: {
    stackDiameters: [1.25, 1.25],
    shroudSupport: true,
    name: '中型タンク',
    code: 'FT-1800',
    cat: '燃料',
    mass: 150,
    fuel: 1800,
    size: [1.25, 2, 1.25],
    desc: '直径1.25 m・推進剤1800 kg。同じ燃料系統へ推進剤を供給。分離リングは燃料通過を入にすると越えます。'
  },
  engine: {
    stackDiameters: [1.25, null],
    name: '液体燃料エンジン',
    code: 'RE-45',
    cat: '推進',
    mass: 270,
    thrust: 45000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 300,
    size: [1.25, 1.2, 1.25],
    gimbal: 6,
    gimbalPivot: [0, 0.16, 0],
    desc: '45 kN・最大6度のジンバル。ノズルを傾けて推力方向を制御。'
  },
  jet: {
    // An open intake swallows the air a blunt face would stop. At its design mass flow a subsonic
    // pitot intake spills little: the cowl lip's pressure drag is about 0.02 on its frontal circle,
    // the nacelle's skin friction counted apart. Transonic and supersonic it meets the cowl's wave
    // drag and spillage ahead of the normal shock: the rise keeps the basis of a 0.05 face.
    axialDrag: [0.02, 0.4],
    axialWaveDrag: [0.05, 0.4],
    // Measured on the model (nozzle lip to intake lip).
    skinProfile: [
      [-0.6, 0.36],
      [-0.45, 0.45],
      [0.15, 0.615],
      [0.6, 0.625]
    ],
    stackDiameters: [1.25, null],
    name: 'ターボジェット',
    code: 'TJ-18',
    cat: '推進',
    mass: 230,
    thrust: 18000,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 1800,
    size: [1.25, 1.2, 1.25],
    desc: '大気中専用。高度とともに推力が低下する。'
  },
  jetAfterburner: {
    // As jet: a 0.02 subsonic cowl, the wave drag of a 0.05 face.
    axialDrag: [0.02, 0.4],
    axialWaveDrag: [0.05, 0.4],
    stackDiameters: [1.25, null],
    name: 'アフターバーナー付きターボジェット',
    code: 'TJ-79',
    cat: '推進',
    // An F404 in the same envelope: about 2.9 m³ here against its 2.5 m³ (0.89 m by 4.0 m), 79 kN with
    // reheat for 1036 kg. At 55 kN for 700 kg this part gave 45 kN per m² of face, under even the dry
    // thrust of real turbojets of its diameter (J79: 53 kN dry, 80 wet on 0.79 m²; F100: 106-129 kN wet on 1.1 m²).
    mass: 1000,
    size: [1.25, 2.4, 1.25],
    desc: '再燃焼器付き。79 kN。大気中専用で燃費は悪い。',
    thrust: 79000,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 1200,
    // Ram rise of an afterburning turbojet at a fixed air density (J79/F404 class): about flat through
    // the subsonic range, 1.3 by Mach 1.2 and 1.45 by Mach 1.5, levelling off near Mach 2 and falling
    // past it as the intake and the turbine temperature limit the engine.
    thrustMachCurve: [
      [0, 1],
      [0.6, 1.02],
      [0.9, 1.12],
      [1.2, 1.3],
      [1.5, 1.45],
      [2, 1.5],
      [2.5, 1.3],
      [3, 0.9]
    ]
  },
  airscrewSmall: {
    stackDiameters: [null, 1.25],
    screwBlades: 'Heatshield & rubber',
    screwPivot: [0, 0, 0],
    // On-screen spin only: a plausible airscrew tip speed (the water screws use 12 m/s).
    screwTipSpeed: 180,
    name: 'プロペラエンジン 4.5 kN',
    code: 'AP-4.5',
    cat: '推進',
    mass: 120,
    thrust: 4500,
    // A fixed-pitch propeller: half the static thrust is left at 60 m/s.
    thrustLapseSpeed: 60,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 9000,
    // On a wing: the saddle under the nacelle (-Z), thrust (+Y) along the chord.
    surfaceMount: [0, 0, -0.625, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.2,
    size: [2, 1.4, 1.25],
    // The air passes through the rotor disc: the body is the cowl, a faired nose with cooling flow
    // (about 0.15 on its base circle).
    dragBox: {size: [1.25, 1.4, 1.25]},
    axialDrag: [0.12, 0.4],
    desc: '2枚羽根の空気プロペラ。静止推力4.5 kN。速度が上がると推力が下がります。'
  },
  airscrewPod: {
    // The same engine as airscrewSmall in a closed nacelle for a wing: hung by its upper aft part, the
    // thrust line just below the chord plane.
    screwBlades: 'Heatshield & rubber',
    screwPivot: [0, 0, 0],
    // On-screen spin only: a plausible airscrew tip speed (the water screws use 12 m/s).
    screwTipSpeed: 180,
    name: 'プロペラエンジンポッド 4.5 kN',
    code: 'AN-4.5',
    cat: '推進',
    mass: 120,
    thrust: 4500,
    thrustLapseSpeed: 60,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 9000,
    surfaceMount: [0, -0.3, 0.35, 0, 0, 1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.3,
    size: [2, 2.2, 0.7],
    // As airscrewSmall: the body is the nacelle, not the rotor disc.
    dragBox: {size: [0.7, 2.2, 0.7]},
    axialDrag: [0.12, 0.4],
    desc: '主翼に吊るす閉じたナセル。性能はプロペラエンジン 4.5 kNと同じ。'
  },
  airscrewLarge: {
    stackDiameters: [null, 3.75],
    screwBlades: 'Heatshield & rubber',
    screwPivot: [0, 0, 0],
    // On-screen spin only: a plausible airscrew tip speed (the water screws use 12 m/s).
    screwTipSpeed: 180,
    name: 'プロペラエンジン 60 kN',
    code: 'AP-60',
    cat: '推進',
    mass: 900,
    thrust: 60000,
    thrustLapseSpeed: 120,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 9000,
    surfaceMount: [0, 0, -1.875, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.6,
    size: [6, 4.2, 3.75],
    dragBox: {size: [3.75, 4.2, 3.75]},
    axialDrag: [0.12, 0.4],
    desc: '大型の空気プロペラ。静止推力60 kN。速度が上がると推力が下がります。'
  },
  // Driven by electricity (electric-motor.ts). 85 kW, as much as a light aircraft's piston engine; motor and
  // electronics 35 kg, hub and blades 30 or 75 kg.
  airscrewElectric: {
    stackDiameters: [null, 0.625],
    screwBlades: 'carbon',
    screwPivot: [0, 0, 0],
    screwTipSpeed: 200,
    name: '電動プロペラ 2 m',
    code: 'EP-2',
    cat: '推進',
    mass: 65,
    motor: 100,
    disc: 2,
    thrust: 3015,
    thrustMedium: 'air',
    oxidizerSource: 'none',
    surfaceMount: [0, 0, -0.3125, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.1,
    size: [2, 0.8, 2],
    dragBox: {size: [0.625, 0.8, 0.625]},
    axialDrag: [0.12, 0.4],
    desc: '電気で回るプロペラ。燃料も酸素もいらないので、空気さえあれば他の星でも飛べる。静止推力3.0 kN・最大100 EC/s。'
  },
  airscrewElectricLarge: {
    stackDiameters: [null, 0.625],
    screwBlades: 'carbon',
    screwPivot: [0, 0, 0],
    screwTipSpeed: 170,
    name: '電動プロペラ 4 m',
    code: 'EP-4',
    cat: '推進',
    mass: 110,
    motor: 100,
    disc: 4,
    thrust: 4785,
    thrustMedium: 'air',
    oxidizerSource: 'none',
    surfaceMount: [0, 0, -0.3125, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.1,
    size: [4, 0.8, 4],
    dragBox: {size: [0.625, 0.8, 0.625]},
    axialDrag: [0.12, 0.4],
    desc: '大きな羽根がゆっくり回る電動プロペラ。同じ電気でも、おそいほどよく引く。アズキのうすい空気向け。静止推力4.8 kN・最大100 EC/s。羽根の先が地面に当たらない高さに。'
  },
  srbSmall: {
    stackDiameters: [0.625, null],
    name: '固体ロケットブースター 0.625 m',
    code: 'SR-75',
    cat: '推進',
    mass: 140,
    fuel: 1000,
    solidMotor: true,
    thrust: 75000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 250,
    ispSeaLevel: 220,
    size: [0.625, 3, 0.625],
    desc: '直径0.625 mの固体モーター。真空推力75 kN。点火後は止められません。'
  },
  srbMedium: {
    stackDiameters: [1.25, null],
    name: '固体ロケットブースター 1.25 m',
    code: 'SR-450',
    cat: '推進',
    mass: 1100,
    fuel: 8000,
    solidMotor: true,
    thrust: 450000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 250,
    ispSeaLevel: 220,
    size: [1.25, 6, 1.25],
    desc: '直径1.25 mの固体モーター。真空推力450 kN。点火後は止められません。'
  },
  srbLarge: {
    stackDiameters: [2.5, null],
    name: '固体ロケットブースター 2.5 m',
    code: 'SR-3000',
    cat: '推進',
    mass: 9000,
    fuel: 64000,
    solidMotor: true,
    thrust: 3000000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 250,
    ispSeaLevel: 220,
    // Only the large booster steers, as large real ones do (about 6 to 8 degrees); its nozzle turns
    // about the throat. The smaller motors are fixed.
    gimbal: 6,
    gimbalPivot: [0, -4.2, 0],
    size: [2.5, 12, 2.5],
    desc: '直径2.5 mの固体モーター。真空推力3000 kN。点火後は止められません。'
  },
  intake: {
    name: 'エアインテーク',
    code: 'IN-1',
    cat: '空力',
    mass: 60,
    // Side or belly scoop: on its -Z face, the mouth (+Y) along the parent's axis.
    surfaceMount: [0, 0, -0.225, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.05,
    size: [0.8, 1.6, 0.45],
    desc: 'ショックコーン付きの吸気口。外観用で、機能はありません。'
  },
  propeller: {
    surfaceMount: [0, 0.25, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: 'スクリュー',
    code: 'MP-6',
    screwBlades: 'Thermal foil',
    screwPivot: [-0.02741155, 0, 0],
    cat: '船舶',
    mass: 60,
    thrust: 6000,
    thrustMedium: 'water',
    oxidizerSource: 'none',
    isp: 3000,
    size: [0.8, 0.5, 0.8],
    desc: '水中専用推進器。船・潜水艇の推進に。'
  },
  nose: {
    surfaceRound: true,
    streamlinedNose: true,
    name: 'ノーズコーン',
    code: 'NC-1',
    cat: '構造',
    mass: 65,
    size: [1.25, 1, 1.25],
    desc: '機首を覆う軽量の整流コーン。'
  },
  lightTail: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, then the tailplane roots and the fin root near the tail end.
    attachmentNodes: [
      [0, 2, 0, 0, 1, 0],
      [0, -2, 0, 0, -1, 0],
      [0.625, 0, 0, 1, 0, 0],
      [-0.625, 0, 0, -1, 0, 0],
      [0, 0, 0.625, 0, 0, 1],
      [0, 0, -0.625, 0, 0, -1],
      [-0.1, -1.4, 0.3, -1, 0, 0],
      [0.1, -1.4, 0.3, 1, 0, 0],
      [0, -1.3, 0.4, 0, 0, 1]
    ],
    surfaceRound: true,
    // It tapers aft (-Y): faired there, so no base drag behind it; +Y meets the cabin.
    axialDrag: [0.4, 0.15],
    name: '軽飛行機の後部胴体',
    code: 'LT-4',
    cat: '構造',
    mass: 80,
    size: [1.25, 4, 1.25],
    desc: '尾部へ絞る軽い後部胴体。前面（+Y）をキャビンへ。'
  },
  lightNose: {
    // PROPOSAL: light-aircraft family, real areal masses.
    stackDiameters: [1.25, null],
    name: '軽飛行機の防火壁',
    code: 'LN-0.4',
    cat: '構造',
    mass: 12,
    size: [1.25, 0.4, 1.25],
    desc: 'キャビン前面に付けるエンジン架。前面は直径1.25 mの接続面。'
  },
  fairingHalfSmall: {
    surfaceMount: [-0.46875, -1.5, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceCentred: true,
    mirrorRotation: [0, Math.PI, 0],
    // Jettisoned sideways, away from the split plane, tipping outward.
    separation: {direction: [1, 0, 0], spin: [0, 0, -0.15]},
    // One half; the split plane is the -X face and the stack axis runs down it.
    attachmentNodes: [[-0.46875, -1.5, 0, 0, -1, 0]],
    streamlinedNose: true,
    decoupler: true,
    name: 'フェアリング半殻 1.25 m',
    code: 'PF-1.25',
    cat: '構造',
    mass: 90,
    size: [0.9375, 3, 1.875],
    desc: '基部1.25 mのペイロードフェアリングの半分。左右対称に2枚付け、ステージで投棄。中身は遮蔽しません。'
  },
  fairingHalfMedium: {
    surfaceMount: [-0.9375, -3.0, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceCentred: true,
    mirrorRotation: [0, Math.PI, 0],
    // Jettisoned sideways, away from the split plane, tipping outward.
    separation: {direction: [1, 0, 0], spin: [0, 0, -0.15]},
    // One half; the split plane is the -X face and the stack axis runs down it.
    attachmentNodes: [[-0.9375, -3.0, 0, 0, -1, 0]],
    streamlinedNose: true,
    decoupler: true,
    name: 'フェアリング半殻 2.5 m',
    code: 'PF-2.5',
    cat: '構造',
    mass: 360,
    size: [1.875, 6, 3.75],
    desc: '基部2.5 mのペイロードフェアリングの半分。左右対称に2枚付け、ステージで投棄。中身は遮蔽しません。'
  },
  fairingHalfLarge: {
    surfaceMount: [-1.40625, -4.5, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceCentred: true,
    mirrorRotation: [0, Math.PI, 0],
    // Jettisoned sideways, away from the split plane, tipping outward.
    separation: {direction: [1, 0, 0], spin: [0, 0, -0.15]},
    // One half; the split plane is the -X face and the stack axis runs down it.
    attachmentNodes: [[-1.40625, -4.5, 0, 0, -1, 0]],
    streamlinedNose: true,
    decoupler: true,
    name: 'フェアリング半殻 3.75 m',
    code: 'PF-3.75',
    cat: '構造',
    mass: 810,
    size: [2.8125, 9, 5.625],
    desc: '基部3.75 mのペイロードフェアリングの半分。左右対称に2枚付け、ステージで投棄。中身は遮蔽しません。'
  },
  noseSmall: {
    streamlinedNose: true,
    name: 'ノーズコーン 0.625 m',
    code: 'NC-0.5',
    cat: '構造',
    mass: 16,
    size: [0.625, 0.5, 0.625],
    desc: '直径0.625 mの整流コーン。'
  },
  noseLarge: {
    // Measured on the model (base flange to tip).
    skinProfile: [
      [-1, 1.194],
      [-0.5, 1.093],
      [0, 0.87],
      [0.25, 0.689],
      [0.5, 0.477],
      [0.625, 0.36],
      [1, 0.02]
    ],
    streamlinedNose: true,
    name: 'ノーズコーン 2.5 m',
    code: 'NC-2',
    cat: '構造',
    mass: 260,
    size: [2.5, 2, 2.5],
    desc: '直径2.5 mの整流コーン。'
  },
  tailCone: {
    // Measured on the model (base flange to tip).
    skinProfile: [
      [-0.75, 0.62],
      [0.5, 0.174],
      [0.75, 0.08]
    ],
    streamlinedNose: true,
    name: 'テールコーン 1.25 m',
    code: 'TL-1.5',
    cat: '構造',
    mass: 90,
    size: [1.25, 1.5, 1.25],
    desc: '胴体後端を絞る長さ1.5 mの整流コーン。'
  },
  // Holds a booster off its core and against swaying, above and below the fitting that lets go: it stays on the booster.
  boosterBrace: {
    surfaceMount: [-0.145, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    mirrorRotation: [0, Math.PI, 0],
    name: 'ブースター振れ止め',
    code: 'BB-1',
    cat: '構造',
    mass: 14,
    size: [0.29, 0.426, 0.364],
    desc: '細い支柱を2組斜めに渡し、側面のブースターが振れるのを止める金具。側面分離装置の上と下に、ブースター側へ付けます。'
  },
  boom1: {
    name: '支柱 1 m',
    code: 'BM-1',
    cat: '構造',
    mass: 6,
    size: [0.12, 1, 0.12],
    desc: '細い管の支柱。両端で接続。'
  },
  boom2: {
    name: '支柱 2 m',
    code: 'BM-2',
    cat: '構造',
    mass: 11,
    size: [0.12, 2, 0.12],
    desc: '細い管の支柱。両端で接続。'
  },
  boom4: {
    name: '支柱 4 m',
    code: 'BM-4',
    cat: '構造',
    mass: 21,
    size: [0.12, 4, 0.12],
    desc: '細い管の支柱。両端で接続。'
  },
  girder: {
    stackRectangles: [
      [1, 1],
      [1, 1]
    ],
    name: '長尺ガーダー 4 m',
    code: 'TR-4',
    cat: '構造',
    mass: 230,
    size: [1, 4, 1],
    desc: '構造フレーム4区画ぶんの格子桁。'
  },
  deckPanel: {
    name: 'デッキパネル 2 m',
    code: 'DK-2',
    cat: '構造',
    mass: 60,
    size: [2, 0.1, 2],
    desc: '2 m角の補強板。床や側板に。'
  },
  decoupler: {
    surfaceMount: [0, -0.11, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    surfaceEmbed: 0.05,
    stackDiameters: [1.25, 1.25],
    shroudSupport: true,
    name: '分離リング 1.25 m',
    code: 'DC-125',
    cat: '構造',
    mass: 40,
    size: [1.25, 0.22, 1.25],
    decoupler: true,
    desc: 'ステージで、ここから先を切り離す。燃料通過は設定で切替。'
  },
  truss: {
    stackRectangles: [
      [1, 1],
      [1, 1]
    ],
    name: '構造フレーム',
    code: 'TR-1',
    cat: '構造',
    mass: 65,
    size: [1, 1, 1],
    desc: 'ローバーや宇宙機の骨組み。6方向に接続可能。'
  },
  pylonFaired: {
    // An airliner's engine pylon: a 4.8 m long, 0.5 m thick fairing with a rounded nose and a sharp tail,
    // 1.3 m deep between the wing and the nacelle, which lie against its broad faces (the nodes on its Z
    // axis). Its ends are faired, so it has no base drag. The boxy truss pylon (enginePylon) was bluff fore and
    // aft and cost 5 kN at cruise (Mach 0.78, 10.5 km), this one about 0.6 kN.
    attachmentNodes: [
      [0, 0, 0.65, 0, 0, 1],
      [0, 0, -0.65, 0, 0, -1]
    ],
    axialDrag: [0.08, 0.08],
    name: '流線形エンジンパイロン',
    code: 'PY-48',
    cat: '構造',
    mass: 300,
    size: [0.5, 4.8, 1.3],
    desc: '主翼の下にエンジンを吊る流線形の支柱。前後が整形され、抵抗が小さい。'
  },
  // Swept pylons carry the nacelle ahead of the wing: the foot stands over the fan cowl, the top runs back
  // under the wing. Nodes: the wing's at the middle of the upper edge, the nacelle's over its centre.
  pylonSwept: {
    attachmentNodes: [
      [0, -0.7, 0.45, 0, 0, 1],
      [0, 0.85, -0.45, 0, 0, -1]
    ],
    axialDrag: [0.06, 0.06],
    name: '後退エンジンパイロン',
    code: 'PY-42',
    cat: '構造',
    mass: 280,
    size: [0.5, 4.2, 0.9],
    desc: '直径2.5 mのターボファンを主翼の前方下に吊る、薄い後退支柱。'
  },
  pylonSweptSmall: {
    attachmentNodes: [
      [0, -0.525, 0.3375, 0, 0, 1],
      [0, 0.6375, -0.3375, 0, 0, -1]
    ],
    axialDrag: [0.06, 0.06],
    name: '小型後退エンジンパイロン',
    code: 'PY-31.5',
    cat: '構造',
    mass: 130,
    size: [0.375, 3.15, 0.675],
    desc: '直径1.875 mのターボファンを主翼の前方下に吊る、薄い後退支柱。'
  },
  wing: {
    surfaceLevel: 'horizontal',
    surfaceEmbed: 0.012,
    attachmentNodes: [
      [-1, 0, 0, -1, 0, 0],
      [1, 0, 0, 1, 0, 0]
    ],
    surfaceMount: [-1, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: '主翼・固定翼',
    code: 'SW-2',
    cat: '空力',
    mass: 55,
    size: [2, 1.6, 0.12],
    wing: 2.1,
    ac: [-0.2, 0.13, 0],
    massCenter: [-0.2, -0.2, 0],
    chord: 1.1,
    desc: '対気速度と迎角に応じて揚力が発生する固定翼。'
  },
  wingStraight: {
    surfaceLevel: 'horizontal',
    attachmentNodes: [
      [-1.5, 0, 0, -1, 0, 0],
      [1.5, 0, 0, 1, 0, 0]
    ],
    surfaceEmbed: 0.012,
    surfaceMount: [-1.5, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: '直線翼 3 m',
    code: 'SW-3',
    cat: '空力',
    mass: 94,
    size: [3, 1.2, 0.16],
    wing: 3.6,
    ac: [0, 0.3, 0],
    massCenter: [0, 0, 0],
    chord: 1.2,
    desc: '翼弦一定の軽飛行機用主翼。後縁は直線で動翼を取り付けやすい。'
  },
  lightWing: {
    // PROPOSAL: light-aircraft family, real areal masses.
    surfaceLevel: 'horizontal',
    attachmentNodes: [
      [-2.75, 0, 0, -1, 0, 0],
      [2.75, 0, 0, 1, 0, 0],
      // The aileron hinge on the outboard trailing edge.
      [1.575, -0.75, 0, 0, -1, 0]
    ],
    surfaceEmbed: 0.012,
    surfaceMount: [-2.75, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: '軽飛行機の主翼 5.5 m',
    code: 'SW-5.5',
    cat: '空力',
    mass: 80,
    size: [5.5, 1.5, 0.2],
    wing: 8.25,
    ac: [0, 0.375, 0],
    massCenter: [0, 0, 0],
    chord: 1.5,
    fuel: 60,
    desc: '軽飛行機用の矩形翼。片側8.25 m²。燃料60 kgを内蔵。'
  },
  wingMid: {
    surfaceLevel: 'horizontal',
    attachmentNodes: [
      [-1.75, 0, 0, -1, 0, 0],
      [1.75, 0, 0, 1, 0, 0]
    ],
    surfaceEmbed: 0.012,
    surfaceMount: [-1.75, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: '中型主翼 3.5 m',
    code: 'SW-3.5',
    cat: '空力',
    mass: 164,
    size: [3.5, 2.4, 0.2],
    wing: 6.3,
    ac: [-0.19, 0.2, 0],
    massCenter: [-0.19, -0.27, 0],
    chord: 1.8,
    desc: '前縁に後退角のある中型の主翼。後縁は直線。'
  },
  wingDelta: {
    surfaceLevel: 'horizontal',
    attachmentNodes: [
      [-1.25, 0, 0, -1, 0, 0],
      [1.25, 0, 0, 1, 0, 0]
    ],
    surfaceEmbed: 0.012,
    surfaceMount: [-1.25, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: 'デルタ翼 2.5 m',
    code: 'SW-2.5',
    cat: '空力',
    mass: 143,
    size: [2.5, 4, 0.2],
    wing: 5.5,
    ac: [-0.34, 0.02, 0],
    massCenter: [-0.34, -0.66, 0],
    chord: 2.2,
    desc: '翼根の長い三角翼。直線の後縁にエレボンを取り付けます。'
  },
  fin: {
    surfaceLevel: 'horizontal',
    surfaceEmbed: 0.012,
    attachmentNodes: [
      [-1, 0, 0, -1, 0, 0],
      [1, 0, 0, 1, 0, 0]
    ],
    surfaceMount: [-1, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    placementNode: 0,
    mirrorRotation: [0, Math.PI, 0],
    name: '可動ロケットフィン',
    code: 'RF-2',
    cat: '空力',
    mass: 55,
    size: [2, 1.6, 0.12],
    model: 'fin',
    wing: 2.1,
    ac: [-0.2, 0.13, 0],
    massCenter: [-0.2, -0.2, 0],
    chord: 1.1,
    controlAxis: 'auto',
    maxDeflection: 18,
    hingePivot: [-1, 0.13, 0],
    desc: '全遊動フィン。配置に合わせてピッチ・ヨー・ロールへ混合。気流が必要。'
  },
  stabilizer: {
    surfaceLevel: 'horizontal',
    surfaceMount: [-0.9, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.01,
    mirrorRotation: [0, Math.PI, 0],
    name: '水平・垂直安定板',
    code: 'ST-1.8',
    cat: '空力',
    mass: 25,
    size: [1.8, 0.65, 0.09],
    wing: 1.05,
    chord: 0.65,
    ac: [0, 0.16, 0],
    desc: '固定安定板。回転させて垂直尾翼にも使えます。'
  },
  stabilizerThin: {
    // The stabilizer's planform with a 5 % section (0.0325 m on its 0.65 m chord), as fighters' tails are:
    // the 12 % stabilizer's wave drag (16/3 (t/c)² / sqrt(M² - 1)) is about six times this one's.
    surfaceLevel: 'horizontal',
    surfaceMount: [-0.9, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.01,
    mirrorRotation: [0, Math.PI, 0],
    name: '薄翼安定板',
    code: 'TP-1.8',
    cat: '空力',
    mass: 25,
    size: [1.8, 0.65, 0.0325],
    wing: 1.05,
    chord: 0.65,
    ac: [0, 0.16, 0],
    desc: '翼厚5 %の薄い固定安定板。音速付近と超音速で抵抗が小さい。回転させて垂直尾翼にも使えます。'
  },
  lightTailplane: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, declared so the root (node 3) places it as surface mounting does.
    attachmentNodes: [
      [0, 0.35, 0, 0, 1, 0],
      [0, -0.35, 0, 0, -1, 0],
      [0.8, 0, 0, 1, 0, 0],
      [-0.8, 0, 0, -1, 0, 0],
      [0, 0, 0.045, 0, 0, 1],
      [0, 0, -0.045, 0, 0, -1]
    ],
    placementNode: 3,
    surfaceLevel: 'horizontal',
    surfaceMount: [-0.8, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.01,
    mirrorRotation: [0, Math.PI, 0],
    name: '軽飛行機の水平尾翼 1.6 m',
    code: 'ST-1.6',
    cat: '空力',
    mass: 9,
    size: [1.6, 0.7, 0.09],
    // Measured on the tapered model: planform area, mean aerodynamic chord and its quarter chord.
    wing: 1.06,
    chord: 0.67,
    ac: [-0.039, 0.158, 0],
    desc: '軽飛行機用の軽い安定板。'
  },
  lightFin: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, then the rudder hinge on the trailing edge.
    attachmentNodes: [
      [0, 0.45, 0, 0, 1, 0],
      [0, -0.45, 0, 0, -1, 0],
      [0.75, 0, 0, 1, 0, 0],
      [-0.75, 0, 0, -1, 0, 0],
      [0, 0, 0.045, 0, 0, 1],
      [0, 0, -0.045, 0, 0, -1],
      [0.05, -0.45, 0, 0, -1, 0]
    ],
    placementNode: 3,
    surfaceLevel: 'horizontal',
    surfaceMount: [-0.75, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.01,
    mirrorRotation: [0, Math.PI, 0],
    name: '軽飛行機の垂直尾翼 1.5 m',
    code: 'ST-1.5',
    cat: '空力',
    mass: 9,
    size: [1.5, 0.9, 0.09],
    // Measured on the swept model: planform area, mean aerodynamic chord and its quarter chord.
    wing: 0.85,
    chord: 0.59,
    ac: [-0.085, -0.006, 0],
    desc: '軽飛行機用の軽い垂直安定板。'
  },
  flap: {
    bodyMount: [-0.9, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.2, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: 'フラップ',
    code: 'FP-1.8',
    cat: '空力',
    mass: 12,
    size: [1.8, 0.4, 0.08],
    wing: 0.72,
    chord: 0.4,
    ac: [0, 0.1, 0],
    model: 'elevator',
    flapAngles: [5, 10, 15],
    desc: '主翼後縁に取り付ける高揚力装置。Fで段階的に展開。'
  },
  elevator: {
    bodyMount: [-0.9, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.2, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: 'エレベーター',
    code: 'EL-1.8',
    cat: '空力',
    mass: 12,
    size: [1.8, 0.4, 0.08],
    wing: 0.72,
    chord: 0.4,
    ac: [0, 0.1, 0],
    controlAxis: 'pitch',
    maxDeflection: 25,
    desc: '水平尾翼の昇降舵。空気速度と重心からの腕で効きが変化。'
  },
  lightElevator: {
    // PROPOSAL: light-aircraft family, real areal masses.
    bodyMount: [-0.8, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.2, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: '軽飛行機のエレベーター 1.6 m',
    code: 'EL-1.6',
    cat: '空力',
    mass: 5,
    size: [1.6, 0.4, 0.07],
    wing: 0.64,
    chord: 0.4,
    ac: [0, 0.1, 0],
    controlAxis: 'pitch',
    maxDeflection: 25,
    desc: '軽飛行機用の軽い昇降舵。'
  },
  aileron: {
    bodyMount: [-0.7, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.15, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: 'エルロン',
    code: 'AL-1.4',
    cat: '空力',
    mass: 10,
    size: [1.4, 0.3, 0.07],
    wing: 0.42,
    chord: 0.3,
    ac: [0, 0.075, 0],
    controlAxis: 'roll',
    maxDeflection: 22,
    desc: '主翼後縁の独立した補助翼。左右の揚力差でロール。'
  },
  rudder: {
    bodyMount: [-0.4, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.2, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: 'ラダー',
    code: 'RD-0.8',
    cat: '空力',
    mass: 10,
    size: [0.8, 0.4, 0.07],
    wing: 0.32,
    chord: 0.4,
    ac: [0, 0.1, 0],
    controlAxis: 'yaw',
    maxDeflection: 28,
    desc: '垂直尾翼の方向舵。横方向の空気力でヨーを制御。'
  },
  lightRudder: {
    // PROPOSAL: light-aircraft family, real areal masses.
    bodyMount: [-0.7, 0, 0, -1, 0, 0],
    surfaceLevel: 'horizontal',
    surfaceMount: [0, 0.225, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    mirrorRotation: [0, Math.PI, 0],
    name: '軽飛行機のラダー 1.4 m',
    code: 'RD-1.4',
    cat: '空力',
    mass: 5,
    size: [1.4, 0.45, 0.07],
    wing: 0.63,
    chord: 0.45,
    ac: [0, 0.1125, 0],
    controlAxis: 'yaw',
    maxDeflection: 28,
    desc: '軽飛行機用の軽い方向舵。'
  },
  nosegear: {
    surfaceUpright: true,
    surfaceMount: [0, 0.35, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '操向前脚',
    code: 'NG-0.7',
    cat: '走行',
    mass: 35,
    size: [0.34, 0.7, 0.7],
    wheel: true,
    suspensionTravel: 0.18,
    retractable: true,
    steer: 0.4,
    model: 'wheel',
    desc: '前輪1輪の操向脚。地上のA/D入力で操向。飛行中は格納可能。'
  },
  lightNosegear: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, declared so the strut top (node 0) stands the wheel upright on any parent.
    attachmentNodes: [
      [0, 0.225, 0, 0, 1, 0],
      [0, -0.225, 0, 0, -1, 0],
      [0.1093, 0, 0, 1, 0, 0],
      [-0.1093, 0, 0, -1, 0, 0],
      [0, 0, 0.225, 0, 0, 1],
      [0, 0, -0.225, 0, 0, -1]
    ],
    placementNode: 0,
    surfaceUpright: true,
    surfaceMount: [0, 0.225, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '軽飛行機の前脚',
    code: 'NG-0.45',
    cat: '走行',
    mass: 10,
    size: [0.2186, 0.45, 0.45],
    wheel: true,
    suspensionTravel: 0.12,
    steer: 0.4,
    unbraked: true,
    model: 'lightWheel',
    desc: '直径45 cmの固定式操向前脚。'
  },
  maingear: {
    surfaceUpright: true,
    surfaceMount: [0, 0.35, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '主脚',
    code: 'MG-0.7',
    cat: '走行',
    mass: 45,
    size: [0.34, 0.7, 0.7],
    wheel: true,
    suspensionTravel: 0.18,
    retractable: true,
    model: 'wheel',
    desc: '航空機の自由転動する主脚。ブレーキ付き。飛行中は格納可能。'
  },
  lightMaingear: {
    // PROPOSAL: light-aircraft family, real areal masses.
    // The six face nodes, declared so the strut top (node 0) stands the wheel upright on any parent.
    attachmentNodes: [
      [0, 0.225, 0, 0, 1, 0],
      [0, -0.225, 0, 0, -1, 0],
      [0.1093, 0, 0, 1, 0, 0],
      [-0.1093, 0, 0, -1, 0, 0],
      [0, 0, 0.225, 0, 0, 1],
      [0, 0, -0.225, 0, 0, -1]
    ],
    placementNode: 0,
    surfaceUpright: true,
    surfaceMount: [0, 0.225, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '軽飛行機の主脚',
    code: 'MG-0.45',
    cat: '走行',
    mass: 12,
    size: [0.2186, 0.45, 0.45],
    wheel: true,
    suspensionTravel: 0.12,
    model: 'lightWheel',
    desc: '直径45 cmの固定式主脚。'
  },
  wheel: {
    surfaceUpright: true,
    surfaceMount: [-0.17, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    name: '駆動輪',
    code: 'RW-0.7',
    cat: '走行',
    mass: 45,
    size: [0.34, 0.7, 0.7],
    wheel: true,
    suspensionTravel: 0.18,
    poweredWheel: true,
    steer: 0.4,
    desc: '接地中に駆動・ブレーキ・操舵できるサスペンション輪。'
  },
  roverWheel: {
    surfaceUpright: true,
    surfaceMount: [-0.62, 0.56, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    arm: {out: 0.62, up: 0.56},
    name: '探査車の車輪',
    code: 'RW-0.75',
    cat: '走行',
    mass: 38,
    size: [0.42, 0.75, 0.75],
    wheel: true,
    suspensionTravel: 0.22,
    poweredWheel: true,
    steer: 0.6,
    desc: '直径75 cmの金属製の車輪。操舵と駆動のモーター、緩衝器付きの腕ごと車体の側面に付ける。'
  },
  gearNoseLight: {
    surfaceUpright: true,
    surfaceMount: [0, 0.8, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '軽ジェット前脚',
    code: 'NL-0.45',
    cat: '走行',
    mass: 28,
    size: [0.16, 0.45, 0.45],
    wheel: true,
    leg: {reach: 0.8, pivot: 0.94, fold: 'forward'},
    suspensionTravel: 0.25,
    retractable: true,
    steer: 0.6,
    desc: '直径45 cmの操向前脚。前方へ折り畳んで扉を閉じる。小型ジェット用。'
  },
  gearMainLight: {
    surfaceUpright: true,
    surfaceMount: [0, 0.75, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '軽ジェット主脚',
    code: 'ML-0.62',
    cat: '走行',
    mass: 42,
    size: [0.19, 0.55, 0.55],
    wheel: true,
    leg: {reach: 0.75, pivot: 0.91, fold: 'forward', tyre: 0.31},
    suspensionTravel: 0.25,
    retractable: true,
    desc: '直径62 cmのブレーキ付き主脚。胴体下面へ前方に折り畳む。小型ジェット用。'
  },
  gearNoseTwin: {
    surfaceUpright: true,
    surfaceMount: [0, 1.3, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '双輪前脚',
    code: 'NL-0.7',
    cat: '走行',
    mass: 150,
    size: [0.67, 0.7, 0.7],
    wheel: true,
    leg: {reach: 1.3, pivot: 1.52, fold: 'forward'},
    suspensionTravel: 0.36,
    retractable: true,
    steer: 0.9,
    desc: '直径70 cmの双輪操向前脚。長さ1.3 m。中型機用。'
  },
  gearMainTwin: {
    surfaceUpright: true,
    surfaceMount: [0, 1.3, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '双輪主脚（翼用）',
    code: 'ML-0.8',
    cat: '走行',
    mass: 260,
    size: [0.69, 0.7, 0.7],
    wheel: true,
    leg: {reach: 1.3, pivot: 1.5, fold: 'inward', tyre: 0.4},
    suspensionTravel: 0.36,
    retractable: true,
    desc: '直径80 cmの双輪主脚。翼の下に付け、胴体側へ折り畳む。中心線から1.95 m以上離して。中型機用。'
  },
  gearMainTwinBody: {
    surfaceUpright: true,
    surfaceMount: [0, 1.3, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '双輪主脚（胴体用）',
    code: 'MB-0.8',
    cat: '走行',
    mass: 260,
    size: [0.69, 0.7, 0.7],
    wheel: true,
    leg: {reach: 1.3, pivot: 1.5, fold: 'forward', tyre: 0.4},
    suspensionTravel: 0.36,
    retractable: true,
    desc: '直径80 cmの双輪主脚。平らな胴体の下に付け、前へ折り畳む。中型機用。'
  },
  gearNoseHeavy: {
    surfaceUpright: true,
    surfaceMount: [0, 1.9, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '大型双輪前脚',
    code: 'NL-1.2',
    cat: '走行',
    mass: 620,
    size: [1.1, 1.1, 1.1],
    wheel: true,
    leg: {reach: 1.9, pivot: 2.24, fold: 'forward', tyre: 0.6},
    suspensionTravel: 0.5,
    retractable: true,
    steer: 1.0,
    desc: '直径1.2 mの双輪操向前脚。長さ1.9 m。大型輸送機用。'
  },
  gearBogie: {
    surfaceUpright: true,
    surfaceMount: [0, 1.9, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '六輪ボギー主脚（翼用）',
    code: 'ML-1.2',
    cat: '走行',
    mass: 2600,
    size: [1.4, 1.2, 3.84],
    wheel: true,
    leg: {reach: 1.9, pivot: 2.24, fold: 'inward'},
    suspensionTravel: 0.5,
    retractable: true,
    desc: '直径1.2 mの車輪6本を梁で支える主脚。翼の下に付け、胴体側へ折り畳む。中心線から3 m以上離して。大型輸送機用。'
  },
  gearBogieBody: {
    surfaceUpright: true,
    surfaceMount: [0, 1.9, 0, 0, 1, 0],
    surfaceUp: [0, 0, 1],
    name: '四輪ボギー主脚（胴体用）',
    code: 'MB-1.48',
    cat: '走行',
    mass: 2600,
    size: [1.4, 1.2, 3.84],
    wheel: true,
    leg: {reach: 1.9, pivot: 2.24, fold: 'up', tyre: 0.74},
    suspensionTravel: 0.5,
    retractable: true,
    desc: '直径1.48 mの車輪4本を梁で支える主脚。太い胴体の脇に付け、真上へ引き込む。大型輸送機用。'
  },
  parachute: {
    surfaceMount: [0, -0.2, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '回収パラシュート',
    code: 'PC-14',
    cat: '装備',
    mass: 80,
    size: [0.8, 0.4, 0.8],
    parachute: 154,
    maxTemperature: 500,
    desc: '耐熱限界500 K。再突入中は熱シールドの背後に。Hで待機。高度5 km以下・250 m/s未満で縮帆、1.5 km以下・80 m/s未満で全開。'
  },
  solar: {
    // By a short edge as a hinge, standing out like a deployed array, cells along the parent's axis.
    surfaceMount: [-1, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.025,
    mirrorRotation: [0, 0, Math.PI],
    name: 'ソーラーパネル',
    code: 'SP-2',
    cat: '装備',
    mass: 22,
    size: [2, 1, 0.08],
    solarPanels: 2,
    solarPower: 0.8,
    desc: '折りたたみ式。ひらくと軸のまわりに回って太陽を追い、最大0.8 EC/s。軸が太陽を向くか影に入ると減り、たたむと発電しません。'
  },
  solarDeck: {
    surfaceMount: [0, 0, -0.06, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '据え置きソーラーパネル 1.8 m',
    mirrorRotation: [0, 0, Math.PI],
    code: 'SP-1.8',
    cat: '装備',
    mass: 24,
    size: [1.8, 1, 0.12],
    solarPower: 0.8,
    desc: '低い脚で甲板に寝かせるソーラーパネル。最大0.8 EC/s。探査車や船の屋根に。'
  },
  solarLarge: {
    surfaceMount: [-4, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.025,
    mirrorRotation: [0, 0, Math.PI],
    name: '大型ソーラーパネル 8 m',
    code: 'SP-8',
    cat: '装備',
    mass: 180,
    size: [8, 2, 0.08],
    desc: '折りたたみ式の太陽翼。短辺が付け根で、ひらくと軸のまわりに回って太陽を追い、最大6.4 EC/s。',
    solarPanels: 5,
    solarPower: 6.4
  },
  solarArray: {
    surfaceMount: [-8, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.025,
    mirrorRotation: [0, 0, Math.PI],
    name: 'ソーラーアレイ 16 m',
    code: 'SP-16',
    cat: '装備',
    mass: 700,
    size: [16, 4, 0.1],
    desc: '折りたたみ式の太陽翼。宇宙ステーション級で、ひらくと軸のまわりに回って太陽を追い、最大25.6 EC/s。',
    solarPanels: 8,
    solarPower: 25.6
  },
  dishSmall: {
    surfaceMount: [0, -0.175, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'パラボラアンテナ 0.6 m',
    code: 'DA-0.6',
    cat: '装備',
    mass: 8,
    size: [0.6, 0.35, 0.6],
    desc: '小型の皿型アンテナ。外観用。'
  },
  dishLarge: {
    surfaceMount: [0, -0.4, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'パラボラアンテナ 1.6 m',
    code: 'DA-1.6',
    cat: '装備',
    mass: 40,
    size: [1.6, 0.8, 1.6],
    desc: '大型の皿型アンテナ。外観用。'
  },
  whipAntenna: {
    // By the base, standing off the skin.
    surfaceMount: [0, -0.5, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'ホイップアンテナ',
    code: 'WA-1',
    cat: '装備',
    mass: 2,
    size: [0.1, 1, 0.1],
    desc: '細い棒状アンテナ。外観用。'
  },
  floodlight: {
    surfaceMount: [0, -0.15, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '投光器',
    code: 'WL-1',
    cat: '装備',
    mass: 4,
    size: [0.3, 0.3, 0.3],
    desc: '首を振った作業灯。外観用で、点灯しません。'
  },
  ladder: {
    // Flat against the body, rungs outward, its length along the parent's axis.
    surfaceMount: [0, 0, -0.06, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: 'はしご 2 m',
    code: 'LD-2',
    cat: '装備',
    mass: 9,
    size: [0.4, 2, 0.12],
    desc: '機体側面に沿わせるはしご。外観用。'
  },
  porch: {
    // Off a wall by its back; one stands on its grating, 0.2 m under its middle.
    surfaceMount: [0, 0, -0.21, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '乗降用の足場',
    code: 'PL-1',
    cat: '装備',
    mass: 8,
    size: [0.66, 0.5, 0.42],
    desc: '壁から張り出す、手すりの付いた格子の足場。はしごの上に。外観用。'
  },
  // Step irons, mounted like the ladder: they follow a drum or a cone, and two runs meet at a bend.
  rungs: {
    surfaceMount: [0, 0, -0.045, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '足場金具 1 m',
    code: 'SI-1',
    cat: '装備',
    mass: 5,
    size: [0.35, 1, 0.09],
    desc: '機体の表面に1段ずつ植える、足をかける金具。丸い胴や円錐にも沿う。外観用。'
  },
  rungsShort: {
    surfaceMount: [0, 0, -0.045, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '足場金具 0.5 m',
    code: 'SI-0.5',
    cat: '装備',
    mass: 3,
    size: [0.35, 0.5, 0.09],
    desc: '足場金具の短いもの。曲がり目や狭い所に。外観用。'
  },
  cameraMast: {
    // By the base, standing off the skin.
    surfaceMount: [0, -0.5, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'カメラマスト',
    code: 'CM-1',
    cat: '装備',
    mass: 12,
    size: [0.4, 1, 0.24],
    desc: '二眼カメラを載せた支柱。外観用。'
  },
  radiator: {
    // Edge-on: a long edge on the skin, the panel standing out, its length along the parent's axis.
    surfaceMount: [0, -0.5, 0, 0, -1, 0],
    surfaceUp: [1, 0, 0],
    surfaceEmbed: 0.02,
    name: 'ラジエーターパネル',
    code: 'RP-2',
    cat: '装備',
    mass: 18,
    size: [2, 1, 0.06],
    // Geometric area of both faces; the vessel heat loop radiates through it.
    emissivity: 0.9,
    // A thin panel of coolant tubes: it fails well below structural parts (a proposal, not a ruling), so
    // re-entry strips it unless it is shielded.
    maxTemperature: 600,
    radiatorArea: 4,
    desc: '放熱フィンのパネル。機内の熱を宇宙へ逃がします。'
  },
  radiatorLarge: {
    // Standing on its root (the -Y end), panels along the parent's axis.
    surfaceMount: [0, -3, 0, 0, -1, 0],
    surfaceUp: [1, 0, 0],
    surfaceEmbed: 0.02,
    name: '大型ラジエーター 6 m',
    code: 'RP-6',
    cat: '装備',
    mass: 120,
    size: [2, 6, 0.08],
    // Geometric area of both faces; the vessel heat loop radiates through it.
    emissivity: 0.9,
    maxTemperature: 600,
    radiatorArea: 24,
    desc: '3枚折りの放熱翼。'
  },
  pontoon: {
    surfaceLevel: 'vertical',
    // The deck saddle.
    surfaceMount: [0, 0, 0.4, 0, 0, 1],
    surfaceUp: [0, 1, 0],
    name: 'フロート',
    code: 'FL-3',
    cat: '船舶',
    mass: 85,
    size: [1, 3, 0.8],
    volume: 1.9,
    waterResistance: [1, 0.1, 1],
    planingArea: 3,
    desc: '水密の浮体。水没体積に応じた浮力を生む。'
  },
  hullBow: {
    // In air the bow is a faired forebody (about 0.12 on its section); the water numbers are separate.
    axialDrag: [0.12, 0.4],
    name: '船首区画',
    code: 'HB-6',
    cat: '船舶',
    mass: 2720,
    size: [4, 6, 3.2],
    desc: '大型浮力船体の断面に合う船首。−Y面で船尾区画や船体に接続。',
    volume: 38,
    waterResistance: [1, 0.06, 1],
    planingArea: 12
  },
  hullStern: {
    // Its aft end tapers; the forward face mates with the hull.
    axialDrag: [0.4, 0.12],
    name: '船尾区画',
    code: 'HT-6',
    cat: '船舶',
    mass: 2720,
    size: [4, 6, 3.2],
    desc: '平底の船尾。+Y面で船首区画や船体に接続。',
    volume: 50,
    waterResistance: [1, 0.06, 1],
    planingArea: 24
  },
  hullMid: {
    name: '船体中央区画',
    code: 'HM-6',
    cat: '船舶',
    mass: 2720,
    size: [4, 6, 3.2],
    desc: '断面一定の船体ブロック。船首区画と船尾区画の間に入れて船を伸ばします。',
    // PROPOSAL: the stern section's density; volume and planing area from the full parallel section.
    volume: 58,
    waterResistance: [1, 0.06, 1],
    planingArea: 24
  },
  keel: {
    // Hung under a hull by its top edge.
    surfaceMount: [0, 0, 0.6, 0, 0, 1],
    surfaceUp: [0, 1, 0],
    surfaceLevel: 'vertical',
    name: 'バラストキール',
    code: 'KL-8',
    cat: '船舶',
    mass: 4500,
    size: [0.5, 8, 1.2],
    desc: '鉛の重りを付けた竜骨。船底に付けて重心を下げ、横倒しを防ぎます。',
    waterResistance: [1, 0.1, 1]
  },
  deckhouse: {
    // Stands on a deck by its floor.
    surfaceMount: [0, 0, -1.5, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '船橋',
    code: 'DH-4',
    cat: '船舶',
    mass: 2000,
    size: [4, 4, 3],
    desc: '操舵室のある上部構造。船を操縦できます。',
    control: true,
    commandFrame: 'forward',
    battery: 2000
  },
  pressureHull: {
    stackDiameters: [2.5, 2.5],
    name: '耐圧殻 2.5 m',
    code: 'PH-2.5',
    cat: '船舶',
    // PROPOSAL (float trials): 87 % of the 16.8 t displacement with the tanks empty, the fixed ballast low
    // (the sail side is +Z), main ballast 25 % of it (the bow, stern and sail add buoyancy of their own).
    mass: 14600,
    massCenter: [0, 0, -0.5],
    size: [2.5, 4, 2.5],
    desc: '潜水艦の胴体区画。殻自体に注水でき、潜航と浮上に使います。',
    volume: 16.8,
    waterResistance: [0.4, 0.04, 0.4],
    ballast: 4200
  },
  sail: {
    // Stands on a hull by its foot.
    surfaceMount: [0, 0, -1, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: 'セイル',
    code: 'CT-2.5',
    cat: '船舶',
    mass: 700,
    size: [0.8, 2.5, 2],
    desc: '潜水艦の司令塔。内部は水が通るので浮力はほぼありません。'
  },
  bowResearch: {
    stackDiameters: [null, 2.5],
    waterResistance: [0.4, 0.04, 0.4],
    massCenter: [0, 0, -0.4],
    volume: 10.6,
    ballast: 2700,
    control: true,
    commandFrame: 'forward',
    battery: 3000,
    name: '潜水調査船の船首',
    code: 'BW-3',
    cat: '船舶',
    mass: 9200,
    size: [2.5, 3, 2.5],
    desc: '透明アクリルの球に二人が座る船首。投光器とマニピュレーター付きで、潜水艦を操縦できます。後ろの2.5 m面を耐圧殻へ。'
  },
  bowSonar: {
    stackDiameters: [null, 2.5],
    waterResistance: [0.4, 0.04, 0.4],
    massCenter: [0, 0, -0.4],
    volume: 12.9,
    ballast: 3300,
    control: true,
    commandFrame: 'forward',
    battery: 3000,
    name: 'ソナー艦首',
    code: 'BW-3.6',
    cat: '船舶',
    mass: 11200,
    size: [2.5, 3.6, 2.5],
    desc: '滑らかなソナードームと発射管扉のある潜水艦の艦首。後ろの2.5 m面を耐圧殻へ。'
  },
  sternSub: {
    // As the bows: a heavy shell with its own ballast, so that the craft goes down level.
    stackDiameters: [2.5, 0.82],
    waterResistance: [0.4, 0.04, 0.4],
    massCenter: [0, 0.3, -0.35],
    volume: 10.1,
    ballast: 2600,
    name: '潜水艦の艦尾',
    code: 'BW-3.5',
    cat: '船舶',
    mass: 8800,
    size: [2.5, 3.5, 2.5],
    desc: '2.5 mの船体から推進器の太さへ絞る艦尾。注水タンク付きで、艦首と釣り合って水平に潜れます。艦尾舵と覆い付き推進器はここへ。'
  },
  sailLarge: {
    // Free-flooding: what it is made of displaces about its own weight.
    volume: 2.7,
    surfaceMount: [0, 0, -1.75, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '大型セイル',
    code: 'CT-4',
    cat: '船舶',
    mass: 2600,
    size: [3.2, 4, 3.5],
    desc: 'マストと潜舵の付いた長さ4 mの司令塔。内部は水が通るので浮力はほぼありません。'
  },
  screwLarge: {
    surfaceMount: [0, 0.95, 1.26, 0, 0, 1],
    surfaceUp: [0, 1, 0],
    thrust: 75000,
    thrustMedium: 'water',
    oxidizerSource: 'none',
    isp: 3000,
    screwBlades: 'Hero hardware',
    screwPivot: [0, 0, 0],
    name: '大型スクリュー',
    code: 'MP-75',
    cat: '船舶',
    mass: 900,
    size: [1.6, 0.56, 1.6],
    desc: '直径1.6 mの5枚羽根。軸と支柱が船底まで伸びます。羽根が水に入る深さに付けてください。'
  },
  screwShrouded: {
    thrust: 60000,
    thrustMedium: 'water',
    oxidizerSource: 'none',
    isp: 3000,
    screwBlades: 'Hero hardware',
    screwPivot: [0, 0, 0],
    name: '覆い付き推進器',
    code: 'MP-60',
    cat: '船舶',
    mass: 1100,
    size: [1.6, 0.8, 1.6],
    desc: '潜水艦の船尾の軸上に付ける静かな推進器。前の面を船尾円錐へ。'
  },
  rudderSpade: {
    surfaceMount: [-0.8, 0.26, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    mirrorRotation: [0, Math.PI, 0],
    // Steel on a thick stock: it bears the sea at 20 m/s hard over. (Lane F.)
    breakPressure: 500000,
    wing: 1.75,
    chord: 1.09,
    ac: [0, 0.3, 0],
    hingePivot: [0, 0.26, 0],
    controlAxis: 'yaw',
    maxDeflection: 35,
    name: '吊り下げ舵',
    code: 'RS-1.6',
    cat: '船舶',
    mass: 420,
    size: [1.6, 1.2, 0.2],
    desc: '船底に吊る釣合い舵。スクリューのすぐ後ろに付けるとよく効きます。'
  },
  sternPlane: {
    surfaceMount: [-0.55, 0.2, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    mirrorRotation: [0, Math.PI, 0],
    // Steel on a thick stock: it bears the sea at 20 m/s hard over. (Lane F.)
    breakPressure: 500000,
    wing: 0.92,
    chord: 0.85,
    ac: [-0.05, 0.22, 0],
    hingePivot: [0, 0.2, 0],
    controlAxis: 'auto',
    maxDeflection: 25,
    name: '艦尾舵 1.1 m',
    code: 'RS-1.1',
    cat: '船舶',
    mass: 160,
    size: [1.1, 1, 0.16],
    desc: '潜水艦の全遊動舵。艦尾の円錐に4枚を斜めに付けるとX舵になり、上下と左右の両方に効きます。'
  },
  wheelhouse: {
    surfaceMount: [0, 0, -1.2, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    control: true,
    commandFrame: 'forward',
    battery: 2000,
    name: '操舵室',
    code: 'WH-3',
    cat: '船舶',
    mass: 1900,
    size: [3.2, 2.6, 2.4],
    desc: '前に傾いた窓の操舵室。舵輪の前に操舵手が立ち、船を操縦できます。甲板や船橋の上へ。'
  },
  shipMast: {
    surfaceMount: [0, 0, -1.511, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: 'レーダーマスト',
    code: 'SM-3',
    cat: '船舶',
    mass: 180,
    size: [1.775, 1.308, 3.022],
    desc: 'レーダー、航海灯、汽笛、アンテナを載せた高さ3 mのマスト。'
  },
  funnel: {
    surfaceMount: [0, 0, -1, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '煙突',
    code: 'FN-2',
    cat: '船舶',
    mass: 320,
    size: [1.2, 1.8, 2],
    desc: '排気管が二本のぞく煙突。帯に差し色が入ります。'
  },
  railing: {
    surfaceMount: [0, 0, -0.53, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '手すり 2 m',
    code: 'GR-2',
    cat: '船舶',
    mass: 22,
    size: [0.1, 2, 1.06],
    desc: '甲板の縁に立てる長さ2 mの手すり。並べると横棒がつながります。'
  },
  anchorPocket: {
    surfaceMount: [0, 0, -0.148, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '舷側の錨',
    code: 'AK-1',
    cat: '船舶',
    mass: 650,
    size: [1, 1.36, 0.296],
    desc: '船首の舷側に付ける錨と収納部。船体の曲面に沿います。'
  },
  windlass: {
    surfaceMount: [0, 0, -0.4, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '揚錨機',
    code: 'WN-1.5',
    cat: '船舶',
    mass: 900,
    size: [1.5, 1.4, 0.8],
    desc: '船首甲板に置く、錨鎖を巻き上げる機械。'
  },
  deckCrane: {
    surfaceMount: [0, 0, -1.1323, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: 'デッキクレーン',
    code: 'KC-3',
    cat: '船舶',
    mass: 1500,
    size: [1, 2.955, 2.2646],
    desc: '航海中に畳んだ折り曲げ式クレーン。外観用。'
  },
  rescueBoat: {
    surfaceMount: [0, 0, -1.1995, 0, 0, -1],
    surfaceUp: [0, 1, 0],
    name: '救助艇',
    code: 'RB-4',
    cat: '船舶',
    mass: 1100,
    size: [2, 4.0205, 2.399],
    desc: 'ダビットに吊った硬式ゴムボート。外観用。'
  },
  bollard: {
    surfaceMount: [0, -0.15, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '係船柱',
    code: 'BO-0.6',
    cat: '船舶',
    mass: 60,
    size: [0.6, 0.3, 0.26],
    desc: 'もやい綱を掛ける二本柱。'
  },
  dishPost: {
    surfaceMount: [0, -0.35, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '支柱付きパラボラ 0.4 m',
    code: 'DA-0.4',
    cat: '装備',
    mass: 9,
    size: [0.4, 0.7, 0.4],
    desc: '探査車の甲板に立てる小型アンテナ。外観用。'
  },
  armFolded: {
    surfaceMount: [0, -0.15, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '畳んだ採取アーム',
    code: 'AM-1',
    cat: '装備',
    mass: 38,
    size: [0.95, 0.3, 0.3],
    drawn: {size: [0.885, 0.3, 0.247], center: [-0.0325, 0, -0.0115]},
    desc: '探査車の縁に畳んだ採取アーム。外観用。'
  },
  powerUnit: {
    surfaceMount: [0, -0.225, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '放熱フィン付き電源箱',
    code: 'PU-0.5',
    cat: '装備',
    mass: 45,
    size: [0.5, 0.45, 0.5],
    drawn: {size: [0.42, 0.4313, 0.49], center: [0, -0.0093, 0]},
    desc: '冷却フィンの付いた箱。外観用で、発電しません。'
  },
  navLightRed: {
    surfaceMount: [0, -0.03, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '航行灯（赤）',
    code: 'LM-1',
    cat: '装備',
    mass: 1,
    size: [0.07, 0.06, 0.14],
    desc: '左舷・左翼端の赤い灯火。いつも点灯しています。'
  },
  navLightGreen: {
    surfaceMount: [0, -0.03, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '航行灯（緑）',
    code: 'LM-2',
    cat: '装備',
    mass: 1,
    size: [0.07, 0.06, 0.14],
    desc: '右舷・右翼端の緑の灯火。いつも点灯しています。'
  },
  navLightWhite: {
    surfaceMount: [0, -0.03, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '航行灯（白）',
    code: 'LM-3',
    cat: '装備',
    mass: 1,
    size: [0.07, 0.06, 0.14],
    desc: '尾部や甲板の白い灯火。いつも点灯しています。'
  },
  strobe: {
    surfaceMount: [0, -0.065, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '回転灯',
    code: 'LM-4',
    cat: '装備',
    mass: 1,
    size: [0.12, 0.13, 0.12],
    desc: '橙色の警告灯。いつも点灯しています。'
  },
  searchlight: {
    surfaceMount: [0, -0.25, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'サーチライト',
    code: 'LM-5',
    cat: '装備',
    mass: 14,
    size: [0.4, 0.5, 0.3],
    desc: '首振り台に載せた探照灯。レンズは光りますが、周りは照らしません。'
  },
  bladeAntenna: {
    surfaceMount: [0, -0.12, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: 'ブレードアンテナ',
    code: 'WA-0.24',
    cat: '装備',
    mass: 1,
    size: [0.06, 0.24, 0.34],
    desc: '機体の背や腹に立てる薄いアンテナ。外観用。'
  },
  satDome: {
    surfaceMount: [0, -0.35, 0, 0, -1, 0],
    surfaceUp: [0, 0, 1],
    name: '衛星通信ドーム',
    code: 'WA-0.7',
    cat: '装備',
    mass: 18,
    size: [0.6, 0.7, 0.6],
    desc: 'アンテナを覆う白いドーム。外観用。'
  },
  floatSmall: {
    surfaceMount: [0, 0, 0.2, 0, 0, 1],
    surfaceUp: [0, 1, 0],
    name: '小型フロート',
    code: 'FL-1.5',
    cat: '船舶',
    mass: 10.6,
    size: [0.5, 1.5, 0.4],
    desc: '長さ1.5 mの小さなフロート。翼端や小型機に。',
    volume: 0.2375,
    waterResistance: [1, 0.1, 1],
    planingArea: 0.75
  },
  ballast: {
    stackDiameters: [1.25, 1.25],
    name: 'バラストタンク',
    code: 'BT-1.05',
    cat: '船舶',
    mass: 110,
    size: [1.25, 1, 1.25],
    volume: 1.05,
    ballast: 1050,
    desc: '注排水で質量を変え、浮上・潜航を調整する。'
  },
  // Lane E: two parts that have to be earned (kompeito.ts): nobody is told of them before.
  // Mass of the drive, by what it is made of: skirt, struts and drum for 500 kN 0.45 t, nineteen wheels of 0.4 m with their
  // motors, lamps and wipers at 25 kg 0.48 t, a face of tungsten 5 mm thick against its own light 0.47 t, feed and cooling 0.3 t.
  // It takes no electricity from the craft: its motors want some 20 kW, and a thousandth of a milligram of grains is worth
  // 90 MJ, an hour of that. A layer of two grams to the square metre on the wheels, at half a turn a second, is the 1.7 g/s
  // that it burns.
  lightDrive: {
    hidden: 'earned',
    grains: true,
    stackDiameters: [2.5, null],
    name: '光子ドライブ',
    code: 'KD-500',
    cat: '推進',
    mass: 1700,
    thrust: 500000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    // The speed of light over the 9.81 that the flow of all engines is reckoned with; the air takes nothing from it.
    isp: 30559883,
    ispSeaLevel: 30559883,
    size: [2.5, 1.2, 2.5],
    desc: '光る粒を入れると、後ろの面が光って進む。なぜ進むのかは、まだよく分からない。直径2.5 m・推力500 kN。使う粒は毎秒1.7 gだけ。後ろに何も置かないこと。'
  },
  // A gram of grains gives 300 m/s to a tonne: 100 kg are sixteen hours of one drive, a crossing between two planets under
  // thrust all the way. Racks for so little stand in so large a tank because the grains must lie a layer deep, each cooled
  // and held off the next: forty racks and their cooling 0.6 t, shell and ends 0.4 t.
  kompeitoTank: {
    hidden: 'earned',
    grains: true,
    stackDiameters: [2.5, 2.5],
    shroudSupport: true,
    name: 'コンペイトウタンク',
    code: 'KT-100',
    cat: '燃料',
    mass: 1000,
    fuel: 100,
    size: [2.5, 1.5, 2.5],
    desc: '持ち帰ったのと同じ光る粒が、窓の向こうに詰まっている。どうやって増えたのかは、分からない。直径2.5 m・粒100 kg。窓の光の高さが残り。光子ドライブにだけ供給。'
  },
  // Half of its mass is the shield and the cooling: 100 kW of heat pass through 1.25 m of it. What it makes and what it leaves
  // behind: grain-power.ts.
  kompeitoGenerator: {
    hidden: 'earned',
    grains: true,
    stackDiameters: [1.25, 1.25],
    shroudSupport: true,
    name: 'つぶ発電機',
    code: 'KG-50',
    cat: '装備',
    mass: 400,
    generator: 50,
    size: [1.25, 0.8, 1.25],
    desc: '光る粒を、ほんの少しだけ閉じこめた箱。なぜか電気が出てくる。直径1.25 m・最大50 EC/s。日陰でも雲の下でも、機体が使うぶんだけ発電する。粒は入れなくてよい。たくさん発電すると熱くなり、ラジエーターが足りないと弱まる。'
  },
  // The ship that parts in two (winch-ring.ts has the places of its cables and hinge). Its mass, by what it is made of: two
  // flanges and a waist for 1.5 MN 0.45 t, a yoke 0.15 t, trunnions with motors and locks 0.12 t, three winches with 100 m of
  // cable each 0.3 t, thirteen tanks and two pairs of jets 0.18 t.
  winchRing: {
    hidden: 'earned',
    stackDiameters: [3.75, 3.75],
    shroudSupport: true,
    name: 'ウインチリング 3.75 m',
    code: 'WR-375',
    cat: '構造',
    mass: 1200,
    monoprop: 400,
    winch: {cable: 100, cables: 3, breaks: 250000, thrust: 1000, isp: 290},
    size: [3.75, 1, 3.75],
    // The yoke stands out all round but for one side, where the crew part swings through.
    drawn: {size: [4.68, 1, 4.2], center: [0, 0, -0.225]},
    desc: '直径3.75 m。宇宙で機体を2つに分け、3本のケーブルでつないだまま回して重さを作る。+Y側に乗員部。乗員部は半回転し、床が外を向く。ケーブル100 m、回転用の推進剤400 kg。'
  },
  thrustFrameThree: {
    hidden: 'earned',
    stackDiameters: [2.5, 2.5],
    shroudSupport: true,
    name: '推力フレーム 2.5 m → 3本',
    code: 'FK-3',
    cat: '構造',
    mass: 380,
    size: [5.03, 1.2, 5.42],
    drawn: {size: [5.03, 1.2, 4.692], center: [0, 0, 0.365]},
    attachmentNodes: thrustFeet(3),
    desc: '直径2.5 mの下に、2.5 mのタンクやエンジンを3本ならべる骨組み。燃料は通過。'
  },
  thrustFrameFour: {
    hidden: 'earned',
    stackDiameters: [3.75, 2.5],
    shroudSupport: true,
    name: '推力フレーム 3.75 m → 4本',
    code: 'FK-4',
    cat: '構造',
    mass: 560,
    size: [5.03, 1.2, 5.03],
    attachmentNodes: thrustFeet(4),
    desc: '直径3.75 mの下に、2.5 mのタンクやエンジンを4本ならべる骨組み。燃料は通過。'
  },
  // Test articles for the three opt-in behaviours (hidden from the catalogue; they borrow existing models).
  // The numbers are the proposal's standard column, not rulings.
  testSolid: {
    hidden: true,
    model: 'tank',
    stackDiameters: [1.25, null],
    name: '固体ロケットモーター（試験）',
    code: 'XS-360',
    cat: '推進',
    mass: 1100,
    fuel: 8000,
    solidMotor: true,
    thrust: 360000,
    thrustMedium: 'independent',
    oxidizerSource: 'onboard',
    isp: 250,
    ispSeaLevel: 220,
    size: [1.25, 6, 1.25],
    desc: '試験用の固体モーター。点火後は止められません。'
  },
  testAirscrew: {
    hidden: true,
    axialDrag: [0.12, 0.4],
    model: 'jet',
    stackDiameters: [1.25, null],
    name: 'プロペラエンジン（試験）',
    code: 'XA-9',
    cat: '推進',
    mass: 120,
    thrust: 9000,
    thrustLapseSpeed: 120,
    thrustMedium: 'air',
    oxidizerSource: 'atmosphere',
    isp: 9000,
    size: [1.25, 0.8, 1.25],
    desc: '試験用の空気プロペラ。速度が上がると推力が下がります。'
  },
  testRadiator: {
    hidden: true,
    model: 'solar',
    surfaceMount: [-0.5, 0, 0, -1, 0, 0],
    surfaceUp: [0, 1, 0],
    surfaceEmbed: 0.025,
    mirrorRotation: [0, 0, Math.PI],
    name: 'ラジエーター（試験）',
    code: 'XR-6',
    cat: '装備',
    mass: 30,
    size: [1, 3, 0.06],
    emissivity: 0.9,
    radiatorArea: 6,
    desc: '試験用の放熱板。'
  }
} satisfies PartCatalog;
export const PARTS: PartCatalog = BASE_PARTS;
installLargeParts(PARTS);
installCargoParts(PARTS);
export const CATEGORIES = ['すべて', '指令', '燃料', '推進', '構造', '空力', '走行', '装備', '船舶'];
/**
 * The definition of a part as it stands: the catalogue's own entry (the same object) for a stock part, and for a
 * part with a shape the figures of that shape. Everything that asks what a part is, weighs or measures asks here.
 * (Untyped callers, the tests and tools, may name a stock part by its type.)
 */
export function spec(part: Shaped): PartDefinition;
export function spec(part: Shaped | string): PartDefinition {
  const type = typeof part === 'string' ? part : part.type,
    shape = typeof part === 'string' ? undefined : part.shape;
  return isShapedType(type) ? shapedSpec(type, shape) : PARTS[type];
}
/** Whether a string from outside names a part type. */
export const isPartType = (type: unknown): type is PartType =>
  typeof type === 'string' && (Object.hasOwn(PARTS, type) || isShapedType(type));
/** The shape a new part of a type starts with; undefined for stock types. */
export const defaultShape = (type: PartType): PartShape | undefined =>
  isShapedType(type) ? SHAPED_PARTS[type].shape : undefined;
/** A part named by its type alone, where there is no instance: a catalogue card, a recorded event. */
export const typeOnly = (type: PartType): {type: PartType; shape: PartShape | undefined} => ({
  type,
  shape: defaultShape(type)
});
export function nodes(part: Shaped): AttachmentNode[] {
  const d = spec(part),
    [, y] = d.size;
  if (d.shape?.kind === 'body') return bodyNodes(d.shape);
  if (d.attachmentNodes) return d.attachmentNodes.map(n => [...n]);
  // Side nodes of a cylinder or cone sit on its skin at mid height, not on the envelope box.
  const [top, bottom] = d.stackDiameters ?? [null, null],
    round = top !== null && bottom !== null,
    x = round ? (SKIN_RATIO * (top + bottom)) / 2 : d.size[0],
    z = round ? x : d.size[2];
  return [
    [0, y / 2, 0, 0, 1, 0],
    [0, -y / 2, 0, 0, -1, 0],
    [x / 2, 0, 0, 1, 0, 0],
    [-x / 2, 0, 0, -1, 0, 0],
    [0, 0, z / 2, 0, 0, 1],
    [0, 0, -z / 2, 0, 0, -1]
  ];
}
export function part(
  type: PartType,
  p: PartVector = [0, 0, 0],
  r: PartVector = [0, 0, 0],
  parent: string | null = null,
  stage = 0
): Part {
  return withShape({id: randomId(), type, p, r, parent, stage, shape: defaultShape(type)});
}
/**
 * A part record in the form it is kept in: a stock part has no `shape` key at all, so that it is saved,
 * compared and sent exactly as before there were shapes. For records written out field by field; copying a
 * part (`{...p}`, structuredClone) keeps its shape without this.
 */
export function withShape<P extends object>(record: P): P & {shape: PartShape | undefined};
export function withShape(record: {shape?: PartShape}): object {
  if (record.shape === undefined) delete record.shape;
  return record;
}
/** The preset part matching test (presets are fixed tables, so a miss is a broken preset). */
function presetPart(a: readonly Part[], test: (p: Part) => boolean): Part {
  const p = a.find(test);
  if (!p) throw Error('プリセットの部品が見つかりません');
  return p;
}
/** The engine of the lunar expedition's second stage. */
const MIDDLE_ENGINE: PartType = 'engineSeaMedium';
const samples = new Map<string, () => Part[]>();
/** Sample craft made elsewhere of shapes (sample-craft.ts, which needs the catalogue), so that preset() knows them. */
export function addPresets(craft: Record<string, () => Part[]>) {
  for (const [kind, make] of Object.entries(craft)) samples.set(kind, make);
}
/** A craft by its id: a sample made of shapes, or one of the stock parts. */
export const preset = (kind: string): Part[] => samples.get(kind)?.() ?? stockPreset(kind);
/**
 * The craft of stock parts. The library lists none of them any more; the tests fly them, because the physics was
 * measured with them, and some have the id of the sample that took their place.
 */
export function stockPreset(kind: string): Part[] {
  let a: Part[] = [];
  const add = (t: PartType, p: PartVector, r: PartVector = [0, 0, 0], par = 0, stage = 0) => {
    const o = part(t, p, r, a[par]?.id ?? null, stage);
    a.push(o);
    return a.length - 1;
  };
  /**
   * Stacks a part in line on a part's lower end (or its upper end with `end` 1), end face to end face, as
   * node placement does; returns its index.
   */
  const stack = (t: PartType, par: number, end: 1 | -1 = -1, stage = 0, flip = false) => {
    const parent = a[par],
      rotation = new T.Quaternion().setFromEuler(new T.Euler(...parent.r)),
      reach = (end * (spec(parent).size[1] + PARTS[t].size[1])) / 2,
      at = new T.Vector3(0, reach, 0).applyQuaternion(rotation).add(new T.Vector3(...parent.p));
    // Flipped, the part is turned end for end about its own Z (a cone closing a stern).
    return add(
      t,
      [at.x, at.y, at.z],
      flip
        ? angles(rotation.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI)))
        : [...parent.r],
      par,
      stage
    );
  };
  /**
   * Four legacy engines side by side under a thrust plate's lower face, as surface placement hangs them
   * there. Four 1.25 m engines cannot stand inside a 2.5 m face: packed tight they still overhang its rim
   * by 0.26 m at the corners.
   */
  const cluster = (plate: number) => {
    const low = -spec(a[plate]).size[1] / 2;
    for (const x of [-0.625, 0.625])
      for (const z of [-0.625, 0.625]) mount('engine', plate, [x, low, z], [0, -1, 0]);
  };
  /**
   * Mounts a part on a body's surface exactly as the workshop's surface placement does: `at` and `out` are
   * the point aimed at and the outward direction there, in the frame of part `on` (the tree parent unless a
   * part buried between the two, such as a ring used as a radial decoupler, is the parent).
   */
  // Rounding noise and negative zeros would not survive a stored design unchanged.
  const tidy = (v: PartVector): PartVector => [clean(v[0]), clean(v[1]), clean(v[2])],
    clean = (n: number) => (Math.abs(n) < 1e-12 ? 0 : n);
  // Saved Euler angles: more than a quarter turn about Z is written with a half turn about Y, the form the example craft
  // have always used for their left-hand parts (their pitch stays the first angle).
  const angles = (q: T.Quaternion): PartVector => {
    const e = new T.Euler().setFromQuaternion(q);
    return Math.abs(e.z) > Math.PI / 2
      ? tidy([
          e.x + (e.x < 0 ? Math.PI : -Math.PI),
          Math.PI - e.y,
          Math.abs(Math.abs(e.z) - Math.PI) < 1e-9 ? 0 : e.z + (e.z < 0 ? Math.PI : -Math.PI)
        ])
      : tidy([e.x, e.y, e.z]);
  };
  const mount = (
    t: PartType,
    par: number,
    at: PartVector,
    out: PartVector,
    stage = 0,
    on = par,
    {turn = 0, shoulder = false}: {turn?: number; shoulder?: boolean} = {}
  ) => {
    const body = a[on],
      rotation = new T.Quaternion().setFromEuler(new T.Euler(...body.r)),
      position = new T.Vector3(...body.p),
      outward = new T.Vector3(...out).applyQuaternion(rotation),
      target = bodyTarget(
        {definition: spec(body), position, rotation},
        new T.Vector3(...at).applyQuaternion(rotation).add(position),
        outward
      );
    // A shoulder mount keeps the given direction (a level wing high on a round fuselage); `at` is then a
    // point on the skin already.
    if (shoulder) {
      target.point.fromArray(at).applyQuaternion(rotation).add(position);
      target.normal.copy(outward);
    }
    const pose = mountPose(PARTS[t], target.point, target.normal, {
      rotation,
      seat: spec(body).decoupler === true,
      wing: !!spec(body).wing
    });
    if (turn) {
      // Turned about the surface normal on the spot, as the rotate tool does (a tail on a reversed cone).
      const spin = new T.Quaternion().setFromAxisAngle(target.normal, turn);
      pose.pos.sub(target.point).applyQuaternion(spin).add(target.point);
      pose.q.premultiply(spin);
    }
    const index = add(t, tidy(pose.pos.toArray()), angles(pose.q), par, stage);
    a[index].attachment = {mode: 'surface'};
    return index;
  };
  /**
   * A pair of solar arrays hinged on the skin left and right of a part, at a height in its frame. The
   * left one is the mirror image of the right, so both turn their cells the same way.
   */
  const arrays = (par: number, y = 0) => {
    for (const side of [1, -1]) {
      const i = mount('solar', par, [(side * spec(a[par]).size[0]) / 2, y, 0], [side, 0, 0]);
      if (side < 0) {
        a[i].r = angles(
          new T.Quaternion()
            .setFromEuler(new T.Euler(...a[i].r))
            .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI))
        );
      }
    }
  };
  /** Raises the leading edge of a mounted wing by an incidence angle about the craft's lateral axis. */
  const incidence = (index: number, angle: number) => {
    a[index].r = angles(
      new T.Quaternion()
        .setFromAxisAngle(new T.Vector3(1, 0, 0), -angle)
        .multiply(new T.Quaternion().setFromEuler(new T.Euler(...a[index].r)))
    );
  };
  // Where surface placement puts things on a 1.25 m skin: the centre of a fin or wing standing on it by its
  // root (buried by its embed depth), and the axis of a 1.25 m body lying alongside.
  const finArm = SKIN_RATIO * 0.625 + PARTS.fin.size[0] / 2 - (PARTS.fin.surfaceEmbed ?? 0),
    radialArm = SKIN_RATIO * 0.625 + 0.625;
  if (kind === 'atlas') {
    add('probe', [0, 0, 0]);
    let last = stack('tank', 0);
    last = stack('tank', last);
    last = stack('engineVacMedium', last, -1, 1);
    last = stack('decoupler', last, -1, 1);
    last = stack('adapterLarge', last);
    for (let i = 0; i < 8; i++) last = stack('tankLarge', last);
    stack('engineSeaLarge', last);
    arrays(0);
  }
  if (kind === 'asparagus') {
    // Two side boosters on crossfeeding radial decouplers: every engine empties the booster tanks first, so
    // the boosters are dropped empty while the core is still full.
    const lower = add('tank', [0, 1.95, 0]);
    stack('engineSeaMedium', lower);
    let top = lower;
    for (let i = 1; i < 8; i++) top = stack('tank', top, 1);
    stack('probe', top, 1);
    for (const z of [-1, 1]) add('fin', [0, 1.6, z * finArm], [0, (-z * Math.PI) / 2, 0], lower);
    for (const side of [-1, 1]) {
      // The radial decoupler sits on the core's skin; the booster lies alongside on its outer face.
      const ring = mount('radialDecouplerPush', lower, [side, 0, 0], [side, 0, 0], 1);
      a[ring].fuelCrossfeed = true;
      const tank = mount('tank', ring, [PARTS.radialDecouplerPush.size[0] / 2, 0, 0], [1, 0, 0]);
      stack('engineSeaMedium', tank);
      let cap = tank;
      for (let i = 1; i < 8; i++) cap = stack('tank', cap, 1);
      stack('nose', cap, 1);
      // A brace near the top steadies the booster against the core. The craft is a tree, so the brace
      // belongs to the booster and only rests in the core's skin; it leaves with the booster. (A second
      // decoupler there would open a fuel network of its own.) It leans across the gap between the skins.
      const gap = (Math.abs(a[tank].p[0]) - 0.625 + SKIN_RATIO * 0.625) / 2,
        lean = Math.asin((Math.abs(a[tank].p[0]) - 0.625 - SKIN_RATIO * 0.625 + 0.04) / PARTS.boom1.size[1]);
      add('boom1', [side * gap, a[cap].p[1], 0], [0, 0, -side * lean], cap);
      add('fin', [a[tank].p[0] + side * finArm, 1.6, 0], [0, side > 0 ? 0 : Math.PI, 0], tank);
    }
  }
  if (kind === 'rocket') {
    add('capsule', [0, 3.6, 0]);
    add('tank', [0, 1.95, 0]);
    add('engine', [0, 0.35, 0], [0, 0, 0], 1);
    for (let i = 0; i < 4; i++) {
      const t = (i * Math.PI) / 2;
      // The whole root on the tank, its lower end at the tank's.
      add('fin', [finArm * Math.cos(t), 1.75, -finArm * Math.sin(t)], [0, t, 0], 1);
    }
  }
  if (kind === 'launcher' || kind === 'returner') {
    add('capsule', [0, 5.6, 0]);
    add('tank', [0, 3.95, 0]);
    add('tank', [0, 1.95, 0], [0, 0, 0], 1);
    add('engine', [0, 0.35, 0], [0, 0, 0], 2, 1);
    add('decoupler', [0, -0.36, 0], [0, 0, 0], 3, 1);
    add('tank', [0, -1.47, 0], [0, 0, 0], 4);
    add('tank', [0, -3.47, 0], [0, 0, 0], 5);
    add('tank', [0, -5.47, 0], [0, 0, 0], 6);
    cluster(stack('adapterLarge', 7));
    for (let i = 0; i < 4; i++) {
      const t = (i * Math.PI) / 2;
      add('fin', [finArm * Math.cos(t), -5.5, -finArm * Math.sin(t)], [0, t, 0], 7);
    }
  }
  if (kind === 'returner') {
    // The 1.25 m shield under the 1.25 m pod: 0.2 m of shield and 0.22 m of ring open the stack.
    for (let i = 1; i < a.length; i++) a[i].p[1] -= 0.42;
    const shield = part('heatShieldSmall', [0, 4.85, 0], [0, 0, 0], a[0].id);
    const separator = part('decoupler', [0, 4.64, 0], [0, 0, 0], shield.id, 2);
    a.push(shield);
    a[1].parent = separator.id;
    a.push(separator);
    a.push(part('parachute', [0, 6.45, 0], [0, 0, 0], a[0].id, 3));
  }
  if (kind === 'reentry') {
    add('capsule', [0, 0, 0]);
    add('heatShield', [0, -0.79, 0]);
    add('parachute', [0, 0.85, 0]);
  }
  if (kind === 'lunar-return') {
    add('capsule', [0, 0, 0]);
    add('heatShield', [0, -0.79, 0]);
    add('parachute', [0, 0.85, 0], [0, 0, 0], 0, 2);
    const separator = add('decoupler', [0, -1.04, 0], [0, 0, 0], 1, 1);
    const tank = add('tank', [0, -2.15, 0], [0, 0, 0], separator);
    add('engine', [0, -3.75, 0], [0, 0, 0], tank);
    arrays(tank);
  }
  // 'lunar-stack' is the stack the surface expedition builds on: the second stage on its pair of legacy
  // engines and a first stage without engines (that craft hangs two under its side stacks). The
  // expedition itself flies one family engine of its stack's diameter under each stage.
  if (kind === 'lunar-expedition' || kind === 'lunar-stack') {
    const family = kind === 'lunar-expedition';
    a = stockPreset('lunar-return');
    for (const p of a) {
      if (p.type === 'engine') p.stage = 2;
      else if (p.type === 'decoupler') p.stage = 3;
      else if (p.type === 'parachute') p.stage = 4;
    }
    const upper = a.findIndex(p => p.type === 'engine'),
      middleSeparator = add('decoupler', [0, -4.46, 0], [0, 0, 0], upper, 2);
    const middleTop = add('tank', [0, -5.57, 0], [0, 0, 0], middleSeparator),
      middleBottom = add('tank', [0, -7.57, 0], [0, 0, 0], middleTop);
    let tank: number;
    if (family) {
      // One engine under each stage, the stage ring under the engine.
      tank = stack('decoupler', stack(MIDDLE_ENGINE, middleBottom, -1, 1), -1, 1);
      for (let i = 0; i < 5; i++) tank = stack('tank', tank);
      stack('engineSeaMedium', tank);
    } else {
      for (const x of [-0.7, 0.7]) add('engine', [x, -9.17, 0], [0, 0, 0], middleBottom, 1);
      tank = add('decoupler', [0, -9.88, 0], [0, 0, 0], middleBottom, 1);
      for (let i = 0; i < 5; i++) tank = add('tank', [0, -10.99 - 2 * i, 0], [0, 0, 0], tank);
    }
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      add('fin', [finArm * Math.cos(angle), a[tank].p[1], -finArm * Math.sin(angle)], [0, angle, 0], tank);
    }
  }
  if (kind === 'lunar-surface-expedition') {
    a = stockPreset('lunar-stack');
    const tank = presetPart(a, p => p.type === 'tank');
    const flank = [-radialArm, radialArm].map(x => part('tank', [x, -2.15, 0], [0, 0, 0], tank.id));
    a.push(...flank);
    for (const [x, z] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const frame = part('truss', [x * 1.8, -3.2, z * 1.8], [0, 0, 0], tank.id);
      a.push(frame, part('landingLeg', [x * 1.8, -4.25, z * 1.8], [0, 0, 0], frame.id));
    }
    // The arrays move out onto the skins of the side tanks.
    for (const p of a.filter(p => p.type === 'solar')) {
      const side = p.p[0] > 0 ? 1 : 0;
      p.p[0] =
        flank[side].p[0] +
        Math.sign(flank[side].p[0]) * (SKIN_RATIO * 0.625 + 1 - (PARTS.solar.surfaceEmbed ?? 0));
      p.parent = flank[side].id;
    }
    const middle = presetPart(a, p => p.type === 'tank' && p.p[1] === -5.57),
      lower = presetPart(a, p => p.type === 'tank' && p.p[1] < -18);
    for (const x of [-radialArm, radialArm]) a.push(part('tank', [x, -5.57, 0], [0, 0, 0], middle.id));
    for (const z of [-1.4, 1.4]) a.push(part('engine', [0, -9.17, z], [0, 0, 0], middle.id, 1));
    const beside = presetPart(a, p => p.type === 'tank' && p.p[0] === 0 && Math.abs(p.p[1] + 14.99) < 0.01);
    // First stage: two family sea-level engines under the side stacks (owner's ruling), in place of the
    // fourteen legacy engines this craft used to carry; the core has none.
    for (const x of [-radialArm, radialArm]) {
      // Each side stack hangs from the core tank beside its upper tank.
      const upper = part('tank', [x, -14.99, 0], [0, 0, 0], beside.id),
        bottom = part('tank', [x, -16.99, 0], [0, 0, 0], upper.id);
      a.push(
        upper,
        bottom,
        part('engineSeaMedium', [x, -17.99 - PARTS.engineSeaMedium.size[1] / 2, 0], [0, 0, 0], bottom.id)
      );
    }
    // Vacuum upper stage: keep the tank socket fixed and extend the lower stack.
    const upperEngine = presetPart(a, p => p.type === 'engine' && p.stage === 2);
    upperEngine.type = 'engineVacMedium';
    upperEngine.p[1] -= 0.3;
    for (const p of a) if (p !== upperEngine && p.p[1] < -4.35) p.p[1] -= 0.6;
    for (const p of a) if (p.type === 'landingLeg' || p.type === 'truss') p.p[1] -= 0.6;
  }
  if (kind === 'recovery') {
    add('capsule', [0, 0, 0]);
    add('parachute', [0, 0.85, 0]);
  }
  if (kind === 'rcs') {
    add('probe', [0, 0, 0]);
    a[0].reactionEnabled = false;
    add('truss', [0, -0.7, 0]);
    // Feet on the frame's sides and on the core's rim.
    for (const side of [-1, 1]) {
      mount('rcs', 1, [side * 0.5, -0.26, 0], [side, 0, 0]);
      mount('rcs', 0, [side * 0.625, 0, 0], [side, 0, 0]);
    }
  }
  if (kind === 'orbiter' || kind === 'transfer') {
    add('probe', [0, 2.5, 0]);
    add('tank', [0, 1.3, 0]);
    add('engine', [0, -0.3, 0], [0, 0, 0], 1);
    arrays(0);
  }
  if (kind === 'lander' || kind === 'moonlander' || kind === 'hopper') {
    add('probe', [0, 2.5, 0]);
    add('tank', [0, 1.3, 0]);
    add('engine', [0, -0.3, 0], [0, 0, 0], 1);
    arrays(0);
    for (const [x, z] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      // An outrigger frame stands on the tank's skin and the leg hangs under it, its foot below the bell.
      const frame = mount('truss', 1, [x, -0.8, z], [x, 0, z]),
        reach = Math.hypot(a[frame].p[0], a[frame].p[2]);
      add('landingLeg', [x * reach, -0.8, z * reach], [0, 0, 0], frame);
    }
  }
  if (kind === 'twin') {
    add('probe', [0, 2.5, 0]);
    add('tank', [0, 1.3, 0]);
    add('engine', [0, -0.3, 0], [0, 0, 0], 1, 0);
    add('decoupler', [0, -1.01, 0], [0, 0, 0], 2, 1);
    add('probe', [0, -1.32, 0], [0, 0, 0], 3);
    add('tank', [0, -2.52, 0], [0, 0, 0], 4);
    add('engine', [0, -4.12, 0], [0, 0, 0], 5, 2);
    arrays(0);
    arrays(4);
  }
  if (kind === 'rendezvous') {
    a = stockPreset('twin');
    for (const core of a.filter(p => p.type === 'probe')) {
      core.reactionEnabled = false;
      // Feet on the skin of the tank under each core, clear of its end flanges.
      const tank = a.findIndex(p => p.type === 'tank' && p.parent === core.id);
      for (const side of [-1, 1])
        for (const y of [-0.76, 0.76]) mount('rcs', tank, [side, y, 0], [side, 0, 0]);
    }
  }
  if (kind === 'orbital-tug') {
    a = stockPreset('orbiter');
    add('dockingPort', [0, 2.821, 0]);
    for (const side of [-1, 1]) for (const y of [-0.76, 0.76]) mount('rcs', 1, [0, y, side], [0, 0, side]);
  }
  if (kind === 'tug-launcher') {
    a = stockPreset('orbital-tug');
    const engine = presetPart(a, p => p.type === 'engine');
    engine.stage = 1;
    const upper = add('tank', [0, -0.7, 0], [0, 0, 0], 1);
    engine.parent = a[upper].id;
    engine.p[1] -= 2;
    const separator = add('decoupler', [0, -3.01, 0], [0, 0, 0], a.indexOf(engine), 1);
    let tank = separator;
    for (let i = 0; i < 3; i++) tank = add('tank', [0, -4.12 - i * 2, 0], [0, 0, 0], tank);
    cluster(stack('adapterLarge', tank));
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      add('fin', [finArm * Math.cos(angle), -8.15, -finArm * Math.sin(angle)], [0, angle, 0], tank);
    }
  }
  if (kind === 'docking') {
    add('probe', [0, -1.4, 0]);
    add('truss', [0, -0.7, 0]);
    add('dockingPort', [0, -0.079, 0], [0, 0, 0], 1);
    add('dockingPort', [0, 0.163, 0], [Math.PI, 0, 0], 2);
    add('truss', [0, 0.784, 0], [Math.PI, 0, 0], 3);
    add('probe', [0, 1.484, 0], [Math.PI, 0, 0], 4);
    a[2].dockPartner = a[3].id;
    a[3].dockPartner = a[2].id;
    // Feet on the sides of each craft's frame.
    for (const frame of [1, 4])
      for (const side of [-1, 1])
        for (const y of [-0.26, 0.26]) mount('rcs', frame, [side * 0.5, y, 0], [side, 0, 0]);
  }
  if (kind === 'plane') {
    // Radius at which the tail roots enter the jet's nacelle (its skin runs from 0.43 to 0.61 there).
    const TAIL_ROOT = 0.5;
    const r: PartVector = [Math.PI / 2, 0, 0];
    add('cockpit', [0, 1.3, 2.2], r);
    add('tank', [0, 1.3, 0.2], r);
    add('jet', [0, 1.3, -1.4], r, 1);
    // Two panels a side, the inner one's root on the tank's skin 0.3 m ahead of its middle, with 0.045 rad
    // of incidence and an aileron on its trailing edge. The wing's quarter chord stands near the centre of
    // mass and the tail behind it carries little load: the static margin is about 12 % of the chord with
    // the wing's downwash on the tail and the body's lift counted (neutralPoint as the workshop reads it),
    // the tail volume about 0.77, the wing loading about 345 kg/m² and the clean stall about 68 m/s.
    // One panel a side on the cockpit 1.2 m further forward was stable only while the model left out the
    // downwash (40 % of the chord unstable once it was in); moved aft on its own it trimmed with no tail
    // lift and loaded 610 kg/m² on the wing, a clean stall about 91 m/s.
    // With SAS on, the angle-of-attack protection (aoa-protection.ts) keeps full stick short of the stall.
    for (const side of [1, -1]) {
      // The aileron is hung on the outer panel, as on a real wing, with the most arm to roll the craft (on
      // the inner panel it rolled the two-panel wing at under half the rate). It is hung on the level
      // panel, which is then pitched: the aileron itself stays level.
      const wing = mount('wing', 1, [(side * PARTS.tank.size[0]) / 2, 0.3, 0], [side, 0, 0]),
        outer = add(
          'wing',
          [a[wing].p[0] + side * PARTS.wing.size[0], a[wing].p[1], a[wing].p[2]],
          [...a[wing].r],
          wing
        );
      mount('aileron', outer, [0.115, -0.8, 0], [0, -1, 0]);
      incidence(wing, 0.045);
      incidence(outer, 0.045);
    }
    // The tail stands square on the nacelle where the surfaces have always been along the craft, its
    // roots let into the tapering skin (a swept root flush with the taper costs the elevators the
    // authority this craft rotates with).
    for (const side of [1, -1]) {
      const tail = mount('stabilizer', 2, [side * TAIL_ROOT, -0.2, 0], [side, 0, 0], 0, 2, {shoulder: true});
      mount('elevator', tail, [0, -0.325, 0], [0, -1, 0]);
    }
    const fin = mount('stabilizer', 2, [0, -0.2, -TAIL_ROOT], [0, 0, -1], 0, 2, {shoulder: true});
    mount('rudder', fin, [0.35, -0.325, 0], [0, -1, 0]);
    add('nosegear', [0, 0.4, 2.0], [0, 0, 0], 0);
    // The mains stand 0.66 m behind the centre of mass, 26° back from it at its 1.3 m height (29° for the
    // Albatross): past the 15° that keeps a tail-down touchdown from tipping the craft onto its tail. Closer in
    // they bought no shorter run and left the parked nose gear too lightly loaded to hold the brakes.
    add('maingear', [1.05, 0.4, -0.25], [0, 0, 0], 1);
    add('maingear', [-1.05, 0.4, -0.25], [0, 0, 0], 1);
  }
  // Colossus main gear rows (m along the craft). The rearmost stands 2.9 m behind the centre of mass (30°
  // tip-back at its 5 m height): with seven rows reaching 7 m behind it the elevators could not lift the nose
  // about them until 125 m/s and the run took 2.4 km of the 1.6 km runway, and with the rearmost 3.6 m behind
  // it the full-fuel run, once the turbofans lost thrust with speed, ran 1580 m, past the runway's reserve.
  // Every row has the same springs. Rows 1 m further forward left the braked craft creeping on the runway, and
  // the wheels (2.1 m across) cannot stand closer than 2 m apart.
  const MAIN_ROWS = [-2, 0, 2, 4];
  if (kind === 'transport') {
    const r: PartVector = [Math.PI / 2, 0, 0],
      left: PartVector = [Math.PI / 2, Math.PI, 0],
      vertical: PartVector = [Math.PI / 2, Math.PI / 2, 0];
    add('transportCockpit', [0, 5, 19.2], [Math.PI / 2, Math.PI, 0]);
    const front = add('transportFuselage', [0, 5, 9.6], r),
      mid = add('transportFuselage', [0, 5, 0], r, front),
      rear = add('transportFuselage', [0, 5, -9.6], r, mid);
    add('transportTail', [0, 5, -16.8], [-Math.PI / 2, 0, 0], rear);
    const skin = (SKIN_RATIO * PARTS.transportFuselage.size[0]) / 2;
    // The horizontal tail is full size (transportTailplane, a tail volume of about 0.84; the 9 m stabilizer
    // gave 0.22 and trimmed the full-fuel approach only on flaps 2 at 82 m/s, its stabilizer at the
    // nose-up stop for the take-off). With it the wing, its engines, flaps and ailerons, stands 2.8 m further
    // forward than with the small tail: the static margin is about 13 % of the chord at full fuel with the
    // wing's downwash on the tail and the body's lift counted (15 % for the cargo craft).
    const wingZ = 2.6;
    for (const sign of [-1, 1]) {
      const sr = sign > 0 ? r : left;
      // A level high wing: its root meets the fuselage skin 2.5 m above the axis (a shoulder mount).
      const high = 2.5,
        reach = Math.sqrt(skin ** 2 - high ** 2),
        wing = mount('transportWingRoot', mid, [sign * reach, wingZ, -high], [sign, 0, 0], 0, mid, {
          shoulder: true
        });
      // 0.05 rad of incidence: 0.005 rad more than the small craft's took 70 m off the full-fuel run. More
      // (a real wing's setting and camber, about 0.1 rad) flew the fuselage level in cruise, but from 0.06 rad
      // a cargo final (acceleration guidance) went around and the rollout control held off the brakes on a
      // touchdown 1000 m along.
      incidence(wing, 0.05);
      const span = PARTS.transportWingRoot.size[0],
        outer = add('transportWing', [a[wing].p[0] + sign * span, 7.5, wingZ], a[wing].r, wing),
        joint = Math.abs(a[wing].p[0]) + span / 2;
      // Each nacelle hangs on a streamlined pylon from the wing's underside (0.42 m below its 7.5 m centre).
      const pylonTop = 7.5 - PARTS.transportWing.size[2] / 2,
        pylonY = pylonTop - PARTS.pylonFaired.size[2] / 2,
        jetY = pylonTop - PARTS.pylonFaired.size[2] - PARTS.transportJet.size[0] / 2;
      for (const x of [8, 16, 24]) {
        const pylon = add('pylonFaired', [sign * x, pylonY, wingZ], r, x < joint ? wing : outer);
        add('transportJet', [sign * x, jetY, wingZ], r, pylon);
      }
      // The inner aileron is a flaperon (as on the 787), drooping with a slotted flap inboard of it.
      for (const x of [10.6, 20.6, 26.6])
        add(
          x < joint ? 'flaperonLarge' : 'aileronLarge',
          [sign * x, 7.5, wingZ - 5.4],
          sr,
          x < joint ? wing : outer
        );
      add('flapLarge', [sign * 4.4, 7.5, wingZ - 5.4], sr, wing);
      const tail = add('transportTailplane', [sign * 7.65, 6, -13.6375], sr, rear);
      add('transportTailElevator', [sign * 7.65, 6, -18.1], sr, tail);
      const fin = add('transportStabilizer', [sign * 8, 10, -12.5], vertical, tail);
      add('rudderLarge', [sign * 8, 10, -14.7], vertical, fin);
      for (const z of MAIN_ROWS)
        for (const x of [3.2, 4.25]) add('maingearLarge', [sign * x, 1.05, z], [0, 0, 0], mid);
      for (const z of [15, 17]) add('nosegearLarge', [sign * 0.65, 1.05, z], [0, 0, 0], front);
    }
  }
  if (kind === 'courier') {
    add('probe', [0, 1.6, -1.345]);
    add('solar', [0, 1.6 + PARTS.probe.size[1] / 2 + PARTS.solar.size[2] / 2, -1.345], [-Math.PI / 2, 0, 0]);
    // The first stage: the first Space sets the station down.
    const sep = add('decoupler', [0, 1.6, -0.61], [Math.PI / 2, 0, 0], 0);
    const chassis = add('truss', [0, 0.9, 0], [0, 0, 0], sep);
    add('truss', [0, 0.9, 1], [0, 0, 0], chassis);
    add('probe', [0, 1.6, 0.5], [0, 0, 0], chassis);
    // The wide track keeps the courier upright in a full steering correction at cruising speed: the
    // wheels stand off the frames on drawn struts.
    for (const x of [-1.2, 1.2])
      for (const z of [-0.6, 1.6]) {
        const i = add('wheel', [x, 0.4, z], [0, 0, 0], chassis);
        if (z < 0) a[i].steeringEnabled = false;
      }
    add('battery', [0, 1.25, -1.345], [0, 0, 0], 0);
    for (const p of a) if (p.type === 'probe') p.reactionEnabled = false;
  }
  if (kind === 'rover') {
    add('truss', [0, 0.9, 0]);
    add('truss', [0, 0.9, 1], [0, 0, 0]);
    add('probe', [0, 1.6, 0.5], [0, 0, 0]);
    // Hubs on the frame's side faces.
    for (const x of [-0.67, 0.67])
      for (const z of [-0.4, 1.4]) {
        const i = add('wheel', [x, 0.4, z], [0, 0, 0], z < 0.5 ? 0 : 1);
        a[i].attachment = {mode: 'surface'};
        if (z < 0.5) a[i].steeringEnabled = false;
      }
    add('solar', [0, 1.6 + PARTS.probe.size[1] / 2 + PARTS.solar.size[2] / 2, 0.3], [-Math.PI / 2, 0, 0], 2);
  }
  // Marine parts lie with +Y forward and +Z up.
  const afloat: PartVector = [Math.PI / 2, Math.PI, 0];
  if (kind === 'boat' || kind === 'sub') {
    const r: PartVector = [Math.PI / 2, 0, 0];
    add('cockpit', [0, 1, 1], r);
    add('truss', [0, 0.8, -0.5]);
    // Decks up, keels down, their inner sides against the frame.
    if (kind === 'boat') for (const x of [-1, 1]) add('pontoon', [x, 0.3, 0], afloat, 1);
    add('propeller', [0, -0.15, -1.7], r, 1);
    // A rudder in the screw's wash, deep enough to stay in the water at the waterline: A/D turn. (Hinged
    // on the screw's pod, 0.55 m further forward, it heels the boat more than 10 degrees in a turn.)
    if (kind === 'boat') add('rudder', [0, -0.3, -2.2], [Math.PI / 2, Math.PI / 2, 0], 1);
    if (kind === 'sub') {
      add('ballast', [-0.65, 0.3, -0.3], r, 1);
      add('ballast', [0.65, 0.3, -0.3], r, 1);
      // A rudder behind the screw, low enough to stay in the water when surfaced: A/D turn.
      add('rudder', [0, -0.25, -2.65], [Math.PI / 2, Math.PI / 2, 0], 1);
      // Bow and stern planes: W/S and SAS hold the pitch, also when fully flooded. Equal arms
      // fore and aft keep the trim and cancel their drag moments while the hull rises or sinks.
      for (const [z, parent] of [
        [1.6, 0],
        [-1.6, 1]
      ]) {
        add('elevator', [0.95, -0.15, z], r, parent);
        add('elevator', [-0.95, -0.15, z], [Math.PI / 2, Math.PI, 0], parent);
      }
    }
  }
  if (kind === 'sub')
    for (const p of a) {
      if (p.type === 'cockpit') p.p = [0, 0, 0.3];
      // The buoyant frame sits a little aft to trim the rudder's weight at the stern when submerged.
      if (p.type === 'truss') p.p = [0, 1.2, -0.15];
      // The screw sits a little lower so that it keeps its surfaced thrust while the planes hold the hull level.
      if (p.type === 'propeller') p.p = [0, 0, -2.1];
      if (p.type === 'ballast') p.p = [Math.sign(p.p[0]) * 1.3, 0.2, 0];
    }
  if (['plane', 'boat', 'sub'].includes(kind)) {
    a[0].r = [Math.PI / 2, Math.PI, 0];
  }
  if (kind === 'boat-large') {
    // A catamaran: the bridge spans the decks of two one-piece hulls, each with a ballast keel, and one
    // steerable screw sits on the centreline at the stern.
    const bridge = add('deckhouse', [0, 4.7, 1], afloat),
      hulls = [1, -1].map(side => mount('hullLarge', bridge, [side * 2, 0, -1.5], [0, 0, -1]));
    for (const hull of hulls) mount('keel', hull, [0, 0, -1.6], [0, 0, -1]);
    // The screw hangs from the lower edge of the transom, deep enough to stay in the water: 1 m higher,
    // it straddled the waterline, drove only when the stern dipped and kept the hull pitching 2 degrees
    // either way at rest and under way. Its 384 kN pushed under would pitch the 26 t hull over; a fifth
    // of it gives about 13 m/s, a fast ferry's speed.
    a[mount('propellerLarge', hulls[0], [-2, -6, -1.6], [0, -1, 0])].thrustLimit = 0.2;
  }
  if (kind === 'sub-large') {
    // Pressure hulls in a row behind a crewed bow, a sail amidships, planes fore and aft and a steerable
    // screw on the stern cone.
    const mid = add('pressureHull', [0, 1.25, 0], afloat),
      fore = stack('pressureHull', mid, 1),
      aft = stack('pressureHull', mid, -1),
      neck = stack('adapterLarge', fore, 1);
    stack('cockpit', neck, 1);
    const stern = stack('adapterLarge', aft, -1, 0, true);
    // The screw's 384 kN is a harbour tug's bollard pull and drove this 49 t hull at 53 m/s. Limited to a
    // quarter (96 kN) it gives about 14 m/s surfaced and 10 m/s submerged, a real submarine's speeds. Set
    // 0.4 m above the axis, its thrust line cancels the hull's bow-up moment under power.
    a[mount('propellerLarge', stern, [0, 0.5, 0.4], [0, 1, 0])].thrustLimit = 0.25;
    mount('sail', mid, [0, 0, 1], [0, 0, 1]);
    for (const hull of [fore, aft])
      for (const side of [1, -1]) mount('elevator', hull, [side, 0, 0], [side, 0, 0]);
  }
  if (kind === 'plane-large') {
    const base = 'plane',
      s = 3;
    const mapping: Record<string, PartType> = {
      cockpit: 'cockpitLarge',
      tank: 'fuselageLarge',
      jet: 'jetLarge',
      wing: 'wingLarge',
      stabilizer: 'stabilizerLarge',
      elevator: 'elevatorLarge',
      // Its ailerons span most of the wing's trailing edge and leave no room for a flap: they droop
      // with the flap setting as flaperons.
      aileron: 'flaperonLarge',
      rudder: 'rudderLarge',
      nosegear: 'nosegearLarge',
      maingear: 'maingearLarge'
    };
    a = stockPreset(base).filter(p => p.type in mapping);
    for (const p of a) {
      p.type = mapping[p.type];
      p.p = [p.p[0] * s, p.p[1] * s, p.p[2] * s];
    }
    // A low wing of two panels a side, its roots on the fuselage's skin 1.5 m below the axis: at the axis it
    // would pass through the engines beside the fuselage. Low, it clears their nacelles and stands over the
    // main gear, its quarter chord near the centre of mass. The static margin is about 12 % of the chord
    // with the downwash and the body's lift, the tail volume about 0.92, the wing loading about 350 kg/m²
    // and the clean stall about 69 m/s.
    a = a.filter(p => p.type !== 'wingLarge' && p.type !== 'flaperonLarge');
    {
      const body = a.findIndex(p => p.type === 'fuselageLarge'),
        drop = 1.5,
        reach = Math.sqrt(((SKIN_RATIO * PARTS.fuselageLarge.size[0]) / 2) ** 2 - drop ** 2);
      for (const side of [1, -1]) {
        const wing = mount('wingLarge', body, [side * reach, 0.8, drop], [side, 0, 0], 0, body, {
          shoulder: true
        });
        mount('flaperonLarge', wing, [0.345, -2.4, 0], [0, -1, 0]);
        incidence(wing, 0.045);
        add(
          'wingLarge',
          [a[wing].p[0] + side * PARTS.wingLarge.size[0], a[wing].p[1], a[wing].p[2]],
          [...a[wing].r],
          wing
        );
      }
    }
    {
      const engine = presetPart(a, p => p.type === 'jetLarge');
      // The engines stand against the fuselage on its axis, the thrust line through the centre of mass: 1.2 m
      // lower, their thrust pitched the nose up harder than the elevators can push it down near the stall
      // (a deflected elevator stalls first), and the craft pitched up past the stall on lifting off.
      const side = PARTS.fuselageLarge.size[0] / 2 + PARTS.jetLarge.size[0] / 2;
      engine.p = [side, 3.9, -1.2];
      a.push(part('jetLarge', [-side, 3.9, -1.2], [...engine.r], engine.parent, engine.stage));
      // With the engines beside the fuselage its end is closed by a tail cone of the fuselage's own diameter,
      // and the tail stands on it (turned about: the cone's narrow end points aft). An adapter to a 2.5 m cone
      // closed it before; the body drag sampled the adapter's narrow end over its whole 3.75 m face and charged
      // the uncovered corners base drag (0.44 m² of the craft's 3.8 m² at full thrust).
      a = a.filter(p => !['stabilizerLarge', 'elevatorLarge', 'rudderLarge'].includes(p.type));
      const body = a.findIndex(p => p.type === 'fuselageLarge'),
        aft: PartVector = [-Math.PI / 2, 0, 0],
        end = a[body].p[2] - PARTS.fuselageLarge.size[1] / 2,
        cone = add('tailConeLarge', [0, a[body].p[1], end - PARTS.tailConeLarge.size[1] / 2], aft, body);
      // Level and unswept like the small craft's, its roots let into the cone at this radius (its skin
      // stands 1.06 m out there).
      const root = 0.9,
        level = {turn: Math.PI, shoulder: true};
      // The stabilizers are rigged 3° leading edge up about their rear spar, the elevators with them, so
      // the trimmable stabilizer's travel (+4° to -12°, stabilizer-trim.ts) brackets every trim the craft
      // flies with room to spare, full fuel to a quarter: about -2° to -3.5° on the flapped approach and -3.5°
      // at full fuel for take-off (landing-trim.ts, with the wing's downwash). The 6 m tail raises the nose
      // at about 81 m/s, 1.2 times the clean stall; the 5.4 m one it replaced stalled short of it below
      // 90 m/s.
      const rig = (tail: number, elevator: number, angle: number) => {
        const pivot = new T.Vector3(0, -PARTS.tailplaneLarge.size[1] / 2, 0)
            .applyEuler(new T.Euler(...a[tail].r))
            .add(new T.Vector3(...a[tail].p)),
          turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -angle);
        for (const i of [tail, elevator]) {
          const at = new T.Vector3(...a[i].p).sub(pivot).applyQuaternion(turn).add(pivot);
          a[i].p = [at.x, at.y, at.z];
          incidence(i, angle);
        }
      };
      for (const side of [1, -1]) {
        const tail = mount('tailplaneLarge', cone, [side * root, 0, 0], [side, 0, 0], 0, cone, level),
          hinge = -PARTS.tailplaneLarge.size[1] / 2;
        rig(tail, mount('tailElevatorLarge', tail, [0, hinge, 0], [0, -1, 0]), (3 * Math.PI) / 180);
      }
      const fin = mount('stabilizerLarge', cone, [0, 0, root], [0, 0, 1], 0, cone, level);
      mount('rudderLarge', fin, [1.05, -0.975, 0], [0, -1, 0]);
    }
  }
  if (kind === 'transport-cargo') {
    a = stockPreset('transport');
    const bay = presetPart(a, p => p.type === 'transportFuselage' && p.p[2] === 0);
    bay.type = 'cargoBay';
    bay.r = [Math.PI / 2, 0, 0];
    // Belly doors clear the high wing. A payload let go in flight falls out slower than the wind carries it aft
    // (cargo-drop.ts): it hangs from the bay's front mount, on a rack that ends just above the doors, so that it
    // is below the fuselage before it reaches the bay's rear wall.
    const front = 7,
      rack = 3,
      forward = nodes(typeOnly('cargoBay'))[front][1],
      ceiling = 5 - nodes(typeOnly('cargoBay'))[front][2];
    let mount = bay.id;
    for (let i = 0; i < rack; i++) {
      const frame = part('truss', [0, ceiling - 0.5 - i, forward], [Math.PI, 0, 0], mount);
      frame.attachment = {mode: 'node', parentNode: i ? 0 : front, ownNode: 1};
      a.push(frame);
      mount = frame.id;
    }
    const lab = stockPreset('cargo-lab'),
      source = lab[0];
    const payload = lab.filter(p => p.id !== source.id && (p.parent !== source.id || p.type === 'decoupler'));
    for (const p of payload) {
      const [x, y, z] = p.p;
      p.p = [x, 5 - z - rack, y + forward];
      p.r = [p.r[0] + Math.PI / 2, p.r[1], p.r[2]];
      if (p.parent === source.id) {
        p.parent = mount;
        p.attachment = {mode: 'node', parentNode: 0, ownNode: 1};
      }
    }
    a.push(...payload);
  }
  if (kind === 'cargo-lab') {
    const bay = add('cargoBay', [0, 0, 0]);
    add('probe', [0, 5, 0], [0, 0, 0], bay);
    const ring = add('decoupler', [0, 0, -2.19], [Math.PI / 2, 0, 0], bay, 1);
    a[ring].attachment = {mode: 'node', parentNode: 6, ownNode: 1};
    const payload = add('probe', [0, 0, -1.88], [Math.PI / 2, 0, 0], ring);
    add('battery', [0, 0, -1.53], [Math.PI / 2, 0, 0], payload);
    for (const x of [-0.85, 0.85]) add('solar', [x, 0, -1.88], [0, 0, 0], payload);
  }
  return a;
}
