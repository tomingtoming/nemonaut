// Fields of a frozen baseline that are no longer compared. A frozen baseline (v1, v2) cannot be
// recorded again, so a recorded value that embodied an engine defect which has since been fixed is
// listed here instead, with the reason. Everything else in its case is still compared, and a retired
// field must still be present in the replay in the recorded shape: a finite number, a unit quaternion
// (an attitude) or a flag. Nothing else can be retired, and only a listed path is.
export const retired=[
 {version:2,case:'capsule-tank-impulse-ranking',path:'result.samples[3].vessels[0].resources[0].charge',
  // From about t = 1 s the capsule rests on the ground with SAS on. The recorded charge (990.82393)
  // includes SAS power spent against the jitter of stale ground contacts, which the engine no longer
  // produces (990.82551 now; the tolerance is 0.001). tests/golden/js-v3.json pins the corrected run.
  reason:'SAS power spent against stale-contact jitter while resting on the ground'},
 // The winged craft of this case flies at 500 m/s through the stall. Its wing drag follows the
 // corrected polar, and since the drag became Mach-dependent also the wave drag and supersonic drag
 // due to lift, so SAS meets other moments and draws other power: the charge differs by up to 0.049
 // at the three checkpoints after the start (tolerance 0.001). Position, velocity, attitude and the
 // overload failures still match the recording. tests/golden/js-v3.json pins the corrected run as
 // wing-overload-corrected-polar.
 ...[1,2,3].map(sample=>({version:1,case:'wing-overload',path:`result.samples[${sample}].vessels[0].resources[0].charge`,
  reason:'wing drag polar corrected (aspect-ratio-dependent induced drag), owner ruling 2026-12-02'})),
 // Bodies gained subsonic skin friction on their wetted area and base drag on bluff aft ends. The
 // rover of this case now lags its recording along z by 0.067 m and 0.036 m/s at the third
 // checkpoint and by 0.135 m at the last (tolerances 0.05 m and 0.02 m/s). Its attitude at the last
 // checkpoint also differs by 0.0029 rad (tolerance 0.002); the owner ruled on 2026-12-05 that this
 // attitude is retired too.
 ...['result.samples[2].vessels[0].position[2]','result.samples[2].vessels[0].velocity[2]','result.samples[3].vessels[0].position[2]','result.samples[3].vessels[0].quaternion']
  .map(path=>({version:1,case:'rover-drive-turn-brake-save',path,reason:'body skin friction and base drag, owner ruling 2026-12-05'})),
 // The probe of this case spends other SAS power under the new body drag: its charge differs by
 // 0.017 at the last two checkpoints (tolerance 0.001). The wreck's landed flag at checkpoint 180
 // also differs. In both runs it is set from tick 149; it now clears at tick 181 instead of 180, so
 // the checkpoint falls on the other side of that tick; the owner ruled on 2026-12-05 that this flag
 // is retired too.
 ...[2,3].map(sample=>({version:1,case:'fuel-tank-impact',path:`result.samples[${sample}].vessels[0].resources[0].charge`,
  reason:'body skin friction and base drag, owner ruling 2026-12-05'})),
 {version:1,case:'fuel-tank-impact',path:'result.samples[2].vessels[1].state.landed',
  reason:'body skin friction and base drag: the landed flag clears one tick later, owner ruling 2026-12-05'},
 // The body crossflow law (Allen and Perkins, Cdc 0.7 on a round part's planform) adds sideways drag
 // on the rover's round parts while it turns: at the third checkpoint its x velocity differs by 0.023
 // m/s (tolerance 0.02) and its attitude by 0.0027 rad (tolerance 0.002), at the last its x position
 // by 0.108 m (tolerance 0.05). The rover still passes at Cdc 0.4 and fails from about 0.55; the
 // owner ruled on 2026-12-05 to keep 0.7 and retire these.
 ...['result.samples[2].vessels[0].velocity[0]','result.samples[2].vessels[0].quaternion','result.samples[3].vessels[0].position[0]']
  .map(path=>({version:1,case:'rover-drive-turn-brake-save',path,reason:'body crossflow drag on round parts (Cdc 0.7), owner ruling 2026-12-05'})),
 // The body drag correction (crossflow, round ends on their circle) moves the capsule slightly
 // differently, so SAS draws other power: the charge differs by 0.0015 and 0.0030 at the second and
 // third checkpoints (tolerance 0.001). tests/golden/js-v3.json pins the corrected run.
 ...[1,2].map(sample=>({version:2,case:'capsule-tank-impulse-ranking',path:`result.samples[${sample}].vessels[0].resources[0].charge`,
  reason:'SAS power under the corrected body drag (crossflow, round ends on their circle), owner ruling 2026-12-05'})),
 // Body lift (Allen and Perkins: viscous crossflow across the axis, the slender-body potential term at
 // a windward end) gives the probe-and-tank craft of the two tank impacts a normal force and a moment
 // once they bounce and drift sideways: SAS spends other power against the moment (the charge
 // differs by up to 0.016, tolerance 0.001; without the moment 0.0026 remains on the empty tank and
 // the full one passes). In wing-overload the probe's lift bends its path through the stall, and its
 // temperature at the last checkpoint differs by 0.1019 K (tolerance 0.1). tests/golden/js-v3.json
 // pins the corrected runs.
 ...[1,2,3].map(sample=>({version:1,case:'empty-tank-impact',path:`result.samples[${sample}].vessels[0].resources[0].charge`,
  reason:'SAS power against the body lift moment, owner ruling 2026-12-08'})),
 {version:1,case:'fuel-tank-impact',path:'result.samples[1].vessels[0].resources[0].charge',
  reason:'SAS power against the body lift moment, owner ruling 2026-12-08'},
 {version:1,case:'wing-overload',path:'result.samples[3].vessels[0].resources[0].temperature',
  reason:'body lift bends the path through the stall, owner ruling 2026-12-08'},
 // The probe of this case falls at 22 m/s until its battery breaks off. With the body's normal
 // forces turning it about its centre of mass (d7752c3) its SAS spends other power before the break,
 // so the battery wreck leaves with a charge 0.0019 lower (tolerance 0.001), the same at the three
 // checkpoints after it. With the misplaced drag moment of 9284348 it happened to pass.
 ...[1,2,3].map(sample=>({version:2,case:'probe-battery-impulse-ranking',path:`result.samples[${sample}].vessels[1].resources[0].charge`,
  reason:'SAS power against the body moment before the battery breaks off, owner ruling 2026-12-09'}))
];
/**
 * The retired paths of each case of one baseline, as a Map from case name to paths. Throws when an
 * entry of that version names a case the baseline does not have, so that the list cannot outlive
 * what it refers to. A path that a case does not have is reported by compareGolden.
 */
export function retiredFields(version,caseNames,entries=retired){
 const names=new Set(caseNames),fields=new Map();
 for(const entry of entries.filter(entry=>entry.version===version)){
  if(!names.has(entry.case))throw Error(`Retired golden field names a missing case: v${version} ${entry.case} ${entry.path}`);
  fields.set(entry.case,[...(fields.get(entry.case)??[]),entry.path]);
 }
 return fields;
}
