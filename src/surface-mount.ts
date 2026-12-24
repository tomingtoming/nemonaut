// Surface mounting maths on part definitions alone, so that the catalogue's own example craft are built by
// the rules the workshop places parts with (placement-poses.ts wraps these for parts). The convention is
// documented at `surfaceMount` in catalog.ts. No catalogue import, no import-time side effects.
import * as T from 'three';
import type {PartShape, ShellShape} from './shape.js';
import {bodySkin, shellAxis, shellSkin, wingSkin, type BodySkin, type WingSkin} from './shape-skin.js';

/**
 * The skin of a round stack body lies this fraction of its nominal radius from the axis; only the end
 * flanges reach the nominal radius (assets-source/nemonaut_family.py, skin_radius).
 */
export const SKIN_RATIO = 0.955;
/** The catalogue fields surface mounting reads (a PartDefinition satisfies it). */
export interface MountDefinition {
  size: readonly number[];
  surfaceMount?: readonly [number, number, number, number, number, number];
  surfaceUp?: readonly [number, number, number];
  surfaceEmbed?: number;
  surfaceRound?: boolean;
  surfaceUpright?: boolean;
  surfaceLevel?: 'horizontal' | 'vertical';
  surfaceCentred?: boolean;
  /** A wheel on an arm: always looking forward, its arm toward the body on either side (catalog.ts). */
  arm?: {out: number; up: number};
  bodyMount?: readonly [number, number, number, number, number, number];
  wing?: number;
  placementNode?: number;
  stackDiameters?: readonly [number | null, number | null];
  skinProfile?: readonly (readonly [number, number])[];
  decoupler?: boolean;
  /** A part with its own shape: mounts land on that surface (shape-skin.ts), not on a rule of thumb. */
  shape?: PartShape;
}
/** Whether a part stacks end to end by nature: a round catalogue body, or a shaped one. */
const stacks = (d: MountDefinition): boolean =>
  !!d.stackDiameters || d.shape?.kind === 'body' || (d.shape?.kind === 'shell' && !d.surfaceCentred);
// One transform source for the visible placement ghosts and committed parts.
export interface PlacementPose {
  pos: T.Vector3;
  q: T.Quaternion;
}
/** The part a surface placement lands on: its definition and pose in the frame the hit is given in. */
export interface SurfaceBody {
  definition: MountDefinition;
  position: T.Vector3;
  rotation: T.Quaternion;
}
/** A part's surface mount in its own frame (the convention is documented at `surfaceMount` in catalog.ts). */
export interface SurfaceMount {
  point: T.Vector3;
  /** Unit direction from the part into the surface it sits on. */
  normal: T.Vector3;
  /** Unit direction laid along the parent's axis; null keeps the shortest turn (wings and fins). */
  up: T.Vector3 | null;
  /** Depth the mounting point is buried below the surface, in metres. */
  embed: number;
}
/** A point on a parent's surface and the outward normal there. */
export interface SurfaceTarget {
  point: T.Vector3;
  normal: T.Vector3;
}
const END_CAP = 0.9,
  // cos 20°
  LEVEL_LIMIT = 0.94,
  // cos 12°
  FLAT_FACE = 0.978,
  DEGENERATE = 0.05;

/** The declared mount, or the default: round stack bodies lie alongside by their -Z side, others sit on -Y. */
export function definitionMount(d: MountDefinition): SurfaceMount {
  const embed = d.surfaceEmbed ?? 0;
  if (d.surfaceMount) {
    const [x, y, z, nx, ny, nz] = d.surfaceMount;
    return {
      point: new T.Vector3(x, y, z),
      normal: new T.Vector3(nx, ny, nz).normalize(),
      up: d.surfaceUp ? new T.Vector3(...d.surfaceUp).normalize() : null,
      embed
    };
  }
  if (d.shape?.kind === 'body') {
    // Lies alongside by its -Z side at mid length.
    return {
      point: bodySkin(d.shape).point(0, Math.PI),
      normal: new T.Vector3(0, 0, -1),
      up: new T.Vector3(0, 1, 0),
      embed
    };
  }
  if (d.stackDiameters) {
    const radius = Math.max(d.stackDiameters[0] ?? 0, d.stackDiameters[1] ?? 0) / 2;
    return {
      point: new T.Vector3(0, 0, -radius),
      normal: new T.Vector3(0, 0, -1),
      up: new T.Vector3(...(d.surfaceUp ?? [0, 1, 0])).normalize(),
      embed
    };
  }
  return {
    point: new T.Vector3(0, -d.size[1] / 2, 0),
    normal: new T.Vector3(0, -1, 0),
    up: new T.Vector3(...(d.surfaceUp ?? [0, 0, 1])).normalize(),
    embed
  };
}
/** Whether a part placed on a side node follows its surface mount instead of joining node to node. */
export function definitionMountsBySurface(d: MountDefinition): boolean {
  return d.placementNode === undefined && !!(d.surfaceMount || stacks(d));
}
/** Skin radius of a round stack body at a height in its own frame; null when the part declares no such profile. */
export function definitionSkinRadius(d: MountDefinition, y: number): number | null {
  return skinAt(d, y)?.radius ?? null;
}
/**
 * Radius of a body of revolution's skin at a height and how fast it grows with height: from the declared
 * profile ([height, radius] pairs, lowest first), or else the cone between two declared stack diameters.
 */
function skinAt(d: MountDefinition, y: number): {radius: number; slope: number} | null {
  if (d.shape?.kind === 'body') {
    const {w, h} = bodySkin(d.shape).at(y);
    return {radius: (w + h) / 4, slope: 0};
  }
  const profile = d.skinProfile;
  if (profile && profile.length > 1) {
    let i = 1;
    while (i < profile.length - 1 && y > profile[i][0]) i++;
    const [y0, r0] = profile[i - 1],
      [y1, r1] = profile[i],
      slope = (r1 - r0) / (y1 - y0);
    return {radius: r0 + slope * (T.MathUtils.clamp(y, y0, y1) - y0), slope};
  }
  const [top, bottom] = d.stackDiameters ?? [null, null];
  if (top === null || bottom === null) return null;
  const t = T.MathUtils.clamp(y / d.size[1] + 0.5, 0, 1);
  return {
    radius: (SKIN_RATIO * (bottom + (top - bottom) * t)) / 2,
    slope: (SKIN_RATIO * (top - bottom)) / 2 / d.size[1]
  };
}
/** Moves a hit onto the skin of a shaped body: an open end's face, or the skin at that height and direction. */
function bodyLanding(skin: BodySkin, p: T.Vector3, n: T.Vector3) {
  const half = skin.size[1] / 2;
  if (Math.abs(n.y) > END_CAP && !skin.capped(n.y > 0 ? 'front' : 'rear') && half - Math.abs(p.y) < 0.02) {
    n.set(0, Math.sign(n.y), 0);
    p.y = n.y * half;
    return;
  }
  const y = T.MathUtils.clamp(p.y, -half, half);
  p.y = y;
  const theta = skin.theta(p);
  skin.normal(y, theta, n);
  skin.point(y, theta, p);
}
/** The same for a shell, about its stack's axis; what is aimed at its inside keeps its place. */
function shellLanding(shape: ShellShape, p: T.Vector3, n: T.Vector3) {
  const skin = shellSkin(shape),
    axis = shellAxis(shape);
  p.x -= axis;
  if (Math.abs(skin.locate(p).out) < 0.08) bodyLanding(skin, p, n);
  p.x += axis;
}
/** The same for a wing: the upper or lower side at the place hit, its normal the chord plane's; its edges as hit. */
function wingLanding(skin: WingSkin, p: T.Vector3, n: T.Vector3) {
  const {s, x} = skin.locate(p);
  if (Math.abs(n.z) < 0.5 || s < 0 || s > 1 || x < 0 || x > 1) return;
  const up = Math.sign(n.z),
    side = up * skin.panel.hand > 0 ? 1 : -1;
  p.copy(skin.point(s, x, side));
  n.set(0, 0, up);
}
/**
 * Where a hit on a parent's mesh really attaches. A round stack body (declared diameters at both ends) is
 * replaced by its analytic skin: the point moves radially onto the cylinder or cone and the normal is the
 * exact radial one, so stringers, pads and facets cannot tilt or lift what sits there. Its end faces give
 * the exact axial normal. Other bodies of revolution keep the hit and its slope but take the azimuth of
 * the normal from the hit point. Everything else keeps the hit as it is.
 */
export function bodyTarget(parent: SurfaceBody, point: T.Vector3, normal: T.Vector3): SurfaceTarget {
  const d = parent.definition,
    inverse = parent.rotation.clone().invert(),
    p = point.clone().sub(parent.position).applyQuaternion(inverse),
    n = normal.clone().normalize().applyQuaternion(inverse),
    round = !!d.stackDiameters || !!d.skinProfile || d.surfaceRound === true;
  if (d.shape) {
    if (d.shape.kind === 'shell') shellLanding(d.shape, p, n);
    else if (d.shape.kind === 'body') bodyLanding(bodySkin(d.shape), p, n);
    else if (d.shape.kind !== 'cover') wingLanding(wingSkin(d.shape), p, n);
    return {
      point: p.applyQuaternion(parent.rotation).add(parent.position),
      normal: n.applyQuaternion(parent.rotation)
    };
  }
  if (round) {
    const half = d.size[1] / 2,
      profiled = skinAt(d, 0) !== null;
    if (Math.abs(n.y) > END_CAP) {
      n.set(0, Math.sign(n.y), 0);
      if (profiled) p.y = n.y * half;
    } else {
      const distance = Math.hypot(p.x, p.z),
        radial =
          distance > 1e-6
            ? new T.Vector3(p.x / distance, 0, p.z / distance)
            : new T.Vector3(n.x, 0, n.z).normalize();
      if (profiled) {
        p.y = T.MathUtils.clamp(p.y, -half, half);
        const skin = skinAt(d, p.y) ?? {radius: 0, slope: 0};
        n.copy(radial).setY(-skin.slope).normalize();
        p.set(radial.x * skin.radius, p.y, radial.z * skin.radius);
      } else {
        // Keep the slope of the hit; turn it to the exact azimuth.
        const across = Math.hypot(n.x, n.z);
        n.set(radial.x * across, n.y, radial.z * across).normalize();
      }
    }
  }
  // A flat-sided body: a chamfer or a rivet must not lean what stands on a face.
  if (!round && Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)) > FLAT_FACE)
    n.set(
      Math.abs(n.x) > FLAT_FACE ? Math.sign(n.x) : 0,
      Math.abs(n.y) > FLAT_FACE ? Math.sign(n.y) : 0,
      Math.abs(n.z) > FLAT_FACE ? Math.sign(n.z) : 0
    );
  return {
    point: p.applyQuaternion(parent.rotation).add(parent.position),
    normal: n.applyQuaternion(parent.rotation)
  };
}
/**
 * Place the declared mounting point on the target, with opposing outward normals. A mount with an up
 * direction lays it along the parent's own axis (its local +Y, the nose end) as far as the surface allows,
 * so the roll about the normal does not depend on where around the parent the part goes; on a face square
 * to that axis the parent's local +Z stands in. Without a parent the frame's +Y and +Z are used.
 */
export function mountPose(
  d: MountDefinition,
  point: T.Vector3,
  normal: T.Vector3,
  parent?: Pick<SurfaceBody, 'rotation'> & {
    seat?: boolean;
    vertical?: T.Vector3;
    wing?: boolean;
    position?: T.Vector3;
  }
): PlacementPose {
  const inward = normal.clone().normalize().negate(),
    along = inward.dot(
      parent ? new T.Vector3(0, 1, 0).applyQuaternion(parent.rotation) : new T.Vector3(0, 1, 0)
    ),
    mount = definitionMount(d),
    q = new T.Quaternion();
  if (d.bodyMount && parent?.wing === false) {
    // A control surface on a body, not behind a wing, stands out by its root like a fin.
    const [x, y, z, nx, ny, nz] = d.bodyMount;
    mount.point.set(x, y, z);
    mount.normal.set(nx, ny, nz).normalize();
    mount.up = new T.Vector3(0, 1, 0);
  }
  if (d.surfaceLevel && parent?.vertical) {
    // In the horizontal bay a wing's mount keeps to the bay's horizontal wherever its root lands on a
    // round fuselage, unless the skin there is within 20 degrees of vertical (a fin on the crest). A
    // float's deck always faces up (down only on a skin that clearly faces up), even on a nose cone.
    const up = parent.vertical.clone().normalize(),
      rise = inward.dot(up),
      flat = inward.clone().addScaledVector(up, -rise);
    if (d.surfaceLevel === 'horizontal') {
      if (Math.abs(rise) < LEVEL_LIMIT) inward.copy(flat).normalize();
    } else inward.copy(up).multiplyScalar(rise < -0.5 ? -1 : 1);
  }
  if (!d.surfaceMount && stacks(d) && Math.abs(along) > END_CAP && !parent?.seat) {
    // On an end face a stack body stands in line with the parent instead of lying on it. A separation
    // ring is the exception: lying in a skin it is a radial seat, and the body lies alongside (its +Y
    // along the ring's +Z, which the ring's own mount lays along the vessel).
    const end = d.shape?.kind === 'body' ? bodySkin(d.shape).end(along > 0 ? 'front' : 'rear') : {x: 0, z: 0};
    mount.point.set(end.x, (Math.sign(along) * d.size[1]) / 2, end.z);
    mount.normal.set(0, Math.sign(along), 0);
    mount.up = new T.Vector3(0, 0, 1);
  }
  if (d.surfaceUpright && parent?.vertical) {
    // Running gear hangs along the bay's vertical. A mount on the top looks along the parent's axis; a
    // mount on the side turns toward the surface as far as staying upright allows.
    const up = parent.vertical.clone().normalize(),
      level = (v: T.Vector3) => v.addScaledVector(up, -v.dot(up)),
      axis = level(new T.Vector3(0, 1, 0).applyQuaternion(parent.rotation)),
      side = Math.abs(mount.normal.y) < 0.5,
      forward = side ? level(inward.clone()) : axis.clone();
    if (forward.lengthSq() < DEGENERATE) forward.copy(side ? axis.clone().cross(up) : new T.Vector3(0, 0, 1));
    if (forward.lengthSq() < DEGENERATE) forward.set(1, 0, 0);
    forward.normalize();
    // Local Z (top mount) or the mount direction (side mount) lies along `forward`, local Y along `up`.
    if (d.arm) {
      // Which side of the body this is: the arm reaches back to it, the wheel keeps looking forward.
      forward.copy(axis).normalize();
      if (forward.lengthSq() < 0.5) forward.set(0, 0, 1);
      const outboard = up.clone().cross(forward);
      if (outboard.dot(inward) > 0) mount.point.x = -mount.point.x;
    }
    const own = side && !d.arm ? mount.normal.clone().setY(0).normalize() : new T.Vector3(0, 0, 1),
      from = new T.Matrix4().makeBasis(new T.Vector3(0, 1, 0).cross(own), new T.Vector3(0, 1, 0), own),
      to = new T.Matrix4().makeBasis(up.clone().cross(forward), up, forward);
    q.setFromRotationMatrix(to.multiply(from.transpose()));
  } else if (!mount.up) q.setFromUnitVectors(mount.normal, inward);
  else {
    const up = new T.Vector3();
    for (const axis of [new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1), new T.Vector3(1, 0, 0)]) {
      if (parent) axis.applyQuaternion(parent.rotation);
      up.copy(axis).addScaledVector(inward, -axis.dot(inward));
      if (up.lengthSq() > DEGENERATE) break;
    }
    up.normalize();
    // The declared up need not be square to the normal: only its part across the normal is aligned.
    const own = mount.up.clone().addScaledVector(mount.normal, -mount.up.dot(mount.normal)).normalize(),
      from = new T.Matrix4().makeBasis(own, mount.normal.clone().cross(own), mount.normal),
      to = new T.Matrix4().makeBasis(up, inward.clone().cross(up), inward);
    q.setFromRotationMatrix(to.multiply(from.transpose()));
  }
  if (d.surfaceCentred && parent?.position) {
    // A shell around a payload: its mount stands on the parent's axis at the face hit, and it faces the
    // side of the axis that was hit (so two copies half a turn apart close around the payload).
    const axis = new T.Vector3(0, 1, 0).applyQuaternion(parent.rotation),
      offset = point.clone().sub(parent.position),
      centre = parent.position.clone().addScaledVector(axis, offset.dot(axis)),
      out = offset.addScaledVector(axis, -offset.dot(axis));
    if (out.lengthSq() < 1e-8) out.set(1, 0, 0).applyQuaternion(parent.rotation);
    out.normalize();
    const down = axis.clone().multiplyScalar(-Math.sign(axis.dot(normal)) || -1),
      own = mount.normal.clone(),
      side = new T.Vector3(1, 0, 0).addScaledVector(own, -own.x).normalize();
    q.setFromRotationMatrix(
      new T.Matrix4()
        .makeBasis(out, down.clone().cross(out), down)
        .multiply(new T.Matrix4().makeBasis(side, own.clone().cross(side), own).transpose())
    );
    return {pos: centre.sub(mount.point.clone().applyQuaternion(q)), q};
  }
  return {
    pos: point.clone().addScaledVector(inward, mount.embed).sub(mount.point.clone().applyQuaternion(q)),
    q
  };
}
/** The pose of a part put on a parent where a ray hit it (or at a side node): snapped target, then mount. */
export function bodyHitPose(
  d: MountDefinition,
  parent: SurfaceBody,
  point: T.Vector3,
  normal: T.Vector3,
  vertical?: T.Vector3
): PlacementPose {
  const at = bodyTarget(parent, point, normal);
  return mountPose(d, at.point, at.normal, {
    rotation: parent.rotation,
    seat: parent.definition.decoupler === true,
    vertical,
    wing: !!parent.definition.wing,
    position: parent.position
  });
}
