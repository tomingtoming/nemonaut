// A leg that has no room in the wing it hangs from: how thick that would have to be, how much nearer to the root the leg fits,
// or which lighter one does, so that the workshop says what helps instead of only that the wing is too thin. Pure.
import * as T from 'three';
import {PARTS, isPartType, spec, type PartType} from './catalog.js';
import type {FlightPart} from './core.js';
import {gearRoom, type Around} from './gear-room.js';
import {partRotation, vesselPointToPart} from './part-frame.js';
import {reshape} from './reshape.js';
import {SHAPE_LIMITS} from './shape.js';
import {wingSkin} from './shape-skin.js';

export interface GearCure {
  /** Thickness (share of the chord) now, and the one at which it fits. */
  now: number;
  thick?: number;
  /** Metres toward the root at which it fits, at `thick` where that is given too. */
  inward?: number;
  /** A lighter leg that fits in its place. */
  lighter?: PartType;
  /** How much (m) stands out over the wing, now and at the greatest thickness. */
  over: number;
  least: number;
}
interface Stand {
  leg: FlightPart;
  parts: readonly FlightPart[];
}
/** Ways toward the root that are tried (m). */
const INWARD = [0.1, 0.2, 0.35, 0.5, 0.7];
/** What would give a leg room in the wing it hangs from; null for one that hangs from something else. */
export function gearCure(
  leg: FlightPart,
  parts: readonly FlightPart[],
  around?: Around<FlightPart>
): GearCure | null {
  const wing = parts.find(p => p.id === leg.parent),
    shape = wing?.shape;
  if (!wing || shape?.kind !== 'wing') return null;
  const [low, limit] = SHAPE_LIMITS.wing.thick,
    [now] = shape.thick,
    taper = shape.thick[1] / now,
    room = (s: Stand) => gearRoom(s.leg, s.parts, around),
    fits = (s: Stand | null): s is Stand => {
      const r = s && room(s);
      return !!r && !r.over && !r.beside;
    },
    /** The wing so thick, the leg let down with its lower side. */
    thickened = (share: number): Stand | null => {
      try {
        const next = reshape(parts, wing.id, {
            ...shape,
            thick: [share, Math.min(limit, Math.max(low, share * taper))]
          }),
          moved = next.find(p => p.id === leg.id);
        return moved ? {leg: moved, parts: next} : null;
      } catch {
        return null;
      }
    },
    /** The leg so much nearer to the root, on the side of the wing it hangs from. */
    nearer = ({leg: at, parts: all}: Stand): number | null => {
      const on = all.find(p => p.id === wing.id),
        own = on?.shape;
      if (!on || own?.kind !== 'wing') return null;
      const skin = wingSkin(own),
        local = vesselPointToPart(on, new T.Vector3(...at.p)),
        {s, x} = skin.locate(local),
        span = T.MathUtils.clamp(s, 0, 1),
        [upper, lower] = [skin.point(span, x, 1), skin.point(span, x, -1)],
        side = local.distanceTo(upper) < local.distanceTo(lower) ? 1 : -1;
      for (const inward of INWARD) {
        const to = span - inward / own.span;
        if (to < 0.02) break;
        const by = skin
            .point(to, x, side)
            .sub(side > 0 ? upper : lower)
            .applyQuaternion(partRotation(on)),
          moved: FlightPart = {...at, p: new T.Vector3(...at.p).add(by).toArray()};
        if (fits({leg: moved, parts: all.map(p => (p.id === at.id ? moved : p))})) return inward;
      }
      return null;
    },
    here: Stand = {leg, parts},
    thickest = now < limit ? thickened(limit) : here,
    cure: GearCure = {now, over: room(here).over, least: thickest ? room(thickest).over : room(here).over};
  if (now < limit && fits(thickest)) {
    // (Whole percent, as one would set the slider.)
    let [thin, enough] = [Math.floor(now * 100), Math.round(limit * 100)];
    while (enough - thin > 1) {
      const middle = Math.round((thin + enough) / 2);
      if (fits(thickened(middle / 100))) enough = middle;
      else thin = middle;
    }
    return {...cure, thick: enough / 100};
  }
  const inward = nearer(here);
  if (inward !== null) return {...cure, inward};
  const both = thickest && now < limit ? nearer(thickest) : null;
  if (both !== null) return {...cure, thick: limit, inward: both};
  // A lighter one, hung from the same place of the skin.
  const own = spec(leg);
  for (const type of Object.keys(PARTS).filter(isPartType)) {
    const d = PARTS[type];
    if (!d.leg || !own.leg || d.hidden || d.mass >= own.mass || !!d.steer !== !!own.steer) continue;
    const p: FlightPart = {...leg, type, p: [leg.p[0], leg.p[1] + own.leg.reach - d.leg.reach, leg.p[2]]};
    if (fits({leg: p, parts: parts.map(q => (q.id === leg.id ? p : q))})) return {...cure, lighter: type};
  }
  return cure;
}
/** 「厚さ 15% で収まります（いま 12%）」…, and whether there is anything that helps. */
export function gearCureWords({now, thick, inward, lighter, over, least}: GearCure): {
  text: string;
  helps: boolean;
} {
  const percent = (v: number) => Math.round(v * 100);
  if (thick !== undefined)
    return {
      text:
        inward === undefined
          ? `厚さ ${percent(thick)}% で収まります（いま ${percent(now)}%）`
          : `厚さ ${percent(thick)}%（いま ${percent(now)}%）と、付け根へ ${percent(inward)} cm 寄せると収まります`,
      helps: true
    };
  if (inward !== undefined) return {text: `付け根へ ${percent(inward)} cm 寄せると収まります`, helps: true};
  if (lighter) return {text: `「${PARTS[lighter].name}」なら収まります`, helps: true};
  return {
    text:
      (over > 0 ? `しまった脚が翼の上に約 ${percent(over)} cm 出ます` : 'しまった車輪が翼のふちから出ます') +
      (least > 0 && least < over - 0.005 ? `（厚さ 20% でも ${percent(least)} cm）` : '') +
      '。見た目だけで、飛ぶのに差しつかえはありません',
    helps: false
  };
}
