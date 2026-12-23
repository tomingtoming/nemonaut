// What a flight record holds while autopilots fly the vessel. Saves do not resume autopilots, so a record is taken as if each running autopilot had been stopped at
// that moment: the settings it switched on go back to the vessel's own, and its name is kept so that
// the restore can say which autopilot did not resume. Pure: no DOM, no state.
import type {Flight} from './core.js';
import type {SavedFlightMeta} from './flight-save.js';

/** Vessel settings an autopilot changes, as its own stop puts them back. */
export type PilotSettings = Partial<
  Pick<
    Flight,
    | 'sas'
    | 'sasMode'
    | 'rcsEnabled'
    | 'portTranslationEnabled'
    | 'navigationAuto'
    | 'navigationFrame'
    | 'trim'
    | 'throttle'
  >
>;
/** A running autopilot: its name as the player sees it, its vessel and the settings its stop restores. */
export interface PilotRelease {
  name: string;
  owner: Flight;
  settings: PilotSettings;
  /** The automatic burn arms the plan's own cut-off while it flies: the player's choice for the plan. */
  stopAtTarget?: boolean;
}
const KEYS = [
  'sas',
  'sasMode',
  'rcsEnabled',
  'portTranslationEnabled',
  'navigationAuto',
  'navigationFrame',
  'trim',
  'throttle'
] as const;
/**
 * Runs record() with the settings of f's running autopilots put back, then restores f exactly: the live
 * flight and its autopilots carry on unchanged. Returns the record and the names of those autopilots.
 */
export function recordWithoutPilots<R>(
  f: Flight,
  releases: readonly (PilotRelease | null)[],
  record: () => R
): {record: R; stopped: string[]} {
  const own = releases.filter((r): r is PilotRelease => !!r && r.owner === f);
  if (!own.length) return {record: record(), stopped: []};
  const kept: PilotSettings = {};
  for (const k of KEYS) Object.assign(kept, {[k]: f[k]});
  const holdQ = f.holdQ,
    plan = f.maneuver,
    armed = plan?.stopAtTarget;
  try {
    for (const r of own) {
      Object.assign(f, r.settings);
      if (plan && r.stopAtTarget !== undefined) plan.stopAtTarget = r.stopAtTarget;
    }
    if (f.sasMode === 'maneuver' && !f.maneuver) f.sasMode = 'hold';
    f.holdQ = f.q.clone();
    return {record: record(), stopped: own.map(r => r.name)};
  } finally {
    Object.assign(f, kept);
    f.holdQ = holdQ;
    if (plan) {
      if (armed === undefined) delete plan.stopAtTarget;
      else plan.stopAtTarget = armed;
    }
  }
}
/** The autopilot names a restore reports as not resumed; anything malformed in a save reads as none. */
export function stoppedPilots(meta: SavedFlightMeta | undefined): string[] {
  const value = meta?.stoppedPilots;
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string')
    .slice(0, 8)
    .map(v => v.slice(0, 24));
}
/**
 * The autopilot that can take over a flight saved by an older build while one of its two demonstrations flew it:
 * the sample launch, or the sample return, which most such saves hold. '' for every other save, and for one whose
 * demonstration was over.
 */
export function savedDemo(meta: {pilot?: unknown} | undefined): '自動投入' | '自動着陸' | '' {
  const pilot = meta?.pilot;
  if (typeof pilot !== 'object' || pilot === null || !('kind' in pilot)) return '';
  if ('done' in pilot && pilot.done === true) return '';
  return pilot.kind === 'return' ? '自動着陸' : pilot.kind === 'launch' ? '自動投入' : '';
}
