// What a design will do, before it is flown: how hard its surfaces can be pulled before one breaks, at what speed it
// leaves the runway, and how it lies in the water. From the same forces as the flight, at rest and at sea level. Pure.
import * as T from 'three';
import {spec} from './catalog.js';
import {
  aeroPoint,
  controlDeflection,
  craftSurfaceForces,
  partCenter,
  partMass,
  partRotation,
  type ControlPart,
  type MassPart
} from './aero.js';
import {WATER_DENSITY, displacedVolume, submergedFraction} from './buoyancy.js';
import {waterPoints} from './water-loads.js';
import {engineMaxThrust} from './resources.js';
import {wingAspects, type AspectPart} from './wing-aspect.js';

export type FigurePart = AspectPart &
  ControlPart &
  MassPart & {id: string; parent?: string | null; stage?: number; thrustLimit?: number};
/** The body's own force and moment about the centre of mass, for a flow in the craft's axes (body-drag.ts). */
export type BodyForce = (
  flow: T.Vector3,
  density: number,
  soundSpeed: number
) => {force: T.Vector3; moment: T.Vector3};

const RAD = Math.PI / 180,
  AIR = 1.225,
  SOUND = 340,
  GRAVITY = 9.81,
  /** Lift coefficient of a wing just before it stalls. */
  MOST_LIFT = 1.1,
  /** Speed (m/s) at which the forces are found; they grow with its square. */
  PROBE = 80;
/** Velocity of the craft in its own axes, moving level with its nose `alpha` (rad) up. */
const flowAt = (alpha: number, speed = PROBE) =>
  new T.Vector3(0, -Math.sin(alpha), Math.cos(alpha)).multiplyScalar(speed);

export interface Weight {
  mass: number;
  com: T.Vector3;
}
export function weightOf(parts: readonly FigurePart[]): Weight {
  const com = new T.Vector3();
  let mass = 0;
  for (const p of parts) {
    const m = partMass(p, 1);
    mass += m;
    com.addScaledVector(partCenter(p), m);
  }
  return {mass, com: com.divideScalar(mass || 1)};
}

export interface Strength {
  /** Speed (m/s) from which a full pull at sea level breaks the craft. */
  speed: number;
  /** The load (g) at which it breaks. */
  load: number;
  /** The surface that goes first. */
  weakest: string;
}
/** How hard the craft can be pulled; null without wings. */
export function strengthOf(parts: readonly FigurePart[], {mass, com}: Weight): Strength | null {
  if (!parts.some(p => spec(p).wing) || !mass) return null;
  const aspects = wingAspects(parts);
  let most = 0,
    weakest = '',
    lift = 0;
  for (const pull of [0, -1])
    for (let degrees = 2; degrees <= 18; degrees += 2) {
      const flow = flowAt(degrees * RAD),
        up = new T.Vector3(0, flow.z, -flow.y).normalize(),
        forces = craftSurfaceForces(parts, {
          velocity: flow,
          density: AIR,
          soundSpeed: SOUND,
          aspects,
          deflection: p => controlDeflection(p, com, {pitch: pull})
        });
      let share = 0,
        id = '',
        sum = 0;
      for (const p of parts) {
        const d = spec(p),
          force = forces.get(p.id)?.force;
        if (!d.wing || !force) continue;
        sum += force.dot(up);
        const own = force.length() / (d.wing * (d.breakPressure ?? 60000));
        // (Lane F: a shaped control surface gives way before it breaks, wing-section.ts.)
        if (p.parent && own > share && d.shape?.kind !== 'cut') {
          share = own;
          id = p.id;
        }
      }
      if (share > most) {
        most = share;
        weakest = id;
        lift = sum;
      }
    }
  if (!most) return null;
  return {speed: PROBE / Math.sqrt(most), load: Math.max(0, lift) / most / (mass * GRAVITY), weakest};
}

export interface LiftOff {
  /** Speed (m/s) at which it leaves the runway with the stick held back. */
  speed: number;
  /** What it waits for: the wing's lift, or the tail's strength to raise the nose. */
  limit: 'lift' | 'nose';
}
/** The engines that push it along the runway: those of the lowest stage that has any. */
function thrustsOf(parts: readonly FigurePart[]): {point: T.Vector3; force: T.Vector3}[] {
  const engines = parts.filter(p => (spec(p).thrust ?? 0) > 0 && spec(p).thrustMedium !== 'water'),
    first = Math.min(...engines.map(p => p.stage ?? 0));
  return engines
    .filter(p => (p.stage ?? 0) === first)
    .map(p => ({
      point: new T.Vector3(...p.p),
      force: new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)).multiplyScalar(engineMaxThrust(p))
    }));
}
const wheelFoot = (p: FigurePart) => {
  const [, y, z] = spec(p).size;
  return new T.Vector3(...p.p).setY(p.p[1] - Math.min(y, z) / 2);
};
/**
 * The take-off of a craft on wheels: `none` when it never leaves the ground (the nose does not come up, or the wing does
 * not carry it below 250 m/s), null for a craft that has no wheels or wings to take off with.
 */
export function liftOffOf(
  parts: readonly FigurePart[],
  {mass, com}: Weight,
  body?: BodyForce
): LiftOff | 'none' | null {
  const wheels = parts.filter(p => spec(p).wheel).map(wheelFoot),
    behind = wheels.filter(w => w.z < com.z).sort((a, b) => a.z - b.z)[0],
    ahead = wheels.filter(w => w.z >= com.z).sort((a, b) => b.z - a.z)[0];
  if (!behind || !ahead || !parts.some(p => spec(p).wing) || !mass) return null;
  const thrusts = thrustsOf(parts);
  if (!thrusts.length) return null;
  const aspects = wingAspects(parts),
    weight = mass * GRAVITY,
    // On its wheels the craft stands with its nose this far up.
    stand = Math.atan2(behind.y - ahead.y, ahead.z - behind.z);
  /** Force per square of the speed, and moment about the main wheels, at an angle of attack with the stick back. */
  const air = (alpha: number) => {
    const flow = flowAt(alpha),
      force = new T.Vector3(),
      moment = new T.Vector3(),
      forces = craftSurfaceForces(parts, {
        velocity: flow,
        density: AIR,
        soundSpeed: SOUND,
        aspects,
        deflection: p => controlDeflection(p, com, {pitch: -1})
      });
    for (const p of parts) {
      const f = forces.get(p.id)?.force;
      if (!f) continue;
      force.add(f);
      moment.add(aeroPoint(p).sub(behind).cross(f));
    }
    const hull = body?.(flow, AIR, SOUND);
    if (hull) {
      force.add(hull.force);
      moment.add(hull.moment).add(com.clone().sub(behind).cross(hull.force));
    }
    // What pushes along the runway also speeds the craft up: that acts at the centre of mass.
    const way = flow.clone().normalize();
    moment.sub(
      com
        .clone()
        .sub(behind)
        .cross(way.multiplyScalar(force.dot(way)))
    );
    return {
      lift: force.dot(new T.Vector3(0, flow.z, -flow.y).normalize()) / PROBE ** 2,
      moment: moment.x / PROBE ** 2
    };
  };
  const upAt = (alpha: number) => new T.Vector3(0, Math.cos(alpha), Math.sin(alpha)),
    push = thrusts.reduce((sum, t) => sum.add(t.force), new T.Vector3()),
    // (A turn about +X lowers the nose.)
    // The reaction wheels of a cockpit help.
    turning = parts.reduce((sum, p) => sum + (spec(p).reactionTorque ?? 0), 0),
    // Along the runway the thrust speeds the craft up, which acts at the centre of mass.
    runway = flowAt(stand, 1),
    inertia = runway.clone().multiplyScalar(push.dot(runway)),
    lowers =
      thrusts.reduce((sum, t) => sum + t.point.clone().sub(behind).cross(t.force).x, 0) +
      com.clone().sub(behind).cross(upAt(stand).multiplyScalar(-weight).sub(inertia)).x -
      turning,
    raising = -air(stand).moment,
    nose = lowers <= 0 ? 0 : raising > 0 ? Math.sqrt(lowers / raising) : Infinity;
  // Up to where the tail meets the runway, and no farther than a wing goes on lifting.
  let turn = 13 * RAD - stand;
  for (const p of parts) {
    if (spec(p).wheel) continue;
    const e = new T.Matrix4().makeRotationFromQuaternion(partRotation(p)).elements,
      [x, y, z] = spec(p).size,
      high = (Math.abs(e[1]) * x + Math.abs(e[5]) * y + Math.abs(e[9]) * z) / 2,
      deep = (Math.abs(e[2]) * x + Math.abs(e[6]) * y + Math.abs(e[10]) * z) / 2,
      back = behind.z - (p.p[2] - deep);
    if (back > 0.2) turn = Math.min(turn, Math.atan2(p.p[1] - high - behind.y, back) - stand);
  }
  const alpha = stand + Math.max(0, turn),
    carries = air(alpha).lift,
    left = weight - push.dot(upAt(alpha)),
    fly = left <= 0 ? 0 : carries > 0 ? Math.sqrt(left / carries) : Infinity,
    // While the nose comes up the craft gathers another tenth.
    speed = Math.max(1.1 * nose, fly);
  return speed > 250 ? 'none' : {speed, limit: nose > fly ? 'nose' : 'lift'};
}

/**
 * What turns the nose back into the wind against what turns it away, at a small slip: below 1 a slip
 * grows by itself, and the further below the faster. Null for one that has nothing on its sides to be turned by.
 */
export function yawHoldOf(parts: readonly FigurePart[], {com}: Weight, body: BodyForce): number | null {
  const slip = 3 * RAD;
  let least = Infinity;
  // With the nose up as well: a long body turns away harder then.
  for (const alpha of [0, 10 * RAD]) {
    const flow = new T.Vector3(Math.sin(slip), -Math.sin(alpha), Math.cos(alpha)).multiplyScalar(PROBE),
      forces = craftSurfaceForces(parts, {velocity: flow, density: AIR, soundSpeed: SOUND});
    let back = 0,
      away = Math.max(0, -body(flow, AIR, SOUND).moment.y);
    for (const p of parts) {
      const f = forces.get(p.id)?.force;
      if (!f) continue;
      const turn = aeroPoint(p).sub(com).cross(f).y;
      if (turn > 0) back += turn;
      else away -= turn;
    }
    if (away > 0) least = Math.min(least, back / away);
  }
  return least < Infinity ? least : null;
}
export interface Sides {
  /** How far (m) the lift of level flight acts beside the centre of mass, to the left positive: there it rolls to the right. */
  offset: number;
  /** The same as a share of the span. */
  share: number;
  /** Level wing area (m²) on each side. */
  left: number;
  right: number;
}
/** Whether both sides carry alike; null without a level surface. */
export function sidesOf(parts: readonly FigurePart[], {com}: Weight): Sides | null {
  const flow = flowAt(3 * RAD),
    up = new T.Vector3(0, flow.z, -flow.y).normalize(),
    forces = craftSurfaceForces(parts, {velocity: flow, density: AIR, soundSpeed: SOUND});
  let lift = 0,
    roll = 0,
    left = 0,
    right = 0,
    low = Infinity,
    high = -Infinity;
  for (const p of parts) {
    const force = forces.get(p.id)?.force,
      level = new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2;
    if (!force || level < 0.3) continue;
    const at = aeroPoint(p),
      area = (spec(p).wing ?? 0) * level;
    lift += force.dot(up);
    roll += (at.x - com.x) * force.dot(up);
    low = Math.min(low, at.x);
    high = Math.max(high, at.x);
    if (at.x > 0) left += area;
    else right += area;
  }
  if (!(lift > 0)) return null;
  // (The lift acts about half way out on each side.)
  const span = Math.max(1, 2 * (high - low));
  return {offset: roll / lift, share: roll / lift / span, left, right};
}
/** Slowest speed (m/s) at which its level surfaces carry the craft without flaps; Infinity without any. */
export function slowestOf(parts: readonly FigurePart[], {mass}: Weight): number {
  const area = parts.reduce(
    (sum, p) => sum + (spec(p).wing ?? 0) * new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p)).y ** 2,
    0
  );
  return area > 0 ? Math.sqrt((2 * mass * GRAVITY) / (AIR * area * MOST_LIFT)) : Infinity;
}
/** Wheels of an aircraft that do not roll straight ahead, with the angle (rad) each is out by, about the vertical. */
export function crookedWheels(parts: readonly FigurePart[]): {id: string; angle: number}[] {
  return parts.flatMap(p => {
    if (!spec(p).wheel || spec(p).arm) return [];
    const way = new T.Vector3(0, 0, 1).applyQuaternion(partRotation(p));
    if (Math.hypot(way.x, way.z) < 0.5) return [];
    // (It rolls either way: only the line counts.)
    let angle = Math.atan2(way.x, way.z);
    if (Math.abs(angle) > Math.PI / 2) angle -= Math.sign(angle) * Math.PI;
    return Math.abs(angle) > 0.4 * RAD && Math.abs(angle) < 30 * RAD ? [{id: p.id, angle}] : [];
  });
}

/** How far (rad) a craft can lean on its wheels before it falls: to a side, onto its tail, onto its nose. */
export interface Stance {
  side: number;
  back: number;
  fore: number;
}
/** How a craft stands on its wheels; null with fewer than three, or all in a line. */
export function stanceOf(parts: readonly FigurePart[], {com}: Weight): Stance | null {
  const wheels = parts.filter(p => spec(p).wheel),
    ground = Math.min(...wheels.map(p => p.p[1] - spec(p).size[1] / 2)),
    lean: Stance = {side: Infinity, back: Infinity, fore: Infinity};
  // Over each line between two wheels that has all others on one side.
  for (const {p: a} of wheels)
    for (const {p: b} of wheels) {
      const x = b[2] - a[2],
        z = a[0] - b[0],
        long = Math.hypot(x, z);
      if (long < 0.05) continue;
      const out = (q: readonly number[]) => ((q[0] - a[0]) * x + (q[2] - a[2]) * z) / long;
      if (wheels.some(({p}) => out(p) > 1e-3) || wheels.every(({p}) => out(p) > -1e-3)) continue;
      const way = Math.abs(x / long) > 0.5 ? 'side' : z < 0 ? 'back' : 'fore';
      lean[way] = Math.min(lean[way], Math.atan2(-out(com.toArray()), com.y - ground));
    }
  return lean.side < Infinity ? lean : null;
}

export interface Waterline {
  /** Up in the craft's axes as it floats at rest, and the height of the water's surface along it from the origin. */
  up: T.Vector3;
  level: number;
  /** Lean to a side and of the bow (rad), always positive. */
  heel: number;
  trim: number;
  /** Share of its floating volume that is under water. */
  sunk: number;
  /** Water engines whose screw stands in the air. */
  dry: string[];
}
/** Whether anything under the water turns the craft to a side: a rudder, or a screw that swings. */
export function steersInWater(parts: readonly FigurePart[], {com}: Weight, {up, level}: Waterline): boolean {
  return parts.some(p => {
    const d = spec(p);
    if (new T.Vector3(...p.p).dot(up) > level + d.size[1] / 2) return false;
    return (
      (d.thrustMedium === 'water' && !!d.gimbal) ||
      (!!d.wing && Math.abs(controlDeflection(p, com, {yaw: 1})) > 0.02)
    );
  });
}
/** How the craft lies in still water; 'sinks' when it is heavier than the water it can displace. */
export function waterlineOf(parts: readonly FigurePart[], weight: Weight): Waterline | 'sinks' | null {
  const work = afloatOf(parts, weight);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
/** The same a step at a time (lane D): a ship's takes a hundred rounds. */
export function* afloatOf(
  parts: readonly FigurePart[],
  {mass, com}: Weight
): Generator<void, Waterline | 'sinks' | null> {
  if (!mass) return null;
  // The flight's own samples of a part's volume.
  const samples = parts.flatMap(p => {
      const d = spec(p),
        turn = partRotation(p).invert();
      return waterPoints(p).map((point, _, {length}) => ({
        point,
        size: d.size,
        turn,
        lift: (displacedVolume(p) / length) * WATER_DENSITY
      }));
    }),
    most = samples.reduce((sum, s) => sum + s.lift, 0);
  if (most <= mass) return 'sinks';
  const wet = (s: (typeof samples)[number], up: T.Vector3, level: number) => {
      const u = up.clone().applyQuaternion(s.turn),
        extent = Math.hypot(u.x * s.size[0], u.y * s.size[1], u.z * s.size[2]) / 2;
      return submergedFraction(s.point.dot(up) - level, extent) * s.lift;
    },
    /** The surface at which it displaces its own weight. */
    floatAt = (up: T.Vector3) => {
      let low = -1e3,
        high = 1e3;
      for (let i = 0; i < 40; i++) {
        const level = (low + high) / 2;
        if (samples.reduce((sum, s) => sum + wet(s, up, level), 0) < mass) low = level;
        else high = level;
      }
      return (low + high) / 2;
    },
    reach = Math.max(1, ...samples.map(s => s.point.distanceTo(com)));
  // A touch out of true, so that a craft that will roll over does.
  let up = new T.Vector3(0.03, 1, 0.005).normalize(),
    level = floatAt(up),
    step = 0.6;
  for (let i = 0; i < 160; i++) {
    yield;
    const torque = new T.Vector3();
    for (const s of samples)
      torque.add(
        s.point
          .clone()
          .sub(com)
          .cross(up)
          .multiplyScalar(wet(s, up, level))
      );
    // The craft turns with the torque: the water's up turns the other way in its axes.
    const lean = torque.divideScalar(mass * reach);
    if (lean.length() < 1e-5) break;
    const next = up.clone().sub(lean.clone().multiplyScalar(step).cross(up)).normalize();
    up = next;
    level = floatAt(up);
    step = Math.max(0.15, step * 0.99);
  }
  const under = samples.reduce((sum, s) => sum + wet(s, up, level), 0);
  return {
    up,
    level,
    heel: Math.abs(Math.atan2(up.x, up.y)),
    trim: Math.abs(Math.asin(T.MathUtils.clamp(up.z, -1, 1))),
    sunk: under / most,
    dry: parts
      .filter(p => spec(p).thrustMedium === 'water' && new T.Vector3(...p.p).dot(up) > level)
      .map(p => p.id)
  };
}

export interface RudderStrength {
  /** Speed (m/s) through the water from which one of them breaks hard over; Infinity when none ever does. */
  speed: number;
  weakest: string;
}
/** (Lane F.) How fast the rudders and fins under water can be put hard over; null without any. */
export function rudderStrengthOf(
  parts: readonly FigurePart[],
  {com}: Weight,
  {up, level}: Pick<Waterline, 'up' | 'level'>
): RudderStrength | null {
  // As in the flight a surface feels water for the share of it that is under.
  const under = (p: FigurePart) => {
      const u = up.clone().applyQuaternion(partRotation(p).invert()),
        [w, h, d] = spec(p).size;
      return submergedFraction(aeroPoint(p).dot(up) - level, Math.hypot(u.x * w, u.y * h, u.z * d) / 2);
    },
    wet = parts
      .filter(p => spec(p).wing && p.parent)
      .map(p => ({p, share: under(p)}))
      .filter(({share}) => share > 0);
  if (!wet.length) return null;
  const aspects = wingAspects(parts);
  let most = 0,
    weakest = wet[0].p.id;
  for (const slip of [-0.15, 0, 0.15])
    for (const stick of [{yaw: 1}, {yaw: -1}, {pitch: 1}, {pitch: -1}]) {
      const forces = craftSurfaceForces(parts, {
        velocity: new T.Vector3(Math.sin(slip), 0, Math.cos(slip)).multiplyScalar(PROBE),
        density: WATER_DENSITY,
        soundSpeed: Infinity,
        aspects,
        deflection: p => controlDeflection(p, com, stick)
      });
      for (const {p, share: water} of wet) {
        const d = spec(p),
          share =
            (water * (forces.get(p.id)?.force.length() ?? 0)) / ((d.wing ?? 1) * (d.breakPressure ?? 60000));
        if (share <= most) continue;
        most = share;
        weakest = p.id;
      }
    }
  return {speed: most ? PROBE / Math.sqrt(most) : Infinity, weakest};
}
/** (Lane F.) Parts that stand in the disc a screw of the craft turns in, each with the screw it fouls. */
export function fouledScrews(parts: readonly FigurePart[]): {part: string; screw: string}[] {
  const found: {part: string; screw: string}[] = [];
  for (const screw of parts) {
    const s = spec(screw);
    if (s.thrustMedium !== 'water') continue;
    const [across, thick] = s.size,
      toScrew = partRotation(screw).invert(),
      middle = new T.Vector3(...screw.p);
    for (const p of parts) {
      if (p === screw || !spec(p).wing) continue;
      const turn = partRotation(p),
        [w, h] = spec(p).size;
      let hit = false;
      // The panel of a rudder or a fin, looked at on a grid.
      for (let i = 0; i <= 8 && !hit; i++)
        for (let j = 0; j <= 8 && !hit; j++) {
          const at = new T.Vector3((i / 8 - 0.5) * w, (j / 8 - 0.5) * h, 0)
            .applyQuaternion(turn)
            .add(new T.Vector3(...p.p))
            .sub(middle)
            .applyQuaternion(toScrew);
          hit = Math.abs(at.y) < thick / 2 && Math.hypot(at.x, at.z) < across / 2;
        }
      if (hit) found.push({part: p.id, screw: screw.id});
    }
  }
  return found;
}
