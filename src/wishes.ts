// After a flight: what could be changed or done, each under the wish it would serve, for the player to pick or to leave.
// What happened does not tell what was wanted: one has a capsule come down hard, another a missile hit as it was meant to.
// Never more than three, the likeliest first. Pure: flight-result.ts asks, flight-flow-ui.ts shows them, and what is picked
// goes with the craft to the hall (flight-lesson.ts).
import type {Aim} from './aims.js';
import type {CauseKind} from './flight-record.js';
import type {FailureCause} from './failure-events.js';
import type {Lesson} from './flight-lesson.js';
import {SPACE_ALTITUDE} from './flight-milestones.js';

export interface Wish {
  /** 「ゆっくり降ろしたいなら」. */
  wish: string;
  /** What serves it: 「パラシュート」. */
  how: string;
  /** The button; '' where it is the pilot's to do. */
  label: string;
  /** What the hall is to offer for it (foresight.ts), and the parts of the design it is about. */
  id?: Lesson['id'];
  parts?: readonly string[];
  /** Or a goal that is taken by it. */
  aim?: Aim;
}
export interface WishInput {
  craft: 'rocket' | 'aircraft' | 'other';
  /** What ended the flight, as its record has it. */
  cause?: {kind: CauseKind; byHand?: boolean} | null;
  /** How it broke; the part of the design that did, when that is a wing. */
  broke: FailureCause | null;
  wing?: string;
  /** It was of the light build: neither shorter nor thicker makes it stronger. */
  lightWing?: boolean;
  /** Its own stage ran into it; or it ran into another craft. */
  rammed?: boolean;
  struck?: {own: boolean; parked: boolean; inSpace?: boolean} | null;
  /** Down whole and at rest. */
  settled: boolean;
  flew: boolean;
  /** How fast it met the ground (m/s). */
  impact: number;
  chute: boolean;
  chuteUsed: boolean;
  maxAltitude: number;
  /** From the start over the ground (m). */
  distance: number;
  /** What would carry it farther, most first: what to do, its button, and the hall's offer for it (farther.ts). */
  far?: readonly {how: string; label: string; kind?: string}[];
  /** He has shot before: nobody has to tell him of a parachute. */
  shoots?: boolean;
  /** The key let go before it turned over (s held, s before); null: none was touched. */
  press?: {held: number; before: number} | null;
  /** Straight up the design holds: there is nothing on it to change for that. */
  holds?: boolean;
  /** The hall can change this design; and it has a tank to make longer. */
  design: boolean;
  tank: boolean;
}
export const MOST = 3;
export function wishesFor(i: WishInput): Wish[] {
  const list: Wish[] = [],
    say = (wish: string, how: string) => list.push({wish, how, label: ''}),
    change = (wish: string, how: string, label: string, id: Lesson['id'], parts: readonly string[] = []) =>
      i.design ? list.push({wish, how, label, id, parts}) : say(wish, how);
  if (i.rammed) say('段をきれいに離したいなら', '切り離す前に、推力を0%に');
  else if (i.struck)
    if (i.struck.own)
      if (i.struck.inSpace) say('ぶつけずに離れたいなら', '離れる向きを向いてから切り離す');
      else say('ぶつけずに離れたいなら', '速度を落としてから切り離す');
    else if (i.struck.parked) say('ここを通りたいなら', '先にその機体を回収するか、手前で飛びこえる');
    else say('ぶつけずに飛びたいなら', '速度をそろえて、間をあける');
  const sturdy = () => {
    if (i.wing && i.lightWing) say('折れないようにしたいなら', '速いときは、ゆっくり引く');
    else if (i.wing && i.design)
      change(
        '折れないようにしたいなら',
        i.craft === 'rocket' ? 'フィンを大きく、厚く' : '翼を短く厚く',
        '変える',
        'torn',
        [i.wing]
      );
  };
  // One who shoots is told what carries it farther and what it bears, reckoned together (far-words.ts): no fin made shorter
  // that then would not hold it.
  const far =
    i.craft === 'rocket' && !i.settled && !i.chuteUsed && !i.rammed && !i.struck ? (i.far ?? []) : [];
  if (far.length) {
    // What spoilt the shot comes first: at the same lean it would only turn over again.
    if (i.cause?.kind === 'tumble')
      if (i.press)
        say(
          'つぎは転ばせずに飛ばしたいなら',
          '遅いうちに1回で寝かせ、速くなったらキーにさわらない（倒れる ' +
            Math.max(1, Math.round(i.press.before)) +
            ' 秒前に、' +
            i.press.held.toFixed(1) +
            ' 秒押していました）'
        );
      else if (i.holds) say('つぎは転ばせずに飛ばしたいなら', '寝かせたあとは、キーにさわらない');
      else change('つぎは転ばせずに飛ばしたいなら', '下のフィンかエンジンを変える', '変える', 'tumbles');
    for (const {how, label, kind} of far.slice(0, 2))
      if (label) change('もっと遠くへ当てたいなら', how, label, 'far', kind ? [kind] : []);
      else say('もっと遠くへ当てたいなら', how);
    if (i.broke && i.broke !== 'thermal' && !i.chute && !i.shoots)
      change('ゆっくり降ろしたいなら', 'パラシュート', '付ける', 'hard');
    return list.slice(0, MOST);
  }
  switch (i.cause?.kind) {
    case 'over':
      change('まっすぐ飛ばしたいなら', '主翼をうしろへ', '変える', 'margin');
      break;
    case 'swung':
      change('まっすぐ飛ばしたいなら', '垂直尾翼を大きく', '変える', 'yaw');
      break;
    case 'tumble':
      if (i.cause.byHand) say('まっすぐ上げたいなら', '低いうちは、まっすぐ上へ');
      else change('まっすぐ上げたいなら', '下のフィンかエンジンを変える', '変える', 'tumbles');
      break;
    case 'load':
      sturdy();
      if (i.craft === 'rocket') say('この形のまま上げたいなら', '低いうちは推力をしぼる');
      else say('この翼のまま飛びたいなら', 'Cで推力をしぼり、短く少しずつ押す');
      break;
    case 'stall':
      say('飛びつづけたいなら', 'Sをはなして機首を下げ、速さをためる');
      break;
    case 'fuel':
      say('もっと長く飛びたいなら', 'タンクを長くするか、Cで推力をしぼる');
      break;
    case 'hard':
      say('ゆっくり降りたいなら', '地面の近くで推力を少し残し、Sで機首を少し上げる');
      break;
    case 'dive':
      say('低く飛びつづけたいなら', '翼を水平にしてから、Sで機首を上げる');
      break;
    case 'tipped':
      change('倒れにくくしたいなら', '車輪の間を広く', '変える', 'narrow');
      break;
    default:
      if (i.broke === 'thermal') say('熱い所を通りたいなら', '熱シールドを、進むほうへ向ける');
      else if (i.craft !== 'rocket') {
        if (i.broke && !i.rammed && !i.struck) onWheels(i, say, sturdy);
      } else if (!i.flew) say('発射台から上げたいなら', '段（点火と切り離しの順番）を変える');
      else if (i.broke === 'structural') {
        sturdy();
        say('この形のまま上げたいなら', '低いうちは推力をしぼる');
      }
  }
  if (i.craft !== 'rocket' || !i.flew) return list.slice(0, MOST);
  const soft = () => {
      // (He wants it to hit.)
      if (i.shoots && !i.chute) return;
      if (i.settled || !i.broke || i.broke === 'thermal' || i.rammed || i.struck) return;
      if (!i.chute) change('ゆっくり降ろしたいなら', 'パラシュート', '付ける', 'hard');
      else if (!i.chuteUsed) say('ゆっくり降ろしたいなら', '落ちはじめたら、パラシュートを用意');
      else change('ゆっくり降ろしたいなら', 'パラシュートを足す', '付ける', 'hard');
    },
    high = () => {
      if (i.maxAltitude < SPACE_ALTITUDE && i.tank && i.cause?.kind !== 'tumble')
        change('もっと高く上げたいなら', 'タンクを長く', '伸ばす', 'short');
    };
  if (!i.settled && !i.cause && i.broke === 'impact' && i.maxAltitude < 500)
    say('まっすぐ上げたいなら', '低いうちは、まっすぐ上へ');
  soft();
  high();
  return list.slice(0, MOST);
}
/** What breaks on the ground of a craft that does not launch upright, where its record tells of no cause. */
function onWheels(i: WishInput, say: (wish: string, how: string) => void, sturdy: () => void): void {
  if (i.craft === 'other') say('ぶつけずに走りたいなら', '段差や岸の手前で、速度を落とす');
  else if (!i.flew) say('離陸したいなら', 'まっすぐ走り、十分に速くなってから機首を上げる');
  else if (i.broke === 'structural') {
    sturdy();
    say('この翼のまま飛びたいなら', '速いときは、Sをゆっくり引く');
  } else if (i.broke === 'scrape') say('そっと着陸したいなら', '脚を出して（G）、機首を少しだけ上げる');
  else if (i.maxAltitude < 100) say('離陸をつづけたいなら', '機首を少しだけ上げて、速度がつくのを待つ');
  else say('そっと着陸したいなら', '脚を出して（G）速度を落とし、地面の近くで機首を少し上げる');
}
