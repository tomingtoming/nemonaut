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
import {furtherUp, stouterFins, strongerEngine} from './farther.js';
import {keyOf, reckoned} from './reckoning.js';
import {recordOfCraft} from './flight-bests.js';
import type {Better} from './shot-judge.js';
import {betterLabel, betterWords} from './far-words.js';
import {exchange} from './craft-exchange.js';
import {lateFires} from './craft-restage.js';
import {landsWith} from './heat-clock.js';
import {moreChutes, partOf, tankFor, type Kind, type NextPart} from './first-craft.js';
import {gearZone} from './gear-zone.js';
import {isPlaneAil, scaledWing, tailOf, type Change, type Settled} from './plane-ails.js';
import {isRudderFin} from './middle-fin.js';
import {partRotation} from './part-frame.js';
import {builtLight} from './shape.js';
import {reshape} from './reshape.js';
import {limitWing} from './shape-fit.js';
import {repairStaging} from './stage-defaults.js';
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
  /** For whom it would matter: 「軽く上げたいなら」. It stands before the offer; whether he does is the player's to say. */
  wish: string;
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
  yaw: '機体がぐるりと回りそう',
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
  doubled: 'エンジンの下に、もう1つエンジンが付いています',
  weak: '重くて上がれなさそう',
  cuts: '点火と同時に、切り離されそう',
  burns: '上の段が、早く点火しそう',
  chute: 'パラシュートが、早く開きそう',
  margin: '浮いたとたんに、機首が上がりつづけて宙返りしそう',
  hard: '着地で何かこわれそう',
  // What a flight has shown (flight-lesson.ts).
  torn: 'また折れそう'
};
const WISH: Readonly<Record<string, string>> = {
  late: '軽く上げたいなら',
  slow: '早く浮かせたいなら',
  nolift: '浮かせたいなら',
  scrapes: '尾をこすらずに上げたいなら',
  tailheavy: '車輪で立たせたいなら',
  noseheavy: '車輪で立たせたいなら',
  narrow: '倒れにくくしたいなら',
  crooked: 'まっすぐ走らせたいなら',
  yaw: 'まっすぐ飛ばしたいなら',
  finAside: 'まっすぐ飛ばしたいなら',
  sides: 'まっすぐ飛ばしたいなら',
  crab: '曲がれるようにしたいなら',
  sinks: '浮かせたいなら',
  capsizes: '立てて浮かべたいなら',
  dry: '進ませたいなら',
  fouled: '舵を守りたいなら',
  rudderless: '曲がれるようにしたいなら',
  tumbles: 'まっすぐ上げたいなら',
  noengine: '動かしたいなら',
  wheels: '車輪で立たせたいなら',
  unfed: '火をつけたいなら',
  doubled: '1つにしたいなら',
  weak: '上げたいなら',
  cuts: '順に使いたいなら',
  burns: '順に使いたいなら',
  chute: '帰りに開きたいなら',
  margin: 'まっすぐ飛ばしたいなら',
  hard: 'ゆっくり降ろしたいなら',
  short: 'もっと高く上げたいなら',
  far: 'もっと遠くへ当てたいなら',
  torn: '折れないようにしたいなら'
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
/** An engine that hangs under another one. */
export const underEngine = (parts: Parts): FlightPart[] =>
  parts.filter(p => {
    const over = spec(p).thrust && parts.find(q => q.id === p.parent);
    return (
      !!over &&
      spec(p).thrustMedium === 'independent' &&
      !!spec(over).thrust &&
      spec(over).thrustMedium === 'independent' &&
      over.p[1] > p.p[1] &&
      Math.hypot(over.p[0] - p.p[0], over.p[2] - p.p[2]) < 0.05
    );
  });
/** The lower of two engines in the place of the upper one, which the hand meant. */
export function single(parts: Parts, under: FlightPart): FlightPart[] | null {
  const over = parts.find(p => p.id === under.parent);
  if (!over || parts.some(p => p.parent === under.id)) return null;
  try {
    return exchange(
      parts.filter(p => p !== under),
      over.id,
      {type: under.type, shape: under.shape}
    ).parts;
  } catch {
    return null;
  }
}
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
/** A wing that has broken: shorter and thicker. */
function sturdier(parts: Parts, id: string): FlightPart[] | null {
  const p = parts.find(q => q.id === id),
    wing = p?.shape?.kind === 'cut' ? parts.find(q => q.id === p.parent) : p;
  if (wing?.shape?.kind !== 'wing' || builtLight(wing)) return null;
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
        label: '伸ばす',
        words: 'タンクを長く',
        make: () => furtherUp(parts)
      };
    case 'far': {
      // (The one that was picked on the card, or the one that gives most.)
      const all = reckoned(parts)?.better ?? [],
        most = all.find(b => b.kind === first) ?? all[0];
      return most ? betterOffer(most, flownBy(parts)) : null;
    }
    case 'torn': {
      // A rocket's are judged as it is flown: only shorter they would not hold it.
      const fins = kind === 'rocket' ? reckoned(parts)?.better?.find(b => b.kind === 'fins') : null;
      if (fins) return betterOffer(fins);
      const make = () =>
        kind === 'rocket' ? (stouterFins(parts)[0] ?? null) : first ? sturdier(parts, first) : null;
      return make()
        ? {
            kind: 'change',
            label: '変える',
            words: kind === 'rocket' ? 'フィンを大きく、厚く' : '折れた翼を、短く厚く',
            make
          }
        : null;
    }
    case 'cuts':
    case 'burns':
      return {
        kind: 'change',
        label: '順番を変える',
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
    case 'doubled': {
      const under = parts.find(p => p.id === first),
        name = under && spec(under).name;
      return under
        ? {
            kind: 'change',
            label: '入れ替える',
            words: '下の「' + name + '」だけに',
            make: () => single(parts, under)
          }
        : null;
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
/** What was told of a craft and how far it has come, for the offer to stand beside; as on the card of the flight. */
function flownBy(parts: readonly FlightPart[]): {told: number; flown: number} | undefined {
  const told = reckoned(parts)?.verdict?.best?.range;
  try {
    const flown = recordOfCraft(keyOf(parts), localStorage)?.far;
    return told !== undefined && flown !== undefined ? {told, flown} : undefined;
  } catch {
    return undefined;
  }
}
/** One press for a change that was judged. */
export const betterOffer = (b: Better, than?: {told: number; flown: number}): Offer => ({
  kind: 'change',
  label: betterLabel(b),
  words: betterWords(b, than),
  make: () => b.parts
});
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
    label: said.length > 1 ? 'まとめて変える' : '変える',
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
/** What may happen of it, with the figure where one is known. */
export function mayBe({id = '', text}: Finding): string {
  const speed = id === 'hard' && /秒速 (\d+) m/.exec(text);
  return speed ? '秒速 ' + speed[1] + ' m で着地しそう' : (SAID[id] ?? text);
}
export function foresee(found: Finding, kind: Kind, parts: Parts): Foresight {
  const {id = ''} = found;
  return {text: mayBe(found), wish: WISH[id] ?? '', offer: offerFor(id, kind, parts, found.parts ?? [])};
}
