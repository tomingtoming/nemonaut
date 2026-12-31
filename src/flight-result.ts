// How a flight ended, for the result card (flight-flow-ui.ts): what happened, in order and without a verdict, the figures
// that serve whatever it was flown for (to one who built a missile they are the score), and under a few wishes what could
// help the next one. What was wanted only the player knows. Pure: no DOM, no state.
import {PLANET} from './planet.js';
import {MOON, PRIMARY, planetOfMoon, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {spec, typeOnly, type PartType} from './catalog.js';
import {formatDuration} from './orbit-plan.js';
import type {FailureCause, FailureOrigin} from './failure-events.js';
import {atMoon, deedText, greatest, type Milestone, type MoonDeed} from './flight-milestones.js';
import {playerName} from './player-name.js';
import {SOUNDING, type SoundingReport} from './sounding.js';
import {MOST, wishesFor, type Wish, type WishInput} from './wishes.js';
import type {Aim} from './aims.js';
import {isBest, type Former, type Measure} from './flight-bests.js';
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
  /** The first part it lost in this flight, whenever that was. */
  first?: {type: PartType; cause: FailureCause} | null;
  /** The failure that began the break-up, if one was recorded. */
  failure: {type: PartType; cause: FailureCause; speed: number; origin?: FailureOrigin} | null;
  /** A part lost earlier in the flight, which went on without it. */
  lost?: {type: PartType; cause: FailureCause; origin?: FailureOrigin} | null;
  /** What the touchdown broke off a craft that stands and works on. */
  shed?: {type: PartType; speed: number} | null;
  /** What was flown; a rocket when left out. */
  craft?: 'rocket' | 'aircraft' | 'other';
  /** What the last minute of the flight shows of it (flight-record.ts): said in place of what broke last. */
  told?: string | null;
  /** The same as a kind of cause, for the wishes (wishes.ts). */
  cause?: WishInput['cause'];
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
  /** From the start over the ground (m); left out where that is not known, as in the next two (m/s). */
  distance?: number;
  /** It came down beyond the far side of the planet: the distance is that of the way it flew. */
  beyond?: boolean;
  /** It was at another world or between them: how far from home (m; null: not known) and how fast against the Sun (m/s). */
  voyage?: {farthest: number | null; bySun: number};
  /** What the player's flights with such a craft came to before (flight-bests.ts). */
  former?: Former | null;
  far?: WishInput['far'];
  /** That its engine burnt past the best moment, and what came of it. */
  past?: string;
  /** That he shoots is known from before. */
  shoots?: boolean;
  press?: WishInput['press'];
  holds?: boolean;
  /** The greatest speed over the ground, and that at the end: as it broke up or came down. */
  fastest?: number;
  last?: number;
  /** The most weight that was felt on board (g). */
  felt?: number | undefined;
  /** It came down on water. */
  onWater?: boolean;
  /** Whether the hall can change this design, whether that has a tank to make longer, and the wing of it that broke. */
  design?: boolean;
  tank?: boolean;
  wing?: string;
  /** ... and it was of the light build (shape.ts). */
  lightWing?: boolean;
  /** What the player is out for already (aims.ts). */
  aim?: Aim | null;
  /** What to try after it, for an aircraft that came down whole (first-goals.ts). */
  next?: readonly Wish[];
  /** Where it stands, with the distance from the landing target it was given. */
  place?: string;
}
export interface Outcome {
  kind: 'crashed' | 'landed' | 'splashed';
  title: string;
  /** What happened, in order. */
  lines: string[];
  /** Label and value; and how it stands to the flights before. */
  figures: [string, string, string?][];
  wishes: Wish[];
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
/** What could come next, for one who likes; nothing after a moon's surface. */
function nextStep(best: Milestone | null, aim: Aim | null | undefined): Wish[] {
  const at = atMoon(best),
    offer = (wish: string, how: string, to: Aim): Wish[] => [
      {wish: named(wish, at?.moon), how: named(how, at?.moon), label: aim === to ? '' : 'めざす', aim: to}
    ];
  if (best === 'space') return offer('母星をひと回りしたいなら', '軌道に乗る', 'orbit');
  if (best === 'orbit') return offer('もっと遠くへ行きたいなら', '軌道からモナカへ', 'moon');
  if (at?.deed === 'arrival') return offer('もっと近くで見たいなら', 'モナカを回る軌道に乗る', 'moon');
  return at?.deed === 'orbit' ? offer('降りてみたいなら', 'モナカに着陸', 'moon') : [];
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
const LOST_BY: Readonly<Record<FailureCause, string>> = {
  impact: ' は、途中でぶつけて、なくしました。',
  scrape: ' は、途中で地面にこすって、なくしました。',
  thermal: ' は、途中で熱にたえられず、なくなりました。',
  structural: ' は、途中で力がかかって、折れました。'
};
const NO_POWER =
  '熱で止まる前に電力が切れて、観測が終わりました。着地したらSASを切ると、電力が長もちします。';
const HOT_AIR =
  '熱い空気の中では、電子機器は400 Kになると止まります。耐圧探査機は中を冷たくたもち、いちばん長くはたらきます。';
/** What a stage that was let go did to the craft, in words (stage-ram.ts). */
const rammed = (origin: FailureOrigin): string =>
  origin.by === 'light'
    ? origin.blast
      ? '近くの機体は、部品ひとつ残さず消えます。遠くにいるほど、こわれずにすみます。'
      : '光子ドライブの光に焼かれました。'
    : origin.by === 'plume'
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
const speedText = (v: number): string => Math.round(v).toLocaleString('en-US') + ' m/s';
/** Over the ground from the start: '850 m', '9.4 km', '240 km'. */
export const reach = (m: number): string =>
  m < 1000 ? Math.round(m) + ' m' : m < 99500 ? (m / 1000).toFixed(1) + ' km' : height(m);
const BY: Readonly<Record<FailureCause, string>> = {
  impact: ' · 当たって',
  scrape: ' · 地面とこすれて',
  thermal: ' · 熱で',
  structural: ' · 空中で折れて'
};
/** What the flight was in figures, whatever it was flown for. */
function figuresOf(i: OutcomeInput): Outcome['figures'] {
  const dived = (i.maxDepth ?? 0) > 0,
    list: Outcome['figures'] = [],
    /** Beside a figure: the best so far, and what it was the last time. */
    beside = (measure: Measure, now: number, best: string, text: (v: number) => string): string => {
      const {former} = i,
        last = former?.last[measure],
        most = former?.best[measure];
      if (!former || last === undefined) return '';
      return isBest(measure, now, former)
        ? best + ' · 前回 ' + text(last)
        : '前回 ' +
            text(last) +
            (most !== undefined && most > last * 1.01 ? ' · 自己最高 ' + text(most) : '');
    };
  if (dived) list.push(['最大深度', depthText(i.maxDepth ?? 0)]);
  // A submarine that never left the water has no height to tell.
  if (i.voyage) {
    if (i.voyage.farthest) list.push(['母星からいちばん遠く', height(i.voyage.farthest)]);
  } else if (!dived || i.maxAltitude >= 10)
    list.push([
      '最高高度',
      height(i.maxAltitude),
      beside('height', i.maxAltitude, 'これまでで一番高い', height)
    ]);
  if (i.distance !== undefined)
    list.push([
      '出発点からの距離',
      reach(i.distance),
      // (An aircraft that comes home has gone nowhere, and is none the worse for it.)
      i.craft === 'rocket' && (i.distance > 1000 || (i.former?.last.distance ?? 0) > 1000)
        ? beside('distance', i.distance, 'これまでで一番遠い', reach)
        : ''
    ]);
  if (i.fastest !== undefined)
    list.push([
      '最大の速さ',
      speedText(i.fastest),
      i.voyage?.bySun ? '太陽のまわりで ' + speedText(i.voyage.bySun) : ''
    ]);
  if (i.last !== undefined)
    list.push([
      '最後の速さ',
      speedText(i.last),
      i.crashed || i.failure ? beside('speed', i.last, 'これまでで一番速い', speedText) : ''
    ]);
  if (i.felt !== undefined) list.push(['感じたGの最大', i.felt.toFixed(1) + ' G']);
  list.push(['飛行時間', duration(i.time)]);
  const broke = i.failure ?? i.lost;
  // (With grains that go off everything breaks at once.)
  if (broke?.origin?.by === 'light' && broke.origin.blast) list.push([BROKE, 'コンペイトウタンク']);
  else if (i.first && !broke?.origin)
    list.push([BROKE, spec(typeOnly(i.first.type)).name + BY[i.first.cause]]);
  else if (broke)
    list.push([
      BROKE,
      spec(typeOnly(broke.type)).name + (broke.origin ? ' · 切り離した段で' : BY[broke.cause])
    ]);
  else if (i.shed) list.push([BROKE, spec(typeOnly(i.shed.type)).name + BY.impact]);
  // (Nothing beside it where there was none before.)
  return list.map(([label, value, note]) => (note ? [label, value, note] : [label, value]));
}
const BROKE = 'はじめにこわれた所';
/** What the break-up looks like from outside: no word of whether it was meant. */
function wreckTitle(i: OutcomeInput, struck: boolean): string {
  if (i.cause?.kind === 'tipped') return '横に倒れました';
  if (i.failure?.origin?.by === 'light')
    return i.failure.origin.blast ? 'コンペイトウが爆発しました' : '光に焼かれました';
  if (i.failure?.origin) return '切り離した段が当たりました';
  if (struck) return 'ほかの機体に当たりました';
  switch (i.failure?.cause) {
    case 'impact':
      return i.onWater ? '水面に当たりました' : '地面に当たりました';
    case 'scrape':
      // (What has fallen from the sky has hit the ground, whichever part of it slid on.)
      return fell(i) ? (i.onWater ? '水面に当たりました' : '地面に当たりました') : '地面とこすれました';
    case 'thermal':
      return '熱で焼けました';
    default:
      return '機体がばらばらになりました';
  }
}
/** A rocket that came down out of the sky. */
const fell = (i: OutcomeInput): boolean =>
  (i.craft ?? 'rocket') === 'rocket' && i.flew && i.maxAltitude > 1000 && !i.chuteUsed;
const hitLine = (i: OutcomeInput, speed: number): string =>
  '最高点 ' +
  height(i.maxAltitude) +
  (i.distance === undefined ? '。秒速 ' : '。出発点から ' + reach(i.distance) + ' 先に、秒速 ') +
  Math.round(speed) +
  ' m で当たりました。';
/** What broke it, in a sentence, where the record of the flight tells no more. */
function wreckLine(i: OutcomeInput, struck: Struck | null | undefined): string {
  const {failure} = i;
  if (!failure) return '機体がばらばらになり、操縦できなくなりました。';
  const {name} = spec(typeOnly(failure.type));
  if (failure.origin) return rammed(failure.origin);
  if (struck)
    return (
      (struck.own ? '切り離した' : struck.parked ? '止めてあった' : '飛んでいた機体') +
      '「' +
      (playerName(struck.name) || '名称未設定の機体') +
      '」' +
      'に 秒速 ' +
      Math.round(struck.speed) +
      ' m で当たりました。'
    );
  const speed = Math.round(failure.speed);
  switch (failure.cause) {
    case 'thermal':
      return name + ' が、熱で焼けました。';
    case 'structural':
      return name + ' が、空中で折れました。';
    case 'scrape':
      return fell(i) ? hitLine(i, i.last ?? failure.speed) : name + ' が、地面とこすれてこわれました。';
    case 'impact':
      if (i.chuteUsed && speed < 25) return '秒速 ' + speed + ' m で着地し、' + name + 'がこわれました。';
      return (i.distance ?? 0) > 1000 && i.flew
        ? hitLine(i, speed)
        : name + ' が、秒速 ' + speed + ' m で当たりました。';
  }
}
/** The result of the flight; null while it is still going (or never left the ground and nothing broke). */
export function flightOutcome(i: OutcomeInput): Outcome | null {
  const figures = figuresOf(i),
    dived = (i.maxDepth ?? 0) > 0;
  if (i.crashed && i.atSun)
    return {
      kind: 'crashed',
      title: '太陽に燃えつきました',
      lines: ['太陽に近づいて、光の熱だけで燃えつきました。'],
      figures: figures.filter(([label]) => label === '飛行時間' || label === BROKE),
      wishes: [{wish: '太陽を回りつづけたいなら', how: '近点を1.2 Gm（120万 km）より高く', label: ''}]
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
      lines: [...workDone(i.worked), i.worked.starved ? NO_POWER : HOT_AIR],
      figures: [],
      wishes: []
    };
  // Down and at rest, but after losing parts to a failure: that is a break-up, not a landing.
  if (i.crashed || (i.settled && i.failure)) {
    const struck = i.failure?.cause === 'impact' && !i.failure.origin ? i.struck : null;
    return {
      kind: 'crashed',
      title: wreckTitle(i, !!struck),
      lines: [
        ...(i.told
          ? [i.told, ...(fell(i) && !struck ? [hitLine(i, i.last ?? 0)] : [])]
          : [wreckLine(i, struck)]),
        ...(i.beyond ? ['星の裏側をこえた先です。距離は、飛んだ道のりで測っています。'] : []),
        ...(i.worked ? workDone(i.worked) : []),
        ...(i.past ? [i.past] : []),
        ...(i.failure?.cause === 'thermal' && i.hotAir ? [HOT_AIR] : [])
      ],
      figures,
      wishes:
        (i.failure?.cause === 'thermal' && i.hotAir) || i.failure?.origin?.by === 'light'
          ? []
          : wishesFor({...asked(i), struck, broke: i.failure?.cause ?? null})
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
        ? [rammed(i.lost.origin)]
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
        ...where
      ],
      figures,
      wishes: []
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
    lines: [...(best ? [deedText(i.reached)] : []), ...loss, ...(i.past ? [i.past] : []), ...where],
    figures,
    wishes: [
      ...wishesFor({...asked(i), rammed: !!i.lost?.origin, broke: null}),
      ...nextStep(best, i.aim),
      ...(best ? [] : (i.next ?? []))
    ].slice(0, MOST)
  };
}
const asked = (i: OutcomeInput): Omit<WishInput, 'broke'> => ({
  craft: i.craft ?? 'rocket',
  cause: i.cause,
  wing: i.wing,
  lightWing: i.lightWing,
  rammed: !!i.failure?.origin,
  settled: !i.crashed && !i.failure,
  flew: i.flew,
  impact: i.failure?.speed ?? 0,
  chute: i.chute,
  chuteUsed: i.chuteUsed,
  maxAltitude: i.maxAltitude,
  distance: i.distance ?? 0,
  far: i.far,
  shoots: !!i.shoots,
  ...(i.press !== undefined && {press: i.press}),
  holds: !!i.holds,
  design: !!i.design,
  tank: !!i.tank
});
