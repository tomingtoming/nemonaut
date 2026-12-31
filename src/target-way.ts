// The next step towards the world that is the target, or home once the craft was there: from where it is and what it can do,
// as one line and at most one button. Every figure and every reason is that of the planner or the autopilot which the button
// starts; nothing is worked out here a second time. An offer, never a goal: the line says what is and what one could do.
// Pure: target-line.ts gathers what is asked for and carries it out.
import {
  PRIMARY,
  SUN,
  clearHeight,
  hasAir,
  homeMoonById,
  satelliteById,
  type OrbitingBody,
  type Satellite
} from './bodies.js';
import {named} from './body-names.js';
import type {OrbitState} from './celestial.js';
import type {GuideInput} from './flight-guide.js';
import {moonMilestone} from './flight-milestones.js';
import {altitudeText, untilText} from './map-rows.js';
import type {MoonStep, MoonStepKind} from './moon-mission.js';
import {formatDistance} from './orbit-readout.js';
import {landsByChute} from './planet-air.js';
import type {ReturnTrip} from './planet-mission.js';

/** What a press begins. 'plan' and 'back': the planner's step out and home; 'light' and 'lightHome': the light drive's trip. */
export type Act =
  | 'ascent'
  | 'plan'
  | 'ellipse'
  | 'back'
  | 'burn'
  | 'land'
  | 'home'
  | 'light'
  // (Towards another craft: target-meet.ts.)
  | 'meet'
  | 'stop'
  | 'dock';
export interface Offer {
  act: Act;
  label: string;
  /** What stands beside it in the list behind the arrow: its Δv, and what it is good for. */
  more?: string;
  /** The planner's step, for a plan. */
  kind?: MoonStepKind;
  goal?: Satellite;
}
export interface Way {
  /** The situation: while it stays the same the same thing is offered. */
  key: string;
  text: string;
  /** What a press does; null: there is only something to say. */
  offer: Offer | null;
  /** What one could do as well, for the list behind the arrow. */
  others: readonly Offer[];
}
/** What the light drive says of its trip (light-panel.ts). */
export interface LightWay {
  to: OrbitingBody;
  /** Seconds until it is there; null: it cannot leave as it is. */
  takes: number | null;
  /** Why not. */
  why: string;
  /** Only its stage is not lit, or another one still is. */
  stage: 'light' | 'drop' | null;
}
export interface WayInput {
  world: OrbitingBody;
  orbit: OrbitState;
  /** From the craft to the ground of the target (m). */
  distance: number;
  guide: Pick<
    GuideInput,
    | 'touch'
    | 'rocket'
    | 'onGround'
    | 'fromHome'
    | 'started'
    | 'flown'
    | 'crashed'
    | 'controllable'
    | 'piloted'
    | 'thrusting'
    | 'boosters'
    | 'ascentReady'
    | 'orbited'
    | 'powerless'
    | 'altitude'
    | 'maxAltitude'
    | 'pending'
    | 'between'
    | 'ignitionIn'
    | 'nodeLeft'
    | 'legs'
    | 'chute'
    | 'returnsAlone'
    | 'reached'
    | 'engineReady'
    | 'nextStage'
    | 'stageAbove'
  >;
  /** The Δv (m/s) that is left in all stages. */
  have: number;
  /** What its design lacks for an orbit from the pad; null: nothing, or nobody knows. */
  reach: {verdict: 'enough' | 'short' | 'heavy' | 'drag'; need: number; have: number} | null;
  /** The planner's next step from this orbit to `goal`, and home; asked only where one is needed. */
  step(goal: Satellite): MoonStep;
  back(): MoonStep | null;
  ellipse(): MoonStep | null;
  /** The least Δv (m/s) of the way out, of staying, and of the way home; null where there is no simple figure. */
  needs: {
    transfer(goal: Satellite): number;
    capture(): number | null;
    home(): number | null;
    ellipse(): number;
  };
  /** From the orbit round a planet to another one; null without a time to leave. */
  out(goal: Satellite): {leaves: number; burn: number; stay: number; arrives: number} | null;
  /** The way back from a planet for one who is there at that time; undefined: still worked out. */
  returnFrom(goal: Satellite, time: number): ReturnTrip | null | undefined;
  /** Where the path passes that world. */
  pass(goal: Satellite): {altitude: number; enters: boolean} | null;
  /** The world the path to which was put right already. */
  mended: string | null;
  /** The light drive's trip to the target, or home; null without the drive or its grains. */
  light(to: OrbitingBody): LightWay | null;
}
const round = (v: number): string => Math.round(v).toLocaleString('en-US'),
  ms = (v: number): string => round(v) + ' m/s';
/** What is left over of this share of a trip is enough: the figures are estimates. */
const SPARE = 1.03;
/** Whether the fuel is enough for there and back. */
const enough = (need: number, have: number): string =>
  ' · 残り ' +
  ms(have) +
  (have >= SPARE * need
    ? '：足ります'
    : ' · 回って帰るには、あと 約 ' + ms(Math.max(10, SPARE * need - have)));
/** From a low orbit round a moon of home to a path home, and as much to come into that orbit (as returnShort in way-home.ts). */
const turnAt = ({mu, radius, guide}: Satellite): number => {
  const low = radius + guide.mend.aim;
  return Math.sqrt(guide.homeSpeed ** 2 + (2 * mu) / low) - Math.sqrt(mu / low);
};
const DAY = 21600,
  days = (seconds: number): string => round(seconds / DAY) + '日間';
/** Δv (m/s) for coming down on a world without thick air and for leaving it for home (or an orbit, from another planet's). */
const roundSpeed = (w: Satellite): number => Math.sqrt(w.mu / w.radius);
export const landingNeed = (w: Satellite): number => (hasAir(w) ? 0.7 : 1.25) * roundSpeed(w);
export const leavingNeed = (w: Satellite): number =>
  homeMoonById(w.id)
    ? 1.12 * Math.sqrt(w.guide.homeSpeed ** 2 + (2 * w.mu) / w.radius)
    : (hasAir(w) ? 1.35 : 1.15) * roundSpeed(w);

/** The craft can come down there as it is made; its Δv is another matter. */
function madeToLand(w: Satellite, {guide}: WayInput): boolean {
  return landsByChute(w) ? guide.chute !== 'none' : !!guide.legs;
}
const canLand = (w: Satellite, i: WayInput): boolean =>
  madeToLand(w, i) && (landsByChute(w) || i.have >= landingNeed(w));
/** It was on its ground, or as near as it can come: what is left is the way home. */
export function wasThere(i: WayInput): boolean {
  const w = satelliteById(i.world.id),
    {reached} = i.guide;
  if (!w || !reached) return false;
  return (
    reached.has(moonMilestone(w, 'landing')) || (reached.has(moonMilestone(w, 'orbit')) && !canLand(w, i))
  );
}
/**
 * What stands in the way of a burn while no engine is lit: the stage that has one is a press away. '' where the planner's own
 * reason is the one to tell.
 */
export function unlit({
  guide: g
}: {
  guide: Pick<GuideInput, 'engineReady' | 'nextStage' | 'stageAbove' | 'touch'>;
}): string {
  if (g.engineReady || (!g.nextStage.includes('engine') && !g.stageAbove)) return '';
  return (
    (g.nextStage.includes('engine') ? ' · 先に、次の段に点火' : ' · 先に、空の段を切り離す') +
    (g.touch ? '（次段）' : '（Space）')
  );
}
/** Only the first sentence where there is little room. */
const short = (text: string, touch: boolean): string => (touch ? text.split('。')[0] : text);
const LIGHT_HOME = 'ラムネへ帰る';
/** Where the trip of such an offer goes. */
export const lightTo = (offer: Offer): OrbitingBody => offer.goal ?? PRIMARY;
export const lightLabel = (to: OrbitingBody): string =>
  to.id === PRIMARY.id ? LIGHT_HOME : named('モナカへ光子ドライブで', to);

/** That the target is so far away: what stands there while there is nothing to offer. */
/** The craft goes round it. */
export const roundText = (body: {readonly id: string}): string =>
  body.id === SUN.id
    ? '太陽を回っています'
    : body.id === PRIMARY.id
      ? 'ラムネを回っています'
      : named('モナカを回っています', body);
export const farText = ({world, distance}: Pick<WayInput, 'world' | 'distance'>): string =>
  (world.id === PRIMARY.id ? 'ラムネまで ' : named('モナカまで ', world)) + formatDistance(distance);

/** On its first way up from the pad: neither in an orbit yet nor back from anywhere (whose low point is in the air as well). */
export const goesUp = ({
  fromHome,
  orbited,
  reached
}: Pick<GuideInput, 'fromHome' | 'orbited' | 'reached'>): boolean =>
  fromHome && !orbited && ![...(reached ?? [])].some(deed => deed !== 'space');
/** The next step; null where a target has nothing to say (an aircraft, the way down at home, a wreck). */
export function wayOn(i: WayInput): Way | null {
  const {guide: g, orbit: o, world} = i,
    at = satelliteById(o.bodyId);
  if (g.crashed || !g.controllable || !g.rocket) return null;
  const say = (
    key: string,
    text: string,
    offer: Offer | null = null,
    others: readonly Offer[] = []
  ): Way => ({
    key,
    text,
    offer,
    others
  });
  // (On the way home it is home that comes nearer.)
  const far =
    o.bodyId === PRIMARY.id && !goesUp(g) && wasThere(i)
      ? farText({world: PRIMARY, distance: Math.max(0, o.altitude)})
      : farText(i);
  if (g.piloted) return say('piloted', far);
  // (Before its first moment it stands on the pad without having touched it.)
  if (g.onGround || (!g.started && !at && o.altitude < 1000))
    return at ? fromGround(i, at, say) : fromPad(i, say);
  if (o.bodyId === PRIMARY.id && o.periapsis < PRIMARY.atmosphereTop && goesUp(g)) return climbing(i, say);
  // Low over home and coming down: the way through the air has words of its own.
  if (o.bodyId === PRIMARY.id && g.altitude < PRIMARY.atmosphereTop) return null;
  if (g.thrusting) return say('burning', far);
  if (g.pending)
    return say(
      'burn',
      (g.ignitionIn === undefined
        ? '噴射の残り '
        : g.ignitionIn > 0
          ? '噴射まで ' + untilText(g.ignitionIn) + ' · '
          : '噴射の時刻です · ') + ms(g.nodeLeft ?? 0),
      {act: 'burn', label: '自動で噴射'}
    );
  if (g.between) return say('between', far);
  const home = world.id === PRIMARY.id || wasThere(i);
  if (!home && at?.id === world.id)
    // (What it cannot do there, or no longer: the way home is what is left.)
    return atTarget(i, at, say) ?? withLight(i, homeward(i, at, say), true, say);
  return withLight(i, home ? homeward(i, at, say) : outward(i, satelliteById(world.id), at, say), home, say);
}
type Say = (key: string, text: string, offer?: Offer | null, others?: readonly Offer[]) => Way;
const ASCENT: Offer = {act: 'ascent', label: '自動で軌道へ'};
function fromPad({world, guide: g, reach}: WayInput, say: Say): Way | null {
  // Down again: what the flight came to is told, and home it is.
  if (world.id === PRIMARY.id || g.flown) return null;
  const first = named('モナカへ行くなら、まずラムネを回る軌道へ', world);
  if (reach && reach.verdict !== 'enough')
    return say(
      'pad-short',
      first +
        (reach.verdict === 'short'
          ? ' · 軌道まで あと ' + ms(reach.need - reach.have)
          : reach.verdict === 'heavy'
            ? ' · いまの推力は、機体の重さより小さい'
            : ' · 空気の抵抗が大きく、軌道には届きません')
    );
  if (g.boosters) return say('pad', first + ' · 自動投入は固体ブースターを切り離してから');
  // (Once it is lit the pilot has begun by himself.)
  return say('pad', first, g.started ? null : ASCENT);
}
function climbing({world, guide: g}: WayInput, say: Say): Way | null {
  if (world.id === PRIMARY.id || g.powerless) return null;
  return g.ascentReady ? say('climb', named('モナカへは、まず軌道へ', world), ASCENT) : null;
}
function fromGround(i: WayInput, at: Satellite, say: Say): Way | null {
  // (None takes off from under so thick an air.)
  if (landsByChute(at)) return null;
  const {world, have} = i,
    here = named('モナカにいます', at),
    up = homeMoonById(at.id) ? 0.7 * leavingNeed(at) : leavingNeed(at);
  return have < up
    ? say('ground-short', here + ' · 軌道へは 約 ' + ms(up) + ' · 残り ' + ms(have))
    : say(
        'ground',
        here +
          (world.id === at.id || world.id === PRIMARY.id
            ? ' · ラムネへ帰るなら、まず軌道へ'
            : named(' · モナカへ行くなら、まず軌道へ', world)),
        ASCENT
      );
}
/** In the sphere of the target, and not done there yet; null: the way on is the planner's. */
function atTarget(i: WayInput, at: Satellite, say: Say): Way | null {
  const {orbit: o, have, guide: g} = i,
    circling = named('モナカを回っています', at),
    low = o.periapsis < clearHeight(at),
    bound = o.energy < 0;
  if (canLand(at, i) && (bound || (low && o.vertical < 0))) {
    const left = have - (landsByChute(at) ? 0 : landingNeed(at)),
      back = homeOffer(i),
      light = i.light(PRIMARY);
    return say(
      low ? 'falling' : 'round',
      (low ? named('このままだとモナカに当たります', at) : circling) +
        (landsByChute(at)
          ? ' · 降りられます · そこから離陸はできません'
          : left < leavingNeed(at)
            ? homeMoonById(at.id)
              ? ' · 降りられます · 帰る分は足りません'
              : ' · 降りられます · もう一度上がる分は足りません'
            : ' · 降りられます'),
      {act: 'land', label: '自動で着陸'},
      [...(light?.takes != null ? [{act: 'light' as const, label: LIGHT_HOME}] : []), ...(back ? [back] : [])]
    );
  }
  if (bound) {
    // An orbit is as near as this craft comes; its deed is written down a moment later.
    const lack = madeToLand(at, i) ? ' · 降りるには 約 ' + ms(landingNeed(at)) + ' · 残り ' + ms(have) : '';
    return low || lack
      ? say('round', (low ? named('このままだとモナカに当たります', at) : circling) + lack)
      : null;
  }
  const need = i.needs.capture(),
    wide = i.ellipse(),
    ellipse: Offer | null =
      wide && !wide.refusal
        ? {
            act: 'ellipse',
            label: '細長い軌道に入る',
            more: ' · ' + ms(i.needs.ellipse()) + '（低くするのは、あとで大気ブレーキ）',
            kind: 'ellipse',
            goal: at
          }
        : null;
  if (o.vertical >= 0) return null;
  if (low) {
    const {kind, refusal} = i.step(at);
    return kind === 'capture' && refusal ? say('low', short(refusal, g.touch)) : null;
  }
  if (need === null) return null;
  const back = homeMoonById(at.id) ? turnAt(at) : i.returnFrom(at, o.universalTime)?.burn,
    wants =
      back === undefined || have < need
        ? named('モナカを回るには 約 ', at) + ms(need) + ' · 残り ' + ms(have)
        : named('モナカを回るのに ', at) +
          round(need) +
          '・帰りに 約 ' +
          round(back) +
          enough(need + back, have);
  if (have < need)
    return ellipse ? say('arrive', wants + ' · 細長い軌道なら、もっと少なくて済みます', ellipse) : null;
  const step = i.step(at);
  return step.kind !== 'capture'
    ? null
    : say(
        'arrive',
        !step.refusal ? wants : unlit(i) ? wants + unlit(i) : short(step.refusal, g.touch),
        step.refusal ? null : {act: 'plan', label: '回るマニューバを作る', kind: 'capture', goal: at},
        ellipse ? [ellipse] : []
      );
}
/** The planner's way home as a button; null where there is none now. */
function homeOffer(i: WayInput): Offer | null {
  const step = i.back();
  return step && !step.refusal && !step.planned
    ? {
        act: 'back',
        label: step.air || step.kind !== 'return' ? step.action : 'ラムネへ帰るマニューバを作る',
        kind: step.kind,
        goal: step.moon
      }
    : null;
}
function homeward(i: WayInput, at: Satellite | null, say: Say, lead = ''): Way | null {
  const {orbit: o, guide: g, have} = i,
    down: Offer | null =
      g.chute !== 'none' && g.returnsAlone !== false ? {act: 'home', label: '自動で帰る'} : null,
    step = i.back();
  if (!step) {
    if (o.bodyId !== PRIMARY.id) return say('home-none', lead || farText(i));
    return o.periapsis < PRIMARY.atmosphereTop
      ? say('falls-home', 'ラムネへ帰る道すじです', down)
      : say('round-home', 'ラムネを回っています', down);
  }
  if (step.state === 'home')
    return say('on-way-home', 'ラムネへ帰る道すじです', o.bodyId === PRIMARY.id ? down : null);
  const offer = homeOffer(i),
    need = i.needs.home(),
    where =
      lead ||
      (at
        ? o.energy < 0
          ? named('モナカを回っています', at)
          : o.vertical >= 0
            ? named('モナカを通りすぎました', at)
            : named('モナカのそばにいます', at)
        : o.bodyId === SUN.id
          ? '太陽を回っています'
          : o.energy < 0
            ? 'ラムネを回っています'
            : 'ラムネのそばまで来ました');
  if (!offer && !unlit(i))
    return say('home-' + (step.state ?? 'not'), where + ' · ' + firstWords(short(step.refusal, g.touch)));
  return say(
    'home',
    where +
      (need !== null && need > 0
        ? ' · ラムネへは 約 ' + ms(need) + ' · 残り ' + ms(have)
        : step.note && !g.touch
          ? ' · ' + firstWords(step.note)
          : '') +
      (offer ? '' : unlit(i)),
    offer
  );
}
/** A long time without its odd minutes. */
const about = (seconds: number): string =>
  '約 ' +
  (seconds < 5400 ? Math.max(1, Math.round(seconds / 60)) + '分' : Math.round(seconds / 3600) + '時間');
/** Of what the planner says of a step the part that has the figures. */
const firstWords = (note: string): string => note.split(/。着い/)[0];
function outward(i: WayInput, goal: Satellite | null, at: Satellite | null, say: Say): Way | null {
  const {orbit: o, guide: g, have} = i;
  if (!goal) return null;
  // To a moon of home from anywhere else: by way of home.
  if (goal.parent === PRIMARY.id && (o.bodyId === SUN.id || (at && at.id !== goal.id)))
    return homeward(i, at, say, named('モナカへは、まずラムネを回る軌道へ', goal));
  const step = i.step(goal),
    to = step.moon;
  // From another planet or its moons, and from a moon of home, the way on begins at home.
  if (step.kind === 'return') return homeward(i, at, say, named('モナカへは、まずラムネを回る軌道へ', goal));
  const lead = to.id === goal.id ? '' : named('モナカへは、まず', goal) + to.name + 'へ · ',
    first = step.refusal ? unlit(i) : '';
  if (step.arrival !== null && step.kind === 'capture')
    return say(
      'under-way',
      farText(i) + ' · 重力圏まで ' + untilText(Math.max(0, step.arrival - o.universalTime))
    );
  if (step.refusal && !first) return say('no-' + step.kind, lead + firstWords(short(step.refusal, g.touch)));
  if (step.planned) return say('planned', farText(i));
  const offer: Offer | null = first ? null : {act: 'plan', label: step.action, kind: step.kind, goal: to};
  if (step.kind === 'capture')
    return say(
      'stop-over',
      lead + named('モナカを回るには 約 ', to) + ms(i.needs.capture() ?? 0) + ' · 残り ' + ms(have) + first,
      offer
    );
  if (step.kind === 'departure' && to.parent === o.bodyId && o.bodyId !== SUN.id) {
    const there = i.needs.transfer(to),
      turn = homeMoonById(to.id) ? turnAt(to) : null;
    return say(
      'leave-' + to.id,
      lead +
        (turn === null || step.lack
          ? named('モナカへ移るには 約 ', to) +
            ms(there) +
            ' · 残り ' +
            ms(have) +
            (step.lack ? ' · 回って帰るには、あと 約 ' + ms(step.lack) : '')
          : bothWays(to, there, turn, turn, have, g.touch)) +
        first,
      offer
    );
  }
  if (step.kind === 'departure' && o.bodyId === PRIMARY.id) {
    const trip = i.out(to),
      home = trip && i.returnFrom(to, trip.arrives);
    if (trip && home)
      return say(
        'departure-' + to.id,
        lead +
          bothWays(to, trip.burn, trip.stay, home.burn, have, g.touch) +
          (g.touch ? '' : ' · 出発まで ' + untilText(Math.max(0, trip.leaves - o.universalTime))) +
          (g.touch ? ' · 約 ' : ' · 往復 約 ') +
          days(trip.arrives - trip.leaves + home.wait + home.takes) +
          (g.touch ? '' : '（うち待ち ' + days(home.wait) + '）') +
          first,
        offer
      );
  }
  if (step.kind === 'correction') {
    const now = i.pass(to),
      last = !!now?.enters && i.mended === to.id;
    return say(
      // (Another step than the first one: that did its work.)
      (last ? 'finish-' : 'correction-') + to.id,
      lead +
        (last ? named('モナカに届く道すじです · 仕上げに、', to) : '') +
        (g.touch
          ? '道すじを直せます'
          : firstWords(step.note) +
            (!now || step.note.includes('（今は ')
              ? ''
              : now.altitude > 0
                ? '（今は ' + altitudeText(now.altitude) + '）'
                : '（今は地面に当たる道すじ）')) +
        first,
      offer && last ? {...offer, label: '仕上げのマニューバを作る'} : offer
    );
  }
  return say(
    step.kind + '-' + to.id,
    lead + (g.touch || !step.note ? farText(i) : firstWords(step.note)) + first,
    offer
  );
}
/** What the way there, the orbit round it and the way home take together, against what is left. */
const bothWays = (
  to: Satellite,
  out: number,
  stay: number,
  home: number,
  have: number,
  touch: boolean
): string =>
  (touch
    ? named('モナカとの往復に 約 ', to) + round(out + stay + home)
    : named('モナカへ ', to) + round(out) + '・回るのに ' + round(stay) + '・帰りに 約 ' + round(home)) +
  enough(out + stay + home, have);
const goalOf = (to: OrbitingBody): Pick<Offer, 'goal'> => {
  const goal = satelliteById(to.id);
  return goal ? {goal} : {};
};
/** With the light drive its trip comes first, and what the planner has goes to the list. */
function withLight(i: WayInput, way: Way | null, home: boolean, say: Say): Way | null {
  const {orbit: o, guide: g} = i,
    // (Once home, or falling there, there is nothing to fly to.)
    light =
      home && (o.bodyId === PRIMARY.id || way?.key === 'on-way-home')
        ? null
        : i.light(home ? PRIMARY : i.world);
  if (!light) return way;
  const others = way?.offer ? [way.offer, ...way.others] : (way?.others ?? []),
    to = light.to.id === PRIMARY.id ? 'ラムネ' : null;
  if (light.takes !== null)
    return say(
      'light-' + light.to.id,
      (to ? 'ラムネまで光子ドライブで、飛ぶのは ' : named('モナカまで光子ドライブで、飛ぶのは ', light.to)) +
        about(light.takes),
      {act: 'light', label: lightLabel(light.to), ...goalOf(light.to)},
      others
    );
  const lead = to ? 'ラムネへは光子ドライブで' : named('モナカへは光子ドライブで', light.to),
    key = g.touch ? '（次段）' : '（Space）';
  return say(
    'light-not',
    lead +
      ' · ' +
      (light.stage === 'light'
        ? '先に、光子ドライブに点火' + key
        : light.stage === 'drop'
          ? '先に、点いている段を切り離す' + key
          : light.why),
    null,
    others
  );
}
