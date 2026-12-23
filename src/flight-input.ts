import {keyAxis, forwardKeys, leftKeys, upKeys} from './flight-keyboard.js';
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
 * I/K moves forward, L/J right, U/O up. The assembly's +X is to the pilot's left; so is the +X of a target
 * port for the craft that faces it, which the physics calls the port's right.
 */
export function manualTranslation(
  keys: ReadonlySet<string>,
  axial: boolean,
  portPower: number,
  rotation?: Quaternion
) {
  const forward = keyAxis(keys, forwardKeys);
  const left = keyAxis(keys, leftKeys);
  const up = keyAxis(keys, upKeys);
  const body = new Vector3(left, axial ? forward : up, axial ? -up : forward);
  if (rotation) body.applyQuaternion(rotation);
  return {
    portForward: forward * portPower,
    portRight: left * portPower,
    portUp: up * portPower,
    translateX: body.x,
    translateY: body.y,
    translateZ: body.z
  };
}
