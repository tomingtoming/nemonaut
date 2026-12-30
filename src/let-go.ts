// What the player is told of craft nobody flies (left-alone.ts): when one is left on its way down, what will become of it;
// and when its way has ended under fast time, how. A broken one leaves the world, with an entry in the operations record.
import * as T from 'three';
import {state} from './app-state.js';
import {hasAir} from './bodies.js';
import {airIn} from './capsule-forecast.js';
import {bodyState, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {LeftEnd} from './coast-flight.js';
import {keplerDrift} from './coast-orbit.js';
import type {Flight} from './core.js';
import {canControl, crewed, fleet} from './fleet.js';
import {endOf, fallOf, type Fall} from './left-alone.js';
import type {LostCraft} from './grain-blast.js';
import {formatDuration} from './orbit-plan.js';
import {playerName} from './player-name.js';
import {overWater} from './surface-frame.js';
import {appendHistory} from './world-history.js';

/** The operations record holds this many entries (world-history.ts); the last thousand are not for dropped stages. */
const ROOM = 9000;
/** Craft that are aimed at or looked at keep their full physics. */
export function keptVessels(flown: Flight): ReadonlySet<object> {
  const kept = new Set<object>();
  for (const v of [flown.navigationTarget, state.trackedDebris]) if (v) kept.add(v);
  return kept;
}
const steerable = (v: Flight): boolean => canControl(v);
/** A dropped piece by its number, a craft by its name, as the line under the warp has them. */
export function vesselWords(name: string): string {
  const piece = / \/ (分離 \d+)$/.exec(name)?.[1];
  return piece ? '切り離した「' + piece : '機体「' + (playerName(name) || '名称未設定の機体');
}
const saved = (fall: Fall): string => (fall.crew ? '。乗員は脱出してぶじです' : '');
/**
 * Takes what is broken out of the flight, and returns the line for the player ('' where there is nothing to say). A dropped
 * stage that stays whole says nothing; a craft that could be steered always does.
 */
export function letGo(flown: Flight, ended: readonly LeftEnd[]): string {
  const lines: string[] = [];
  let pieces = 0,
    piece = '';
  for (const {vesselId, fall} of ended) {
    const v = fleet(flown).find(x => x.vesselId === vesselId);
    if (!v || v === flown) continue;
    const who = vesselWords(v.vesselName ?? ''),
      craft = steerable(v);
    if (fall.end !== 'broken') {
      if (craft)
        lines.push(who + (fall.end === 'floats' ? '」は、ぶじに着水しました' : '」は、ぶじに着地しました'));
      continue;
    }
    if (craft) lines.push(who + '」は、だれも操縦しないまま落ちてこわれました' + saved(fall));
    else {
      pieces++;
      piece = who;
    }
    record(v, craft);
    remove(flown, v);
  }
  if (pieces)
    lines.push(
      pieces === 1
        ? piece + '」は、落ちてこわれました'
        : '切り離した部品 ×' + pieces + 'は、落ちてこわれました'
    );
  return lines.join('。');
}
/** What grains that went off have taken (grain-blast.ts). */
export const recordLost = (v: LostCraft): void => record(v, v.craft);
function record(v: Pick<Flight, 'vesselId' | 'vesselName' | 'time' | 'parts'>, craft: boolean): void {
  const world = state.parkedWorld;
  if (state.practiceSession || !world || (!craft && world.history.length > ROOM)) return;
  world.history = appendHistory(
    {history: world.history, universalTime: Math.max(state.flight?.universalTime ?? 0, world.universalTime)},
    'terminate',
    {
      vesselId: v.vesselId,
      vesselName: (v.vesselName ?? '').slice(0, 80),
      state: {time: v.time},
      parts: v.parts
    }
  );
}
/** What was separated from it stays with the flown craft. */
function remove(flown: Flight, gone: Flight): void {
  for (const v of fleet(flown)) {
    if (!v.detached.includes(gone)) continue;
    v.detached = v.detached.flatMap(x => (x === gone ? gone.detached : [x]));
    break;
  }
  gone.detached = [];
  gone.dispose();
}
/** A fall that begins later than this (s) is told, not asked about: there is time to come back. */
const SOON = 3600;
export interface LeftBehind {
  text: string;
  /** The craft will be lost, and before long. */
  urgent: boolean;
}
/** What will become of a craft that is left now; null where it stays as it is. */
export function leftBehind(f: Flight): LeftBehind | null {
  if (!steerable(f) || f.landed || f.telemetry.groundContact) return null;
  const time = f.universalTime,
    body = referenceBody(f.pos, time),
    about = bodyState(body, time),
    c = centerOfMass(f),
    m = {r: c.clone().sub(about.position), v: f.vel.clone().sub(about.velocity), t: time};
  if (!hasAir(body) || (overWater(c, time, body) && m.r.length() - body.radius < 5)) return null;
  const wait = airIn(m, body);
  if (wait === null) return null;
  const at = wait > 0 ? keplerDrift(m.r, m.v, body.mu, wait) : {position: m.r, velocity: m.v},
    then = bodyState(body, time + wait),
    fall = fallOf(
      {
        ...{parts: f.parts, q: f.q, omega: new T.Vector3(), time: f.time, landedTime: 0, stats: f.stats},
        ...{telemetry: {contacts: 0}, chutes: f.chutes, universalTime: time + wait},
        pos: at.position.clone().add(then.position).sub(f.stats.com.clone().applyQuaternion(f.q)),
        vel: at.velocity.clone().add(then.velocity)
      },
      true
    );
  if (fall.end === 'leaves') return null;
  const when =
    'この機体は、だれも操縦しないと 約' + formatDuration(Math.max(1, Math.round(endOf(fall) - time)));
  return fall.end === 'broken'
    ? {
        text: when + '後に落ちてこわれます' + (crewed(f) ? '（乗員は脱出します）' : ''),
        urgent: wait < SOON
      }
    : {
        text:
          when + (fall.end === 'floats' ? '後に着水して、そこで待ちます' : '後に着地して、そこで待ちます'),
        urgent: false
      };
}
