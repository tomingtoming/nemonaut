// The marks a design paints of itself, found again on the craft in the workshop, so that the player can take one and
// move it: each becomes a mark of the part it lies on (marks.ts). How they lie is livery-look.ts's to say.
import * as T from 'three';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {sceneCore} from './scene.js';
import {partFamily, paintMatrix} from './livery-frame.js';
import {FAMILY, PLATE, type Livery, type LiveryFrame, type PlacedMark} from './livery-plan.js';
import {EMBLEM_ASPECT, letteringAspect} from './livery-atlas.js';
import {markFits, type Mark} from './marks.js';
import {partsAlong} from './workshop-pick.js';

/** Where a point lies on a part, and how a direction in the world runs there (across, along). */
export interface OnSkin {
  at: [number, number];
  side: Mark['side'];
  way(world: T.Vector3): readonly [number, number];
}
export interface DesignMark {
  what: PlacedMark['what'];
  /** The part its middle is on, and the mark it would be there; null: no part holds it whole. */
  on: {id: string; mark: Mark} | null;
  /** Painted alike on both sides: the other one is its twin (mark-edit.ts). */
  flanks: boolean;
  covers(point: T.Vector3): boolean;
}
const KIND = {name: 'name', number: 'number', emblem: 'flag'} as const;
export function designMarks(
  parts: readonly FlightPart[],
  livery: Livery,
  frame: LiveryFrame,
  spotOn: (id: string, point: T.Vector3) => OnSkin | null
): DesignMark[] {
  const toWorld = sceneCore().craftRoot.matrixWorld.clone().multiply(paintMatrix(frame).invert()),
    sides = (m: PlacedMark) => (m.face === 'wing' ? [1] : [1, -1]);
  return (frame.marks ?? []).flatMap(m =>
    sides(m).map((side): DesignMark => {
      const {middle, out, read} = lying(m, side);
      middle.applyMatrix4(toWorld);
      out.transformDirection(toWorld);
      read.transformDirection(toWorld);
      const aspect = m.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(livery[m.what]),
        up = out.clone().cross(read),
        hit = partsAlong(middle.clone().addScaledVector(out, m.round + 40), out.clone().negate()).find(h => {
          const part = parts.find(p => p.id === h.id);
          return !!part && (m.on & FAMILY[partFamily(part, frame.axis)]) !== 0;
        }),
        part = hit && parts.find(p => p.id === hit.id),
        spot = hit && spotOn(hit.id, hit.point);
      let on: DesignMark['on'] = null;
      if (part && spot) {
        const inks = m.ink % PLATE,
          away = side < 0 && (m.face === 'rocket' || m.face === 'upright'),
          mark: Mark = {
            kind: KIND[m.what],
            text: '',
            at: spot.at,
            side: spot.side,
            turn: Math.atan2(...spot.way(read)),
            size: m.size,
            long: 8,
            ink: away ? Math.floor(inks / 5) : inks % 5
          };
        // A mark by hand stays on one part: one that ran over a joint is made to fit.
        for (let k = 1; k > 0.4 && !on; k *= 0.93) {
          const smaller = {...mark, size: m.size * k};
          if (markFits(smaller, spec(part).shape, aspect)) on = {id: part.id, mark: smaller};
        }
      }
      return {
        what: m.what,
        on,
        flanks:
          m.face === 'flank' ||
          (m.face !== 'wing' && (m.ink % PLATE) % 5 === Math.floor((m.ink % PLATE) / 5)),
        covers(point) {
          const from = point.clone().sub(hit?.point ?? middle);
          return (
            Math.abs(from.dot(read)) < (m.size * aspect) / 2 &&
            Math.abs(from.dot(up)) < m.size * 0.6 &&
            Math.abs(from.dot(out)) < Math.max(0.3, m.round)
          );
        }
      };
    })
  );
}
/** The middle of a mark in paint space, the way out of the skin there, and the way it is read. */
function lying(m: PlacedMark, side: number): {middle: T.Vector3; out: T.Vector3; read: T.Vector3} {
  const V = (a: number, s: number, h: number) => new T.Vector3(a, s, h),
    turn = m.round ? m.v / m.round : 0,
    [c, s] = [Math.cos(turn), Math.sin(turn)];
  if (m.face === 'wing') return {middle: V(m.a, -m.v, 0), out: V(0, 0, 1), read: V(0, -1, 0)};
  if (m.face === 'flank')
    return {
      middle: m.round ? V(m.a, side * m.round * c, m.level + m.round * s) : V(m.a, 0, m.v),
      out: V(0, side * c, s),
      read: V(side, 0, 0)
    };
  return {
    middle: m.round ? V(m.a, side * m.round * s, m.level + side * m.round * c) : V(m.a, side * m.v, m.level),
    out: V(0, side * s, side * c),
    read: m.face === 'rocket' ? V(1, 0, 0) : V(0, side * c, -side * s)
  };
}
