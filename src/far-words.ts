// What is told of a shot, in the hall, in flight and on the card, all from the one judgement (reckoning.ts): how far, held
// how, and what stops it. The lean is counted from straight up everywhere. Pure.
import type {Better, Verdict, Way} from './shot-judge.js';

export const kilometres = (m: number): string => '約 ' + Math.round(m / 1000).toLocaleString('en-US') + ' km';
const percent = (throttle: number): string => Math.round(throttle * 100) + '%';
/** Where one is laid over that goes straight up through the thick air: 「高度 26 km」. */
export const highWords = (m: number): string => '高度 ' + Math.round(m / 1000) + ' km';
/** How it is flown for that: 「推力を45%にして、55° くらいまでかたむける」. */
export const wayWords = ({lean, throttle, stop, late}: Way): string =>
  (throttle < 1 ? '推力を' + percent(throttle) + 'にして、' : '') +
  (late === undefined ? '' : highWords(late) + 'をこえてから、') +
  lean +
  (stop === undefined ? '° くらいまでかたむける' : '° くらいまでかたむけて、途中でエンジンを止める');
/** The same beside a figure: 「推力45%・かたむき 55°」. */
const wayShort = ({lean, throttle, stop, late}: Way): string =>
  (throttle < 1 ? '推力' + percent(throttle) + '・' : '') +
  (late === undefined ? '' : highWords(late) + ' をこえて ') +
  'かたむき ' +
  lean +
  '°' +
  (stop === undefined ? '' : '、途中で止める');
const CHANGED: Readonly<Record<Better['kind'], string>> = {
  tank: 'タンクを長く',
  engine: '別のエンジンに',
  fins: 'フィンを大きく、厚く',
  both: '強いエンジンに替えて、タンクも長く',
  nose: 'とがった先端を付けて、タンクも長く',
  stage: '下に、もう1段（段間部・タンク・エンジン・フィン）'
};
export const betterWords = (b: Better): string =>
  CHANGED[b.kind] + '（' + wayShort(b) + (b.stop === undefined ? ' で ' : 'と ') + kilometres(b.range) + '）';
export const betterLabel = ({kind}: Better): string =>
  ({tank: '伸ばす', engine: '入れ替える', fins: '変える', both: '変える', nose: '変える', stage: '足す'})[
    kind
  ];
const LOSES = {breaks: '翼が折れそう', tumbles: '転倒しそう'} as const;
/** Beside the height in the hall; '' where there is no such figure. */
/** `flown`: how far (m) this very craft has come already: said where that is farther. */
export function reachWords(v: Verdict, flown = 0): string {
  const {best} = v;
  if (!best) return v.limit ? 'かたむけると、' + LOSES[v.limit.how] : '';
  // (Rounded down, while the rest is still being flown.)
  if (v.rough && best.range > 10000 && best.range < Infinity)
    return (
      '遠くへ撃てば ' + Math.floor(best.range / 10000) * 10 + ' km 以上（' + wayShort(best) + '）· 計算中…'
    );
  return best.range > 10000 && best.range < Infinity
    ? '遠くへ撃てば ' +
        kilometres(best.range) +
        '（' +
        wayShort(best) +
        '）' +
        (flown > best.range ? '· この機体の最高は ' + kilometres(flown) : '')
    : '';
}
/** What becomes of it when it is laid lower at full thrust; '' where nothing does. */
export const limitWords = ({limit}: Verdict): string =>
  limit ? '全開では、' + limit.lean + '° まで寝かせると' + LOSES[limit.how] : '';
export interface FarWish {
  how: string;
  /** The button; '' where it is the pilot's to do, or nothing is to be done. */
  label: string;
  kind?: Better['kind'];
}
/** So much farther has it to carry, to be named. */
const WORTH = 1.08;
/**
 * What would have carried a shot farther, most first: flown as the craft bears it, or the craft changed. `went`: how far it
 * went (m); `leant`: how far from straight up it was held.
 */
export function farWishes(
  verdict: Verdict | null,
  better: readonly Better[] | null,
  went: number,
  leant: number | null,
  /** The farthest that this very craft has come before (m): nothing shorter is farther. */
  flown = 0
): FarWish[] {
  const list: (FarWish & {range: number})[] = [],
    best = verdict?.best,
    most = Math.max(went, flown);
  if (best && best.range < Infinity && best.range > most * WORTH)
    list.push({
      how:
        wayWords(best) +
        '（' +
        (leant === null ? '' : 'さっきは ' + Math.round(leant) + '°・') +
        kilometres(best.range) +
        '）',
      label: '',
      range: best.range
    });
  for (const b of better ?? [])
    if (b.range > most * WORTH)
      list.push({how: betterWords(b), label: betterLabel(b), kind: b.kind, range: b.range});
  list.sort((a, b) => b.range - a.range);
  if (list.length) return list.map(({range: _, ...wish}) => wish);
  if (!verdict) return [];
  if (!best || !(best.range < Infinity))
    return verdict.limit
      ? [
          {
            how:
              'この形は、かたむけると' +
              LOSES[verdict.limit.how] +
              '（計算）。遠くへ飛ばす形は、まだ見つかっていません',
            label: ''
          }
        ]
      : [];
  // (The two figures stand side by side: whether that is near enough is his to say.)
  return [
    {
      how:
        '見積もり ' +
        kilometres(best.range) +
        'に対し、' +
        kilometres(went) +
        (flown > went ? 'でした（この機体の最高は ' + kilometres(flown) + '）。' : 'でした。') +
        'まだ計算していない手：補助ロケットを横に付ける',
      label: ''
    }
  ];
}
