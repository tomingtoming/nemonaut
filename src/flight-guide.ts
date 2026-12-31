// What the flight HUD says after lift-off, beyond the launch keys of flight-prompt.ts: the next thing to
// do on the way up and on the way home, the goal of the flight, and the one-time arrival in space.
// Written for a first flight on the home planet; other starts (orbit, the Moon, boats) get nothing.
// Pure: no DOM, no state.
import {probeRelease} from './probe-release.js';
import {PLANET} from './planet.js';
import {landsByChute} from './planet-air.js';
import {MOON, hasAir, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {spec, type Part} from './catalog.js';
import {UNFED, type Prompt} from './flight-prompt.js';
import {LAID_FROM, type Steer} from './shot-steer.js';
import {forOrbit, isTaken, type Aim} from './aims.js';
import type {Place} from './first-goals.js';
import {climbCoach, climbAim, countdown, type ClimbProgramme, type Guided} from './climb-coach.js';
import {burnCoach} from './burn-coach.js';
import {AIR_LEAD} from './air-entry.js';
import type {Flyby} from './way-home.js';
import type {HomeBurnState} from './moon-mission.js';
import {altitudeText, untilText} from './map-rows.js';
import {atMoon, deedText, deedsAt, SPACE_ALTITUDE, type Milestone} from './flight-milestones.js';
export {SPACE_ALTITUDE} from './flight-milestones.js';
export {turnTilt} from './climb-coach.js';
export interface GuideInput {
  /** A craft that launches upright (false: flown as an aircraft). */
  rocket: boolean;
  /** Not a rocket, and able to fly: wings and control surfaces (a rover or a boat is neither). */
  aircraft: boolean;
  /** Started from the pad or the runway of the home planet and still near it. */
  fromHome: boolean;
  /** Down again and at rest after having flown. */
  backHome: boolean;
  /** An aircraft in the air: how long the automatic return takes and what is in its way, in words. */
  homeTakes?: string;
  /** It says that it may not get there: that is told beside any other goal too. */
  homeAtRisk?: boolean;
  /** An aircraft at rest this far (m) from the runway. */
  awayFromRunway?: number;
  /** Down again after having flown, and still rolling: not yet at rest, and not on the way up again. */
  rollingOut?: boolean;
  /** Its wheel brake: null without wheels. */
  braked?: boolean | null;
  /** The speed (m/s) at which this aircraft's wing carries it off the ground; undefined while unknown. */
  liftSpeed?: number;
  /** What stands on the runway in front of it (runway-sight.ts), in words. */
  runwayBlocked?: string;
  /** Solid motors are aboard: the automatic ascent takes over only once they are gone. */
  boosters?: boolean;
  /** The screws of a craft on the water turn in the air. */
  screwsDry?: boolean;
  started: boolean;
  onGround: boolean;
  crashed: boolean;
  controllable: boolean;
  /** An autopilot flies: it needs no hints. */
  piloted: boolean;
  /** Height above sea level (m) and climb rate (m/s). */
  altitude: number;
  vertical: number;
  /** Speed over the ground (m/s). */
  speed: number;
  /** An engine is burning. */
  thrusting: boolean;
  /** It stands on the pad with its engines burning, and what they push is this share of its weight. */
  tooHeavy?: {share: number; full: boolean} | null;
  /** The throttle is closed. */
  throttled: boolean;
  /** A lit engine of the current stage still has fuel: opening the throttle is enough. */
  engineReady: boolean;
  /** An autopilot was stopped short of its goal in this flight, and none flies since. */
  aborted: boolean;
  /** Angle between the craft's nose and straight up (degrees). */
  tilt: number;
  /** Compass heading of the nose (degrees); null near straight up. */
  heading?: number | null;
  /** The key that leans the nose toward the climb's attitude, and the one that turns it back to the east at its present lean, as the prompt names them (steer-key.ts). */
  leanKey?: string;
  headingKey?: string;
  /** The hint before this one asked for a turn (climb-coach.ts). */
  correcting?: boolean;
  /** The way up from this body (climb-coach.ts); left out: that of the home planet. */
  programme?: ClimbProgramme;
  /** On the way up from the Moon: what its guidance wants now. */
  guided?: Guided | null;
  /** The height (m) up to which this craft must not lean (climb-coach.ts). */
  uprightTo?: number;
  /** Seconds to the highest point; seconds of full thrust and Δv (m/s) the circle takes there; the Δv left aboard. */
  topIn?: number;
  insertion?: number;
  insertionDv?: number;
  dvLeft?: number;
  /** Compass course (degrees) of the orbital motion. */
  course?: number | null;
  /** The burn at the top of the climb runs, also while it has just made the orbit. */
  inserting?: boolean;
  /** The plan's burn: the nose's distance (degrees) from its direction, the Δv left (m/s), its seconds left at this throttle, and the key toward it. */
  nodeOff?: number;
  nodeLeft?: number;
  nodeTotal?: number;
  /** The thrust (0–1) that plan is timed for. */
  nodePower?: number;
  /** A burn by hand that ended close enough: what was left (m/s) and how long ago (s). */
  nodeDone?: {left: number; ago: number} | null;
  /** The plan is burnt and the engine still runs: the Δv (m/s) past its end. */
  nodeOver?: number;
  /** Seconds until the craft falls fast into the air (air-entry.ts); left out while it does not. */
  airIn?: number;
  /** Seconds before it at which fast time stops (air-entry.ts); AIR_LEAD at the least. */
  airLead?: number;
  /** Degrees between the nose and backward along the orbit, and what stands at the other end of the craft. */
  retroOff?: number;
  tail?: 'engine' | 'shield' | 'both' | 'base';
  /** A path that reaches as high as the Moon: whether it enters the Moon's sphere, its nearest height (m) there. */
  moonward?: {
    meets: boolean;
    altitude: number;
    /** The map offers a burn that puts it right. */ mend?: boolean;
  } | null;
  /** Between the planets, or leaving one for another (null on every other way). */
  voyage?: Voyage | null;
  /** On a pass by the Moon: what the craft can afford there and where the path goes on to (way-home.ts). */
  flyby?: Flyby | null;
  /** Whether the map's 「母星へ帰る」 finds a burn from this path (moon-mission.ts); null where it is not offered. */
  homeBurn?: HomeBurnState | null;
  /** The plan that waits brings it into an orbit about the Moon. */
  capturing?: boolean;
  /** The views the pilot has looked at since they were offered. */
  viewed?: ReadonlySet<Sight>;
  /** Time runs so fast (10× and more) that the craft cannot be turned. */
  warping?: boolean;
  nodeTime?: number | null;
  nodeKey?: string;
  apoapsis: number;
  periapsis: number;
  /** What the next Space press does; empty when nothing is left. */
  nextStage: readonly ('engine' | 'separate' | 'chute')[];
  /** An engine waits in a stage above, be it the next or a later one. */
  stageAbove?: boolean;
  /** No engine aboard has anything left to burn, nor any stage above: what it has is the way it falls. */
  powerless?: boolean;
  /** Its own stage, let go too early, has broken it (stage-ram.ts). */
  rammed?: boolean;
  /** The next stage drops tanks or motors that are spent, whatever burns meanwhile. */
  dropDue?: boolean;
  /** none: no parachute aboard. */
  chute: 'none' | 'stowed' | 'armed' | 'open';
  /** The part of the craft that stays after the next stage still carries a parachute and a cockpit. */
  chuteStays?: boolean;
  /** A maneuver plan is fixed: the pilot has seen the map and has work to do. */
  planned: boolean;
  /** That plan still has something to burn. */
  pending?: boolean;
  /** One plan of a sequence is flown and the next has not taken its place yet: nothing to do meanwhile. */
  between?: boolean;
  /** Seconds until its ignition (0: as soon as the craft points along it); left out without a time. */
  ignitionIn?: number;
  /** The air pushes the nose this far (degrees) off the attitude the SAS holds. */
  pushedOff?: number;
  /** A practice flight that began about the Moon: its way is the way home. */
  fromMoon?: boolean;
  /** What this flight has reached (flight-milestones.ts). */
  reached?: ReadonlySet<Milestone>;
  /** The automatic ascent flies. */
  ascending?: boolean;
  /** The automatic landing flies. */
  landing?: boolean;
  /** The craft has landing legs. */
  legs?: boolean;
  /** The moon that is meant by everything here that speaks of one: it is at it, on the way to it, or was there. */
  about?: Satellite;
  /** Seconds until the heat of its air stops the electronics (heat-clock.ts). */
  clock?: number | undefined;
  /** The views a probe has sent home from the ground of another planet (sounding.ts). */
  views?: {home: number; of: number; starved: boolean} | undefined;
  /** The air a probe measures on its way down, in words. */
  measured?: string | undefined;
  /** The path about the Moon while the craft is in its sphere; null elsewhere. */
  moon?: 'passing' | 'orbit' | 'falling' | 'landed' | null;
  /** The orbit map has been opened in this flight, in orbit; and at any time. */
  mapSeen?: boolean;
  mapOpened?: boolean;
  /** What has just given way in the air, and what became of the thrust: it stands long enough to be read. */
  loss?: string;
  /** It turned out of the way it flew, on the way up, and has not come back to it. */
  tumbled?: boolean;
  /** An aircraft is up and has never been told how one turns it. */
  turnTip?: boolean;
  /** It flies near the speed at which its wing breaks; 'turn': and is pulled round hard. */
  tooFast?: 'fast' | 'turn' | null;
  /** Parts of it have broken, and it lies or rolls on the ground: no take-off is left to aim at. */
  broken?: boolean;
  /** The engines are told to burn and get no fuel. */
  unfed?: boolean;
  /** This flight has been in orbit (both ends of its path above the air). */
  orbited?: boolean;
  /** The automatic ascent could take over from here. */
  ascentReady?: boolean;
  /** The next stage lets a probe go for its landing, and the ship flies on. */
  shipStays?: boolean;
  /** The nose points back along the path: what is let go now leaves the way it brakes. */
  facesBack?: boolean;
  /** The craft had a parachute, and it broke. */
  chuteLost?: boolean;
  /** False: the automatic return cannot take this craft home as it is (no fuel, and more than its parachutes land). */
  returnsAlone?: boolean;
  /** Wheels that drive it, and no wings; an engine may push it as well. */
  car?: boolean;
  /** Why it does not do what is asked of it (no-go.ts). */
  noGo?: string;
  /** The next of the first goals (first-goals.ts); null: they are done. */
  first?: Place | null;
  /** What the player is out for (aims.ts); null: he has not said, and what could be is only offered. Left out: a practice, whose goal is its own. */
  aim?: Aim | null;
  /** What the flight before came to over the ground (m), where the last ones were shot far off: more of it is offered. */
  farBefore?: number;
  /** Where it comes down as it flies now (fall-ahead.ts): over the ground from the start (m). */
  ahead?: number | null;
  /** It was let fly to hit: nobody has to be told how it comes home. */
  shot?: boolean;
  /** For one who shoots: how it is held for the farthest that it bears (reckoning.ts), and what its throttle stands at. */
  shotWay?: {
    lean: number;
    throttle: number;
    now: number;
    fast: boolean;
    stop?: number;
    steer?: Steer;
    late?: number;
    /** What was told of it (m). */
    told?: number;
  };
  /** He is after distance; and the engine is best shut now: how far (m) it comes then (Infinity: it would not come down any more). */
  /** A rocket without a parachute that has shot nowhere yet: how far it would go and how, told as what could be. */
  farFirst?: {lean: number; range: number; late?: number};
  shooter?: boolean;
  shutNow?: number | null;
  /** After that it does not come down any more; how far (m) the best was, that is behind it. */
  shutLast?: boolean;
  /** It is on the edge of not coming down: how far, nobody can say. */
  shutEdge?: boolean;
  shutPassed?: number;
  /** Its engine is out, and it does not come down any more. */
  gone?: boolean;
  /** Where the SAS is told to point the nose. */
  sas?: string;
  /** A craft on wheels has driven into the water and floats: nothing drives it there. */
  floating?: boolean;
  /** The first climb of all: a word on how a rocket is bent, before a long press breaks it. */
  bendTip?: boolean;
  /** It has flown: what stands on the ground now has come down. */
  flown?: boolean;
  /** What was offered and put away. */
  passed?: (aim: Aim) => boolean;
  /** What the player has reached in any flight before this one. */
  before?: ReadonlySet<Milestone>;
  /** The highest point of this flight so far (m). */
  maxAltitude: number;
  touch: boolean;
  /** H pushes the craft now (rcs-keys.ts): the parachutes have their button. */
  pushing?: boolean;
  /** The craft surely cannot get home any more: the least Δv (m/s) that would take it there, and what it has (way-home.ts). */
  stranded?: {need: number; have: number} | null;
  /** False: the design cannot reach orbit (orbit-capability.ts), so orbit is neither offered nor advised. */
  reachesOrbit?: boolean;
}
/** The views the long way offers: home behind, the Moon ahead, home ahead. */
export type Sight = 'away' | 'moon' | 'home';
/** `first`: it goes before what is said of the attitude. */
export type GuidePrompt = Prompt & {level?: 'warn'; sight?: Sight; first?: true};
const km = (m: number) => Math.round(m / 1000) + ' km';
/** Whether what stays on after the stage that follows `stage` still has a parachute and something to steer it by. */
export function chuteStays(
  parts: readonly Pick<Part, 'id' | 'type' | 'shape' | 'stage' | 'parent'>[],
  stage: number
): boolean {
  const gone = new Set(
    parts.filter(p => p.parent && spec(p).decoupler && p.stage === stage + 1).map(p => p.id)
  );
  for (let size = -1; size !== gone.size;) {
    size = gone.size;
    for (const p of parts) if (p.parent && gone.has(p.parent)) gone.add(p.id);
  }
  const kept = parts.filter(p => !gone.has(p.id));
  return kept.some(p => spec(p).parachute) && kept.some(p => spec(p).control);
}
/** Whether the next stage lets a probe go that lands by itself, from a ship that flies on without it. */
export const shipStays = (
  parts: readonly Pick<Part, 'id' | 'type' | 'shape' | 'stage' | 'parent'>[],
  stage: number
): boolean => probeRelease(parts, stage) === stage + 1;
/** Below this periapsis one pass through the air brings a craft down. */
const ENTRY_PERIAPSIS = 35000;
/**
 * The craft is coming home for certain: it sinks through the air, on a path one pass of it will end, with
 * the engine off and nothing left to burn a plan for. Only now is an engine no longer needed: a stage that
 * was dropped in orbit, or above the air before the next pass, cannot bring anybody home.
 */
export const returning = (i: GuideInput): boolean =>
  i.vertical < -5 &&
  i.altitude < SPACE_ALTITUDE &&
  (i.apoapsis < SPACE_ALTITUDE || i.periapsis < ENTRY_PERIAPSIS) &&
  !i.thrusting &&
  !i.pending &&
  !i.between;
/** The next thing to do once the craft has left the ground; null when there is nothing useful to say. */
export function guidePrompt(i: GuideInput): GuidePrompt | null {
  const about = i.about ?? MOON,
    prompt = promptFor(about === MOON ? i : {...i, reached: deedsAt(i.reached ?? new Set(), about)});
  return prompt && about !== MOON ? {...prompt, text: named(prompt.text, about)} : prompt;
}
function promptFor(i: GuideInput): GuidePrompt | null {
  if (i.loss && !i.crashed && !i.onGround) return {key: '', text: i.loss, level: 'warn', first: true};
  if (i.noGo && !i.crashed && i.controllable && !i.piloted) return {key: '', text: i.noGo, level: 'warn'};
  if (i.unfed && i.onGround && !i.flown && !i.crashed && i.controllable)
    return {
      key: i.touch ? '' : 'Esc',
      text: UNFED,
      level: 'warn'
    };
  if (!i.started || i.crashed || !i.controllable) return null;
  if (i.piloted) return sightPrompt(i);
  if (i.moon === 'landed' && i.rocket)
    return i.throttled && i.engineReady && !i.stranded
      ? {key: i.touch ? '全推力' : 'Z', text: '母星へ帰るときは、全開で離陸。まっすぐ上へ'}
      : null;
  if (i.guided && !i.onGround) return climbPrompt(i, i.touch ? '次段' : 'Space', isDry(i));
  if (!i.fromHome)
    return i.onGround ? null : (burnCoach(i) ?? thinAirPrompt(i) ?? entryPrompt(i) ?? sightPrompt(i));
  if (!i.rocket && !i.aircraft) return null;
  if (!i.rocket) {
    if (i.onGround && i.rollingOut && i.broken)
      return i.throttled
        ? {key: '', text: '機体がこわれました。止まるまで待つ'}
        : {key: i.touch ? '推力0' : 'X', text: '機体がこわれました。推力を切る'};
    if (i.onGround && i.rollingOut)
      return !i.throttled
        ? {key: i.touch ? '推力0' : 'X', text: '着陸しました。推力を切る'}
        : i.braked === false
          ? {key: i.touch ? 'BRAKE' : 'B', text: '着陸しました。ブレーキで止まる'}
          : {key: '', text: '減速中。止まるまで、まっすぐ'};
    // An aircraft on its take-off run: say which key lifts the nose, once the wing can carry it.
    // (A light one flies before others have begun to roll.)
    const run = Math.min(25, 0.4 * (i.liftSpeed ?? Infinity));
    if (i.onGround && i.speed > run && i.speed < (i.liftSpeed ?? 0))
      return !i.thrusting
        ? null
        : {key: '', text: '加速中。約 ' + Math.round(i.liftSpeed ?? 0) + ' m/sで機首上げ'};
    if (i.onGround && i.speed > run)
      return {key: i.touch ? 'スティック' : 'S', text: i.touch ? '手前に引いて機首上げ' : '機首上げ（離陸）'};
    if (i.onGround) return null;
    if (i.tooFast)
      return {
        key: i.touch ? '' : 'C',
        text:
          (i.tooFast === 'turn'
            ? '翼が折れる速さです：強く曲げると折れます · '
            : '翼が折れる速さに近づいています · ') + (i.touch ? '推力のレバーを下げる' : '推力をしぼる'),
        level: 'warn'
      };
    if (i.turnTip)
      return {
        key: '',
        text: i.touch
          ? 'スティックを横に倒して機体をかたむけ、手前に引くと曲がる'
          : 'E（右）か Q（左）で少し傾けて、S で引くと曲がる'
      };
    return burnCoach(i);
  }
  if (i.onGround) return heavyPrompt(i);
  const stageKey = i.touch ? '次段' : 'Space',
    dry = isDry(i);
  if (i.tumbled && !i.orbited && i.altitude < SPACE_ALTITUDE) {
    const now = tumbledPrompt(i, stageKey);
    if (now) return now;
  }
  // In orbit the pilot has a map and plans: the flight adds the way through a burn, planned or the first.
  if (i.periapsis >= SPACE_ALTITUDE)
    return i.inserting && i.thrusting && !i.pending
      ? {
          key: i.touch ? '推力0' : 'X',
          text: '軌道に乗りました！ 推力を切る（近点 ' + km(i.periapsis) + '）'
        }
      : (burnCoach(i) ?? sightPrompt(i));
  if (i.bendTip && i.thrusting && !i.shotWay)
    return {
      key: '',
      text: i.touch
        ? '曲げるなら、スティックを軽く、短く'
        : '曲げるなら、軽くチョンと（長く押すと、横倒しになります）'
    };
  // Up, or just past the top above the air with an engine that can still make the orbit.
  if (
    !i.orbited &&
    (i.vertical > -5 ||
      // (A shot that sinks while its engine burns is still on its way.)
      (i.thrusting && !!i.shotWay) ||
      (i.altitude >= SPACE_ALTITUDE &&
        i.vertical > -150 &&
        i.reachesOrbit !== false &&
        (i.thrusting || i.engineReady)))
  )
    return climbPrompt(i, stageKey, dry);
  const burn = (i.orbited ? burnCoach(i) : null) ?? entryPrompt(i);
  if (burn) return burn;
  // After an orbit no way up is advised: it may sink, or skip along the top of the air on its way home.
  if (i.vertical > -5) return null;
  return i.orbited
    ? (returnPrompt(i, stageKey) ?? sightPrompt(i))
    : (fallPrompt(i, stageKey, dry) ?? returnPrompt(i, stageKey));
}
/** It has turned over on the way up: no thrust mends that. What is left is the way home of what can land. */
function tumbledPrompt(i: GuideInput, stageKey: string): GuidePrompt | null {
  const say = (key: string, text: string): GuidePrompt => ({
    key,
    text: '転倒しました · ' + text,
    level: 'warn',
    first: true
  });
  if (i.nextStage.includes('separate') && i.chuteStays)
    return i.thrusting ? say(i.touch ? '推力0' : 'X', 'まず推力を切る') : say(stageKey, 'カプセルを切り離す');
  if (i.chute === 'open' || i.chute === 'armed') return null;
  // (One who shoots wants it to go on: with the engine lit the SAS brings most of them round, and a key only disturbs it.)
  if (i.shooter && i.chute === 'none' && i.engineReady) {
    if (i.thrusting) return say('', 'キーを離して、立ち直るのを待つ');
    return i.tilt > 80
      ? say('', '機首が上を向くまで待つ')
      : say(i.touch ? '全推力' : 'Z', '上を向いたら、全開');
  }
  if (i.thrusting) return say(i.touch ? '推力0' : 'X', '推力を切る');
  if (i.chute === 'stowed')
    return i.vertical > -5
      ? say('', '落ちはじめたら、パラシュートを知らせます')
      : say(
          i.nextStage.includes('chute') ? stageKey : i.touch || i.pushing ? CHUTE_KEY : 'H',
          'パラシュートを用意（安全な高さで自動でひらきます）'
        );
  return null;
}
/** The engines burn and nothing moves: why, and what helps. */
function heavyPrompt({tooHeavy, touch}: GuideInput): GuidePrompt | null {
  if (!tooHeavy) return null;
  const share = '推力が重さの ' + (Math.floor(tooHeavy.share * 100) / 100).toFixed(2) + ' 倍';
  return tooHeavy.full
    ? {
        key: touch ? '' : 'Esc',
        text:
          'エンジンは燃えていて、機体は発射台の上です：' +
          share +
          ' · 上げたいなら、「組立棟へ戻って変える」で、エンジンを強くするか軽くする',
        level: 'warn'
      }
    : {key: touch ? '全推力' : 'Z', text: 'まだ発射台の上です：' + share + ' · 全開にすると強くなります'};
}
/** Seconds before the air from which the attitude is spoken of; under fast time a stop is ahead. */
const AIR_SOON = 600,
  AIR_WARPED = 3600;
/** Degrees off the way back at which the craft goes in tail first. */
const TAIL_FIRST = 15;
/** Before a fast fall into the air: tail first, while there is time to turn. */
function entryPrompt(i: GuideInput): GuidePrompt | null {
  if (i.airIn === undefined || i.thrusting || i.pending || i.onGround) return null;
  if (i.airIn > (i.warping ? AIR_WARPED : AIR_SOON)) return null;
  const tail = {
      engine: 'エンジンの側',
      shield: '熱シールド',
      both: 'エンジンと熱シールドの側',
      base: '底の側'
    }[i.tail ?? 'base'],
    key = i.touch ? 'SAS方向' : '逆行',
    wait = '大気まで ' + countdown(i.airIn);
  // (Nose first by the pilot's own choice, or shot to hit: it is not turned round.)
  if (i.sas === 'prograde' || i.shot)
    return i.warping && i.airIn > (i.airLead ?? AIR_LEAD)
      ? {key: '', text: wait + '。手前で1倍へ戻ります'}
      : null;
  if (i.warping && i.airIn > (i.airLead ?? AIR_LEAD))
    return {
      key: '',
      text: i.touch
        ? wait + '。手前で1倍へ戻ります'
        : wait + '。手前で1倍へ戻ります。戻ったらSAS「逆行」で、' + tail + 'を前へ'
    };
  const off = i.retroOff ?? 0;
  return off > TAIL_FIRST
    ? {
        key,
        text: i.touch
          ? wait + '。「逆行」で底を前に · ずれ ' + Math.round(off) + '°'
          : wait + '。SAS「逆行」で、' + tail + 'を前に向けておく · ずれ ' + Math.round(off) + '°',
        ...(i.airIn < AIR_LEAD ? {level: 'warn' as const} : {})
      }
    : {key: '', text: wait + ' · 向きよし：' + tail + 'が前。このまま大気へ'};
}
/** Seconds before an ignition from which the flight has other things to say than the view. */
const SIGHT_UNTIL = 60;
/** How high (m) over the planet a moon's sphere of influence begins. */
const edgeHeight = (moon: Satellite): number => moon.orbitRadius - moon.sphereOfInfluence - PLANET.radius;
/** Where the long way between home and the Moon has come to (m over the planet), and what there is to see. */
function sightPrompt(i: GuideInput): GuidePrompt | null {
  if (i.thrusting || i.onGround || i.touch || (i.pending && (i.ignitionIn ?? 0) < SIGHT_UNTIL)) return null;
  // V turns the view to the body the craft is about (body-view.ts); once looked at, the offer is over.
  const offer = (sight: Sight, text: string): GuidePrompt | null =>
    i.viewed?.has(sight) ? null : {key: 'V', text, sight};
  if (i.moon === 'passing' && i.vertical < 0)
    return offer('moon', 'モナカへ落ちていくところ。ひと押しで、モナカを背にした機体が見えます');
  // (On the way between the planets no moon of home is ahead.)
  if (i.moon || i.voyage || i.apoapsis < MOON_WARD || i.altitude < SPACE_ALTITUDE) return null;
  // The way's length, in that to the Moon.
  const far = edgeHeight(i.about ?? MOON) / edgeHeight(MOON),
    home = !!i.reached?.has('moon-arrival'),
    onWay = !!i.moonward?.meets && i.moonward.altitude >= 0;
  if (i.vertical > 0 && !home && (i.moonward === undefined || onWay)) {
    if (i.altitude < 3e6 * far)
      return offer(
        'away',
        'いまはモナカへ慣性飛行。ひと押しで、遠ざかる母星をふりかえれます（F2で計器をかくす）'
      );
    if (i.altitude > 4.5e6 * far && i.altitude < 7e6 * far)
      return {key: 'M', text: '道のりのまん中あたり。「全体」で、母星とモナカのあいだにいる自分が見えます'};
    if (i.altitude > 8.3e6 * far)
      return {key: '', text: 'もうすぐモナカの重力圏。ここから先はモナカが引っぱります'};
  }
  if (i.vertical < 0 && home && i.altitude > 1e6 && i.periapsis < SPACE_ALTITUDE)
    return offer('home', '母星へ落ちていく帰り道。ひと押しで、近づく母星が見えます（F2で計器をかくす）');
  return null;
}
/** The lit stage is empty and one above it has an engine. */
export const isDry = (
  i: Pick<GuideInput, 'thrusting' | 'engineReady' | 'nextStage' | 'stageAbove'>
): boolean => !i.thrusting && !i.engineReady && (i.nextStage.includes('engine') || !!i.stageAbove);
/** What the press does that leads on from an empty stage. */
const stageOn = (i: GuideInput): string =>
  i.nextStage.includes('engine') ? '次の段のエンジンに点火' : '空の段を切り離す';
/** With the engine off and a plan to burn, the plan says when to burn: the hint says the same. */
function planPrompt(i: GuideInput): GuidePrompt | null {
  if (!i.pending || i.thrusting || i.ignitionIn === undefined) return null;
  return (
    burnCoach(i) ?? {
      key: '',
      text: 'マニューバの点火を待つ。推力0%のまま · 点火まで ' + countdown(Math.max(0, i.ignitionIn))
    }
  );
}
/** Above this height (m) thrust near a plan's ignition is that plan's burn, and points where the plan says. */
const PLAN_BURN = 35000,
  PLAN_NEAR = 30;
/** The way up: the throttle, the stages and the attitude, always with its target and what it is now. */
function climbPrompt(i: GuideInput, stageKey: string, dry: boolean): GuidePrompt | null {
  const pending = !!i.pending && i.ignitionIn !== undefined,
    // A plan says when the next burn is due.
    climb = {
      ...i,
      dry,
      // The way into an orbit is shown to one who is out for it; to space it goes straight up.
      reachesOrbit: forOrbit(i.aim) || !!i.guided ? i.reachesOrbit : false,
      ...(pending ? {topIn: i.ignitionIn, insertion: 0} : {})
    };
  // Spent boosters are dead weight, whatever the craft does meanwhile.
  if (i.dropDue && (i.thrusting || !i.throttled))
    return {key: stageKey, text: '空になったブースターを切り離す'};
  if (i.thrusting && i.shutNow) {
    // (That it comes nearer than was told is said here and now, with the reason where that is known.)
    const told = i.shotWay?.told,
      under = i.shotWay ? Math.round(i.shotWay.lean - i.tilt) : 0,
      short =
        told && i.shutNow < told * 0.97
          ? ' 先（見積もり ' +
            km(told) +
            (under > 3 ? ' より近い：かたむきが ' + under + '° 浅い）' : ' より近い）')
          : '';
    return {
      key: i.touch ? '推力0' : 'X',
      text: i.shutEdge
        ? 'いまエンジンを止める · もうすぐ、落ちてこない道すじに入ります'
        : i.shutPassed
          ? 'いちばん遠い所（約 ' +
            km(i.shutPassed) +
            '）は過ぎました · いま止めると 約 ' +
            km(i.shutNow) +
            ' 先'
          : 'いまエンジンを止める · 約 ' +
            km(i.shutNow) +
            (i.shutLast
              ? ' 先（これより噴くと、落ちてこない）'
              : short ||
                (i.farBefore && i.shutNow < i.farBefore
                  ? ' 先（このあたりがいちばん遠い · 前は ' + km(i.farBefore) + '）'
                  : ' 先（噴きつづけると近くなる）'))
    };
  }
  // (There is no moment left to shut it: the line above says what way it is on.)
  if (i.thrusting && i.gone && i.shooter) return null;
  if (i.thrusting && i.shotWay) return shotPrompt(i, i.shotWay);
  if (i.thrusting)
    return pending && i.altitude > PLAN_BURN && (i.ignitionIn ?? 0) < PLAN_NEAR
      ? burnCoach(i)
      : steered(i)
        ? climbCoach(climb)
        : unsteadyPrompt(i);
  if (i.between) return null;
  const plan = planPrompt(i);
  if (plan) return plan;
  if (i.powerless && i.apoapsis < SPACE_ALTITUDE)
    return i.chute === 'stowed'
      ? {
          key: '',
          text:
            '燃料を使いきりました。最高点は ' +
            km(Math.max(i.apoapsis, i.maxAltitude)) +
            ' · ゆっくり降ろすなら、そのあとパラシュート'
        }
      : {key: '', text: '燃料を使いきりました。最高点は ' + km(Math.max(i.apoapsis, i.maxAltitude))};
  const {phase} = climbAim(climb);
  // In the middle of the burn into orbit there is nothing to wait for.
  if (phase === 'insert' && dry) return {key: stageKey, text: 'この段は燃料切れ · ' + stageOn(i)};
  if (phase === 'coast' || phase === 'light') return climbCoach(climb);
  // The throttle is closed on a stage that can still burn (after an autopilot's stop, a cut-off): the
  // next stage is not due yet.
  if (i.powerless && i.shooter && i.altitude > SHUT && i.ahead)
    return {key: '', text: '燃料を使いきりました · このまま落ちるのを待つ · 約 ' + km(i.ahead) + ' 先'};
  if (i.throttled && i.engineReady && i.shooter && i.altitude > SHUT)
    return {
      key: '',
      text: 'エンジンを止めました · このまま落ちるのを待つ' + (i.ahead ? ' · 約 ' + km(i.ahead) + ' 先' : '')
    };
  if (i.throttled && i.engineReady)
    return {
      key: i.touch ? '全推力' : 'Z',
      text:
        '推力0% · ' +
        (i.touch ? '全開で上昇を続ける' : '全開（Shiftで少しずつ）') +
        (i.apoapsis >= SPACE_ALTITUDE ? ' · このままでも最高点 ' + km(i.apoapsis) : '')
    };
  if (dry) return {key: stageKey, text: stageOn(i)};
  if (i.altitude >= SPACE_ALTITUDE)
    return i.planned || i.mapOpened
      ? null
      : {key: i.touch ? '軌道マップ' : 'M', text: 'ここは宇宙！ 軌道マップで自分の道すじを見る'};
  return climbCoach(climb);
}
/** The lean of a shot against the one that was judged best, counted from straight up as everywhere; and the thrust, where less is better. */
function shotPrompt(
  i: GuideInput,
  {lean, throttle, now, fast, stop, steer, late}: NonNullable<GuideInput['shotWay']>
): GuidePrompt {
  const off = lean - i.tilt,
    angles = 'かたむき 目標 ' + lean + '° · いま ' + Math.round(i.tilt) + '°',
    push =
      Math.abs(now - throttle) > 0.08
        ? ' · 推力 目標 ' + Math.round(throttle * 100) + '% · いま ' + Math.round(now * 100) + '%'
        : stop === undefined || Math.abs(off) > 4
          ? ''
          : ' · 止めるときは知らせます';
  if (steer) {
    const key = i.leanKey ?? '';
    if (steer.press && steer.seconds > 0.5)
      return {
        key,
        text:
          angles +
          ' · 押しつづける：約 ' +
          steer.seconds.toFixed(1) +
          ' 秒（' +
          steer.until +
          '° で離す）' +
          push
      };
    // (Above the thick air a touch changes nothing: the air leans on it again. There the time is named.)
    if (steer.press && late !== undefined && steer.seconds >= 0.3)
      return {key, text: angles + ' · 押す：約 ' + steer.seconds.toFixed(1) + ' 秒' + push};
    if (steer.press) return {key, text: angles + ' · チョンと短く' + push};
    return {
      key: '',
      text:
        steer.why === 'high'
          ? 'まっすぐ上へ · 高度 約 ' +
            Math.round((late ?? 0) / 1000) +
            ' km から、かたむき 目標 ' +
            lean +
            '°' +
            push
          : steer.why === 'slow'
            ? 'まっすぐ上へ · 秒速 ' + LAID_FROM + ' m になったら、かたむき 目標 ' + lean + '°' + push
            : angles + RESTS[steer.why] + push
    };
  }
  // (Laid over hard where the air is thick, a fin breaks: from there on it is left as it is.)
  if (fast) return {key: '', text: angles + ' · 速くなったので、このまま' + push};
  if (i.altitude < SHOT_FROM)
    return {key: '', text: 'まっすぐ上へ · このあと かたむき 目標 ' + lean + '°' + push};
  return Math.abs(off) <= 4 ? {key: '', text: angles + push} : {key: i.leanKey ?? '', text: angles + push};
}
/** Why no key is asked for. */
const RESTS = {
    high: '',
    there: ' · このまま',
    turning: ' · 動きがおさまるまで、さわらず待つ',
    held: ' · 空気に押されています。さわらず、このまま',
    air: ' · 速くなったので、さわらず、このまま'
  } as const,
  SHOT_FROM = 200,
  /** Above this height (m) a shot whose engine was shut is on its way. */
  SHUT = 25000;
/** Whether where the nose belongs is said at all: to one who is out for something up there. */
const steered = (i: GuideInput): boolean => !!i.guided || forOrbit(i.aim) || i.aim === 'space';
/** What the air does to this craft when it leans: worth knowing on every way up. */
const unsteadyPrompt = ({uprightTo, onGround}: GuideInput): GuidePrompt | null =>
  uprightTo && !onGround
    ? {
        key: '',
        text:
          '高度 約' +
          Math.ceil(uprightTo / 1000) +
          ' kmまでは、かたむけると転倒します。SAS「天頂」ならまっすぐ'
      }
    : null;
/** Falling back out of a climb that never reached space, with an engine left: the climb is not lost yet. */
function fallPrompt(i: GuideInput, stageKey: string, dry: boolean): GuidePrompt | null {
  // An engine that pushes the craft down is wrong on every way: up, and on a landing by its engine.
  if (i.thrusting && i.maxAltitude < SPACE_ALTITUDE && i.tilt > 60 && steered(i))
    return {
      key: i.leanKey ?? '',
      text:
        (i.tilt > 95 ? '地面へ向けて噴射しています！' : '下がっています！') +
        ' 機首を空（ナビボールの青い側）へ · 目標 ' +
        Math.round(climbAim(i).tilt) +
        '° · いま ' +
        Math.round(i.tilt) +
        '°',
      level: 'warn'
    };
  if (
    i.maxAltitude >= SPACE_ALTITUDE ||
    !(i.aborted || (i.reachesOrbit === true && steered(i))) ||
    i.chute === 'open' ||
    i.chute === 'armed'
  )
    return null;
  if (i.between && !i.thrusting) return null;
  const plan = planPrompt(i);
  if (plan) return plan;
  if (i.throttled && i.engineReady)
    return {
      key: i.touch ? '全推力' : 'Z',
      text: '降下中 · 推力0% · 機首を上げて全開で上昇へ戻す',
      level: 'warn'
    };
  return dry ? {key: stageKey, text: '降下中 · 次の段のエンジンに点火して上昇へ戻す', level: 'warn'} : null;
}
/** Down through the thin air of another world under a parachute: it slows the craft, but not enough to land. */
function thinAirPrompt(i: GuideInput): GuidePrompt | null {
  if (!i.about || !hasAir(i.about) || i.altitude > i.about.atmosphereTop || i.vertical > -5 || i.thrusting)
    return null;
  return i.chute === 'open'
    ? {
        key: '',
        ...(landsByChute(i.about)
          ? {text: 'パラシュートで降下中。まわりの空気は熱く、電子機器はやがて止まります'}
          : {
              text: '空気が薄く、パラシュートだけでは止まれません。地面の手前でエンジンを噴いて減速',
              level: 'warn' as const
            })
      }
    : i.chute === 'armed'
      ? {key: '', text: 'パラシュート待機中：高度5 kmより下で、十分に遅くなるとひらきます'}
      : null;
}
/** What the hint for the parachute is called without a key: a button on a phone (ui-chrome.ts), and while H pushes the craft. */
export const CHUTE_KEY = 'パラシュート';
/** The way home, once it is one (`returning`). */
function returnPrompt(i: GuideInput, stageKey: string): GuidePrompt | null {
  // (Parachutes in a stage of their own, put on later.)
  if (i.chute === 'open' || i.chute === 'armed')
    if (i.nextStage.includes('chute') && !i.nextStage.includes('separate') && !i.nextStage.includes('engine'))
      return {key: stageKey, text: 'まだ用意していない傘があります。もう一度'};
  if (i.chute === 'open') return {key: '', text: 'パラシュートで降下中。そのまま着地を待とう'};
  if (!returning(i))
    return i.powerless && i.chute === 'stowed' && i.altitude >= SPACE_ALTITUDE && i.vertical < -5
      ? {key: '', text: '落ちはじめました。傘はまだ早いので、このまま待ちます。高度70 kmから下で知らせます'}
      : null;
  if (i.nextStage.includes('separate') && i.chuteStays)
    return {
      key: stageKey,
      text: i.nextStage.includes('engine')
        ? '帰り道：下の段を切り離す（推力0%のまま）'
        : '帰り道：下の段を切り離す'
    };
  if (i.chute === 'stowed')
    return {
      key: i.nextStage.includes('chute') ? stageKey : i.touch || i.pushing ? CHUTE_KEY : 'H',
      text: 'パラシュートを用意（安全な高さで自動でひらきます）'
    };
  if (i.chute === 'armed')
    return {key: '', text: 'パラシュート待機中：高度5 km・速度250 m/sより下でひらきます'};
  if (i.altitude < 20000 && i.vertical < -60 && !i.powerless && !i.shot)
    return {key: '', text: 'パラシュートはありません。ゆっくり降りるなら、エンジンで減速', level: 'warn'};
  return null;
}
/** The way round the Sun: where it leads to, how long still, and what the map offers for it now. */
export interface Voyage {
  /** The world it leads to; 'home'; null: to none. */
  to: Satellite | 'home' | null;
  /** Seconds until it enters its sphere; null while it only passes near. */
  arriveIn: number | null;
  /** The craft is about the Sun already, not still beside the planet it leaves. */
  underWay: boolean;
  /** The map has a burn for it that can be made now. */
  mend: boolean;
  /** The path comes too near to the Sun. */
  burns?: boolean;
}
/** Every tool named here is one that answers now: what cannot be made yet is not asked for. */
function voyageGoal(i: GuideInput, {to, arriveIn, underWay, mend, burns}: Voyage): Goal {
  const map = i.touch ? '軌道マップ' : '軌道マップ（M）',
    say = (text: string, done = false): Goal => ({
      text: to && to !== 'home' ? named(text, to) : text,
      action: null,
      done
    }),
    left = arriveIn === null ? '' : '着くまで あと ' + untilText(arriveIn);
  if (i.pending || i.between) return say('目標：マニューバで道すじをなおす');
  if (burns) return say('太陽に燃えつきる道すじです。さけるなら、SAS「順行」で噴いて近点を1.2 Gmより高く');
  if (to === null)
    return say(
      mend ? '太陽を回っています。行き先へのマニューバは' + map + 'で作れます' : '太陽を回っています。'
    );
  const bound = to === 'home' ? '母星へ向かっています！ ' : 'モナカへ向かっています！ ';
  if (!underWay) return say(bound + '道すじは、重力圏を出てから直せます', true);
  return mend ? say(bound + '道すじを直すマニューバは' + map + 'で作れます') : say(bound + left, true);
}
export interface Goal {
  text: string;
  /**
   * A helper the HUD can offer beside the goal: the automatic ascent on the pad and on the Moon, the landing
   * assist in the air, the automatic return of a craft with a parachute, the automatic landing on the Moon, and
   * what is still possible for a craft that cannot get home; and the way back to the hall for one that does not go.
   */
  action: 'ascent' | 'landing' | 'home' | 'moon' | 'stranded' | 'back' | 'step' | null;
  /** For 'step', the planner's next step to the target (target-line.ts): what its button says. */
  label?: string;
  /** The goal is reached. */
  done: boolean;
  /** It is only an offer, of this: a press takes it, and then it is a goal (aims.ts). */
  offer?: Aim;
  /** The runway: where it is stands beside it (runway-sign.ts). */
  runway?: boolean;
  /** It is a place of the first goals (first-goals.ts goalPlace), shown the same way. */
  place?: boolean;
}
/** How a goal is introduced: one the player has taken, or a manoeuvre he has made for it, is his; any other is an example. */
const chosen = (i: GuideInput, aims: readonly Aim[]): boolean =>
    isTaken(i.aim, ...aims) || !!(i.pending || i.between || i.ascending || i.landing),
  goalWord = (i: GuideInput, ...aims: readonly Aim[]): string => (chosen(i, aims) ? '目標：' : 'たとえば：'),
  nextWord = (i: GuideInput, ...aims: readonly Aim[]): string =>
    chosen(i, aims) ? 'つぎの目標：' : 'つぎは、たとえば：';
/** Said honestly, and with what the flight was worth: home is out of reach. */
function strandedGoal(i: GuideInput, reached: ReadonlySet<Milestone>): Goal | null {
  if (!i.stranded || i.pending || i.between || i.thrusting || i.piloted) return null;
  const place =
    i.moon === 'landed'
      ? 'モナカにいます。'
      : i.moon === 'orbit'
        ? 'モナカを回っています。'
        : reached.has('moon-landing')
          ? 'モナカに降りた機体です。'
          : reached.has('moon-arrival')
            ? 'モナカまで行った機体です。'
            : '母星を回っています。';
  return {
    text: i.touch
      ? '母星まで あと ' + Math.ceil(i.stranded.need - i.stranded.have) + ' m/s'
      : place +
        '残りの燃料は ' +
        Math.round(i.stranded.have) +
        ' m/s、母星へ帰るには 約 ' +
        Math.round(i.stranded.need) +
        ' m/s 要ります',
    action: 'stranded',
    done: false
  };
}
/** A pass by the Moon that goes on home, or has to: how that way is reached, or that it is already flown. */
function homewardGoal(i: GuideInput, lead: string): Goal {
  const pending = i.pending || i.between,
    home = i.flyby?.home ?? null;
  if (pending)
    return {text: lead + goalWord(i, 'moon') + 'マニューバで母星への帰り道に乗る', action: null, done: false};
  if (home !== null && home < SPACE_ALTITUDE)
    return {
      text:
        lead +
        (i.touch ? '母星へ帰る道すじです' : '母星へ帰る道すじに乗っています') +
        (home < 0 || i.touch ? '' : '（母星の近点 ' + altitudeText(home) + '・大気の中）'),
      action: null,
      done: true
    };
  const off = (text: string): Goal => ({text, action: null, done: false});
  // What is asked for has to be there on the map.
  if (!i.thrusting)
    switch (i.homeBurn) {
      case 'later':
        return off(
          i.touch
            ? goalWord(i, 'moon') + 'モナカの外で、母星へ帰るマニューバ'
            : lead + goalWord(i, 'moon') + 'モナカの重力圏を出てから、マニューバ「母星へ帰る」を作る'
        );
      case 'stage':
        return off(
          i.touch
            ? goalWord(i, 'moon') + '次の段に点火して帰る'
            : lead + goalWord(i, 'moon') + '次の段に点火して、マニューバ「母星へ帰る」を作る'
        );
      case 'short':
        return off(
          i.touch ? '帰る噴射は残りの燃料より大きい' : lead + '母星へ帰る噴射は、残りの燃料より大きくなります'
        );
      case 'none':
        return off(
          i.touch ? '帰る噴射がありません' : lead + 'この道すじから母星へ帰る噴射は、いまはありません'
        );
    }
  return off(
    i.touch
      ? goalWord(i, 'moon') + '母星へ帰るマニューバを作る'
      : lead + goalWord(i, 'moon') + '軌道マップ（M）でマニューバ「母星へ帰る」を作る'
  );
}
/** What there is to do about the Moon, from the path the craft is on. */
function moonGoal(i: GuideInput, reached: ReadonlySet<Milestone>): Goal {
  const map = i.touch ? '軌道マップ' : '軌道マップ（M）',
    pending = i.pending || i.between,
    // The window behind it plans the landing; a craft without legs is not invited.
    land = i.legs && !i.piloted && !pending ? 'moon' : null;
  if (i.ascending) return {text: goalWord(i, 'moon') + 'モナカを回る軌道に乗る', action: null, done: false};
  if (i.about && landsByChute(i.about) && !pending) {
    // (None takes off there.)
    const down = i.chute !== 'none' && !i.piloted ? 'moon' : null,
      noChute =
        i.chute !== 'none'
          ? null
          : i.chuteLost
            ? 'パラシュートを失いました。モナカの地上には、強く当たることになります'
            : 'パラシュートがないので、モナカの熱い地上には強く当たることになります';
    if (i.moon === 'landed' && i.views?.starved)
      return {
        text:
          'モナカの観測が、電力切れで止まっています。' +
          (i.touch ? 'SASを切ると続きます' : 'SASを切る（T）と続きます'),
        action: null,
        done: false
      };
    if (i.moon === 'landed')
      return {
        text:
          (!i.views
            ? 'モナカにいます！ '
            : i.views.home < i.views.of
              ? 'モナカから写真を送信中 ' + i.views.home + '/' + i.views.of + ' · '
              : 'モナカの写真がすべて届きました！ ') +
          (i.clock === undefined
            ? '電子機器は熱で止まります'
            : '熱で停止まで あと ' + untilText(Math.floor(i.clock))),
        action: null,
        done: true
      };
    if (i.moon === 'orbit' && !reached.has('moon-landing'))
      return {
        text: noChute
          ? noChute
          : !i.shipStays
            ? 'モナカを回っています！ 逆行へ噴射して降り、パラシュートで熱い地上へ'
            : !i.facesBack
              ? 'モナカを回っています！ まずSASを「逆行」に。探査機を放すのはそのあと'
              : i.touch
                ? 'モナカを回っています！ 次段で探査機を放し、全推力で減速'
                : 'モナカを回っています！ Spaceで探査機を放し、Zで減速して熱い地上へ',
        action: down,
        done: true
      };
    if (i.moon === 'falling')
      return {
        text: i.measured
          ? 'モナカの空気を観測中 ' + i.measured
          : (noChute ?? goalWord(i, 'moon') + 'パラシュートで、熱で止まる前にモナカの地上へ'),
        action: down,
        done: false
      };
  }
  if (i.moon === 'landed')
    return {
      text: 'モナカにいます！ ' + nextWord(i, 'moon') + '離陸して母星へ帰る',
      action: i.piloted ? null : 'ascent',
      done: true
    };
  if (i.landing) return {text: goalWord(i, 'moon') + 'モナカに着陸する', action: null, done: false};
  if (i.moon === 'orbit')
    return pending
      ? {
          text: i.thrusting
            ? 'モナカを回りはじめました！ マニューバが終わるまでそのまま'
            : 'モナカを回っています！ マニューバの点火を待っています',
          action: null,
          done: true
        }
      : {
          text: reached.has('moon-landing')
            ? 'モナカを回っています！ つぎは' + map + 'で母星へ帰るマニューバ'
            : i.touch
              ? 'モナカを回っています！ つぎは着陸か、母星へ帰るマニューバ'
              : 'モナカを回っています！ つぎはモナカに着陸するか、軌道マップ（M）で母星へ帰るマニューバ',
          action: reached.has('moon-landing') ? null : land,
          done: true
        };
  if (i.moon === 'falling')
    return {
      text: reached.has('moon-landing')
        ? goalWord(i, 'moon') + 'モナカを回る軌道にもどる'
        : 'このままだとモナカに当たります。' + goalWord(i, 'moon') + '速度を落として着陸する',
      action: !reached.has('moon-landing') ? land : i.piloted || pending ? null : 'ascent',
      done: false
    };
  const been = reached.has('moon-orbit') || reached.has('moon-landing') || (i.fromMoon && i.vertical >= 0);
  // An orbit about the Moon is a goal while the lowest point is ahead and the fuel is there for the way back too.
  if (i.flyby && !(pending && i.capturing))
    if (been) return homewardGoal(i, 'モナカを離れます。');
    else if (i.vertical >= 0) return homewardGoal(i, 'モナカのそばを通りました！ ');
    else if (!i.flyby.affords && !i.thrusting)
      return homewardGoal(
        i,
        i.touch || pending ? 'モナカに着きました！ ' : 'モナカを回ると、帰る燃料は残りません。'
      );
  return been
    ? {
        text: 'モナカを離れます。' + goalWord(i, 'moon') + '母星へ帰る',
        action: null,
        done: false
      }
    : {
        text: pending
          ? 'モナカに着きました！ ' + nextWord(i, 'moon') + 'マニューバでモナカを回る軌道に乗る'
          : i.flyby && i.flyby.home !== null && i.flyby.home < SPACE_ALTITUDE && !i.touch
            ? 'このまま母星へ帰れる道すじです。モナカを回るなら、' + map + 'でマニューバを作る'
            : 'モナカに着きました！ ' + nextWord(i, 'moon') + map + 'でモナカを回るマニューバを作る',
        action: null,
        done: false
      };
}
/** Where a path that climbs as high as the Moon really goes, and what to do about it. */
function moonwardGoal(i: GuideInput): Goal {
  const pass = i.moonward,
    pending = i.pending || i.between;
  // While the burn runs the path sweeps past the Moon: nothing is decided yet.
  if (i.thrusting && i.pending && i.nodeOver === undefined)
    return {text: goalWord(i, 'moon') + 'モナカへ向かう噴射を終える', action: null, done: false};
  if (pass === undefined)
    return {
      text: 'モナカへ向かっています！ ' + goalWord(i, 'moon') + 'モナカの重力圏に入る',
      action: null,
      done: true
    };
  const mend = (how: string) =>
      pending ? goalWord(i, 'moon') + 'マニューバで道すじをなおす' : i.touch ? '軌道マップで直す' : how,
    off = (text: string): Goal => ({text, action: null, done: false});
  if (pass?.mend && !pending)
    return off(
      i.touch
        ? goalWord(i, 'moon') + '軌道マップでモナカへの道すじを直す'
        : 'モナカへ向かっています！ ' +
            goalWord(i, 'moon') +
            '軌道マップ（M）で「モナカへの道すじを直すマニューバを作る」'
    );
  if (pass?.meets)
    return pass.altitude < 0
      ? off(
          'モナカにぶつかる道すじです。' +
            mend(goalWord(i, 'moon') + '軌道マップ（M）を見て少し噴き、モナカの横を通す')
        )
      : {
          text:
            'モナカへ向かっています！ 最接近 ' +
            altitudeText(pass.altitude) +
            (i.touch ? '' : ' · ' + goalWord(i, 'moon') + 'モナカの重力圏に入る'),
          action: null,
          done: true
        };
  // Unbound, and no Moon on the way.
  if (!(i.apoapsis < Infinity))
    return off(
      '母星から離れていく道すじです。' +
        mend(goalWord(i, 'moon') + 'SAS「逆行」で噴いて、モナカへの道すじにもどす')
    );
  return off(
    'この1周ではモナカに会いません。' +
      mend(
        goalWord(i, 'moon') +
          '軌道マップ（M）を見て少し噴き、寄せる' +
          (pass ? '（最接近 ' + altitudeText(pass.altitude) + '）' : '')
      )
  );
}
/** Without an engine: what the player has to do about the way down, and that he will be told when. */
const CHUTE_HOME = '傘で帰れます。開くときに知らせます';
/** A path that climbs this high (m) from the home planet comes near the Moon's, 11,400 km away. */
export const MOON_WARD = 8e6;
const firstPlace = (i: GuideInput, {aim, text, left}: Place, action: Goal['action']): Goal => ({
  text: goalWord(i, aim) + text + (isTaken(i.aim, aim) ? left : ''),
  action,
  done: false,
  place: true,
  offer: aim
});
/** The goal of a flight from the home pad or runway, or about the Moon; null for every other flight. */
export function flightGoal(i: GuideInput): Goal | null {
  const about = i.about ?? MOON,
    goal = goalFor(about === MOON ? i : {...i, reached: deedsAt(i.reached ?? new Set(), about)});
  if (!goal) return null;
  const {offer, ...rest} = about === MOON ? goal : {...goal, text: named(goal.text, about)};
  // Taken: it is measured. Put away: only what the game could do for it stays. Else it is offered.
  if (!offer || isTaken(i.aim, offer) || i.pending || i.between || served(i.aim, offer)) return rest;
  return i.passed?.(offer) ? (rest.action ? {...rest, text: ''} : null) : {...rest, offer};
}
/** Farther than before, for one who shoots: offered after a few such flights, or taken. */
function farGoal(i: GuideInput): Goal | null {
  const first = i.farFirst;
  if (!i.farBefore && first && (!i.aim || i.aim === 'far') && !i.passed?.('far'))
    return {
      text:
        goalWord(i, 'far') +
        '遠くへ撃つ · ' +
        (first.late === undefined ? '' : '高度 約 ' + Math.round(first.late / 1000) + ' km から ') +
        'かたむき ' +
        first.lean +
        '° で 約 ' +
        km(first.range) +
        (i.started && !i.onGround && i.ahead && !i.touch ? ' · このままなら 約 ' + km(i.ahead) + ' 先' : ''),
      action: null,
      done: false,
      offer: 'far'
    };
  if (!i.farBefore || (i.aim !== 'far' && (i.aim || i.passed?.('far')))) return null;
  const up = i.started && !i.onGround,
    how =
      !up && i.shotWay && !i.touch
        ? (i.shotWay.late === undefined
            ? ' · '
            : ' · 高度 約 ' + Math.round(i.shotWay.late / 1000) + ' km から ') +
          'かたむき ' +
          i.shotWay.lean +
          '°' +
          (i.shotWay.throttle < 1 ? '、推力 ' + Math.round(i.shotWay.throttle * 100) + '%' : '') +
          (i.shotWay.stop === undefined ? '' : '、途中でエンジンを止める')
        : '';
  return {
    text:
      goalWord(i, 'far') +
      '前より遠くへ（' +
      km(i.farBefore) +
      '）' +
      (up && i.ahead && !i.touch ? ' · このままなら 約 ' + km(i.ahead) + ' 先' : '') +
      how,
    action: null,
    done: false,
    offer: 'far'
  };
}
/** On the way to a farther one the nearer ones are passed anyhow. */
const served = (aim: Aim | null | undefined, offer: Aim): boolean =>
  (aim === 'moon' && (offer === 'orbit' || offer === 'space')) || (aim === 'orbit' && offer === 'space');
/** What this craft could be flown for from the pad: beyond what was reached before, as far as it goes; or what was taken. */
function padGoal(i: GuideInput): Goal {
  const {before, reachesOrbit, aim} = i,
    been = !!before?.has('space'),
    [to, what]: [Aim, string] =
      aim === 'space' || !been
        ? aim === 'orbit' || aim === 'moon'
          ? [aim, aim === 'orbit' ? '軌道に乗って、母星をひと回り' : '軌道に乗って、そこからモナカへ']
          : ['space', '宇宙へ行く（高度70 km）']
        : aim === 'moon' || (aim !== 'orbit' && before?.has('orbit') && reachesOrbit !== false)
          ? ['moon', '軌道に乗って、そこからモナカへ']
          : aim === 'orbit' || reachesOrbit !== false
            ? ['orbit', '軌道に乗って、母星をひと回り']
            : ['space', 'もう一度、宇宙へ（高度70 km）'];
  return {
    text: goalWord(i, to) + what,
    action: i.started || reachesOrbit === false || i.boosters ? null : 'ascent',
    done: false,
    offer: to
  };
}
/** The way home beside another goal: only where it may not last. */
const atRisk = (i: GuideInput, goal: Goal | null): Goal | null =>
  goal && i.homeAtRisk && i.homeTakes
    ? {...goal, text: goal.text + '（自動の帰り：' + i.homeTakes + '）'}
    : goal;
function goalFor(i: GuideInput): Goal | null {
  const reached = i.reached ?? new Set<Milestone>();
  // (One who shoots wanted it to hit: nothing up there is offered to him, least of all with dry tanks.)
  if (i.gone && i.shooter && !i.crashed && i.moon !== 'landed')
    return {
      text: i.moon
        ? 'モナカの近くまで来ました。母星の地面には、もう落ちてきません'
        : i.apoapsis > MOON_WARD || !(i.apoapsis < Infinity)
          ? 'もう落ちてきません：母星を離れる道すじです'
          : i.powerless
            ? 'もう落ちてきません：母星を回る道すじです'
            : 'もう落ちてきません：母星を回る道すじです · 落とすなら、SAS「逆行」で少し噴く',
      action: 'back',
      done: false
    };
  if (i.voyage && !i.crashed && i.rocket && !i.thrusting) return voyageGoal(i, i.voyage);
  if (i.moon && !i.crashed && i.rocket)
    return (i.moon !== 'falling' && strandedGoal(i, reached)) || moonGoal(i, reached);
  if (i.screwsDry && !i.crashed)
    return {text: 'スクリューが水面より上にあります · 低く付けるか、船を重くする', action: null, done: false};
  if (i.floating && !i.crashed) return {text: '水の上では、車輪は効きません', action: 'back', done: false};
  if (!i.fromHome || i.crashed) return null;
  if (i.car && !i.aircraft && !i.rocket)
    return i.noGo || (i.unfed && i.onGround)
      ? {text: '走るように変えるなら', action: 'back', done: false}
      : i.first
        ? firstPlace(i, i.first, null)
        : null;
  if (!i.rocket && !i.aircraft) return null;
  if (i.backHome)
    return {
      text: reached.size
        ? deedText(reached)
        : i.maxAltitude >= SPACE_ALTITUDE
          ? '宇宙からぶじに帰ってきました！'
          : i.awayFromRunway
            ? '滑走路から ' + (i.awayFromRunway / 1000).toFixed(1) + ' km のところに、ぶじに降りました'
            : 'ぶじに帰ってきました！',
      action: null,
      done: true
    };
  if (!i.rocket && i.broken && i.onGround) return null;
  if (!i.rocket) {
    const airborne = i.started && !i.onGround && i.maxAltitude > 0;
    return airborne
      ? i.first
        ? atRisk(i, firstPlace(i, i.first, 'landing'))
        : {
            text:
              goalWord(i) + '滑走路へもどって着陸する' + (i.homeTakes ? '（自動で' + i.homeTakes + '）' : ''),
            action: 'landing',
            done: false,
            runway: true
          }
      : i.rollingOut
        ? {text: '減速中', action: null, done: false}
        : {
            text:
              (i.noGo || i.unfed ? '飛ぶように変えるなら' : goalWord(i) + '離陸する') +
              (i.runwayBlocked ? ' · ' + i.runwayBlocked : ''),
            action: i.noGo || i.unfed ? 'back' : null,
            done: false
          };
  }
  const far = i.orbited ? null : farGoal(i);
  if (far) return far;
  // The way to the automatic ascent stays in sight until the craft is in orbit.
  // (Where the automatic return would refuse, the parachute is the way.)
  const action = i.ascentReady && !i.piloted ? 'ascent' : null,
    home = i.chute !== 'none' && i.chute !== 'open' && !i.piloted && i.returnsAlone !== false ? 'home' : null,
    byChute = i.returnsAlone === false && !i.onGround && (i.chute === 'stowed' || i.chute === 'armed');
  // Broken up, or burnt out short of space: there is no way up any more, only the way home.
  if (
    i.maxAltitude < SPACE_ALTITUDE &&
    i.started &&
    !i.onGround &&
    i.powerless &&
    i.apoapsis < SPACE_ALTITUDE
  )
    return {
      text:
        i.chute === 'none'
          ? 'エンジンとパラシュートは残っていません · 最高 ' + km(i.maxAltitude)
          : (i.rammed && !i.touch && i.vertical > 0 ? '爆発からぬけ出しました · ' : '') +
            (byChute && i.chute === 'stowed' ? CHUTE_HOME : goalWord(i) + 'ぶじに地上へ帰る'),
      action: home,
      done: false
    };
  if (i.maxAltitude < SPACE_ALTITUDE) {
    const up = i.started && !i.onGround;
    if (!up)
      return i.boosters
        ? {...padGoal(i), text: padGoal(i).text + ' · 自動投入は固体ブースターを切り離してから'}
        : padGoal(i);
    return isTaken(i.aim, 'space', 'orbit', 'moon')
      ? {
          // Beside the button a phone has room for the figure alone.
          text:
            (i.touch && action ? '宇宙まで ' : '目標：高度70 kmで宇宙へ · あと ') +
            km(Math.max(0, SPACE_ALTITUDE - i.altitude)),
          action,
          done: false,
          offer: 'space'
        }
      : {text: 'たとえば：高度70 kmで宇宙へ', action, done: false, offer: 'space'};
  }
  // A craft made to come home, or one that has been to the Moon; a satellite stays where it is.
  if (i.chute !== 'none' || reached.has('moon-arrival')) {
    const stranded = strandedGoal(i, reached);
    if (stranded) return stranded;
  }
  if (reached.has('moon-arrival'))
    return i.periapsis >= SPACE_ALTITUDE
      ? {
          text:
            i.homeBurn === 'ready' && !i.pending
              ? i.touch
                ? goalWord(i, 'moon') + '母星へ帰るマニューバを作る'
                : goalWord(i, 'moon') + 'マニューバ「母星へ帰る」で、近点を大気の中へ下げる'
              : goalWord(i, 'moon') + '母星へ帰る（近点を大気の中、30 kmあたりまで下げる）',
          action: home,
          done: false
        }
      : {text: goalWord(i, 'moon') + 'モナカからぶじに地上へ帰る', action: home, done: false};
  if (i.periapsis >= SPACE_ALTITUDE && i.apoapsis > MOON_WARD) return moonwardGoal(i);
  if (i.landing && i.periapsis >= SPACE_ALTITUDE)
    return {text: goalWord(i, 'moon', 'orbit') + 'ぶじに地上へ帰る', action: null, done: false};
  if (i.periapsis >= SPACE_ALTITUDE)
    // Until the map has been seen, what there is to do from here; then the pilot knows the way.
    return {
      text:
        i.mapSeen || i.planned
          ? '軌道に乗りました！ 母星を回りつづけます'
          : i.touch
            ? '軌道に乗りました！ つぎは軌道マップでマニューバやモナカへ'
            : '軌道に乗りました！ つぎは軌道マップ（M）でマニューバやモナカへ',
      action: home,
      done: true
    };
  if (i.orbited) return {text: goalWord(i, 'moon') + 'ぶじに地上へ帰る', action: home, done: false};
  return i.chute === 'none' || i.reachesOrbit
    ? {
        text:
          i.touch && action
            ? goalWord(i, 'orbit', 'moon') + '軌道'
            : '宇宙に到達！ ' + nextWord(i, 'orbit', 'moon') + '軌道に乗る（いちばん低い点も70 kmより上に）',
        action,
        done: false,
        offer: 'orbit'
      }
    : {
        text:
          '宇宙に到達！ ' +
          (byChute && i.chute === 'stowed' ? CHUTE_HOME : nextWord(i, 'moon') + 'ぶじに地上へ帰る'),
        action: home,
        done: false
      };
}
/** True on the sample that first sees the craft above the edge of space. */
export function reachedSpace(previousMax: number | null, altitude: number): boolean {
  return previousMax !== null && previousMax < SPACE_ALTITUDE && altitude >= SPACE_ALTITUDE;
}
