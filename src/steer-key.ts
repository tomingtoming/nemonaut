// Which attitude key turns the nose toward a wanted direction right now. The keys turn the craft about its
// own axes, so the answer depends on how it is rolled: "east" is W on one launch and D on another.
// The axes are those the physics steps with (flight-input.ts attitudeCommands, core.ts). Pure.
import * as T from 'three';
import {instrumentForward} from './command-frame.js';
import {bodyUp} from './celestial.js';
import {pitchKeys, yawKeys} from './flight-keyboard.js';
import {turnTilt} from './flight-guide.js';
import {compassFrame, compassHeading} from './navigation.js';
export interface SteeredCraft {
  q: T.Quaternion;
  instrumentRotation: T.Quaternion;
  rocketAxes: boolean;
}
export type SteerKey = (typeof pitchKeys)[number] | (typeof yawKeys)[number];
/** The key among W/S and A/D that moves the nose most directly toward `wanted`; null when it is there. */
export function steerKey(f: SteeredCraft, wanted: T.Vector3): SteerKey | null {
  const rotation = f.q.clone().multiply(f.instrumentRotation),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    // Straight behind, every way round is as good: any side of the nose will do.
    way = wanted.clone().addScaledVector(nose, -wanted.dot(nose));
  if (nose.angleTo(wanted) < 0.01) return null;
  const moved = (axis: T.Vector3) => axis.applyQuaternion(rotation).cross(nose).dot(way),
    pitch = moved(new T.Vector3(1, 0, 0)),
    yaw = moved(f.rocketAxes ? new T.Vector3(0, 0, 1) : new T.Vector3(0, 1, 0));
  return Math.abs(pitch) >= Math.abs(yaw) ? pitchKeys[pitch >= 0 ? 0 : 1] : yawKeys[yaw >= 0 ? 0 : 1];
}
/** The key as the prompt names it; on touch the way the stick goes. */
export function steerKeyName(key: SteerKey, touch: boolean): string {
  return touch ? '姿勢 ' + {KeyW: '↑', KeyS: '↓', KeyA: '←', KeyD: '→'}[key] : key.slice(3);
}
/** The lean of the nose against the climb's programme (east), and the keys that correct it now. */
export function climbSteering(
  f: SteeredCraft & {pos: T.Vector3; universalTime: number; orbit?: {altitude: number} | null},
  touch: boolean
): {eastTilt?: number; heading?: number | null; leanKey?: string; headingKey?: string} {
  const frame = compassFrame(f.pos, f.universalTime);
  if (!f.rocketAxes || !frame) return {};
  const up = bodyUp(f.pos, f.universalTime),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    lean = (degrees: number) =>
      up
        .clone()
        .multiplyScalar(Math.cos(T.MathUtils.degToRad(degrees)))
        .addScaledVector(frame.east, Math.sin(T.MathUtils.degToRad(degrees))),
    name = (wanted: T.Vector3) => {
      const key = steerKey(f, wanted);
      return key ? steerKeyName(key, touch) : '';
    },
    // Before the turn starts the key is the one it will start with.
    want = Math.max(5, turnTilt(f.orbit?.altitude ?? 0));
  return {
    eastTilt: T.MathUtils.radToDeg(Math.atan2(nose.dot(frame.east), nose.dot(up))),
    heading: compassHeading(nose, f.pos, f.universalTime),
    leanKey: name(lean(want)),
    headingKey: name(lean(T.MathUtils.radToDeg(nose.angleTo(up))))
  };
}
