// How a flight ended, in plain words, for the result card (flight-flow-ui.ts): what broke and why, or
// that the craft is down safe, with the height and time of the flight. Pure: no DOM, no state.
import {PLANET} from './planet.js';
import {MOON, PRIMARY, planetOfMoon, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {spec, typeOnly, type PartType} from './catalog.js';
import {formatDuration} from './orbit-plan.js';
import type {FailureCause, FailureOrigin} from './failure-events.js';
import {atMoon, deedText, greatest, type Milestone, type MoonDeed} from './flight-milestones.js';
import {playerName} from './player-name.js';
import {SOUNDING, type SoundingReport} from './sounding.js';
/** The other vessel the craft hit. */
export interface Struck {
  name: string;
  speed: number;
  /** It stood on the ground. */
  parked: boolean;
  /** It was a part of this craft before: a stage, a payload. */
  own: boolean;
  /** Above the air. */
  inSpace?: boolean;
}
export interface OutcomeInput {
  crashed: boolean;
  /** The failure that began the break-up, if one was recorded. */
  failure: {type: PartType; cause: FailureCause; speed: number; origin?: FailureOrigin} | null;
  /** A part lost earlier in the flight, which went on without it. */
  lost?: {type: PartType; cause: FailureCause; origin?: FailureOrigin} | null;
  /** What the touchdown broke off a craft that stands and works on. */
  shed?: {type: PartType; speed: number} | null;
  /** What was flown; a rocket when left out. */
  craft?: 'rocket' | 'aircraft' | 'other';
  /** What the last minute of the flight shows of it (flight-record.ts): said in place of what broke last. */
  told?: {what: string; help: string} | null;
  /** The vessel whose hit began the break-up, when it was one. */
  struck?: Struck | null;
  /** At rest and intact on land or on water; null while moving. */
  settled: 'land' | 'water' | null;
  /** The craft left the ground in this flight. */
  flew: boolean;
  /** What the flight has reached (flight-milestones.ts). */
  reached: ReadonlySet<Milestone>;
  /** It came too near to the Sun. */
  atSun?: boolean;
  /** The moon it is at rest on, not at home. */
  onMoon?: Satellite | null;
  /** What its probe did on the ground of another planet (sounding.ts), and the longest one had worked there before. */
  worked?: {moon: Satellite; stood: number; report: SoundingReport; longest: number; starved?: boolean};
  /** It is in air that is too hot for electronics. */
  hotAir?: boolean;
  /** Highest point (m above sea level) and flight time (s). */
  maxAltitude: number;
  /** Greatest depth under water (m), 0 or left out when it has not dived. */
  maxDepth?: number;
  time: number;
  /** A parachute is aboard / was armed or open at some point. */
  chute: boolean;
  chuteUsed: boolean;
  /** What to try after it, for an aircraft that came down whole (first-goals.ts). */
  next?: readonly string[];
  /** Where it stands, with the distance from the landing target it was given. */
  place?: string;
}
export interface Outcome {
  kind: 'crashed' | 'landed' | 'splashed';
  title: string;
  lines: string[];
}
export function height(m: number): string {
  return m >= 10000 ? Math.round(m / 1000).toLocaleString('en-US') + ' km' : Math.round(m) + ' m';
}
/** A depth, to the metre. */
export const depthText = (m: number): string => Math.round(m).toLocaleString('en-US') + ' m';
export function duration(seconds: number): string {
  const s = Math.round(seconds);
  const minutes = Math.floor(s / 60);
  if (minutes >= 60) return formatDuration(s);
  return minutes ? minutes + '分' + (s - minutes * 60) + '秒' : s + '秒';
}
/** What to try after it, in one line; nothing after a moon's surface. */
const NEXT_STEP: Readonly<Record<'air' | 'space' | 'orbit' | `moon-${MoonDeed}`, readonly string[]>> = {
  air: [],
  space: ['つぎは、軌道に乗って母星をひと回り。'],
  orbit: ['つぎは、軌道からモナカへ。'],
  'moon-arrival': ['つぎは、モナカを回る軌道へ。'],
  'moon-orbit': ['つぎは、モナカに着陸。'],
  'moon-landing': []
};
function nextStep(best: Milestone | null): string[] {
  const at = atMoon(best),
    lines = at
      ? NEXT_STEP[`moon-${at.deed}` as const]
      : NEXT_STEP[best === 'space' || best === 'orbit' ? best : 'air'];
  return lines.map(line => named(line, at?.moon));
}
/** Where a craft that stands on a moon is. */
const standing = (moon: Satellite): string =>
  moon.id === MOON.id
    ? '母星から1万1400 km、モナカの上に立っています。飛び立って、母星へ帰りましょう。'
    : planetOfMoon(moon.id)
      ? named('モナカの上に立っています。惑星を回る小さな衛星です。', moon)
      : moon.parent !== PRIMARY.id
        ? named('モナカの上に立っています。太陽を回る、もうひとつの惑星です。', moon)
        : '母星までの距離 ' +
          (Math.round((moon.orbitRadius - PLANET.radius) / 1e5) * 100).toLocaleString('en-US') +
          ' km' +
          named('。モナカの上に立っています。飛び立って、母星へ帰りましょう。', moon);
/** What to try after breaking a craft that does not launch upright. */
function groundAdvice(i: OutcomeInput): string {
  if (i.craft !== 'aircraft') return '段差や岸の手前では、速度を落としましょう。';
  if (!i.flew) return '滑走路の上をまっすぐ走り、十分に速くなってから機首を上げましょう。';
  if (i.failure?.cause === 'structural')
    return '速いときに急に機首を上げると、折れます。ゆっくり引きましょう。';
  if (i.failure?.cause === 'scrape') return '着陸では脚を出して（G）、機首を少しだけ上げましょう。';
  return i.maxAltitude < 100
    ? '離陸してすぐは、機首を上げすぎず、速度がつくのを待ちましょう。'
    : '着陸では、脚を出して（G）速度を落とし、地面の近くで機首を少し上げて、ゆっくり降りましょう。';
}
const LOST_BY: Readonly<Record<FailureCause, string>> = {
  impact: ' は、途中でぶつけて、なくしました。',
  scrape: ' は、途中で地面にこすって、なくしました。',
  thermal: ' は、途中で熱にたえられず、なくなりました。',
  structural: ' は、途中で力がかかりすぎて、折れました。'
};
const NO_POWER =
  '熱で止まる前に電力が切れて、観測が終わりました。着地したらSASを切ると、電力が長もちします。';
const HOT_AIR =
  '熱い空気の中では、電子機器は400 Kになると止まります。耐圧探査機は中を冷たくたもち、いちばん長くはたらきます。';
/** For the next time. */
const LET_GO = '切り離す前に、推力を0%にしましょう。まだ押している段は、離れずに追いついてきます。';
/** What a stage that was let go did to the craft, in words (stage-ram.ts). */
const rammed = (origin: FailureOrigin): string =>
  origin.by === 'plume'
    ? 'エンジンの炎が、離れなかった段の燃料タンクを焼きました。'
    : origin.blast
      ? '切り離した段が追突しました。燃料タンクが爆発して、巻き込まれました。'
      : '切り離した段が追突しました。';
/** What a probe has done on the ground of another planet until it stopped. */
function workDone({moon, stood, report, longest}: NonNullable<OutcomeInput['worked']>): string[] {
  return [
    named('モナカの地上ではたらいた時間：', moon) + duration(stood),
    '母星に届いた写真 ' +
      report.viewsHome +
      '/' +
      SOUNDING.views +
      ' · 届いた空気の記録 ' +
      report.readingsHome,
    ...(longest <= 0
      ? []
      : stood > longest
        ? ['新記録！ これまでの最長は ' + duration(longest)]
        : ['これまでの最長記録は ' + duration(longest)])
  ];
}
/** The result of the flight; null while it is still going (or never left the ground and nothing broke). */
export function flightOutcome(i: OutcomeInput): Outcome | null {
  const dived = (i.maxDepth ?? 0) > 0,
    // A submarine that never left the water has no height to tell.
    record =
      [
        ...(dived ? ['最大深度 ' + depthText(i.maxDepth ?? 0)] : []),
        ...(dived && i.maxAltitude < 10 ? [] : ['最高高度 ' + height(i.maxAltitude)])
      ].join(' · ') +
      ' · 飛行時間 ' +
      duration(i.time);
  if (i.crashed && i.atSun)
    return {
      kind: 'crashed',
      title: '太陽に燃えつきました',
      lines: [
        '太陽に近づきすぎて、光の熱だけで燃えつきました。',
        '飛行時間 ' + duration(i.time),
        '太陽を回る道すじでは、近点を1.2 Gm（120万 km）より高く保ちましょう。'
      ]
    };
  // A probe that worked until the heat stopped it has not failed: that is how this flight ends.
  if (
    i.crashed &&
    i.worked &&
    i.failure?.cause === 'thermal' &&
    spec(typeOnly(i.failure.type)).surfaceObservation
  )
    return {
      kind: 'crashed',
      title: named('モナカの観測が終わりました', i.worked.moon),
      lines: [...workDone(i.worked), i.worked.starved ? NO_POWER : HOT_AIR]
    };
  // Down and at rest, but after losing parts to a failure: that is a break-up, not a landing.
  if (i.crashed || (i.settled && i.failure)) {
    const name = i.failure ? spec(typeOnly(i.failure.type)).name : '機体',
      speed = i.failure ? Math.round(i.failure.speed) : 0;
    const origin = i.failure?.origin,
      struck = i.failure?.cause === 'impact' && !origin ? i.struck : null,
      whom = struck && '「' + (playerName(struck.name) || '名称未設定の機体') + '」';
    const {told} = i;
    const what = told
      ? told.what
      : origin
        ? rammed(origin)
        : struck
          ? (struck.own ? '切り離した' : struck.parked ? '止めてあった' : '飛んでいた機体') +
            whom +
            'に 秒速 ' +
            Math.round(struck.speed) +
            ' m でぶつかって、こわれました。'
          : i.failure?.cause === 'thermal'
            ? name + ' が熱にたえられず、こわれました。'
            : i.failure?.cause === 'structural'
              ? name + ' に力がかかりすぎて、折れました。'
              : i.failure?.cause === 'scrape'
                ? name + ' が地面とこすれて、こわれました。'
                : i.failure
                  ? name + ' が 秒速 ' + speed + ' m でぶつかって、こわれました。'
                  : '機体がこわれて、操縦できなくなりました。';
    const advice = told
      ? told.help
      : origin
        ? LET_GO
        : struck
          ? struck.own
            ? struck.inSpace
              ? '宇宙では、切り離したものはすぐ近くを一緒に飛びつづけます。そちらへ向けて噴射しないように、離れる向きを向いてから切り離しましょう。'
              : '切り離したものは、風で後ろへ流されます。速度を落としてから切り離しましょう。'
            : struck.parked
              ? '出発する前に、じゃまな機体を回収するか、手前で飛びこえましょう。'
              : 'ほかの機体の近くでは、速度をそろえて、間をあけましょう。'
          : (i.craft ?? 'rocket') !== 'rocket' && i.failure?.cause !== 'thermal'
            ? groundAdvice(i)
            : i.failure?.cause === 'thermal'
              ? i.hotAir
                ? HOT_AIR
                : '空気に速くつっこむと熱くなります。熱シールドを下に向けてもどりましょう。'
              : !i.flew
                ? '発射台でこわれたときは、段（点火と切り離しの順番）を組立棟で見直しましょう。'
                : i.maxAltitude < 500
                  ? '打ち上げてすぐは、まっすぐ上へ。かたむけるのは高く上がってからにしましょう。'
                  : !i.chute
                    ? 'パラシュートを付けると、ゆっくり降りられます。'
                    : !i.chuteUsed
                      ? '降りるときは、落ちはじめたらパラシュートを用意しましょう。'
                      : i.failure?.cause === 'impact' && speed < 25
                        ? '降りるのが少し速すぎました。パラシュートを足すか、下の段を切り離すと、ゆっくり降りられます。'
                        : i.failure?.cause === 'structural'
                          ? '速いときに力がかかりすぎました。推力をしぼるか、折れた所を短く丈夫にしましょう。'
                          : '組立棟で設計を見直して、もう一度ためしましょう。';
    return {
      kind: 'crashed',
      title: 'こわれてしまいました',
      lines: [what, ...(i.worked ? workDone(i.worked) : []), ...(i.flew ? [record] : []), advice]
    };
  }
  if (!i.settled || !i.flew) return null;
  const loss = i.shed
    ? [
        spec(typeOnly(i.shed.type)).name +
          ' が、秒速 ' +
          Math.round(i.shed.speed) +
          ' m の着地でこわれました。本体は動いています。'
      ]
    : i.lost
      ? i.lost.origin
        ? [rammed(i.lost.origin), LET_GO]
        : [spec(typeOnly(i.lost.type)).name + LOST_BY[i.lost.cause]]
      : [];
  const where = i.place ? ['着地点 ' + i.place] : [];
  if (i.onMoon)
    return {
      kind: 'landed',
      title: named('モナカに着陸しました！', i.onMoon),
      lines: [
        i.worked && i.hotAir
          ? 'これから写真を8枚、母星へ送ります。熱で止まるまでに、何枚届くでしょうか。'
          : standing(i.onMoon),
        ...loss,
        ...where,
        record
      ]
    };
  const best = greatest(i.reached),
    down = i.settled === 'water' ? (dived && i.maxAltitude < 10 ? '浮上成功！' : '着水成功！') : '着陸成功！';
  return {
    kind: i.settled === 'water' ? 'splashed' : 'landed',
    // The greatest thing of the flight is its headline; the landing alone is that of a hop.
    title: atMoon(best)
      ? named('モナカから帰ってきました！', atMoon(best)?.moon)
      : best === 'orbit'
        ? '軌道から帰ってきました！'
        : down,
    lines: [
      ...(best ? [deedText(i.reached)] : []),
      ...nextStep(best),
      ...(best ? [] : (i.next ?? [])),
      ...loss,
      ...where,
      record
    ]
  };
}
