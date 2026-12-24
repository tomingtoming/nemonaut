// Gimbal actuators of the hero engines: each is two nodes of the engine model, `Actuator<i>Body` with its
// origin at the pin on the base plate and `Actuator<i>Rod` with its origin at the pin on the swinging engine.
// When the nozzle turns about the gimbal pivot, the rod's pin goes with it: both halves are aimed at each
// other's pin again, and the rod slides in its body. Purely visual; models without the nodes are left alone.
import * as T from 'three';
import {fitFlex, swingFlex} from './engine-flex.js';

interface Actuator {
  body: T.Object3D;
  rod: T.Object3D;
  /** The rod's pin in the resting engine, in the engine model's space. */
  pin: T.Vector3;
  /** Unit vector from pin to pin at rest: the direction the meshes were modelled in. */
  rest: T.Vector3;
}
const fitted = new WeakMap<T.Object3D, Actuator[]>(),
  now = new T.Vector3();

/** Registers the actuators found in an engine's model; `pivot` is its gimbal pivot. */
export function fitActuators(pivot: T.Object3D, model: T.Object3D) {
  const found: Actuator[] = [];
  for (let i = 0; ; i++) {
    const body = model.getObjectByName(`Actuator${i}Body`),
      rod = model.getObjectByName(`Actuator${i}Rod`);
    if (!body || !rod) break;
    const pin = rod.position.clone();
    found.push({body, rod, pin, rest: pin.clone().sub(body.position).normalize()});
  }
  if (found.length) fitted.set(pivot, found);
  fitFlex(pivot);
}
/** Swings an engine's gimbal pivot to (x, 0, z) radians, its actuators following. */
export function setGimbal(pivot: T.Object3D, x: number, z: number) {
  if (pivot.rotation.x === x && pivot.rotation.z === z) return;
  pivot.rotation.set(x, 0, z);
  swingFlex(pivot);
  for (const {body, rod, pin, rest} of fitted.get(pivot) ?? []) {
    rod.position.copy(pin).sub(pivot.position).applyQuaternion(pivot.quaternion).add(pivot.position);
    now.copy(rod.position).sub(body.position).normalize();
    body.quaternion.setFromUnitVectors(rest, now);
    rod.quaternion.copy(body.quaternion);
  }
}
