// What comes home: the craft staged on a copy down to its last separation, as the ascent checks its
// ignition (ascent-readiness.ts). The capsule that is left needs a command part, a parachute and a landing
// speed it survives. The player's vessel is not touched.
import * as T from 'three';
import {dragTable, type Capsule} from './capsule-forecast.js';
import {PARTS} from './catalog.js';
import type {Flight} from './core.js';
import {loadFlight, saveFlight} from './flight-save.js';
import {atmosphere} from './planet.js';
export interface ReturnStages {
  /** Presses of the stage button until the capsule stands alone; 0: it does. */
  presses: number;
  capsule: Capsule;
  /** Speed under the open parachute at sea level (m/s), and whether a heat shield faces the air. */
  speed: number;
  shield: boolean;
}
/** Faster than this (m/s) a hull breaks on the ground (core.ts: 9 m/s). */
const BREAKS = 8.7;
/** The plan of the separations, or why this craft cannot come down under a parachute. */
export function returnStages(f: Flight): ReturnStages | string {
  if (!f.parts.some(p => PARTS[p.type].parachute)) return 'パラシュートがありません';
  if ([...f.chutes.values()].every(c => c.status === 'cut' || c.status === 'landed'))
    return 'パラシュートは使い終わっています';
  const data = saveFlight(f);
  data.detached = [];
  data.targetPartId = null;
  data.dockingPorts = null;
  const copy = loadFlight(data);
  try {
    const keeps = () =>
        copy.parts.some(p => PARTS[p.type].control) &&
        copy.parts.some(p => PARTS[p.type].parachute && copy.chutes.get(p.id)?.status !== 'cut'),
      last = Math.max(-1, ...copy.parts.filter(p => p.parent && PARTS[p.type].decoupler).map(p => p.stage));
    let presses = 0,
      kick = 0;
    const weigh = (): ReturnStages => {
      const chute = copy.parts.reduce((s, p) => s + (PARTS[p.type].parachute ?? 0), 0),
        {mass} = copy.stats,
        speed = Math.sqrt((2 * mass * 9.81) / (atmosphere(0).density * chute * 1.5));
      return {
        presses,
        capsule: {mass, drag: dragTable(copy.bodyAerodynamics), chute, kick},
        speed,
        shield: copy.parts.some(p => !!PARTS[p.type].ablator)
      };
    };
    if (!keeps()) return 'パラシュートと操縦席が同じ機体に残っていません';
    let best = weigh();
    while (copy.stage < last) {
      const before = copy.stage,
        speed = copy.vel.clone();
      copy.stageNext();
      kick += copy.vel
        .clone()
        .sub(speed)
        .dot(new T.Vector3(0, 1, 0).applyQuaternion(copy.q));
      if (copy.stage === before) break;
      presses++;
      if (!keeps()) break;
      best = weigh();
    }
    if (best.speed > BREAKS)
      return 'パラシュートが足りません（着地 約' + best.speed.toFixed(0) + ' m/s。9 m/s以上で壊れます）';
    return best;
  } finally {
    copy.dispose();
  }
}
/** Whether the craft can come down under a parachute at all. */
export const comesHomeByChute = (f: Flight): boolean => typeof returnStages(f) !== 'string';
