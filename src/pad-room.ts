// Where the pads of a stand may press on a craft: not on a window, a door or a hatch, not on a fitting, and not on what is
// written there. Asked of the same lists the skins are drawn from, so it holds for any craft. Pure (vector maths only).
import {Vector3, type Matrix4} from 'three';
import {spec, type Part} from './catalog.js';
import {surfacesOf, type CraftDress} from './craft-livery.js';
import type {CraftDetails} from './livery-details.js';
import {paintMatrix} from './livery-frame.js';
import {onMark, type CraftSurfaces} from './livery-layout.js';
import {marksOf} from './marks.js';
import {vesselPointToPart} from './part-frame.js';
import {bodySkin} from './shape-skin.js';
import {bodyFeatures, directionAt} from './skin-body.js';
import {doorSize} from './skin-structure.js';

/** What a craft on the stand wears: its marks in their places, and its fittings. */
export interface Worn {
  dress: CraftDress;
  details: CraftDetails;
}
/** Whether something that must stay free lies at one of some points of the hall, on or close to the skin of a part. */
export type Covered = (p: Part, points: readonly Vector3[]) => boolean;
/** Air (m) round all of it. */
const AIR = 0.04;
interface Kept {
  y: number;
  theta: number;
  half: readonly [across: number, along: number];
}
function keptOn(p: Part, worn: Worn | null): Kept[] {
  const {shape} = spec(p);
  if (shape?.kind !== 'body') return [];
  const skin = bodySkin(shape),
    list: Kept[] = bodyFeatures(shape).map(f => ({
      y: f.y,
      theta: directionAt(skin, f.y, f.girth),
      half: [f.halfW, f.halfH]
    }));
  for (const d of worn?.details.get(p.id) ?? []) {
    if (d.end) continue;
    // (A ring or a ribbed wall is there to be held by; the door in one is not.)
    if (!d.built) list.push(d);
    else if (d.built.door !== undefined) {
      const {w, h} = skin.at(d.y),
        door = doorSize(Math.min(w, h), 2 * d.half[1]);
      list.push({y: d.y, theta: d.built.door, half: [door.wide / 2, door.long / 2]});
    }
  }
  return list;
}
/** Of a craft and what it wears; without that, what its shapes have cut into them. */
export function coveredOn(parts: readonly Part[], worn: Worn | null = null): Covered {
  const known = new Map<string, Kept[]>();
  let toPaint: Matrix4 | null = null,
    hull: CraftSurfaces | null = null;
  return (p, points) => {
    let kept = known.get(p.id);
    if (!kept) known.set(p.id, (kept = keptOn(p, worn)));
    const {shape} = spec(p);
    if (shape?.kind === 'body' && kept.length) {
      const skin = bodySkin(shape),
        here = points.map(at => vesselPointToPart(p, at)),
        ys = here.map(q => q.y),
        [low, high] = [Math.min(...ys) - AIR, Math.max(...ys) + AIR],
        level = kept.filter(k => k.y + k.half[1] > low && k.y - k.half[1] < high);
      if (level.length) {
        // (A pad is small: the section at its middle does for all of it.)
        const {w, h, x, z} = skin.at((low + high) / 2);
        for (const q of here) {
          const theta = Math.atan2(q.x - x, q.z - z);
          for (const k of level) {
            const round = theta - k.theta - 2 * Math.PI * Math.round((theta - k.theta) / (2 * Math.PI));
            if (Math.abs(q.y - k.y) < k.half[1] + AIR && (Math.abs(round) * (w + h)) / 4 < k.half[0] + AIR)
              return true;
          }
        }
      }
    }
    if (!worn) return false;
    const {livery, frame} = worn.dress.of(p),
      own = frame === worn.dress.frame,
      into = own ? (toPaint ??= paintMatrix(frame)) : paintMatrix(frame),
      painted = points.map(at => at.clone().applyMatrix4(into));
    if (frame.marks?.some(m => painted.some(q => onMark(m, livery, q, AIR)))) return true;
    if (!marksOf(p).length) return false;
    // What a player has put there by hand.
    hull ??= surfacesOf(parts, worn.dress.livery);
    const by = paintMatrix(hull.measured.frame),
      here = points.map(at => at.clone().applyMatrix4(by));
    return hull.byHand(p).some(o => here.some(q => o.q.distanceTo(q) < o.room));
  };
}
