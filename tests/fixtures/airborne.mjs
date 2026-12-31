// An aircraft set in the air near the home runway, and its automatic return flown there.
import * as T from 'three';
import {bodyAltitude, bodyGravity, PRIMARY} from '../../dist/celestial.js';
import {Flight} from '../../dist/core.js';
import {
  fixedToInertial,
  launchSiteOrientation,
  surfaceAngularVelocity,
  surfaceVelocity
} from '../../dist/surface-frame.js';
import {landingPlanContext} from '../../dist/landing-plan-client.js';
import {planLandingTrim} from '../../dist/landing-trim.js';
import {approachShape} from '../../dist/slow-approach.js';
import {atmosphere} from '../../dist/planet.js';
import {centerOfMass} from '../../dist/center-of-mass.js';
/** `north`, `along`: metres from the launch place across and along runway 09; `course` in degrees. */
export function airborne(
  parts,
  {north = 0, along = -5000, height = 300, course = 90, speed, time = 19800, throttle = 0.25}
) {
  const f = new Flight(parts, 'runway', time),
    radius = PRIMARY.radius + height,
    up = new T.Vector3(north, Math.sqrt(radius ** 2 - north ** 2 - along ** 2), along).normalize(),
    a = (course * Math.PI) / 180,
    ahead = new T.Vector3(Math.cos(a), 0, Math.sin(a));
  ahead.addScaledVector(up, -ahead.dot(up)).normalize();
  const site = launchSiteOrientation('runway'),
    place = v => fixedToInertial(v.clone().applyQuaternion(site), time),
    middle = place(new T.Vector3()),
    nose = place(ahead).sub(middle),
    top = place(up).sub(middle);
  f.stageNext();
  f.q
    .setFromRotationMatrix(new T.Matrix4().makeBasis(top.clone().cross(nose), top, nose))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.05));
  f.pos.copy(place(up.clone().multiplyScalar(radius)));
  f.vel.copy(surfaceVelocity(f.pos, time)).addScaledVector(nose, speed);
  f.omega.copy(surfaceAngularVelocity());
  Object.assign(f, {landed: false, brake: false, sas: true, sasMode: 'hold', holdQ: f.q.clone(), throttle});
  for (let i = 0; i < 360; i++) f.step(1 / 120, {});
  return f;
}
/** The plan that the planning worker finds, at once. (Its module loads the physics anew: not beside a flight.) */
export const planner = () => ({
  cancel() {},
  async request(f) {
    const center = centerOfMass(f),
      plan = planLandingTrim(f, {
        density: atmosphere(bodyAltitude(center, f.universalTime)).density,
        gravity: bodyGravity(center, f.universalTime).length(),
        slope: approachShape(f).slope
      });
    return {status: plan ? 'ready' : 'unavailable', plan, context: landingPlanContext(f)};
  }
});
