import {PRACTICE_TARGETS} from './player-name.js';
import * as T from 'three';
import {portPose} from './port-navigation.js';
import {partRotation} from './aero.js';
import {Flight} from './core.js';
import {spec, preset} from './catalog.js';
import './sample-craft.js';
import {center} from './planet.js';
import {setTarget} from './relative-navigation.js';
import {centerOfMass} from './center-of-mass.js';
import {loadFlight, saveFlight} from './flight-save.js';
import {flightFromWorld, worldFromFlight, type SavedWorld} from './world-save.js';

// Initial conditions only. Both vessels subsequently use ordinary fleet physics.
export function withRendezvousTarget(world: SavedWorld, {close = false}: {close?: boolean} = {}): SavedWorld {
  const saved = flightFromWorld(world);
  if (!saved) throw Error('移送練習は単独機の母星円軌道から開始してください');
  const own = loadFlight(saved);
  try {
    if (own.environment !== 'orbit' || own.detached.length)
      throw Error('移送練習は単独機の母星円軌道から開始してください');
    const target = new Flight(preset('space-tug'), 'orbit', own.universalTime);
    own.detached.push(target);
    const radius = centerOfMass(own).sub(center);
    const rotation = new T.Quaternion().setFromAxisAngle(radius.clone().cross(own.vel).normalize(), 0.03);
    target.pos.copy(
      radius.applyQuaternion(rotation).add(center).sub(target.stats.com.clone().applyQuaternion(target.q))
    );
    target.vel.copy(own.vel).applyQuaternion(rotation);
    target.vesselName = PRACTICE_TARGETS[close ? 'docking' : 'transfer'];
    setTarget(own, own, target);
    if (close) {
      const a = own.parts.find(p => spec(p).docking && !p.dockPartner),
        b = target.parts.find(p => spec(p).docking && !p.dockPartner);
      if (!a || !b) throw Error('空いているドッキングポートが必要です');
      const pose = portPose(own, a.id);
      if (!pose) throw Error('ドッキングポートが見つかりません');
      target.q
        .copy(pose.q)
        .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI))
        .multiply(partRotation(b).invert());
      const targetPose = portPose(target, b.id);
      if (!targetPose) throw Error('ドッキングポートが見つかりません');
      target.pos.add(pose.position.clone().addScaledVector(pose.normal, 20).sub(targetPose.position));
      target.vel.copy(own.vel);
      target.holdQ = target.q.clone();
      target.sasMode = 'hold';
      own.dockingPorts = {own: a.id, target: b.id};
      own.portTranslationEnabled = true;
    }
    return worldFromFlight(saveFlight(own, world.flightMeta), {history: world.history});
  } finally {
    own.dispose();
  }
}
