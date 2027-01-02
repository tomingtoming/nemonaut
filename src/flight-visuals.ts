// Flight visuals: the engine plumes and parachute canopies of the
// controlled vessel, the visuals of separated vessels (debris) with their plumes and canopies, and the name of
// a vessel's control part. The registries are plain values; no import-time side effects on the DOM or scene.
import * as T from 'three';
import {drawInPools} from './craft-batch.js';
import {markWreckVisual} from './failure-visuals.js';
import {syncCargoVisual} from './cargo-geometry.js';
import {setGimbal} from './actuators.js';
import {fitEngineBays} from './engine-bays.js';
import {fitIntakeFaces} from './intake-faces.js';
import {updateSolarVisual} from './solar-wing-visual.js';
import {fitGearLegs} from './gear-legs.js';
import {shellAbout, stowedLeg} from './enclosed.js';
import {updateStowedLeg} from './leg-stow.js';
import {cutPetals, petalShroud, updatePetals} from './shroud-petals.js';
import {fitSaddles} from './saddles.js';
import {syncEngineShrouds, drawnGimbal} from './engine-shrouds.js';
import {createEnginePlume, updateEnginePlume} from './engine-plume.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {showCanopy} from './fallen-canopy.js';
import {sceneCore} from './scene.js';
import {assets, modelsHere, wantModels} from './asset-loader.js';
import {
  cloneModel,
  makePartVisual,
  updateGearVisual,
  updateStrutVisual,
  updateRCSVisual,
  updateScrewVisual,
  updateLight,
  updateWingSurfaces,
  skinSurroundings
} from './part-visuals.js';
import {fitPylonFairings, updateFan} from './turbofan-visuals.js';
import {flightDresser} from './workshop-livery.js';
export const parachuteVisuals = new Map();
export const debrisVisuals = new Map<Flight, T.Group>();
export const exhaust: {id: string; mesh: ReturnType<typeof createEnginePlume>}[] = [];
export function allDebris(f: Flight): Flight[] {
  return f.detached.flatMap(child => [child, ...allDebris(child)]);
}
export function updateDebrisVisuals(root: Flight, now: number) {
  const {testWorld, camera} = sceneCore();
  for (const f of allDebris(root)) {
    let group = debrisVisuals.get(f);
    if (!group) {
      // (A craft is drawn when its models are here; most are, and the others come at once.)
      if (!modelsHere(f.parts)) {
        void wantModels(f.parts).catch(() => {});
        continue;
      }
      group = new T.Group();
      // Lane C: each vessel in the livery its parts took off in.
      const craft = flightDresser(f.parts);
      for (const p of f.parts) {
        const o = makePartVisual(p, f.parts, craft);
        if (spec(p).thrust && spec(p).thrustMedium !== 'water' && !spec(p).motor) {
          const flame = createEnginePlume(spec(p), !!o.userData.gimbal);
          const target = o.userData.gimbal || o;
          target.add(flame);
          o.userData.debrisFlame = flame;
        }
        const shroud = petalShroud(f.parts, p);
        if (shroud) cutPetals(o, p, shroud);
        group.add(o);
      }
      const built = group;
      fitPylonFairings(f.parts, id => built.children.find(o => o.userData.partId === id));
      fitEngineBays(
        f.parts,
        id => built.children.find(o => o.userData.partId === id),
        () => cloneModel('engine-bay')
      );
      fitIntakeFaces(
        f.parts,
        id => built.children.find(o => o.userData.partId === id),
        () => cloneModel('intake-face')
      );
      fitGearLegs(
        f.parts,
        id => built.children.find(o => o.userData.partId === id),
        undefined,
        skinSurroundings
      );
      fitSaddles(f.parts, id => built.children.find(o => o.userData.partId === id));
      testWorld.add(group);
      drawInPools(group);
      debrisVisuals.set(f, group);
      group.userData.canopies = new Map();
      for (const p of f.parts)
        if (spec(p).parachute) {
          const canopy = cloneModel('parachute-open');
          testWorld.add(canopy);
          group.userData.canopies.set(p.id, canopy);
        }
    }
    for (const [id, canopy] of group.userData.canopies)
      showCanopy(
        canopy,
        f,
        f.parts.find(p => p.id === id),
        f.chutes.get(id),
        camera.position
      );
    syncEngineShrouds(
      f.parts,
      new Map(group.children.map(o => [o.userData.partId, o])),
      assets.get('engine-shroud')
    );
    group.position.copy(f.pos);
    group.quaternion.copy(f.q);
    for (const o of group.children) {
      const id = o.userData.partId;
      o.visible = f.parts.some(p => p.id === id);
      updatePetals(o, f.universalTime, f.pos.distanceToSquared(root.pos) > 2500);
      markWreckVisual(o, f);
      updateRCSVisual(o, f);
      const cp = f.parts.find(p => p.id === id);
      if (cp) syncCargoVisual(o, cp, spec(cp));
      if (cp) updateScrewVisual(o, f, cp);
      updateGearVisual(o, f);
      if (cp) updateStowedLeg(o, cp, stowedLeg(f.parts, cp), f.universalTime, () => shellAbout(f, cp));
      if (cp) updateSolarVisual(o, f, cp);
      if (o.userData.debrisFlame) {
        updateEnginePlume(o.userData.debrisFlame, f.engineThrust.get(id) || 0, f.crashed);
      }
      if (o.userData.hinge) o.userData.hinge.rotation.x = f.deflections.get(id) || 0;
      updateWingSurfaces(o, f);
      updateFan(o, f, id);
      if (cp) updateLight(o, f, cp);
      if (o.userData.gimbal) {
        const g = drawnGimbal(o, f.gimbals.get(id));
        setGimbal(o.userData.gimbal, g?.x || 0, g?.z || 0);
      }
      if (o.userData.rollingVisual) {
        const wheel = f.wheelMotion.get(id);
        o.userData.steeringVisual.position.y = -(wheel?.extension ?? 0);
        o.userData.steeringVisual.rotation.y = wheel?.steer || 0;
        o.userData.rollingVisual.rotation.x = wheel?.angle || 0;
        updateStrutVisual(o);
      }
    }
  }
}
/** A vessel that is no longer in the world is not drawn any more. */
export function forgetDebrisVisuals(root: Flight): void {
  const there = new Set(allDebris(root));
  for (const [f, group] of debrisVisuals) {
    if (there.has(f)) continue;
    for (const canopy of group.userData.canopies?.values() ?? []) canopy.removeFromParent();
    group.removeFromParent();
    debrisVisuals.delete(f);
  }
}
export function controlName(list: readonly FlightPart[]) {
  const control = list.find(p => spec(p).control);
  return control ? spec(control).name : '制御なし';
}
