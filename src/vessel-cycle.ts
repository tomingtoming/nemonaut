// Switching to another vessel from the flight view with ] and [ (as in KSP): which vessel comes next,
// where the keys go (the map keeps them for its selection) and what is asked before an autopilot is
// given up. Pure: keyboard-input.ts feeds it the flight's vessels and performs the switch.

/** A vessel of the flight as the cycle sees it. */
export interface CycleVessel {
  id: string;
  /** It has a working control part (fleet.ts canControl). */
  controllable: boolean;
  /** Metres from the piloted vessel. */
  distance: number;
}
/**
 * The ring ] and [ walk: the piloted vessel first, then the other controllable vessels, nearest first.
 * While the same vessels exist the ring of the previous press is kept, so that repeated presses visit
 * every vessel once instead of bouncing between the two nearest ones (the distances are measured from a
 * different vessel after every switch).
 */
export function vesselRing(
  previous: readonly string[] | null,
  current: string,
  vessels: readonly CycleVessel[]
): string[] {
  const ids = vessels.filter(v => v.controllable || v.id === current);
  if (
    previous &&
    previous.length === ids.length &&
    previous.includes(current) &&
    ids.every(v => previous.includes(v.id))
  )
    return [...previous];
  return [
    current,
    ...ids
      .filter(v => v.id !== current)
      .sort((a, b) => a.distance - b.distance)
      .map(v => v.id)
  ];
}
/** The vessel after (step 1) or before (step -1) the piloted one in the ring; null when it is alone. */
export function nextInRing(ring: readonly string[], current: string, step: 1 | -1): string | null {
  const at = ring.indexOf(current);
  if (at < 0 || ring.length < 2) return null;
  return ring[(at + step + ring.length) % ring.length] ?? null;
}
/**
 * What ] or [ means now. On the open map the keys select a marker (map-select.ts); in the flight view
 * they switch the piloted vessel. `key` is the printed character (KeyboardEvent.key): the brackets sit on
 * other keys of a Japanese keyboard.
 */
export function vesselKey(key: string, mapOpen: boolean): {to: 'map'} | {to: 'switch'; step: 1 | -1} | null {
  if (key !== '[' && key !== ']') return null;
  return mapOpen ? {to: 'map'} : {to: 'switch', step: key === ']' ? 1 : -1};
}
/**
 * The question asked before the switch, or null when it happens at once. Switching ends whatever
 * autopilot flies the vessel being left and puts time back to 1×; that is only worth a question when an
 * autopilot is at work.
 */
export function switchQuestion(
  autopilot: {name: string} | null,
  warp: number,
  targetName: string
): {title: string; lines: string[]; confirm: string; cancel: string} | null {
  if (!autopilot) return null;
  return {
    title: '自動操縦が中止されます。切り替えますか？',
    lines: [
      '作動中：' + autopilot.name,
      '切り替え先：' + targetName,
      ...(warp > 1 ? ['時間倍率は ' + warp + '倍 から 1倍 に戻ります。'] : [])
    ],
    confirm: '中止して切り替える',
    cancel: 'このまま続ける'
  };
}
