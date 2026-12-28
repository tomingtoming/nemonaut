// What the hall expects of a craft as it stands, said as what may happen and not as a mark on it, and one thing that would
// help: a part to put on, or a change that one press makes. Whether the craft is as it should be is the player's to say.
// Pure: what is tried is tried on a copy.
import * as T from 'three';
import {spec, typeOnly} from './catalog.js';
import type {FlightPart} from './core.js';
import {neutralPoint} from './aero.js';
import {bodyDrag, createBodyAerodynamics} from './body-drag.js';
import type {Finding} from './craft-findings.js';
import {liftOffOf, waterlineOf, weightOf, yawHoldOf, type BodyForce, type Weight} from './craft-figures.js';
import {choicesFor, exchange} from './craft-exchange.js';
import {lateFires} from './craft-restage.js';
import {landsWith} from './heat-clock.js';
import {moreChutes, partOf, tankFor, type Kind, type NextPart} from './first-craft.js';
import {gearZone} from './gear-zone.js';
import {isPlaneAil, scaledWing, tailOf, type Change, type Settled} from './plane-ails.js';
import {isRudderFin} from './middle-fin.js';
import {partRotation} from './part-frame.js';
import {reshape} from './reshape.js';
import {limitWing} from './shape-fit.js';
import {repairStaging} from './stage-defaults.js';
import {stagePerformance} from './resources.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {withSetMode} from './symmetry-number.js';
import {likeThis, unlikeTwins} from './symmetry-twins.js';
import {crabWheels, heldStraight} from './wheel-steer.js';

type Parts = readonly FlightPart[];
/** One thing that would help. */
export type Offer =
  /** A part to take in the hand. */
  | {kind: 'part'; part: NextPart}
  /** A change of the craft in one press; null where it does not come off after all. */
  | {kind: 'change'; label: string; words: string; make: () => FlightPart[] | null}
  /** A part of the craft to take in the hand and put on elsewhere. */
  | {kind: 'move'; label: string; words: string; id: string; at: T.Vector3 | null; out: T.Vector3 | null}
  /** Something only the hall itself can do; for a rocket that would tumble it has worked out what (craft-will.ts). */
  | {kind: 'call'; label: string; words: string; what: 'fins' | 'wheels'};
export interface Foresight {
  /** What may happen: 「機首が上がりにくそう」. */
  text: string;
  offer: Offer | null;
}
/** How each kind of craft goes out. */
export const GOING: Readonly<Record<Kind, string>> = {
  rocket: 'このまま打ち上げると',
  plane: 'このまま飛ばすと',
  car: 'このまま走ると',
  ship: 'このまま浮かべると'
};
const SAID: Readonly<Record<string, string>> = {
  late: '機首が上がりにくそう',
  slow: '離陸までに、長く走りそう',
  nolift: '浮き上がれなさそう',
  scrapes: '機首を上げると、尾をこすりそう',
  tailheavy: '尻もちをつきそう',
  noseheavy: '前にのめりそう',
  narrow: '横に倒れやすそう',
  crooked: 'まっすぐ走らなさそう',
  yaw: '機体が回ってしまいそう',
  finAside: 'まっすぐ走らず、横へ曲がっていきそう',
  sides: '片側へ傾きそう',
  crab: '曲がらずに、横へ動きそう',
  sinks: '沈みそう',
  capsizes: 'ひっくり返りそう',
  dry: 'スクリューが水の上に出そう',
  fouled: '舵がスクリューに当たりそう',
  rudderless: '曲がれなさそう',
  tumbles: '途中で転倒しそう',
  noengine: '動く力がなさそう',
  wheels: '滑走路で立っていられなさそう',
  unfed: 'エンジンに火がつきません（燃料がありません）',
  weak: '重くて上がれなさそう',
  cuts: '点火と同時に、切り離されそう',
  burns: '上の段が、早く点火しそう',
  chute: 'パラシュートが、早く開きそう',
  margin: '浮いたとたんに、機首が上がりつづけて宙返りしそう',
  hard: '着地でこわれそう',
  // What a flight has shown (flight-lesson.ts).
  short: '宇宙まで届かなさそう',
  torn: 'また折れそう'
};
interface Figures {
  weight: Weight;
  air: BodyForce;
}
function figured<R>(parts: Parts, ask: (f: Figures) => R): R {
  const weight = weightOf(parts),
    body = createBodyAerodynamics([...parts], true);
  try {
    return ask({
      weight,
      air: (flow, density, sound) => bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com)
    });
  } finally {
    body.dispose();
  }
}
/** Take-off speed (m/s) that is no worry, and the hold in yaw that is steady (craft-will.ts). */
const EASY = 105,
  STEADY = 1;
const across = (p: FlightPart) => new T.Vector3(1, 0, 0).applyQuaternion(partRotation(p)),
  isWing = (p: FlightPart) => p.shape?.kind === 'wing',
  level = (p: FlightPart) => isWing(p) && Math.abs(across(p).y) < 0.6,
  area = (p: FlightPart) => spec(p).wing ?? 0;
const mainWings = (parts: Parts): FlightPart[] => {
    const tail = new Set(tailOf(parts));
    return parts.filter(p => level(p) && !tail.has(p));
  },
  fins = (parts: Parts): FlightPart[] => parts.filter(p => isWing(p) && !level(p));
/** A single fin that stands well beside the middle, on a wing for instance. */
export function finAside(parts: Parts): FlightPart | null {
  const [fin, ...more] = fins(parts);
  return fin && !more.length && isRudderFin(fin) && Math.abs(fin.p[0]) > 0.3 ? fin : null;
}
const TIMES = [1.1, 1.2, 1.35, 1.5];
/** Wings made larger until something is so, as little as will do, and never out of likeness to the craft (plane-ails.ts). */
function larger(parts: Parts, ids: readonly string[], enough: (made: Parts) => boolean): FlightPart[] | null {
  let last: FlightPart[] | null = null;
  for (const times of TIMES) {
    let made: FlightPart[] | null = [...parts];
    const done = new Set<string>();
    for (const p of parts) {
      if (!ids.includes(p.id) || (p.symmetryGroup && done.has(p.symmetryGroup))) continue;
      if (p.symmetryGroup) done.add(p.symmetryGroup);
      made = made && scaledWing(made, p, times);
    }
    if (!made) break;
    last = made;
    if (enough(made)) break;
  }
  return last;
}
const speedOf = (parts: Parts): number =>
  figured(parts, ({weight, air}) => {
    const off = liftOffOf(parts, weight, air);
    return off && off !== 'none' ? off.speed : Infinity;
  });
const grown = (
  parts: Parts,
  who: readonly FlightPart[],
  what: string,
  enough: (made: Parts) => boolean
): Offer | null =>
  // (As large as a tail can be beside this wing: more of it is no help.)
  who[0] && scaledWing(parts, who[0], TIMES[0])
    ? {
        kind: 'change',
        label: '少し大きくする',
        words: what,
        make: () =>
          larger(
            parts,
            who.map(p => p.id),
            enough
          )
      }
    : null;
const put = (kind: Kind, id: string, parts: Parts): Offer | null => {
  const part = partOf(kind, id, parts);
  return part && {kind: 'part', part};
};
/** The gear taken in the hand, to where it would stand well. */
function gearElsewhere(parts: Parts, front: boolean): Offer | null {
  const {com} = weightOf(parts),
    wheels = parts.filter(p => spec(p).wheel).sort((a, b) => a.p[2] - b.p[2]),
    pairs = wheels.filter(p => Math.abs(p.p[0]) > 0.05),
    p = front ? wheels.at(-1) : (pairs.find(w => w.p[2] < com.z + 0.6) ?? wheels[0]);
  if (!p) return null;
  const bare = parts.filter(q => q !== p && !(p.symmetryGroup && q.symmetryGroup === p.symmetryGroup)),
    zone = gearZone(typeOnly(p.type), bare);
  return {
    kind: 'move',
    label: '手に取る',
    words: front ? '前の車輪を、緑の所へ' : 'うしろの車輪を、緑の所へ',
    id: p.id,
    at: zone && new T.Vector3(zone.aside, zone.top, zone.best),
    out: zone && new T.Vector3(0, -1, 0)
  };
}
/** The wings a little farther back, until the nose comes back by itself. */
function wingsBack(parts: Parts): FlightPart[] | null {
  const main = mainWings(parts).sort((a, b) => area(b) - area(a))[0],
    on = parts.find(p => p.id === main?.parent);
  if (!main || !on) return null;
  const rear = Math.min(
    ...parts
      .filter(p => p.shape?.kind === 'body' || spec(p).stackDiameters)
      .map(p => p.p[2] - spec(p).size[1] / 2)
  );
  for (let back = 0.1; back < 4 && main.p[2] - back > rear + 0.3; back += 0.1)
    try {
      const made = editSymmetryPose(
          [...parts],
          main.id,
          {position: [main.p[0], main.p[1], main.p[2] - back], rotation: [...main.r]},
          true
        ),
        margin = figured(made, ({weight, air}) => neutralPoint(made, weight.com, air)?.staticMargin ?? 0);
      if (margin > 0.08) return made;
    } catch {
      return null;
    }
  return null;
}
/** The smallest engine of its kind that lifts the craft off the pad. */
function strongerEngine(parts: Parts): FlightPart[] | null {
  const plan = stagePerformance(parts, undefined, null),
    first = plan[0]?.stage,
    old = parts.find(p => spec(p).thrustMedium === 'independent' && spec(p).thrust && p.stage === first);
  if (!old) return null;
  const choices = choicesFor(parts, old.id)
    .filter(c => (spec(c).thrust ?? 0) > (spec(old).thrust ?? 0) && spec(c).thrustMedium === 'independent')
    .sort((a, b) => Number(b.fits) - Number(a.fits) || (spec(a).thrust ?? 0) - (spec(b).thrust ?? 0));
  for (const choice of choices)
    try {
      const made = exchange(parts, old.id, choice).parts;
      if ((stagePerformance(made, undefined, null)[0]?.seaTwr ?? 0) > 1.2) return made;
    } catch {
      continue;
    }
  return null;
}
/** The longest tank longer, as far as the engine still lifts it well; a stronger engine where it does not. */
function furtherUp(parts: Parts): FlightPart[] | null {
  const [tank] = parts
    .filter(p => p.shape?.kind === 'body' && !!spec(p).fuel)
    .sort((a, b) => (spec(b).fuel ?? 0) - (spec(a).fuel ?? 0));
  let last: FlightPart[] | null = null;
  if (tank?.shape?.kind === 'body')
    for (const times of [1.25, 1.5, 1.75])
      try {
        const made = reshape(parts, tank.id, {...tank.shape, length: tank.shape.length * times});
        if ((stagePerformance(made, undefined, null)[0]?.seaTwr ?? 0) < 1.25) break;
        last = made;
      } catch {
        break;
      }
  return last ?? strongerEngine(parts);
}
/** A wing that has broken: shorter and thicker. */
function sturdier(parts: Parts, id: string): FlightPart[] | null {
  const p = parts.find(q => q.id === id),
    wing = p?.shape?.kind === 'cut' ? parts.find(q => q.id === p.parent) : p;
  if (wing?.shape?.kind !== 'wing') return null;
  const {shape} = wing,
    [root, tip] = shape.thick;
  try {
    return reshape(
      parts,
      wing.id,
      limitWing({
        ...shape,
        span: shape.span * 0.75,
        thick: [Math.max(root * 1.5, 0.12), Math.max(tip * 1.5, 0.1)]
      })
    );
  } catch {
    return null;
  }
}
/** A hull a little wider and deeper, until it floats upright. */
function widerHull(parts: Parts): FlightPart[] | null {
  const hulls = parts.filter(p => p.shape?.kind === 'body' && p.shape.use === 'hull');
  let last: FlightPart[] | null = null;
  for (const times of TIMES)
    try {
      let made = [...parts];
      for (const {id, shape} of hulls)
        if (shape?.kind === 'body') {
          const by = ({w, h, n}: {w: number; h: number; n: number}) => ({w: w * times, h: h * times, n});
          made = reshape(made, id, {...shape, front: by(shape.front), rear: by(shape.rear)});
        }
      last = made;
      const line = waterlineOf(made, weightOf(made));
      if (line && line !== 'sinks' && line.heel < 0.09) return made;
    } catch {
      break;
    }
  return last;
}
/** Both sides alike: the other wing put on, or made like the larger one. */
function otherSide(parts: Parts): Offer | null {
  const wings = mainWings(parts).sort((a, b) => area(b) - area(a)),
    [main] = wings;
  if (!main) return null;
  const alone = !wings.some(p => p.p[0] * main.p[0] < 0);
  return {
    kind: 'change',
    label: alone ? '反対側にも付ける' : '左右をそろえる',
    words: alone ? '反対側にも、同じ翼を' : '左右の翼を、同じ形に',
    make: () => {
      if (alone) return withSetMode(parts, main.id, 'mirror', 'sph').parts;
      return unlikeTwins(parts, main.id).length ? likeThis(parts, main.id) : null;
    }
  };
}
/** Whether a pair of wings is only half there. */
export const oneSided = (parts: Parts): boolean => {
  const wings = mainWings(parts);
  return wings.length > 0 && (wings.every(p => p.p[0] > 0.2) || wings.every(p => p.p[0] < -0.2));
};
/** The other wing of a pair that is only half there, in one press. */
export const missingSide = (parts: Parts): Offer | null => (oneSided(parts) ? otherSide(parts) : null);
function offerFor(id: string, kind: Kind, parts: Parts, [first]: readonly string[]): Offer | null {
  switch (id) {
    case 'late':
    case 'nolift': {
      const tail = tailOf(parts);
      return tail.length
        ? grown(parts, tail, '水平尾翼を大きく', made => speedOf(made) < EASY)
        : put('plane', 'tail', parts);
    }
    case 'slow':
      return grown(parts, mainWings(parts), '主翼を大きく', made => speedOf(made) < EASY);
    case 'yaw': {
      const up = fins(parts);
      return up.length
        ? grown(parts, up, '垂直尾翼を大きく', made =>
            figured(made, ({weight, air}) => (yawHoldOf(made, weight, air) ?? 2) >= STEADY)
          )
        : put('plane', 'fin', parts);
    }
    case 'finAside': {
      const fin = finAside(parts),
        spot = partOf(
          'plane',
          'fin',
          parts.filter(p => p !== fin && p.parent !== fin?.id)
        );
      return (
        fin && {
          kind: 'move',
          label: '手に取る',
          words: '垂直尾翼を、胴体の上のまん中へ',
          id: fin.id,
          at: spot?.at ?? null,
          out: spot?.out ?? null
        }
      );
    }
    case 'sides':
      return otherSide(parts);
    case 'tailheavy':
    case 'narrow':
      return gearElsewhere(parts, false);
    case 'noseheavy':
      return gearElsewhere(parts, true);
    case 'crooked':
      return {kind: 'call', label: 'まっすぐにする', words: '車輪の向きをそろえる', what: 'wheels'};
    case 'margin':
      // (A tail behind holds the nose and raises it as well.)
      if (!tailOf(parts).length) return put('plane', 'tail', parts);
      return {
        kind: 'change',
        label: 'うしろへ動かす',
        words: '主翼を、もう少しうしろへ',
        make: () => wingsBack(parts)
      };
    case 'weak':
      return {
        kind: 'change',
        label: '入れ替える',
        words: 'もっと強いエンジンに',
        make: () => strongerEngine(parts)
      };
    case 'crab':
      return {
        kind: 'change',
        label: '前輪だけにする',
        words: '前の車輪だけで曲がるように',
        make: () => heldStraight(parts, crabWheels(parts))
      };
    case 'hard':
      return {kind: 'part', part: moreChutes(parts, landsWith(parts))};
    case 'short':
      return {
        kind: 'change',
        label: 'タンクを伸ばす',
        words: 'タンクを長く',
        make: () => furtherUp(parts)
      };
    case 'torn':
      return first && sturdier(parts, first)
        ? {
            kind: 'change',
            label: '丈夫にする',
            words: '折れた翼を、短く厚く',
            make: () => sturdier(parts, first)
          }
        : null;
    case 'cuts':
    case 'burns':
      return {
        kind: 'change',
        label: '順番をなおす',
        words: '切り離しを、あとの段へ',
        make: () => repairStaging(lateFires(parts).parts)
      };
    case 'chute':
      return {
        kind: 'change',
        label: '最後にする',
        words: 'パラシュートを、いちばんあとの段へ',
        make: () => {
          const last = Math.max(...parts.filter(p => !spec(p).parachute).map(p => p.stage));
          return parts.map(p => (spec(p).parachute ? {...p, stage: Math.min(9, last + 1)} : p));
        }
      };
    case 'sinks':
    case 'capsizes':
      return {kind: 'change', label: '少し大きくする', words: '船体を大きく', make: () => widerHull(parts)};
    case 'rudderless':
      return put('ship', 'rudder', parts);
    case 'unfed': {
      const engine = parts.find(p => p.id === first);
      return engine ? {kind: 'part', part: tankFor(engine, parts)} : null;
    }
    case 'noengine':
      return kind === 'car' ? null : put(kind, kind === 'ship' ? 'screw' : 'engine', parts);
    case 'wheels':
      return put('plane', parts.some(p => spec(p).wheel) ? 'nose' : 'main', parts);
    case 'dry':
    case 'fouled': {
      const which = parts.find(p =>
          id === 'dry' ? spec(p).thrustMedium === 'water' : spec(p).controlAxis === 'yaw'
        ),
        spot = partOf(
          'ship',
          id === 'dry' ? 'screw' : 'rudder',
          parts.filter(p => p !== which)
        );
      return which?.parent
        ? {
            kind: 'move',
            label: '手に取る',
            words: id === 'dry' ? 'スクリューを、船の底へ' : '舵を、スクリューのうしろへ',
            id: which.id,
            at: spot?.at ?? null,
            out: spot?.out ?? null
          }
        : null;
    }
    default:
      return null;
  }
}
const DONE: Readonly<Record<Change, string>> = {
  back: '主翼をうしろへ',
  wing: '主翼を少し大きく',
  newTail: '水平尾翼を付ける',
  tail: '水平尾翼を少し大きく',
  tailBack: '水平尾翼をうしろへ',
  newFin: '垂直尾翼を付ける',
  fin: '垂直尾翼を少し大きく',
  finBack: '垂直尾翼をうしろへ',
  gear: '車輪を合う所へ'
};
/** So many changes are named; of more the first ones, and that there are others. */
const NAMED = 3;
/** What was found to settle most at once (plane-ails.ts): a part to take in the hand where that is all, or one press. */
export function settledOffer({parts, changes}: Settled, craft: Parts): Offer | null {
  if (changes.length === 1 && (changes[0] === 'newTail' || changes[0] === 'newFin'))
    return put('plane', changes[0] === 'newTail' ? 'tail' : 'fin', craft);
  // (A part put on just now is as large as it has to be: that is one thing.)
  const said = changes.filter(
    c => !(c === 'tail' && changes.includes('newTail')) && !(c === 'fin' && changes.includes('newFin'))
  );
  return {
    kind: 'change',
    label: said.length > 1 ? 'まとめて直す' : 'これでなおす',
    words:
      said
        .slice(0, NAMED)
        .map(c => DONE[c])
        .join(' · ') + (said.length > NAMED ? ' · ほかの位置も' : ''),
    make: () => parts
  };
}
/** Whether several small changes together are looked for: for all that is wrong with the flight of a plane but a long run. */
export const settles = (found: readonly Finding[]): boolean =>
  found.some(({id}) => !!id && isPlaneAil(id) && id !== 'slow');
/** Whether a finding speaks of what will happen on the way, and not of a detail. */
export const tellsAhead = ({id, grave}: Finding): boolean => grave >= 40 && !!id && id in SAID;
export function foresee(found: Finding, kind: Kind, parts: Parts): Foresight {
  const {id = ''} = found;
  return {text: SAID[id] ?? found.text, offer: offerFor(id, kind, parts, found.parts ?? [])};
}
