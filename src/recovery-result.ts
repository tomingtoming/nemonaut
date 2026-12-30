// What a recovered craft brought home: its name, the greatest thing it did, when it reached what, and the
// figures its flight kept. Shown once at the space centre (tracking-recovery.ts). A craft that has reached
// nothing gets no result: its one line stays enough. Pure: no DOM.
import {named, placed} from './body-names.js';
import {historyActionLabel} from './departure-mode.js';
import {
  atMoon,
  deedText,
  greatest,
  MILESTONES,
  milestoneTimes,
  recordedMilestone,
  type Milestone
} from './flight-milestones.js';
import {depthText, duration, height} from './flight-result.js';
import {altitudeText} from './map-rows.js';
import {referenceBody} from './celestial.js';
import {pointBelow, pointDistance, pointText, type SurfacePoint} from './surface-point.js';
import {Vector3} from 'three';
import type {WorldHistoryEvent} from './world-history.js';
import type {WorldVessel} from './world-save.js';
import {playerName} from './player-name.js';
export interface RecoveryResult {
  name: string;
  /** What it did, in one sentence. */
  deed: string;
  /** Label and value: what it reached and when (T+), then the figures of the flight. */
  steps: [string, string][];
  figures: [string, string][];
  /** What else it has brought (kompeito-ui.ts). */
  brought?: string | null;
}
const MOON_STEP = {arrival: 'モナカの重力圏', orbit: 'モナカを回る軌道', landing: 'モナカに着陸'} as const;
function stepName(m: Milestone): string {
  const at = atMoon(m);
  return at?.place
    ? placed(MOON_STEP.landing, at.place)
    : at
      ? named(MOON_STEP[at.deed], at.moon)
      : m === 'space'
        ? '宇宙に到達'
        : '母星を回る軌道';
}
/** The launch pad (surface-point.ts counts from it). */
const PAD: SurfacePoint = {body: 'planet', latitude: 0, longitude: 0};
/** Records that are deeds of their own. */
const DEEDS = new Set(['delivery', 'survey', 'precision-landing', 'glow']);
type Recovered = Pick<
  WorldVessel,
  'vesselId' | 'vesselName' | 'parts' | 'pos' | 'state' | 'environment' | 'maxDepth'
>;
/** `now`: the universal time of the world it stands in. */
export function recoveryResult(
  v: Recovered,
  now: number,
  history: readonly WorldHistoryEvent[],
  storage: Pick<Storage, 'getItem'>
): RecoveryResult | null {
  const position = new Vector3(...v.pos);
  if (referenceBody(position, now).id !== 'planet') return null;
  const since = now - v.state.time,
    times = new Map<Milestone, number>();
  for (const [reached, at] of milestoneTimes(v.vesselId, now, storage)) times.set(reached, at - since);
  const mine = history.filter(
    e => e.universalTime >= since - 1 && e.partIds?.some(id => v.parts.some(p => p.id === id))
  );
  for (const e of mine) {
    const same = recordedMilestone(e);
    if (same && !times.has(same)) times.set(same, e.missionTime);
  }
  const reached = new Set(times.keys()),
    deeds = mine.filter(e => DEEDS.has(e.type));
  const depth = v.maxDepth ?? 0;
  if (!greatest(reached) && !deeds.length && !depth) return null;
  const at = (t: number) => 'T+ ' + duration(Math.max(0, t)),
    place = pointBelow(position, now, 'planet');
  const figures: [string, string][] = depth ? [['最大深度', depthText(depth)]] : [];
  // A submarine that never left the water has no height to tell.
  if (!depth || v.state.maxAltitude >= 10) figures.push(['最高高度', height(v.state.maxAltitude)]);
  figures.push(['飛行時間', duration(v.state.time)], ['着地点', pointText(place)]);
  if (v.environment === 'land') figures.push(['発射台からの距離', altitudeText(pointDistance(place, PAD))]);
  return {
    name: playerName(v.vesselName) || '機体',
    deed: greatest(reached)
      ? deedText(reached)
      : depth
        ? '海の中へもぐって、ぶじに帰ってきました！'
        : 'ぶじに帰ってきました！',
    steps: [
      ...MILESTONES.flatMap((m): [string, string][] => {
        const t = times.get(m);
        return t === undefined ? [] : [[stepName(m), at(t)]];
      }),
      ...deeds.map((e): [string, string] => [historyActionLabel(e) ?? '', at(e.missionTime)])
    ],
    figures
  };
}
