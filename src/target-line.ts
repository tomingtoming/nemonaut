// The target on the goal line of a flight (flight-flow-ui.ts): what target-way.ts says of the next step, its button, the arrow
// beside it with the other things one could do and the worlds to choose from, and what the player has put away. No
// import-time side effects.
import {startBurnExecution} from './autopilot-status.js';
import {PRIMARY, WORLDS, type OrbitingBody} from './bodies.js';
import {named} from './body-names.js';
import {bodyState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {askChoice, type Choice} from './choice-dialog.js';
import type {Flight} from './core.js';
import {formatDistance} from './orbit-readout.js';
import {playerName} from './player-name.js';
import {fixGuidedPlan, planOnWay} from './orbit-map-ui.js';
import {wayInput, type LineFacts} from './target-facts.js';
import {meetNode, meetOn} from './target-meet.js';
import {returnAwaited} from './planet-mission.js';
import {$, errorMessage, notify} from './ui-common.js';
import {aimBefore, hasTarget, targetWorld} from './target-choice.js';
import {wayOn, type Offer, type Way} from './target-way.js';
import {worldReading, worldTarget} from './world-target.js';

/** How long (ms) an answer stands, and a step that was just flown or broken off is not offered again. */
const STANDS = 1000,
  RESTS = 60000;
interface Memory {
  known: {at: number; signature: string; way: Way | null} | null;
  /** The situation at the last look; what was pressed, and whether the flight has been anywhere else since. */
  seen: string;
  pressed: {key: string; left: boolean} | null;
  hush: {key: string; until: number} | null;
  target: string;
  /** The world the path to which was put right with a burn. */
  mended: string | null;
  /** The same while its plan waits. */
  mending: string | null;
}
const memories = new WeakMap<Flight, Memory>();
function memory(f: Flight): Memory {
  let m = memories.get(f);
  if (!m)
    memories.set(
      f,
      (m = {known: null, seen: '', pressed: null, hush: null, target: '', mended: null, mending: null})
    );
  return m;
}
/** The target has the line: a world is chosen, and no aim was taken after it. */
export const targetLeads = (f: Flight | null): boolean => !!f && f.rocketAxes && hasTarget(f) && !aimBefore();

/** What the line says now; null: the target has nothing to say here. Worked out anew once a second. */
export function targetWay(f: Flight, {guide, reach, light}: LineFacts): Way | null {
  const m = memory(f),
    reading = worldReading(f),
    {orbit: o} = f,
    now = performance.now();
  // (Chosen anew, or another one: nothing of it was put away.)
  const target = reading?.world.id ?? f.targetPartId ?? '';
  if (m.target !== target)
    Object.assign(m, {target, mended: null, mending: null, seen: '', pressed: null, hush: null});
  if (!o || !targetLeads(f)) return (m.known = null);
  const signature = [
    reading?.world.id ?? f.targetPartId,
    o.bodyId,
    guide.piloted,
    guide.pending,
    guide.between,
    guide.thrusting,
    guide.onGround,
    f.stage
  ].join();
  if (m.known?.signature !== signature || now - m.known.at >= STANDS) {
    m.known = {
      at: now,
      signature,
      way: reading
        ? wayOn(wayInput(f, reading, o, {guide, reach, light, mended: m.mended}))
        : meetOn(f, guide)
    };
    // (The way back from a planet comes a moment later: the line has it as soon as it is there.)
    if (returnAwaited()) m.known.at = -Infinity;
  }
  const {way} = m.known;
  return way && rested(m, way, now);
}
/** What was put away, or has just been flown and leads to the same again, is only said; the arrow still has it. */
function rested(m: Memory, way: Way, now: number): Way {
  if (way.key !== m.seen) {
    m.seen = way.key;
    if (m.hush && m.hush.key !== way.key) m.hush = null;
    if (m.pressed && m.pressed.key !== way.key) m.pressed.left = true;
    // (A first correction was pressed, and a burn has run since.)
    if (way.key === 'piloted' || way.key === 'burning') [m.mended, m.mending] = [m.mending ?? m.mended, null];
  }
  if (m.pressed?.left && m.pressed.key === way.key) {
    m.hush = {key: way.key, until: now + RESTS};
    m.pressed = null;
  }
  return m.hush && now < m.hush.until && way.offer
    ? {...way, offer: null, others: [way.offer, ...way.others]}
    : way;
}
/** A press began this: it is not offered again as soon as it is over. */
export function noteOffer(f: Flight, key: string): void {
  const m = memory(f);
  m.pressed = {key, left: false};
  m.mending = /^correction-(.*)$/.exec(key)?.[1] ?? m.mending;
}
/** It could not begin: its reason stands on the line for so long (ms), and no button to press again. */
export function restOffer(f: Flight, key: string, long: number): void {
  memory(f).hush = {key, until: performance.now() + long};
}
/** The × of the line: first the proposal is put away, for as long as the situation lasts; then the target. */
export function putWayAside(f: Flight, way: Way): void {
  if (way.offer) memory(f).hush = {key: way.key, until: Infinity};
  else targetWorld(null);
}
/** Carries out a planner's step or its burn; '' or why not. */
export function beginStep(f: Flight, offer: Offer): string {
  if (offer.act === 'burn') return startBurnExecution(true);
  if (offer.act === 'meet' || offer.act === 'stop')
    try {
      const said = fixGuidedPlan(meetNode(f, offer.act));
      notify('マニューバを作成しました。' + said);
      return '';
    } catch (e) {
      return errorMessage(e);
    }
  if (offer.act === 'dock') {
    // (Its ports are those that the docking panel has chosen; the panel says why it does not start.)
    $('#autoDock', 'button').click();
    return '';
  }
  return offer.kind ? planOnWay(offer.kind, offer.goal) : '';
}
const farOff = (f: Flight, world: OrbitingBody): number =>
  Math.max(0, bodyState(world, f.universalTime).position.distanceTo(centerOfMass(f)) - world.radius);
/** The list behind the arrow: what else one could do here, and the worlds one could go to. */
export function askWay(f: Flight, way: Way | null, run: (offer: Offer) => void): void {
  const target = worldTarget(f),
    craft = f.navigationTarget,
    at = f.orbit?.bodyId,
    worlds = [PRIMARY, ...WORLDS].filter(w => w.id !== target?.id && !(w.id === PRIMARY.id && at === w.id)),
    choices: Choice[] = [
      ...[...(way?.offer ? [way.offer] : []), ...(way?.others ?? [])].map((offer, n) => ({
        label: offer.label + (offer.more ?? ''),
        primary: n === 0 && !!way?.offer,
        run: () => run(offer)
      })),
      ...worlds.map(w => ({
        label:
          (w.id === PRIMARY.id ? '目標をラムネに' : named('目標をモナカに', w)) +
          (w.id === at ? '' : ' · ' + formatDistance(farOff(f, w))),
        run: () => targetWorld(w)
      })),
      ...(target || craft ? [{label: '目標をやめる', run: () => targetWorld(null)}] : []),
      {label: 'とじる'}
    ];
  askChoice(
    target
      ? '目標 ' + target.name
      : craft
        ? '目標 ' + (playerName(craft.vesselName) || '名称未設定')
        : '行き先を選ぶ',
    [way?.text ?? '', '別の機体を目標にするなら、軌道マップで選びます。'].filter(Boolean),
    choices
  );
}
