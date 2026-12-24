// The rover's wheel on its arms (generate_hero_surface.py, catalog.ts `arm`): two arms pinned to the body swing with
// the suspension and carry an upright, which stays plumb; the fork turns in it with the steering, the wheel
// rolls in the fork, a damper with its spring reaches from the body to the lower arm. The model is the
// starboard one; to port it is mirrored.
import * as T from 'three';
import {registerRunningGear} from './gear-legs.js';

const from = new T.Vector3(),
  to = new T.Vector3(),
  along = new T.Vector3(),
  turn = new T.Quaternion();

/** The side a wheel's arm reaches from: 1 when the body lies toward its own -X. */
export const armSide = (part: {p: readonly number[]}, parent: {p: readonly number[]} | undefined): 1 | -1 =>
  part.p[0] - (parent?.p[0] ?? 0) < 0 ? -1 : 1;

/** Prepares a wheel's cloned model; `steering` and `rolling` are what the flight's loop moves (part-visuals.ts). */
export function makeRoverWheel(
  o: T.Object3D,
  visual: T.Object3D,
  side: 1 | -1,
  steering: T.Object3D,
  rolling: T.Object3D
) {
  const find = (name: string) => {
      const node = visual.getObjectByName(name);
      if (!node) throw Error('車輪のモデルが壊れています: ' + name);
      return node;
    },
    upright = find('RoverUpright'),
    fork = find('RoverFork'),
    wheel = find('RoverWheel0'),
    arms = [
      {arm: find('RoverArmU'), pin: find('RoverPinU').position.clone()},
      {arm: find('RoverArmL'), pin: find('RoverPinL').position.clone()}
    ],
    body = find('RoverDamperBody'),
    rod = find('RoverDamperRod'),
    lower = arms[1].arm,
    seat = rod.position.clone().sub(lower.position),
    rest = rod.position.clone().sub(body.position),
    length = rest.length();
  rest.normalize();
  visual.scale.x = side;
  fork.add(wheel);
  o.userData.steeringVisual = steering;
  o.userData.rollingVisual = rolling;
  const pose = () => {
    const out = -steering.position.y;
    upright.position.y = fork.position.y = -out;
    fork.rotation.y = steering.rotation.y * side;
    wheel.rotation.x = rolling.rotation.x;
    for (const {arm, pin} of arms) {
      // The upright moves straight down: the arm gives the little that its arc would pull it in.
      from.copy(pin).sub(arm.position);
      to.copy(from).setY(from.y - out);
      arm.quaternion.setFromUnitVectors(along.copy(from).normalize(), to.clone().normalize());
    }
    rod.position.copy(seat).applyQuaternion(lower.quaternion).add(lower.position);
    along.copy(rod.position).sub(body.position);
    const stretch = along.length() / length;
    turn.setFromUnitVectors(rest, along.normalize());
    body.quaternion.copy(turn);
    rod.quaternion.copy(turn);
    rod.scale.setScalar(1);
    o.userData.damperStretch = stretch;
  };
  registerRunningGear(o, pose);
  pose();
}
