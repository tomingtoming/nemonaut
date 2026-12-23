// A plain ascent to an orbit of about 90 km for tests that need a craft launched from the ground, up to
// revision 288d655 the game's launch demonstration: throttle, staging and attitude only, solid motors too.
import * as T from 'three';
import {PARTS} from '../../dist/catalog.js';
import {centerOfMass} from '../../dist/center-of-mass.js';
import {localUp, orbitState} from '../../dist/planet.js';
import {engineMaxThrust} from '../../dist/resources.js';
import {separationDue} from '../../dist/stage-fuel.js';
const Y = new T.Vector3(0, 1, 0);
export class LaunchPilot {
  phase = '離昇';
  done = false;
  update(f) {
    if (this.done || f.crashed) {
      f.throttle = 0;
      return;
    }
    if (!f.started) f.stageNext();
    const active = [...f.active].filter(id => f.parts.some(p => p.id === id));
    if (
      active.length &&
      active.every(id => {
        const g = f.networks.network.get(id);
        return !g || g.tanks.every(p => (f.fuel.get(p.id) || 0) < 0.001);
      })
    ) {
      f.throttle = 0;
      const next = f.parts.filter(p => PARTS[p.type].thrust && p.stage > f.stage).map(p => p.stage);
      if (!next.length) {
        this.done = true;
        this.phase = '燃料切れ';
        return;
      }
      f.stageNext();
    } else if (active.length && separationDue(f.parts, f.fuel, f.stage)) f.stageNext();
    const com = centerOfMass(f),
      o = orbitState(com, f.vel),
      up = localUp(com),
      tangent = new T.Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize();
    if (f.vel.clone().addScaledVector(up, -o.vertical).length() > 50)
      tangent.copy(f.vel).addScaledVector(up, -o.vertical).normalize();
    let angle;
    if (o.altitude < 35000) {
      angle = (T.MathUtils.clamp((o.altitude - 800) / 34200, 0, 1) * Math.PI) / 3;
      this.phase = '重力ターン';
    } else {
      // Solid motors still burning push at full whatever the throttle says: the liquid engines are
      // throttled for the rest of the acceleration wanted. Spent solids count for nothing.
      const lit = f.parts.filter(p => f.active.has(p.id)),
        committed = lit
          .filter(p => PARTS[p.type].solidMotor && (f.fuel.get(p.id) || 0) > 0)
          .reduce((s, p) => s + engineMaxThrust(p), 0),
        thrust = lit.filter(p => !PARTS[p.type].solidMotor).reduce((s, p) => s + engineMaxThrust(p), 0),
        a = thrust / f.stats.mass,
        pushed = committed / f.stats.mass,
        vt = f.vel.dot(tangent),
        target = T.MathUtils.clamp((90000 - o.altitude) / 50, -100, 500),
        ar = (target - o.vertical) / 12 + o.gravity - (vt * vt) / o.radius;
      // Command acceleration, not full thrust: powerful boosters must stop adding
      // orbital energy while they are still climbing out of the atmosphere.
      const at = T.MathUtils.clamp((o.circularSpeed - vt) / 20, -20, 30);
      angle = Math.atan2(at, ar);
      f.throttle = T.MathUtils.clamp((Math.hypot(ar, at) - pushed) / Math.max(a, 0.01), 0, 1);
      this.phase = '軌道投入';
    }
    f.holdQ = new T.Quaternion().setFromUnitVectors(
      Y,
      up.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle))
    );
    f.sas = true;
    f.sasMode = 'hold';
    if (o.altitude < 35000) f.throttle = 1;
    if (o.periapsis > 75000 && o.altitude > 70000 && o.energy < 0) {
      f.throttle = 0;
      this.done = true;
      this.phase = '周回達成';
    }
  }
}
