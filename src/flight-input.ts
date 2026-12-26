import {keyAxis, forwardButtons, forwardKeys, leftKeys, upKeys} from './flight-keyboard.js';
import {Vector3, type Quaternion} from 'three';
// Scale manual attitude commands only; wheel steering/drive and translation
// consume the original input, and SAS retains its full actuator authority.
export function attitudeCommands(
  input: {precision?: boolean; pitch?: number; yaw?: number; roll?: number} = {},
  rocketAxes = false
) {
  const scale = input.precision === true ? 0.25 : 1;
  return {
    pitch: (input.pitch || 0) * scale,
    yaw: ((rocketAxes ? input.roll : input.yaw) || 0) * scale,
    roll: ((rocketAxes ? input.yaw : input.roll) || 0) * scale
  };
}

/**
 * H/N moves forward and back, J/L left and right, K/I up and down, as the navball shows them. The assembly's +X is to
 * the pilot's left; so is the +X of a target port for the craft that faces it, which the physics calls the port's right.
 */
export function manualTranslation(
  keys: ReadonlySet<string>,
  axial: boolean,
  portPower: number,
  rotation?: Quaternion,
  {
    ahead = true,
    roll = 0
  }: {
    /** H and N push the craft now (rcs-keys.ts). */
    ahead?: boolean;
    /** How the pilot stands to the target port (port-scope.ts pilotRoll). */
    roll?: number;
  } = {}
) {
  const forward = keyAxis(keys, forwardButtons) || (ahead ? keyAxis(keys, forwardKeys) : 0);
  const left = keyAxis(keys, leftKeys);
  const up = keyAxis(keys, upKeys);
  const body = new Vector3(left, axial ? forward : up, axial ? -up : forward);
  if (rotation) body.applyQuaternion(rotation);
  const cos = Math.cos(roll),
    sin = Math.sin(roll);
  return {
    portForward: forward * portPower,
    portRight: (left * cos + up * sin) * portPower,
    portUp: (up * cos - left * sin) * portPower,
    translateX: body.x,
    translateY: body.y,
    translateZ: body.z
  };
}
