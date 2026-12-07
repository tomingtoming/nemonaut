// Part visuals: a part's 3D object (model, hinge, gimbal, wheel, RCS plumes,
// cargo) and the rebuild of the craft's objects under craftRoot. No import-time side effects.
import * as T from 'three';
import {makeSurfaceHinge} from './surface-hinge.js';
import {fitSpoilers, trackFlap, updateWingVisual} from './wing-spoilers.js';
import {flapSetting} from './aero.js';
import {fitPylonFairings, fitTurbofan} from './turbofan-visuals.js';
import {PARTS} from './catalog.js';
import type {FlightPart, Flight} from './core.js';
import {RCS_DIRECTIONS, rcsOutlet} from './rcs.js';
import {syncCargoVisual} from './cargo-geometry.js';
import {disposeWreckVisual} from './failure-visuals.js';
import {createPlume, isPlume, releasePlume, setPlumePower, type PlumeMesh} from './engine-plume.js';
import {state} from './app-state.js';
import {sceneCore, editorMarkers, objects, partObject} from './scene.js';
import {assetModel} from './asset-loader.js';
import {paintModel} from './part-materials.js';
import {engineMaxThrust} from './resources.js';
import {screwRotor, screwSpinStep, screwSpinTarget} from './screw-spin.js';
import {
  gearFold,
  gearFoldPivot,
  gearStrutScale,
  gearStrutTop,
  gearTravel,
  isRetractable
} from './landing-gear.js';
type MeshLike = T.Object3D & {geometry?: T.BufferGeometry; material?: T.Material | T.Material[]};
/** Exit radius and length (m) of an RCS jet's plume: a short, wide puff of cold gas. */
const RCS_PLUME = {radius: 0.035, length: 0.75};
/**
 * Frees what the visuals under `root`, which is leaving the scene, own: wreck tints, the materials of
 * engine and RCS plumes (pooled by engine-plume.ts, which shares their geometry), and the geometry and
 * materials of other meshes that are not clones of a loaded model.
 */
export function disposeVisuals(root: T.Object3D) {
  disposeWreckVisual(root);
  root.traverse((o: MeshLike) => {
    if (o.userData.sharedAsset) return;
    if (isPlume(o)) {
      releasePlume(o);
      return;
    }
    o.geometry?.dispose();
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
}
export function cloneModel(type: string) {
  const model = assetModel(type).clone(true);
  model.traverse(m => {
    if (m instanceof T.Mesh) {
      m.castShadow = true;
      // A canopy is thin cloth lit through: its own coarse shadow would lie on it in blocks.
      m.receiveShadow = type !== 'parachute-open';
      m.userData.sharedAsset = true;
    }
  });
  return model;
}
export function makePartVisual(p: FlightPart) {
  const o = new T.Group();
  o.userData.partId = p.id;
  const visual = cloneModel(p.type),
    // The part's local +Z stands up in the craft: the face that carries spoilers, the way a flap drops.
    upward = new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...p.r)).y >= 0;
  fitSpoilers(o, visual, p.type, upward);
  fitTurbofan(o, visual);
  paintModel(visual, p.paint);
  if (PARTS[p.type].controlAxis || PARTS[p.type].flapAngles || PARTS[p.type].trimmable) {
    const hinge = makeSurfaceHinge(visual, PARTS[p.type]);
    o.add(hinge);
    o.userData.hinge = hinge;
    trackFlap(o, hinge, p.type, upward);
  } else if (PARTS[p.type].gimbal) {
    o.add(visual);
    const nozzle = visual.getObjectByName('GimbalNozzle');
    if (nozzle) {
      const pivotAt = PARTS[p.type].gimbalPivot;
      if (!pivotAt) throw Error('ジンバルの支点がありません: ' + p.type);
      const pivot = new T.Group();
      pivot.position.fromArray(pivotAt);
      visual.add(pivot);
      nozzle.removeFromParent();
      nozzle.position.sub(pivot.position);
      pivot.add(nozzle);
      o.userData.gimbal = pivot;
    }
  } else if (PARTS[p.type].wheel) {
    const steering = new T.Group(),
      rolling = new T.Group();
    rolling.add(visual);
    steering.add(rolling);
    if (isRetractable(p.type)) {
      // Retractable gear folds about a pivot: the top of the wheel, or the strut's top once
      // rebuildCraft has mounted a strut. The inner group carries the wheel and the strut back to place.
      const fold = new T.Group(),
        inner = new T.Group();
      fold.position.y = PARTS[p.type].size[1] / 2;
      inner.position.y = -fold.position.y;
      inner.add(steering);
      fold.add(inner);
      o.add(fold);
      o.userData.gearFold = fold;
      o.userData.gearInner = inner;
    } else o.add(steering);
    o.userData.steeringVisual = steering;
    o.userData.rollingVisual = rolling;
  } else o.add(visual);
  const {screwBlades, screwPivot} = PARTS[p.type];
  if (screwBlades && screwPivot) {
    const rotor = screwRotor(visual, screwBlades, screwPivot);
    if (rotor) o.userData.rotor = rotor;
  }
  if (PARTS[p.type].rcsThrust) {
    o.userData.rcsPlumes = RCS_DIRECTIONS.map(direction => {
      // The plume runs along its -Y: turn +Y to the thrust direction, opposite to the exhaust.
      const plume = createPlume('rcs', RCS_PLUME.radius, RCS_PLUME.length);
      plume.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...direction));
      plume.position.copy(rcsOutlet(PARTS[p.type].size, direction));
      o.add(plume);
      return plume;
    });
  }
  syncCargoVisual(o, p, PARTS[p.type]);
  o.position.fromArray(p.p);
  o.rotation.set(...p.r);
  return o;
}
/** Spoiler panels and the flaps' Fowler travel as the flight `f` stands (wing-spoilers.ts). */
export function updateWingSurfaces(o: T.Object3D | undefined, f: Pick<Flight, 'spoilers' | 'flapPosition'>) {
  if (o) updateWingVisual(o, f, flapSetting);
}
/**
 * Turns a screw's rotor at the rate of the thrust it gives in flight (throttle × submersion × active), on the
 * flight's own clock: a paused flight stands still, and a long frame does not jump the rotor ahead.
 */
export function updateScrewVisual(o: T.Object3D | undefined, f: Flight, p: FlightPart) {
  const rotor = o?.userData.rotor;
  if (!o || !(rotor instanceof T.Group)) return;
  const last = o.userData.rotorTime,
    dt = typeof last === 'number' ? Math.min(0.1, Math.max(0, f.universalTime - last)) : 0,
    speed = typeof o.userData.rotorSpeed === 'number' ? o.userData.rotorSpeed : 0,
    delivered = f.crashed ? 0 : f.engineThrust.get(p.id) || 0,
    full = engineMaxThrust(p),
    // An airscrew's thrust falls with airspeed while its engine keeps turning: its rotor follows the
    // throttle whenever it delivers anything; a water screw follows the thrust it gives.
    thrust = PARTS[p.type].thrustLapseSpeed ? (delivered > 0 ? full * f.throttle : 0) : delivered,
    next = screwSpinStep(
      speed,
      screwSpinTarget(thrust, full, PARTS[p.type].size[0] / 2, PARTS[p.type].screwTipSpeed),
      dt
    );
  o.userData.rotorTime = f.universalTime;
  o.userData.rotorSpeed = next;
  rotor.rotation.y = (rotor.rotation.y + next * dt) % (2 * Math.PI);
}
/**
 * Folds a retractable gear visual toward the vessel's gear state over GEAR_TRAVEL_TIME on the flight's own
 * clock (a paused flight holds the pose); a visual seen for the first time takes the state at once.
 */
export function updateGearVisual(o: T.Object3D | undefined, f: Flight) {
  const fold = o?.userData.gearFold;
  if (!o || !(fold instanceof T.Group)) return;
  const last = o.userData.gearTime,
    position = o.userData.gearPosition,
    next =
      typeof last === 'number' && typeof position === 'number'
        ? gearTravel(position, f.gearDeployed, Math.min(0.1, Math.max(0, f.universalTime - last)))
        : f.gearDeployed
          ? 1
          : 0,
    pose = gearFold(next);
  o.userData.gearTime = f.universalTime;
  o.userData.gearPosition = next;
  fold.rotation.x = pose.angle;
  fold.scale.setScalar(pose.scale);
}
export function updateRCSVisual(o: T.Object3D | undefined, f: Flight) {
  if (!o?.userData.rcsPlumes) return;
  const jets = f.rcsJets.filter(j => j.id === o.userData.partId);
  o.userData.rcsPlumes.forEach((mesh: PlumeMesh, index: number) => {
    const level = jets.find(j => j.index === index)?.level || 0;
    mesh.visible = level > 0.01 && !f.crashed;
    setPlumePower(mesh, level);
  });
}
/**
 * Lays a strut from its fixed top (in the wheel's frame) to the axle, which the suspension has moved down by
 * `extension`: only the tube stretches, the top fitting keeps its proportions, and the fork arms' X stays
 * on the resting axle.
 */
function poseStrut(mount: T.Object3D, top: T.Vector3, width: number, extension: number) {
  const axle = new T.Vector3(0, -extension, 0),
    delta = top.clone().sub(axle),
    length = delta.length(),
    along = delta.clone().normalize(),
    across = new T.Vector3(1, 0, 0).projectOnPlane(along);
  if (across.lengthSq() < 1e-6) across.set(0, 0, 1).projectOnPlane(along);
  across.normalize();
  mount.position.copy(axle).add(top).multiplyScalar(0.5);
  mount.quaternion.setFromRotationMatrix(
    new T.Matrix4().makeBasis(across, along, across.clone().cross(along))
  );
  mount.scale.set(width, length, width);
  // The end fittings are modelled in strut widths about their own ends: undo the stretch.
  for (const name of ['StrutTop', 'StrutFork']) {
    const end = mount.getObjectByName(name);
    if (end) end.scale.y = width / length;
  }
}
/** Stretches a wheel's strut to the axle after the suspension moved it (the fork rides on the wheel itself). */
export function updateStrutVisual(o: T.Object3D | undefined) {
  const strut: unknown = o?.userData.strut,
    steering: unknown = o?.userData.steeringVisual;
  if (!isStrut(strut) || !(steering instanceof T.Group)) return;
  poseStrut(strut.mount, strut.top, strut.width, -steering.position.y);
}
function isStrut(value: unknown): value is {mount: T.Object3D; top: T.Vector3; width: number} {
  return (
    typeof value === 'object' &&
    value !== null &&
    'mount' in value &&
    value.mount instanceof T.Object3D &&
    'top' in value &&
    value.top instanceof T.Vector3 &&
    'width' in value &&
    typeof value.width === 'number'
  );
}
/** Rebuilds the objects of the workshop craft (state.parts) under craftRoot, with the wheel mounts. */
export function rebuildCraft() {
  const {craftRoot} = sceneCore(),
    {gizmo} = editorMarkers();
  gizmo.detach();
  disposeVisuals(craftRoot);
  craftRoot.clear();
  objects.clear();
  for (const p of state.parts) {
    const o = makePartVisual(p);
    craftRoot.add(o);
    objects.set(p.id, o);
  }
  fitPylonFairings(state.parts, id => objects.get(id));
  for (const p of state.parts) {
    if (!PARTS[p.type].wheel) continue;
    const parent = state.parts.find(a => a.id === p.parent);
    if (!parent) continue;
    // A drive wheel standing on a surface by its hub needs no strut.
    if (p.attachment?.mode === 'surface' && !isRetractable(p.type)) continue;
    const wheel = partObject(p.id),
      from = new T.Vector3(...p.p),
      to = gearStrutTop(p, parent);
    if (to) {
      const fold = wheel.userData.gearFold,
        inner = wheel.userData.gearInner;
      if (fold instanceof T.Group && inner instanceof T.Group) {
        // Fold about the strut's top, in the wheel's own axes: where the physics puts the folded mass.
        fold.position.copy(gearFoldPivot(p, parent));
        inner.position.copy(fold.position).negate();
      }
      // The strut lives in the wheel's own frame, where the resting axle is the origin: the top fitting
      // and the tube hang from a fixed point there, the fork rides on the steered, sprung wheel.
      const holder = inner instanceof T.Group ? inner : wheel,
        steering = wheel.userData.steeringVisual,
        mount = cloneModel('gear-strut'),
        forkEnd = mount.getObjectByName('StrutFork'),
        width = 0.12 * gearStrutScale(p.type),
        top = to.sub(from).applyQuaternion(wheel.quaternion.clone().invert());
      holder.add(mount);
      // The end fittings' shadows fall within the tube's and the wheel's. As casters they are six of the
      // strut's nine draws in the shadow pass: a CPU cost on many-wheeled craft.
      for (const name of ['StrutTop', 'StrutFork'])
        mount.getObjectByName(name)?.traverse(m => (m.castShadow = false));
      wheel.userData.strut = {mount, top, width};
      poseStrut(mount, top, width, 0);
      if (forkEnd && steering instanceof T.Group) {
        // Uniform in strut widths, leaning with the resting strut, turning and travelling with the wheel.
        forkEnd.removeFromParent();
        forkEnd.position.set(0, 0, 0);
        forkEnd.quaternion.copy(mount.quaternion);
        forkEnd.scale.setScalar(width);
        steering.add(forkEnd);
      }
    }
  }
}
