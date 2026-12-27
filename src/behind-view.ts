// The view from straight behind: the nose points into the picture and the pilot's up is up, as on the navball, so that
// the keys push and turn the craft the way the picture shows. It turns with the craft like a chase view until the player
// takes it. In the frame of a chosen docking port it looks along that port. No scene, no DOM.
import {Quaternion, Vector3} from 'three';
import {spec} from './catalog.js';
import {partRotation} from './aero.js';
import {navFrame} from './navigation.js';
import {portPose} from './port-navigation.js';
import {turnedTop} from './port-scope.js';
import {middleOf} from './view-point.js';
import type {Flight} from './core.js';

type Flown = Pick<
  Flight,
  | 'q'
  | 'instrumentRotation'
  | 'rocketAxes'
  | 'parts'
  | 'pos'
  | 'vel'
  | 'omega'
  | 'stats'
  | 'portTranslationEnabled'
  | 'dockingPorts'
>;
const DEG = Math.PI / 180,
  /** The eye stands so far over the tail (degrees): what lies ahead is seen past the craft. */
  OVER = 16 * DEG,
  /** Time (s) in which the view has come two thirds of the way after the craft. */
  FOLLOW = 0.22,
  /** The share of the picture's half height or width the craft may fill. */
  FILL = 0.55,
  /** Nearest eye (m). */
  LEAST = 6;
/** Whether the craft is steered in the frame of its port. */
export const alongPort = (f: Flown): boolean => !!f.portTranslationEnabled && !!f.dockingPorts;
/** Ahead and up of the pilot: of the instruments, or looking out of the chosen port. */
export function pilotAxes(f: Flown): {ahead: Vector3; up: Vector3} {
  const {forward, top} = navFrame(f.q.clone().multiply(f.instrumentRotation), f.rocketAxes),
    port = alongPort(f) ? portPose(f, f.dockingPorts?.own) : null;
  return port ? {ahead: port.normal, up: turnedTop(f, port.normal)} : {ahead: forward, up: top};
}
/** Turns −Z ahead and +Y up, as a camera has them. */
function facing(ahead: Vector3, up: Vector3): Quaternion {
  const back = ahead.clone().negate().normalize(),
    right = up.clone().cross(back).normalize(),
    turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), back),
    now = new Vector3(1, 0, 0).applyQuaternion(turn),
    roll = Math.atan2(now.clone().cross(right).dot(back), now.dot(right));
  return new Quaternion().setFromAxisAngle(back, roll).multiply(turn);
}
/**
 * How far the eye has to stand from the middle of the craft (m) to have all of it in the picture. `beside`: at the
 * pilot's top side, where it goes when the ground leaves no room behind.
 */
export function behindDistance(f: Flown, fov: number, aspect: number, beside = false): number {
  const high = Math.tan((fov * DEG) / 2) * FILL,
    wide = high * Math.max(0.01, aspect),
    {ahead, up} = pilotAxes(f),
    view = facing(ahead, up).premultiply(f.q.clone().invert()).invert(),
    lift = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), beside ? Math.PI / 2 : OVER),
    middle = middleOf(f.parts),
    corner = new Vector3();
  let distance = LEAST;
  for (const p of f.parts) {
    const [w, h, d] = spec(p).size,
      turn = partRotation(p);
    for (let i = 0; i < 8; i++) {
      corner
        .set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2)
        .applyQuaternion(turn)
        .add(new Vector3(...p.p))
        .sub(middle)
        .applyQuaternion(view)
        .applyQuaternion(lift);
      distance = Math.max(
        distance,
        corner.z + Math.max(Math.abs(corner.y) / high, Math.abs(corner.x) / wide)
      );
    }
  }
  return distance;
}
export interface Behind {
  /** From the point looked at to the eye. */
  offset: Vector3;
  /** The picture's up, square to the line of sight. */
  up: Vector3;
}
export class BehindView {
  private craftView: Quaternion | null = null;
  private lift = OVER;
  private left: Vector3 | null = null;
  /** The view goes with the craft. */
  get following(): boolean {
    return !!this.craftView;
  }
  /** The up of the picture while it follows, and as it was when the player took it; null: the view is another one. */
  get up(): Vector3 | null {
    return this.craftView ? this.place(this.craftView, 1).up : this.left;
  }
  start(f: Flown): void {
    const {ahead, up} = pilotAxes(f);
    this.craftView = facing(ahead, up);
    this.lift = OVER;
    this.left = null;
  }
  /** The player takes the view as it stands. */
  release(): void {
    const {up} = this;
    this.craftView = null;
    this.left = up;
  }
  clear(): void {
    this.craftView = this.left = null;
  }
  /** The game turns the view by itself again (body-view.ts): the picture comes back upright. */
  ease(up: Vector3, seconds: number): void {
    if (!this.left) return;
    const way = new Quaternion().setFromUnitVectors(this.left, up);
    this.left.applyQuaternion(new Quaternion().slerp(way, 1 - Math.exp(-Math.max(0, seconds) / FOLLOW)));
    if (this.left.angleTo(up) < 0.01) this.left = null;
  }
  /** The ground has turned with all that stands on it. */
  carry(turn: Quaternion): void {
    this.craftView?.premultiply(turn);
    this.left?.applyQuaternion(turn);
  }
  /**
   * One picture later (`seconds` of the player's clock): where the eye stands, `distance` from the middle of the craft.
   * `free`: whether an eye there is over the ground. A craft that stands on its tail has no room behind it: the eye rises
   * along the pilot's top side until it has.
   */
  step(
    f: Flown,
    seconds: number,
    distance: number,
    free: (offset: Vector3) => boolean = () => true
  ): Behind | null {
    const view = this.craftView;
    if (!view) return null;
    const {ahead, up} = pilotAxes(f),
      share = 1 - Math.exp(-Math.max(0, seconds) / FOLLOW);
    view.slerp(facing(ahead, up), share).normalize();
    let lift = OVER;
    const over = (angle: number) => free(this.place(view, distance, angle).offset);
    if (!over(OVER)) {
      let low = OVER,
        high = Math.PI / 2;
      for (let i = 0; i < 12; i++) {
        const middle = (low + high) / 2;
        if (over(middle)) high = middle;
        else low = middle;
      }
      lift = high;
    }
    // Up at once, out of the ground; down again gently.
    this.lift = lift > this.lift ? lift : this.lift + (lift - this.lift) * share;
    return this.place(view, distance);
  }
  private place(view: Quaternion, distance: number, lift = this.lift): Behind {
    const turned = view.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -lift));
    return {
      offset: new Vector3(0, 0, distance).applyQuaternion(turned),
      up: new Vector3(0, 1, 0).applyQuaternion(turned)
    };
  }
}
/** That of the flight view. */
export const behindView = new BehindView();

/** The views V goes round: the whole craft, then from behind. */
export type ViewName = 'whole' | 'behind';
/** How long (ms) after V the next press means the next view, whatever was done with the first one. */
const ROUND = 4000;
export class ViewRound {
  private pressed = -Infinity;
  /** The view V has set stands: nobody has turned it, and it is the same craft. */
  private stands: object | null = null;
  /** The player has turned the view. */
  turned(): void {
    this.stands = null;
  }
  next(now: number, craft: object, following: boolean): ViewName {
    const view = !following && (this.stands === craft || now - this.pressed < ROUND) ? 'behind' : 'whole';
    this.pressed = view === 'whole' ? now : -Infinity;
    this.stands = view === 'whole' ? craft : null;
    return view;
  }
}
export const viewRound = new ViewRound();
