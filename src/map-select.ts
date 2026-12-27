// Selecting another vessel on the orbit map: which marker a click or tap means, when a press is a click
// and not a drag, what the card of the selected vessel says and which of its actions are available.
// Pure: flight-map.ts feeds it the markers it drew and shows the answers.
import {CONTROL_REFUSAL} from './fleet.js';

/** A vessel marker as drawn on the map (canvas px). */
export interface VesselMarker {
  id: string;
  x: number;
  y: number;
}
/** Markers closer than this (px) to the nearest one under the pointer are offered as a list. */
export const TIE_DISTANCE = 10;
/**
 * The vessels a press at (x, y) can mean: the markers within `radius`, nearest first, cut to those within
 * `tie` px of the nearest one's distance. One entry is the selection; several are overlapping markers
 * (vessels flying together) the player chooses from.
 */
export function pickVessels(
  markers: readonly VesselMarker[],
  x: number,
  y: number,
  radius: number,
  tie = TIE_DISTANCE
): string[] {
  const hits = markers
      .map(m => ({id: m.id, d: Math.hypot(m.x - x, m.y - y)}))
      .filter(m => m.d < radius)
      .sort((a, b) => a.d - b.d),
    nearest = hits[0];
  if (!nearest) return [];
  return hits.filter(h => h.d - nearest.d <= tie).map(h => h.id);
}
/** Movement (px, |dx| + |dy| from the press) that still counts as a click: a finger wobbles more. */
export function clickSlop(pointerType: string): number {
  return pointerType === 'touch' ? 10 : 2;
}
/** True once a press has moved far enough to be a drag (it then turns the map and selects nothing). */
export function isDrag(dx: number, dy: number, pointerType: string): boolean {
  return Math.abs(dx) + Math.abs(dy) > clickSlop(pointerType);
}
/** The next (step 1) or previous (step -1) vessel of the list; from no selection the first or the last. */
export function cycleSelection(ids: readonly string[], selected: string | null, step: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = selected === null ? -1 : ids.indexOf(selected);
  if (at < 0) return ids[step === 1 ? 0 : ids.length - 1] ?? null;
  return ids[(at + step + ids.length) % ids.length] ?? null;
}
/** What the card reads of a vessel (a MapVesselEntry satisfies it). */
export interface SelectableVessel {
  name: string;
  controllable: boolean;
  landed: boolean;
  /** On the water and still. */
  afloat?: boolean;
  crashed: boolean;
  /** 'シルコ砂海 · ' where it stands on named ground. */
  place?: string;
  target: boolean;
  orbit: {
    body: {name: string};
    altitude: number;
    speed: number;
    stable: boolean;
  };
}
/** One line: body, status as the tracking station words it (tracking.ts), altitude and orbital speed. */
export function vesselSituation(
  v: Pick<SelectableVessel, 'orbit' | 'landed' | 'afloat' | 'crashed' | 'place'>
): string {
  const o = v.orbit;
  return (
    o.body.name +
    ' · ' +
    (v.place ?? '') +
    (v.crashed ? '損傷' : v.landed ? '着地' : v.afloat ? '着水' : o.stable ? '周回軌道' : '飛行中') +
    ' · 高度 ' +
    (o.altitude / 1000).toFixed(1) +
    ' km · 軌道速度 ' +
    o.speed.toFixed(0) +
    ' m/s'
  );
}
export interface VesselActions {
  /** Taking control: refused with the reason the flight gives for the same vessel. */
  switchTo: {enabled: boolean; reason: string};
  /** The target button sets this vessel as the target or, when it is the target, clears it. */
  target: 'set' | 'clear';
}
export function vesselActions(v: Pick<SelectableVessel, 'controllable' | 'target'>): VesselActions {
  return {
    switchTo: v.controllable ? {enabled: true, reason: ''} : {enabled: false, reason: CONTROL_REFUSAL},
    target: v.target ? 'clear' : 'set'
  };
}
/** What a card on the map keeps clear of, in px of the map's own box. */
export interface CardRoom {
  width: number;
  /** The last line that is seen: the map's lower end, or the upper edge of the on-screen keyboard. */
  bottom: number;
  /** The strip with the clocks and the time warp, at the map's upper left. */
  strip: {left: number; top: number; right: number; bottom: number} | null;
}
/**
 * Moves a card off the strip: beside it where the map is wide enough, else under it. `need` is how much of
 * the card, from its top, has to be seen (all of it, or down to the field being typed in): that comes first
 * where there is no room for everything.
 */
export function clearCard(
  card: {left: number; top: number; width: number; height: number},
  {width, bottom, strip}: CardRoom,
  need: number = card.height
): {left: number; top: number} {
  let {left, top} = card;
  if (strip && left < strip.right + 6 && left + card.width > strip.left - 6 && top < strip.bottom + 6) {
    if (strip.right + 6 + card.width <= width - 8) left = strip.right + 6;
    else top = strip.bottom + 6;
  }
  return {left, top: Math.max(8, Math.min(top, bottom - 8 - need))};
}
/** A box on the screen, px. */
export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/**
 * Where a card goes on a phone's map, where little is free: the place nearest to where it would stand
 * (`card`), whole, that covers none of `taken` nor, if there is a choice, the marker it is about. Without
 * room for all of it the card gets lower (its content then scrolls) down to `least`; null when even that
 * fits nowhere.
 */
export function fitCard(
  card: {left: number; top: number; width: number; height: number},
  bounds: ScreenBox,
  taken: readonly ScreenBox[],
  marker: {x: number; y: number},
  least: number
): {left: number; top: number; height: number} | null {
  const GAP = 6,
    {width} = card,
    lefts = [card.left, bounds.left, bounds.right - width, marker.x + 18, marker.x - 18 - width],
    tops = [bounds.top, marker.y + 26];
  for (const t of taken) {
    lefts.push(t.right + GAP, t.left - GAP - width);
    tops.push(t.bottom + GAP);
  }
  const columns = [...new Set(lefts)].filter(x => x >= bounds.left && x + width <= bounds.right);
  for (let height = card.height; ; height = Math.max(least, height * 0.85)) {
    const rows = [
      ...new Set([
        card.top,
        ...tops,
        bounds.bottom - height,
        marker.y - 26 - height,
        ...taken.map(t => t.top - GAP - height)
      ])
    ].filter(y => y >= bounds.top && y + height <= bounds.bottom);
    let best: {left: number; top: number; height: number} | null = null,
      cost = Infinity;
    for (const left of columns)
      for (const top of rows) {
        const covers =
            marker.x > left - 10 &&
            marker.x < left + width + 10 &&
            marker.y > top - 10 &&
            marker.y < top + height + 10,
          far = Math.hypot(left - card.left, top - card.top) + (covers ? 1000 : 0);
        if (
          far < cost &&
          !taken.some(t => left < t.right && left + width > t.left && top < t.bottom && top + height > t.top)
        ) {
          best = {left, top, height};
          cost = far;
        }
      }
    if (best) return best;
    if (height <= least) return null;
  }
}
