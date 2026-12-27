import type {Shaped} from './shape.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {pendingBurns} from './burn-schedule.js';
import {airEntry} from './air-entry.js';
import {coastHolds} from './coast-flight.js';
import type {Flight} from './core.js';
import {SUBMERGED, waterDepth} from './dive-record.js';
import {craftKind} from './livery-frame.js';
import {surfaceImpactTime} from './orbit-plan.js';
import {centerOfMass} from './center-of-mass.js';
import {recoveryStatus} from './vessel-recovery.js';
import {spec} from './catalog.js';
import {loadFlight, saveFlight, type SavedFlight} from './flight-save.js';
import {fleet, canControl, crewed, selectVessel} from './fleet.js';
import {standsIn} from './surface-point.js';
import {playerName} from './player-name.js';
const anchor = (v: {parts: readonly (Shaped & {id: string})[]}): string =>
  (v.parts.find(p => spec(p).control) || v.parts[0]).id;
export interface TrackingOptions {
  includeOrbit?: boolean;
}
export type TrackingRow = ReturnType<typeof trackingList>[number];
/** What a craft does where it is; the station's word for it is in station-rows.ts. */
export type CraftState = 'broken' | 'landed' | 'under' | 'afloat' | 'orbit' | 'falling' | 'flying';
function craftState(v: Flight, afloat: boolean): CraftState {
  const {altitude, periapsis, energy, vertical, stable, body} = v.orbit;
  if (v.crashed) return 'broken';
  if (v.landed) return 'landed';
  if (waterDepth(v) > SUBMERGED) return 'under';
  if (afloat) return 'afloat';
  if (stable) return 'orbit';
  // Above the air the path says it. In the air a craft that can be flown flies; any other comes down.
  return (
    altitude > body.atmosphereTop
      ? periapsis <= body.atmosphereTop && (energy < 0 || vertical < 0)
      : !canControl(v)
  )
    ? 'falling'
    : 'flying';
}
export function trackingList(
  record: SavedFlight | null | undefined,
  {includeOrbit = false}: TrackingOptions = {}
) {
  if (!record) return [];
  const root = loadFlight(record);
  try {
    const holds = includeOrbit ? coastHolds(root) : new Map<string, never>();
    return fleet(root).map((v, i) => {
      const recovery = recoveryStatus(v);
      return {
        id: anchor(v),
        /** The name alone, as it can be changed. */
        vesselName: playerName(v.vesselName) || '飛行',
        name: (playerName(v.vesselName) || '飛行') + (i === 0 ? ' / 操作中' : ''),
        bodyId: v.orbit.bodyId,
        bodyName: v.orbit.body.name,
        /** What it is; null for a piece that nobody can fly. */
        kind: v.parts.some(p => spec(p).control) ? craftKind(v.parts) : null,
        /** 'シルコ砂海 · ' where it stands on named ground. */
        place: v.landed ? standsIn(v) : '',
        universalTime: v.universalTime,
        /** Where it is in the world and the orbit it is on, for the map. */
        position: includeOrbit ? centerOfMass(v) : undefined,
        orbit: includeOrbit ? v.orbit : undefined,
        parts: v.parts.length,
        altitude: v.orbit.altitude,
        apoapsis: v.orbit.apoapsis,
        periapsis: v.orbit.periapsis,
        /** Seconds until a falling craft is in the air, or on ground without any; null when nothing is known of it. */
        arrival: arrival(v),
        speed: v.orbit.speed,
        surfaceSpeed: surfaceRelativeVelocity(centerOfMass(v), v.vel, v.universalTime).length(),
        time: v.time,
        controllable: canControl(v),
        /** The craft that is flown, or was last. */
        active: i === 0,
        crewed: crewed(v),
        stable: v.orbit.stable && !v.landed && !v.crashed,
        landed: v.landed,
        pendingBurns: pendingBurns(v),
        recovery,
        state: craftState(v, recovery.afloat),
        /** Why it holds up fast time for everybody; null when it does not. */
        holds: holds.get(v.vesselId) ?? null
      };
    });
  } finally {
    root.dispose();
  }
}
function arrival(v: Flight): {in: 'air' | 'ground'; seconds: number} | null {
  if (v.landed || v.crashed) return null;
  const air = airEntry(v.orbit),
    ground = v.orbit.body.atmosphereTop > 0 ? Infinity : surfaceImpactTime(v.orbit);
  return air
    ? {in: 'air', seconds: air.wait}
    : Number.isFinite(ground)
      ? {in: 'ground', seconds: ground}
      : null;
}
export function trackedFlight(
  record: SavedFlight,
  partId: string,
  observe = false
): {record: SavedFlight; observe: string | null} {
  let root = loadFlight(record);
  try {
    const target = fleet(root).find(v => v.parts.some(p => p.id === partId));
    if (!target) throw Error('選択した機体が見つかりません');
    if (!observe) root = selectVessel(root, target);
    return {
      record: saveFlight(root, {...record.meta, name: root.vesselName || record.meta?.name, pilot: null}),
      observe: observe ? partId : null
    };
  } finally {
    root.dispose();
  }
}
