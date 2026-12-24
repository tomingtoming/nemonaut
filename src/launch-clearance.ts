import * as T from 'three';
import {spec} from './catalog.js';
import {boxCenter, partCenter, partRotation, type AeroPart} from './aero.js';
import {boxCorners} from './part-frame.js';
import {PRIMARY, bodyAltitude, bodyGravity, bodyOrbitState, bodyUp, referenceBody} from './celestial.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {playerName} from './player-name.js';
/** The vessel fields the launch clearance check reads. */
export interface ClearanceVessel {
  parts: readonly AeroPart[];
  q: T.Quaternion;
  pos: T.Vector3;
  vesselId: string;
  vesselName?: string | null;
  environment: string;
  /** Present on flights: lets the check see a vessel that is still in the air above the site. */
  vel?: T.Vector3;
  landed?: boolean;
  universalTime?: number;
}
export interface LaunchBlocker {
  id: string;
  name: string;
  /** Not on the site now, but above it or on a path that falls back onto it. */
  airborne?: boolean;
}
export interface LaunchSiteError extends Error {
  code?: string;
  blockers?: LaunchBlocker[];
}
function corners(v: ClearanceVessel): T.Vector3[] {
  const out: T.Vector3[] = [];
  for (const p of v.parts) {
    const center = boxCenter(p),
      q = partRotation(p);
    for (const corner of boxCorners(spec(p).size))
      out.push(corner.applyQuaternion(q).add(center).applyQuaternion(v.q).add(v.pos));
  }
  return out;
}
function bounds(v: ClearanceVessel): T.Box3 {
  return new T.Box3().setFromPoints(corners(v));
}
/** Extent around v.pos along `up`: horizontal radius and the lowest point's height. */
function footprint(v: ClearanceVessel, up: T.Vector3) {
  let radius = 0,
    low = Infinity;
  for (const c of corners(v)) {
    const d = c.sub(v.pos),
      h = d.dot(up);
    low = Math.min(low, h);
    radius = Math.max(radius, d.addScaledVector(up, -h).length());
  }
  return {radius, low};
}
const MARGIN = 2;
// Resting: in contact with the ground or sea and not moving relative to it (the landed flag also
// needs half a second of contact, so a freshly placed or floating vessel may not carry it yet).
const REST_SPEED = 1,
  REST_HEIGHT = 1;
/**
 * A vessel that is not resting blocks a ground site when it is above the site's column now or
 * may fall into it: its gravity-only path over flat ground with constant gravity (no thrust, lift
 * or drag) is followed, relative to the rotating ground, until its lowest point reaches the site's
 * ground level; if its footprint comes within the site's envelope (craft radius + 2 m margin) at
 * any moment before that, it blocks. Drag only shortens a falling vessel's ground track along the
 * same line, so the segment covers it; lift, thrust and Coriolis drift are not modelled, and fast
 * suborbital craft whose track crosses the site are refused until they have passed.
 * Vessels on a stable orbit, escaping, or near another body are not coming down here.
 */
function fallsOnSite(candidate: ClearanceVessel, v: ClearanceVessel, time: number): boolean {
  if (!v.vel || v.landed || referenceBody(v.pos, time).id !== PRIMARY.id) return false;
  const orbit = bodyOrbitState(v.pos, v.vel, time, PRIMARY);
  if (orbit.stable || (orbit.energy >= 0 && orbit.vertical > 0)) return false;
  const up = bodyUp(candidate.pos, time, PRIMARY),
    site = footprint(candidate, up),
    own = footprint(v, up),
    relative = surfaceRelativeVelocity(v.pos, v.vel, time, PRIMARY),
    offset = v.pos.clone().sub(candidate.pos),
    height = offset.dot(up) + own.low - site.low,
    rise = relative.dot(up),
    g = bodyGravity(candidate.pos, time, PRIMARY).length();
  const clearance = Math.min(...corners(v).map(c => bodyAltitude(c, time, PRIMARY)));
  if (relative.length() < REST_SPEED && clearance < REST_HEIGHT) return false;
  // Time for the lowest point to come down to the site's ground level.
  const fall = height <= 0 ? 0 : (rise + Math.sqrt(rise * rise + 2 * g * height)) / g;
  const horizontal = offset.addScaledVector(up, -offset.dot(up)),
    drift = relative.addScaledVector(up, -rise),
    speed2 = drift.lengthSq(),
    closest = speed2 > 0 ? Math.min(fall, Math.max(0, -horizontal.dot(drift) / speed2)) : 0;
  return horizontal.addScaledVector(drift, closest).length() < site.radius + MARGIN + own.radius;
}
export function launchObstructions(
  candidate: ClearanceVessel,
  others: readonly ClearanceVessel[]
): LaunchBlocker[] {
  if (!['land', 'runway', 'water'].includes(candidate.environment)) return [];
  const envelope = bounds(candidate).expandByScalar(MARGIN),
    time = candidate.universalTime ?? 0,
    blockers: LaunchBlocker[] = [];
  for (const v of others) {
    const name = playerName(v.vesselName) || '名称未設定の機体';
    if (envelope.intersectsBox(bounds(v))) blockers.push({id: v.vesselId, name});
    else if (fallsOnSite(candidate, v, time)) blockers.push({id: v.vesselId, name, airborne: true});
  }
  return blockers;
}
export const blockerLabel = (v: LaunchBlocker): string => v.name + (v.airborne ? '（まだ上空を飛行中）' : '');
export function assertLaunchClear(candidate: ClearanceVessel, others: readonly ClearanceVessel[]): void {
  const blockers = launchObstructions(candidate, others);
  if (!blockers.length) return;
  const error: LaunchSiteError = new Error('出発地点を使用中：' + blockers.map(blockerLabel).join('、'));
  error.code = 'launch_site_occupied';
  error.blockers = blockers;
  throw error;
}
