import {overWater, surfaceRelativeVelocity, surfaceAngularVelocity} from './surface-frame.js';
import * as T from 'three';
import {loadFlight, saveFlight, type SavedFlight} from './flight-save.js';
import {fleet, canControl} from './fleet.js';
import {resolveTargets} from './relative-navigation.js';
import {boxCenter, partCenter, partRotation} from './aero.js';
import {PRIMARY, bodyAltitude, bodyUp, relativeMotion} from './celestial.js';
import {spec} from './catalog.js';
import {centerOfMass} from './center-of-mass.js';
import {enginesPush, type DrivenVessel} from './coast-flight.js';
import {playerName} from './player-name.js';

export type RecoveryVessel = Pick<
  import('./core.js').Flight,
  | 'pos'
  | 'vel'
  | 'universalTime'
  | 'stats'
  | 'q'
  | 'omega'
  | 'throttle'
  | 'environment'
  | 'parts'
  | 'crashed'
  | 'time'
  | 'landed'
> &
  Partial<Omit<DrivenVessel, 'parts' | 'throttle'>>;
/** The throttle does nothing: closed, or left open on a craft without a lit engine that has propellant, or a drive. */
function idle(v: RecoveryVessel): boolean {
  if (v.throttle === 0) return true;
  const {parts, throttle, started, active, fuel, networks} = v;
  if (started === undefined || !active || !fuel || !networks) return false;
  return (
    !parts.some(p => spec(p).poweredWheel || spec(p).thrustMedium === 'water') &&
    !enginesPush({parts, throttle, started, active, fuel, networks})
  );
}
export interface RecoveryStatus {
  /** Down whole and still, on whatever world. */
  resting: boolean;
  /** So at home: nobody fetches a craft from another world, it has to come back by itself. */
  recoverable: boolean;
  bodyId: string;
  action: string;
  reason: string;
  /** It floats on the sea, still or not. */
  afloat: boolean;
}
export function recoveryStatus(v: RecoveryVessel): RecoveryStatus {
  const motion = relativeMotion(v.pos, v.vel, v.universalTime),
    quiet =
      surfaceRelativeVelocity(centerOfMass(v), v.vel, v.universalTime, motion.body).length() < 0.8 &&
      v.omega.clone().sub(surfaceAngularVelocity(motion.body)).length() < 0.15 &&
      idle(v);
  const afloat =
    motion.body.id === PRIMARY.id &&
    v.parts.some(p => {
      const center = boxCenter(p).applyQuaternion(v.q).add(v.pos),
        normal = bodyUp(center, v.universalTime),
        q = v.q.clone().multiply(partRotation(p)),
        size = spec(p).size;
      const extent = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ].reduce(
        (sum, axis, i) =>
          sum + (Math.abs(new T.Vector3(...axis).applyQuaternion(q).dot(normal)) * size[i]) / 2,
        0
      );
      return (
        overWater(center, v.universalTime, motion.body) &&
        Math.abs(bodyAltitude(center, v.universalTime)) <= extent + 0.1
      );
    });
  const resting = !v.crashed && quiet && v.time > 0.5 && (v.landed || afloat),
    recoverable = resting && motion.body.id === PRIMARY.id;
  return {
    resting,
    recoverable,
    bodyId: motion.body.id,
    action: recoverable ? '回収' : '片づける',
    reason: v.crashed
      ? '機体損傷'
      : recoverable
        ? afloat
          ? '着水・静止'
          : '着地・静止'
        : resting
          ? '着地・静止。回収できるのは、母星にもどってからです'
          : v.landed || afloat
            ? '動いている'
            : '飛行中',
    afloat
  };
}

/** What happens to one craft: recovered (with what it brings home) or removed. */
export type RetireMode = 'recover' | 'terminate';
export interface Retired {
  name: string;
  parts: number;
  bodyId: string;
  action: string;
}
// Work on an independent copy: rejection never mutates the caller's world.
export interface RetiredVessels {
  record: SavedFlight | null;
  /** In the order asked for. */
  removed: Retired[];
}
export interface RetiredVessel {
  record: SavedFlight | null;
  removed: Retired;
}
/** Takes craft (each named by one of its parts) out of a flight in one step: all of them, or none and an error. */
export function retireVessels(
  record: SavedFlight,
  items: readonly {partId: string; mode: string}[]
): RetiredVessels {
  const root = loadFlight(record);
  let vessels: import('./core.js').Flight[] = [];
  try {
    vessels = fleet(root);
    const owners = new Map(vessels.flatMap(v => v.parts.map(p => [p.id, v] as const))),
      gone = new Set<import('./core.js').Flight>(),
      removed = items.map(({partId, mode}): Retired => {
        const target = owners.get(partId);
        if (!target || gone.has(target)) throw Error('対象の機体が見つかりません');
        if (!['recover', 'terminate'].includes(mode)) throw Error('片づける操作が不正です');
        const status = recoveryStatus(target);
        if (mode === 'recover' && !status.recoverable)
          throw Error(
            status.resting
              ? '回収できるのは、母星にもどった機体だけです'
              : '回収には損傷のない着地・着水状態と停止が必要です'
          );
        gone.add(target);
        return {
          name: playerName(target.vesselName) || '機体',
          parts: target.parts.length,
          bodyId: status.bodyId,
          action: mode === 'recover' ? '回収' : '片づける'
        };
      }),
      remaining = vessels.filter(v => !gone.has(v)),
      next = remaining.includes(root) ? root : remaining.find(canControl) || remaining[0];
    for (const v of vessels) v.detached = [];
    if (next) {
      next.detached = remaining.filter(v => v !== next);
      resolveTargets(next);
    }
    const result = next
      ? saveFlight(next, {...record.meta, name: next.vesselName || record.meta?.name, pilot: null})
      : null;
    return {record: result, removed};
  } finally {
    // Dispose each physics world exactly once after detaching the ownership tree.
    if (vessels.length) {
      for (const v of vessels) v.detached = [];
      for (const v of vessels) v.dispose();
    } else root.dispose();
  }
}
/** One craft of them. */
export function retireVessel(record: SavedFlight, partId: string, mode: string): RetiredVessel {
  const {record: rest, removed} = retireVessels(record, [{partId, mode}]);
  return {record: rest, removed: removed[0]};
}
