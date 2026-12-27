// The view of a craft high over a body, with that body in the picture: where the camera stands for it, and
// when the game brings it there by itself (a new body is reached, a time warp ends and the body has gone out
// of the picture), unless the player has turned the view. The first arrival at the Moon was a black screen:
// the ordinary view looks level past the craft, and 30° under that lies the horizon of an orbit.
import {Quaternion, Vector3, type PerspectiveCamera} from 'three';
import {bodyUp, referenceBody, type CelestialBody} from './celestial.js';
const DEG = Math.PI / 180;
/** From this far under the level (degrees) the horizon is out of the ordinary view. */
const DIP = 12;
/** The limb stands this far (degrees) over the middle of the picture; a small body lies this far under it. */
const LIMB_OVER = 7,
  UNDER = 6,
  /** The camera stands this far (degrees) over the craft in the view toward the skyline. */
  OVER = 9;
/** Degrees from the craft between the body's centre and its limb. */
export const bodyAngle = (radius: number, altitude: number): number =>
  Math.asin(Math.min(1, radius / (radius + Math.max(0, altitude)))) / DEG;
/** Whether the craft is so high over a body that a view of the craft misses it. */
export const highOver = (body: Pick<CelestialBody, 'radius' | 'atmosphereTop'>, altitude: number): boolean =>
  altitude > body.atmosphereTop && 90 - bodyAngle(body.radius, altitude) > DIP;
/**
 * The way from the craft to the camera: down past the craft at the limb. Over the day side with the light from
 * behind the camera, over the night side toward the day, whose edge is then the brightest thing there is.
 */
export function bodyViewOffset(
  distance: number,
  up: Vector3,
  body: Pick<CelestialBody, 'radius'>,
  altitude: number,
  sun: Vector3
): Vector3 {
  const level = sun.clone().addScaledVector(up, -sun.dot(up));
  if (level.lengthSq() < 1e-4) level.set(1, 0, 0).addScaledVector(up, -up.x);
  level.normalize();
  // A little to the side of the light: the hull keeps its shape.
  const day = sun.dot(up) > 0.05,
    ahead = (day ? level.negate() : level).applyAxisAngle(up, 25 * DEG),
    down = Math.max(UNDER, bodyAngle(body.radius, altitude) - LIMB_OVER) * DEG;
  return up
    .clone()
    .multiplyScalar(Math.cos(down))
    .addScaledVector(ahead, -Math.sin(down))
    .multiplyScalar(distance);
}
/**
 * The view for the last way down onto a ground with hills of its own: nearly level, toward the highest land around,
 * and with the light from behind where nothing stands out. From straight above, the great canyon is a floor without walls.
 * `skyline`: how high the land stands in a level direction (the tangent of the angle).
 */
export function skylineOffset(
  distance: number,
  up: Vector3,
  sun: Vector3,
  skyline: (level: Vector3) => number
): Vector3 {
  const east = new Vector3(1, 0, 0).cross(up);
  if (east.lengthSq() < 1e-4) east.set(0, 0, 1).cross(up);
  east.normalize();
  const best = new Vector3();
  let most = -Infinity;
  for (let k = 0; k < 24; k++) {
    const way = east.clone().applyAxisAngle(up, (k * Math.PI) / 12),
      worth = 4 * Math.min(0.35, skyline(way)) - 0.25 * way.dot(sun);
    if (worth > most) {
      most = worth;
      best.copy(way);
    }
  }
  // Round by a little, so that craft and land do not stand one before the other.
  best.applyAxisAngle(up, 12 * DEG);
  return best
    .multiplyScalar(-Math.cos(OVER * DEG))
    .addScaledVector(up, Math.sin(OVER * DEG))
    .multiplyScalar(distance);
}
/** Whether some of the body's disc is in the picture. */
export function bodyInView(
  camera: Pick<PerspectiveCamera, 'position' | 'fov' | 'aspect' | 'quaternion'>,
  center: Vector3,
  radius: number
): boolean {
  const to = center.clone().sub(camera.position),
    distance = to.length(),
    limb = Math.asin(Math.min(1, radius / Math.max(1, distance))),
    off = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion).angleTo(to.normalize());
  // As much of it as a sixth of the picture's height, not the last edge of it.
  return off - limb < (camera.fov / 2 / 1.5) * DEG;
}
/** Seconds the camera takes to come round, and seconds after the player's hand has left it. */
const TURN = 1.6,
  HANDS_OFF = 4;
/** Below this height (m) a descent is about its ground. */
const LOW = 50000,
  /** Below this height over its own ground (m) the view goes to the skyline, and takes this long (s). */
  SKYLINE = 3000,
  SETTLE = 3.5;
interface Viewed {
  position: Vector3;
  universalTime: number;
  altitude: number;
  warp: number;
  /** It comes down to the ground: the ground belongs in the picture. */
  falling?: boolean;
  /** The orbit map covers the view. */
  covered?: boolean;
  /** Over a ground with hills of its own: the height over it, and how high the land stands in a level direction. */
  land?: {above: number; skyline: (level: Vector3) => number} | null;
}
/** Brings the camera round by itself when it is due. */
export class BodyView {
  private craft: object | null = null;
  private body: string | null = null;
  private warped = false;
  private wanted = false;
  private falling = false;
  private covered = false;
  private touched = -Infinity;
  /** The player has chosen the view since this body was reached. */
  private own = false;
  /** The view has gone to the skyline on this way down. */
  private settled = false;
  private turn: {from: Vector3; to: Vector3; start: number; seconds: number} | null = null;
  /** The view is as the player has turned it. */
  get players(): boolean {
    return this.own;
  }
  /** The player turns the view. */
  turned(now: number): void {
    this.touched = now;
    this.own = true;
    this.turn = null;
    this.wanted = false;
  }
  /** The view was set anew (V): it is the game's again. */
  framed(): void {
    this.own = false;
    this.turn = null;
    this.wanted = false;
  }
  /** One frame: moves the camera about `target` while it comes round. */
  update(
    now: number,
    craft: object,
    f: Viewed,
    camera: PerspectiveCamera,
    target: Vector3,
    center: Vector3,
    sun: Vector3
  ): void {
    const body = referenceBody(f.position, f.universalTime);
    if (craft !== this.craft) {
      this.craft = craft;
      this.body = body.id;
      this.warped = false;
      this.framed();
      return;
    }
    if (body.id !== this.body) {
      this.body = body.id;
      this.own = false;
      this.wanted = true;
    }
    const fast = f.warp > 4;
    if (this.warped && !fast) this.wanted = true;
    this.warped = fast;
    // On the way down the view goes to the ground once as the descent begins, and again on the way back from
    // the map: meanwhile the craft has gone round the body, and whatever view was chosen looks elsewhere.
    const falling = !!f.falling;
    if (falling && !this.falling) this.wanted = true;
    if (falling && this.covered && !f.covered) {
      this.own = false;
      this.wanted = true;
      this.touched = -Infinity;
    }
    this.falling = falling;
    this.covered = !!f.covered;
    if (f.covered) return;
    // Under fast time the ground goes round quicker than a camera could follow gently.
    if (fast && falling && !this.own && f.altitude < LOW && !bodyInView(camera, center, body.radius)) {
      const offset = camera.position.clone().sub(target);
      camera.position
        .copy(target)
        .add(bodyViewOffset(offset.length(), bodyUp(f.position, f.universalTime), body, f.altitude, sun));
      return;
    }
    if (this.wanted && !fast && now - this.touched > HANDS_OFF * 1000) {
      this.wanted = false;
      if (!this.own && (falling || highOver(body, f.altitude)) && !bodyInView(camera, center, body.radius)) {
        const from = camera.position.clone().sub(target);
        this.turn = {
          from,
          to: bodyViewOffset(from.length(), bodyUp(f.position, f.universalTime), body, f.altitude, sun),
          start: now,
          seconds: TURN
        };
      }
    }
    if (!falling || !f.land || f.land.above > 2 * SKYLINE) this.settled = false;
    else if (
      !this.settled &&
      f.land.above < SKYLINE &&
      !fast &&
      !this.own &&
      now - this.touched > HANDS_OFF * 1000
    ) {
      this.settled = true;
      const from = camera.position.clone().sub(target);
      this.turn = {
        from,
        to: skylineOffset(from.length(), bodyUp(f.position, f.universalTime), sun, f.land.skyline),
        start: now,
        seconds: SETTLE
      };
    }
    if (!this.turn) return;
    const {from, to, start, seconds} = this.turn,
      t = Math.min(1, (now - start) / 1000 / seconds),
      eased = t * t * (3 - 2 * t),
      way = new Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
    camera.position.copy(from).applyQuaternion(new Quaternion().slerp(way, eased)).add(target);
    if (t === 1) this.turn = null;
  }
}
/** The one camera of the flight view. */
export const bodyView = new BodyView();
