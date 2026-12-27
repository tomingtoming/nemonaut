import {frozenLivery} from './craft-livery.js';
import {randomId} from './random-id.js';
import {assertLaunchClear} from './launch-clearance.js';
import {validUniversalTime, setUniversalTime} from './universal-time.js';
import {normalizeSymmetry} from './symmetry.js';
import {Flight, validateCraft, type FlightPart} from './core.js';
import {spec} from './catalog.js';
import {loadFlight, type SavedFlight} from './flight-save.js';
import {fleet} from './fleet.js';
import {FLIGHT_ENVIRONMENTS} from './flight-environments.js';
import {turnToEast} from './pad-orientation.js';
import {readyToDrive} from './wheel-steer.js';
export function freshLaunchParts(
  parts: FlightPart[],
  used: ReadonlySet<string> = new Set<string>(),
  makeId: () => unknown = () => randomId()
): FlightPart[] {
  const copy = validateCraft({version: 1, parts}),
    ids = new Map<string, string>();
  for (const p of copy) {
    const id = makeId();
    if (typeof id !== 'string' || !id || id.length > 200 || used.has(id) || [...ids.values()].includes(id))
      throw Error('新しい部品IDが重複しています');
    ids.set(p.id, id);
  }
  const fresh = (old: string): string => {
    const id = ids.get(old);
    if (id === undefined) throw Error('新しい部品IDが見つかりません');
    return id;
  };
  for (const p of copy) {
    const old = p.id;
    p.id = fresh(old);
    if (p.parent) p.parent = fresh(p.parent);
    if (p.dockPartner) p.dockPartner = ids.get(p.dockPartner);
  }
  return normalizeSymmetry(copy, {fresh: true});
}
// Returns a new owned fleet. The serialized prior world is never mutated, even
// on failure. Callers dispose this returned root if they do not adopt it.
export interface LaunchRequest {
  parts: FlightPart[];
  environment: string;
  name: string;
  universalTime?: number | null;
}
export function launchIntoFleet(
  record: SavedFlight | null | undefined,
  {parts, environment, name, universalTime}: LaunchRequest
): Flight {
  if (!FLIGHT_ENVIRONMENTS.includes(environment) || typeof name !== 'string')
    throw Error('出発条件が不正です');
  const checked = validateCraft({version: 1, parts});
  if (checked.filter(p => !p.parent).length !== 1 || !checked.some(p => spec(p).control))
    throw Error('出発には接続済みの機体と制御装置が必要です');
  let previous: Flight | null = null,
    launched: Flight | null = null;
  try {
    previous = record ? loadFlight(record) : null;
    const others = previous ? fleet(previous) : [],
      used = new Set(others.flatMap(v => v.parts.map(p => p.id)));
    if (used.size + checked.length > 400)
      throw Error('飛行中の合計部品数が400を超えます。既存の飛行は保持されています。');
    const time = validUniversalTime(universalTime ?? previous?.universalTime ?? 0);
    if (previous && time !== previous.universalTime) throw Error('出発時の共通時刻が保存と一致しません');
    const fresh = freshLaunchParts([...readyToDrive(checked)], used);
    launched = new Flight(frozenLivery(fresh, name), environment, time);
    turnToEast(launched);
    const base = name.trim().slice(0, 70) || '新しい機体',
      names = new Set(others.map(v => v.vesselName));
    let candidate = base,
      index = 2;
    while (names.has(candidate)) candidate = base + ' / ' + index++;
    launched.vesselName = candidate;
    assertLaunchClear(launched, others);
    // Flatten older launch groups: the depth limit must not become a launch limit.
    for (const v of others) v.detached = [];
    launched.detached = others;
    setUniversalTime(launched, time);
    return launched;
  } catch (e) {
    if (launched) launched.dispose();
    if (previous) previous.dispose();
    throw e;
  }
}
