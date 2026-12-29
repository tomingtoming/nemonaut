// How one builds a first craft, a part at a time: what comes next on what is there already, in one line, and where it goes.
// They are proposals, not a list to be fulfilled: a step counts as done as soon as something of its kind is on the craft, whoever chose it, and
// a part that is not asked for changes nothing. Pure; first-build.ts shows it.
import * as T from 'three';
import {nodeAvailable, nodePose, occupiedNodes} from './attachment-nodes.js';
import {spec, typeOnly, type PartType} from './catalog.js';
import {lowest} from './craft-turn.js';
import {weightOf} from './craft-figures.js';
import type {FlightPart} from './core.js';
import {gearZone} from './gear-zone.js';
import {isStackEnd} from './node-pick.js';
import {partRotation} from './part-frame.js';
import {shapeCard} from './shape-cards.js';
import {closedEnd, limitWing} from './shape-fit.js';
import {normalizeShape, type BodyShape, type PartShape} from './shape.js';

export type Kind = 'rocket' | 'plane' | 'car' | 'ship';
export const KINDS: readonly Kind[] = ['rocket', 'plane', 'car', 'ship'];
/** The hall a kind is built in. */
export const hallOf = (kind: Kind): 'vab' | 'sph' => (kind === 'rocket' ? 'vab' : 'sph');
export interface NextPart {
  id: string;
  /** Its card in the library: a shape's name, or a part's type. */
  card: string;
  type: PartType;
  shape: PartShape | undefined;
  /** The group of the library it is in. */
  cat: string;
  /** What it is and where it goes, for somebody who has never built one. */
  text: string;
  /** How many stand round the craft at once. */
  copies: '1' | 'mirror' | '2' | '4';
  /** The place on the craft; null for the first part, and where there is none to point at. */
  at: T.Vector3 | null;
  /** Out of the skin there; null at an end of the stack, which draws the part to itself. */
  out: T.Vector3 | null;
}
type Spot = {at: T.Vector3; out?: T.Vector3} | null;
type Parts = readonly FlightPart[];
interface Rule {
  id: string;
  /** A shape of the library, or a part as it is. */
  card?: string;
  part?: PartType;
  /** Its size where the card's own would not do for what comes on it. */
  size?: Partial<BodyShape>;
  /** A wing so many times as large as on its card. */
  times?: number;
  text: string;
  copies?: NextPart['copies'];
  /** It serves only beside this one: who turns that down is not asked for it. */
  with?: string;
  done(parts: Parts): boolean;
  at?(parts: Parts): Spot;
}
const has = (parts: Parts, test: (d: ReturnType<typeof spec>, p: FlightPart) => unknown) =>
    parts.some(p => test(spec(p), p)),
  // (A wing holds fuel, and has a volume: it is no body.)
  isBody = (p: FlightPart) =>
    !spec(p).wing &&
    (p.shape?.kind === 'body' || !!spec(p).stackDiameters || !!spec(p).volume || !!spec(p).control),
  across = (p: FlightPart) => new T.Vector3(1, 0, 0).applyQuaternion(partRotation(p)),
  /** A wing that lies level, or (upright) a fin. */
  level = (p: FlightPart) => !!spec(p).wing && Math.abs(across(p).y) < 0.6,
  cut = (p: FlightPart, role: string) => p.shape?.kind === 'wing' && p.shape.cuts.some(c => c.role === role);
/** A wing that turns as a whole: it steers without a cut. */
const turns = (p: FlightPart) => p.shape?.kind === 'wing' && !!p.shape.moves;
/** The free end of the stack that reaches farthest along a way of the hall. */
function openEnd(parts: Parts, way: T.Vector3): {p: FlightPart; at: T.Vector3} | null {
  const used = occupiedNodes(parts);
  let best: {p: FlightPart; at: T.Vector3; far: number} | null = null;
  // (Behind an engine comes its fire.)
  for (const p of parts.filter(q => !spec(q).thrust))
    for (const i of [0, 1]) {
      if (!isStackEnd(p, i) || closedEnd(p, i) || !nodeAvailable(used, p.id, i)) continue;
      const {position, normal} = nodePose(p, i),
        far = position.dot(way);
      if (normal.dot(way) > 0.7 && (!best || far > best.far)) best = {p, at: position.clone(), far};
    }
  return best;
}
const DOWN = new T.Vector3(0, -1, 0),
  UP = new T.Vector3(0, 1, 0),
  BACK = new T.Vector3(0, 0, -1),
  end = (parts: Parts, way: T.Vector3): Spot => openEnd(parts, way);
/** Whether something can still be hung below a craft that stands: its foot itself is a free end. */
export function opensBelow(parts: Parts): boolean {
  const foot = openEnd(parts, DOWN);
  return !!foot && lowest([foot.p]) < lowest(parts) + 0.05;
}
/** The bodies in a row, and a place on the skin of the one at a station of it (0: its front end, 1: its rear). */
function onRow(parts: Parts, share: number, side: T.Vector3, all = false): Spot {
  // (What hangs at the side, a trunk or a pod, is not of the row.)
  const middle = parts.filter(p => Math.abs(p.p[0]) < 0.2),
    row = middle.filter(p => isBody(p) && !spec(p).thrust && (all || !spec(p).control)),
    use = row.length ? row : middle.filter(p => isBody(p) && !spec(p).thrust),
    half = (p: FlightPart) => spec(p).size[1] / 2,
    front = Math.max(...use.map(p => p.p[2] + half(p))),
    rear = Math.min(...use.map(p => p.p[2] - half(p))),
    z = front - share * (front - rear),
    on = use.find(p => Math.abs(p.p[2] - z) <= half(p) + 1e-6);
  if (!on) return null;
  const [w, , h] = spec(on).size;
  return {
    at: new T.Vector3(on.p[0], on.p[1], z).add(side.clone().multiply(new T.Vector3(w / 2, h / 2, 0))),
    out: Math.abs(side.x) > 0 ? SIDE : side
  };
}
const SIDE = new T.Vector3(1, 0, 0);
/** Beside the very end, behind the main wing where that reaches far back; on the engine too, if that stands there. */
function tailSpot(parts: Parts): Spot {
  const wing = Math.min(
      ...parts.filter(p => p.shape?.kind === 'wing' && level(p)).map(p => p.p[2] - spec(p).size[1] / 2)
    ),
    plain = onRow(parts, 0.85, SIDE);
  if (!plain || !(plain.at.z + 0.65 > wing)) return plain;
  const ends = parts.filter(p => Math.abs(p.p[0]) < 0.2 && isBody(p)),
    rear = Math.min(...ends.map(p => p.p[2] - spec(p).size[1] / 2)),
    z = Math.max(rear + 0.45, Math.min(plain.at.z, wing - 0.7)),
    on = ends.find(p => Math.abs(p.p[2] - z) <= spec(p).size[1] / 2);
  return on ? {at: new T.Vector3(on.p[0] + spec(on).size[0] / 2, on.p[1], z), out: SIDE} : plain;
}
/** Where a wheel is best; null while no wing says so. */
function wheelSpot(parts: Parts, type: PartType): Spot {
  const zone = gearZone(typeOnly(type), parts);
  return zone && {at: new T.Vector3(zone.aside, zone.top, zone.best), out: DOWN};
}
const wheels = (parts: Parts, ahead: boolean): boolean => {
  const {com} = weightOf(parts);
  return has(parts, (d, p) => d.wheel && p.p[2] >= com.z === ahead);
};
const driven = (parts: Parts, ahead: boolean): boolean => {
  // (Of the whole body: a cockpit with a tank and a jet behind it has its middle there.)
  const ends = parts
      .filter(p => isBody(p) && !spec(p).wheel && !spec(p).thrust)
      .flatMap(p => [p.p[2] - spec(p).size[1] / 2, p.p[2] + spec(p).size[1] / 2]),
    middle = ends.length ? (Math.min(...ends) + Math.max(...ends)) / 2 : 0;
  // (Two pairs are two pairs, wherever what was added since has its middle.)
  return (
    parts.filter(p => spec(p).wheel).length > 3 || has(parts, (d, p) => d.wheel && p.p[2] >= middle === ahead)
  );
};
const PLAN: Readonly<Record<Kind, readonly Rule[]>> = {
  rocket: [
    {id: 'pod', part: 'capsule', text: '人が乗るカプセル', done: p => has(p, d => d.control)},
    {
      id: 'chute',
      part: 'parachute',
      text: 'てっぺんに、帰るときのパラシュート',
      done: p => has(p, d => d.parachute),
      at: p => end(p, UP)
    },
    {
      id: 'ring',
      part: 'decoupler',
      text: 'カプセルの下に、分離リング。帰りは、ここから下を切り離します',
      with: 'chute',
      // (Whoever has gone on below has chosen another way home.)
      done: p => has(p, d => d.decoupler || d.thrust || (d.fuel && !d.wing)),
      at: p => end(p, DOWN)
    },
    {
      id: 'tank',
      card: 'tank',
      text: '下に、燃料タンク',
      done: p => has(p, d => d.fuel && !d.wing),
      at: p => end(p, DOWN)
    },
    {
      id: 'engine',
      part: 'engine',
      text: 'タンクの下に、エンジン',
      done: p => has(p, d => d.thrust && d.thrustMedium === 'independent'),
      at: p => end(p, DOWN)
    },
    {
      id: 'fins',
      card: 'rocketFin',
      text: '足もとの横に、まっすぐ飛ぶためのフィンを4枚',
      copies: '4',
      done: p => has(p, d => d.wing),
      at: p => {
        const low = p
          .filter(q => isBody(q) && !spec(q).thrust && !spec(q).control)
          .sort((a, b) => a.p[1] - b.p[1])[0];
        return low
          ? {
              at: new T.Vector3(
                low.p[0] + spec(low).size[0] / 2,
                low.p[1] - spec(low).size[1] / 2 + 0.5,
                low.p[2]
              ),
              out: SIDE
            }
          : null;
      }
    }
  ],
  plane: [
    {id: 'deck', card: 'deck', text: '操縦席のある機首', done: p => has(p, d => d.control)},
    {
      id: 'tank',
      card: 'tank',
      text: 'うしろに、燃料タンク',
      done: p => has(p, d => d.fuel && !d.wing),
      at: p => end(p, BACK)
    },
    {
      id: 'body',
      card: 'fuselage',
      text: 'そのうしろに、胴体',
      // (Whoever has gone on to the wings or the engine wants none.)
      done: p =>
        p.filter(q => isBody(q) && !spec(q).control && !spec(q).thrust).length > 1 ||
        has(p, d => d.wing || d.thrust),
      at: p => end(p, BACK)
    },
    {
      id: 'wing',
      card: 'wing',
      // (With the short legs that fold into the fuselage the nose comes up little: more wing lifts it off sooner.)
      times: 1.3,
      text: 'タンクの横に、主翼。左右いっしょに付きます',
      copies: 'mirror',
      done: p => p.some(q => level(q) && (!cut(q, 'elevator') || cut(q, 'aileron'))),
      at: p => onRow(p, 0.3, SIDE)
    },
    {
      id: 'tail',
      card: 'tailplane',
      text: 'うしろの端の横に、水平尾翼',
      copies: 'mirror',
      done: p =>
        p.some(q => cut(q, 'elevator') || (level(q) && turns(q))) || has(p, d => d.controlAxis === 'pitch'),
      at: p => tailSpot(p)
    },
    {
      id: 'fin',
      card: 'fin',
      text: 'うしろの端の上に、垂直尾翼',
      done: p => p.some(q => !!spec(q).wing && q.shape?.kind === 'wing' && !level(q)),
      at: p => onRow(p, 0.8, UP)
    },
    {
      id: 'engine',
      part: 'jet',
      text: 'いちばんうしろに、エンジン',
      done: p => has(p, d => d.thrust),
      at: p => end(p, BACK)
    },
    {
      id: 'main',
      part: 'gearMainLight',
      text: '緑の所に、うしろの車輪',
      copies: 'mirror',
      // (Wheels that stand wrongly are moved, not doubled.)
      done: p => p.filter(q => spec(q).wheel).length > 1 || wheels(p, false),
      at: p => wheelSpot(p, 'gearMainLight')
    },
    {
      id: 'nose',
      part: 'gearNoseLight',
      text: '緑の所に、前の車輪',
      done: p => p.filter(q => spec(q).wheel).length > 2 || wheels(p, true),
      at: p => wheelSpot(p, 'gearNoseLight')
    }
  ],
  car: [
    {id: 'cabin', part: 'lightCabin', text: '運転席のある車体', done: p => has(p, d => d.control)},
    {
      id: 'front',
      part: 'wheel',
      text: '前の横に、車輪。左右いっしょに付きます',
      copies: 'mirror',
      done: p => driven(p, true),
      at: p => onRow(p, 0.15, new T.Vector3(1, -0.55, 0), true)
    },
    {
      id: 'rear',
      part: 'wheel',
      text: 'うしろの横にも、車輪',
      copies: 'mirror',
      done: p => driven(p, false),
      at: p => onRow(p, 0.85, new T.Vector3(1, -0.55, 0), true)
    }
  ],
  ship: [
    {
      id: 'hull',
      card: 'hull',
      // (Long enough that the large screw drives it and does not lift its bow over.)
      size: {length: 10, front: {w: 2.85, h: 2.08, n: 3.4}, rear: {w: 3, h: 1.96, n: 3.6}},
      text: '水に浮く船体',
      done: p => p.length > 0
    },
    {
      id: 'house',
      part: 'wheelhouse',
      text: '甲板の上に、操舵室',
      done: p => has(p, d => d.control),
      at: p => onRow(p, 0.6, UP)
    },
    {
      id: 'screw',
      part: 'screwLarge',
      text: 'うしろの端の下に、スクリュー',
      done: p => has(p, d => d.thrust),
      at: p => onRow(p, 0.75, new T.Vector3(0, -1, 0))
    },
    {
      id: 'rudder',
      part: 'rudderSpade',
      text: 'スクリューのうしろに、舵',
      done: p => has(p, d => d.wing),
      at: p => onRow(p, 0.98, new T.Vector3(0, -1, 0))
    }
  ]
};
/** More parachutes, facing each other on the side of what comes down with the crew. */
export function moreChutes(parts: Parts, landing: Parts): NextPart {
  const body =
      landing.find(p => isBody(p) && !spec(p).control && !spec(p).thrust && !spec(p).heatShield) ??
      landing.find(p => spec(p).control),
    [across, tall] = body ? spec(body).size : [0, 0];
  return made(
    {
      id: 'chutes',
      part: 'parachute',
      text: 'もう2つ、横にパラシュート',
      copies: '2',
      done: () => false,
      at: () =>
        body
          ? {at: new T.Vector3(body.p[0] + across / 2, body.p[1] + tall * 0.2, body.p[2]), out: SIDE}
          : null
    },
    parts
  );
}
/** A fuel tank for an engine that gets none: between it and what it stands on, or at the craft's end where it hangs at a side. */
export function tankFor(engine: FlightPart, parts: Parts): NextPart {
  const joint =
    engine.parent !== null && engine.attachment?.mode === 'node' ? nodePose(engine, 0).position : null;
  return made(
    {
      id: 'fuel',
      card: 'tank',
      text: joint ? 'エンジンのすぐ前に、燃料タンク' : '機体に、燃料タンク',
      done: () => false,
      at: () => (joint ? {at: joint} : (end(parts, BACK) ?? end(parts, DOWN)))
    },
    parts
  );
}
/** What a craft is going to be, by what is on it and the hall it stands in. */
export function kindOf(parts: Parts, hall: string): Kind {
  if (has(parts, d => d.cat === '船舶')) return 'ship';
  if (hall === 'vab') return 'rocket';
  return has(parts, d => d.poweredWheel) ? 'car' : 'plane';
}
/** The part to put on next, or null: it is all there. */
export function nextPart(
  kind: Kind,
  parts: Parts,
  /** What the player has turned down for this craft. */
  passed: ReadonlySet<string> = new Set()
): NextPart | null {
  const rule = PLAN[kind].find(
    r => !r.done(parts) && !passed.has(r.id) && !(r.with !== undefined && passed.has(r.with))
  );
  return rule ? made(rule, parts) : null;
}
/** The part of one step, for a craft that has it already or not. */
export function partOf(kind: Kind, id: string, parts: Parts): NextPart | null {
  const rule = PLAN[kind].find(r => r.id === id);
  return rule ? made(rule, parts) : null;
}
function made(rule: Rule, parts: Parts): NextPart {
  const {id, card, part, size, times, text, copies = '1', at} = rule,
    shape = card === undefined ? undefined : shapeCard(card),
    type = shape?.type ?? part,
    spot = parts.length ? at?.(parts) : null;
  if (!type) throw Error('はじめの一機の部品がありません: ' + id);
  return {
    id,
    card: shape?.id ?? type,
    type,
    shape:
      shape?.shape.kind === 'body' && size
        ? normalizeShape({...shape.shape, ...size})
        : shape?.shape.kind === 'wing' && times
          ? limitWing({
              ...shape.shape,
              span: shape.shape.span * times,
              root: shape.shape.root * times,
              tip: shape.shape.tip * times
            })
          : shape?.shape,
    cat: shape?.cat ?? spec(typeOnly(type)).cat,
    text,
    copies,
    at: spot?.at ?? null,
    out: spot?.out ?? null
  };
}
