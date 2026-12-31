import {fleet} from './fleet.js';
import {spec} from './catalog.js';
import {liesFar} from './left-alone.js';
import type {Flight, FlightInput} from './core.js';
import type {CoastOptions, CoastResult} from './coast-flight.js';
import {resolveWorldTargets} from './relative-navigation.js';
import {advanceWorldPhysics} from './world-physics.js';
import {feel} from './felt.js';
import {advanceWorldCoast} from './coast-flight.js';

// Flight trees remain an adapter for staging/docking and existing saves. Only
// this registry and clock are used to schedule live normal/coast simulation.
export class WorldRuntime {
  declare activeVesselId: string;
  declare universalTime: number;
  declare vessels: Map<string, Flight>;
  constructor(root: Flight) {
    this.universalTime = root.universalTime;
    this.replace(root);
  }
  replace(root: Flight): void {
    const vessels = fleet(root),
      next = new Map<string, Flight>();
    for (const v of vessels) {
      if (next.has(v.vesselId) || v.universalTime !== this.universalTime)
        throw Error('機体登録のIDまたは世界時刻が不一致です');
      next.set(v.vesselId, v);
    }
    this.vessels = next;
    this.activeVesselId = root.vesselId;
  }
  get active(): Flight | undefined {
    return this.vessels.get(this.activeVesselId);
  }
  /** Wrecks that lie still far from the flown craft, looked for once a second of the world. */
  private asleep: {at: number; of: Map<string, Flight>; set: ReadonlySet<object>} | null = null;
  /** `kept`: vessels that are looked at or aimed at; given, wrecks at rest far away are not stepped. */
  step(dt: number, input: FlightInput = {}, kept?: ReadonlySet<object>): void {
    const vessels = [...this.vessels.values()];
    resolveWorldTargets(vessels);
    const root = this.active;
    this.universalTime = advanceWorldPhysics(
      vessels,
      this.universalTime,
      dt,
      this.activeVesselId,
      input,
      kept && root ? this.sleepers(root, vessels, kept) : undefined
    );
    if (!root) throw Error('操縦中の機体が見つかりません');
    feel(root);
    this.replace(root);
  }
  private sleepers(root: Flight, vessels: readonly Flight[], kept: ReadonlySet<object>): ReadonlySet<object> {
    const known = this.asleep,
      since = known ? this.universalTime - known.at : NaN;
    if (
      known &&
      since >= 0 &&
      since < 1 &&
      vessels.length === known.of.size &&
      vessels.every(v => known.of.get(v.vesselId) === v)
    )
      return known.set;
    const set = new Set<object>(
      vessels.filter(
        v => v !== root && !kept.has(v) && !v.parts.some(p => spec(p).control) && liesFar(v, root.pos)
      )
    );
    this.asleep = {at: this.universalTime, of: new Map(vessels.map(v => [v.vesselId, v])), set};
    return set;
  }
  coast(duration: number, options: CoastOptions = {}): CoastResult {
    const result = advanceWorldCoast(
      [...this.vessels.values()],
      this.universalTime,
      this.activeVesselId,
      duration,
      options
    );
    this.universalTime = result.universalTime;
    return result;
  }
}
