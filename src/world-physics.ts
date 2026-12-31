import {bayShelters} from './bay-shelter.js';
import {stepTethers} from './tether.js';
import {stepGrainBlasts} from './grain-blast.js';
import {stepGenerators} from './grain-power.js';
import {sendWorkOut, supplyCraft} from './motor-supply.js';
import {resolveVesselCollisions} from './vessel-collision.js';
// The scheduler owns the epoch and reads every target at the same step boundary.
// It accepts a flat fleet; neither its order nor its selected vessel owns time.
export function advanceWorldPhysics(
  vessels: readonly import('./core.js').Flight[],
  universalTime: number,
  dt: number,
  activeVesselId: string,
  input: import('./core.js').FlightInput = {},
  /** Wrecks that lie still far away: carried round with the ground, not stepped (left-alone.ts). */
  asleep?: ReadonlySet<object>
): number {
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(universalTime) || universalTime < 0)
    throw Error('物理更新の時刻が不正です');
  const ids = new Set();
  for (const v of vessels) {
    if (ids.has(v.vesselId) || v.universalTime !== universalTime)
      throw Error('世界の機体IDまたは共通時刻が不一致です');
    ids.add(v.vesselId);
  }
  if (!ids.has(activeVesselId)) throw Error('操縦対象が世界に存在しません');
  // A vessel reads its target as it was at the start of the step, whichever of the two steps first. Only
  // vessels that are someone's target need a snapshot, and only of what stepBody reads from a target.
  const targets = new Set<import('./core.js').Flight | null>(vessels.map(v => v.navigationTarget)),
    snapshots = new Map<import('./core.js').Flight | null, import('./core.js').FlightTarget>();
  for (const v of vessels)
    if (targets.has(v))
      snapshots.set(v, {
        parts: v.parts,
        stats: v.stats,
        pos: v.pos.clone(),
        q: v.q.clone(),
        vel: v.vel.clone(),
        omega: v.omega.clone()
      });
  // So does a craft standing in another's cargo bay read the air it is carried in.
  const shelters = bayShelters(vessels);
  const endTime = universalTime + dt;
  for (const v of vessels) v.universalTime = endTime;
  try {
    for (const v of vessels)
      if (asleep?.has(v)) v.lieStill(dt);
      else
        v.stepBody(
          dt,
          v.vesselId === activeVesselId ? input : {},
          snapshots.get(v.navigationTarget) ?? null,
          shelters?.get(v)
        );
  } catch (error) {
    // The caller keeps its clock when a step fails; vessels left ahead of it would be rejected forever.
    for (const v of vessels) v.universalTime = universalTime;
    throw error;
  }
  // Vessels step in separate worlds; contacts between them are resolved afterwards.
  resolveVesselCollisions(asleep?.size ? vessels.filter(v => !asleep.has(v)) : vessels, dt);
  sendWorkOut(vessels, dt);
  stepGenerators(vessels, dt);
  supplyCraft(vessels);
  stepGrainBlasts(vessels, activeVesselId);
  stepTethers(vessels, activeVesselId, dt);
  return endTime;
}
