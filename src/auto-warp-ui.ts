// The player's side of automatic time warp (auto-warp.ts): one setting, remembered across sessions, shown
// as a checkbox beside each warp stepper and in each autopilot window, the note that the player changed the
// warp by hand, and the same stepping run once up to a planned burn the player flies by hand. No
// import-time side effects.
import {
  AUTO_WARP_KEY,
  approachPhase,
  autoWarpIdle,
  decideAutoWarp,
  pointPhase,
  POINT_LEAD,
  untilEvent,
  type AutoWarpInput,
  type AutoWarpMemory,
  type AutoWarpPhase,
  type WarpPoint
} from './auto-warp.js';
import {announceWarp} from './warp-gate.js';
import {setText} from './dom.js';

let enabled: boolean | null = null,
  memory: AutoWarpMemory = autoWarpIdle(),
  manual = false,
  line = '',
  /** The status of this frame and the wait it was written for, to count on after the frame's steps. */
  status: string | null = null,
  waited: AutoWarpPhase | null = null,
  /** The plan 「噴射前まで早送り」 is on its way to. */
  approach: object | null = null,
  /** The point of the orbit 「ここまで早送り」 is on its way to. */
  point: WarpPoint | null = null;
const boxes = new Map<HTMLInputElement, HTMLElement>();
/** The setting: off until the player ticks it. */
export function autoWarpEnabled(): boolean {
  if (enabled === null) {
    enabled = false;
    try {
      enabled = localStorage.getItem(AUTO_WARP_KEY) === '1';
    } catch {}
  }
  return enabled;
}
/** On, but left alone since the player changed the warp by hand in this wait. */
const paused = (): boolean => autoWarpEnabled() && memory.suspended && !approach && !point;
function showBoxes(): void {
  const on = autoWarpEnabled(),
    held = paused();
  for (const [box, note] of boxes) {
    if (box.checked !== on) box.checked = on;
    if (box.indeterminate !== held) box.indeterminate = held;
    setText(note, held ? '（休止中）' : '');
  }
}
export function setAutoWarp(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(AUTO_WARP_KEY, on ? '1' : '0');
  } catch {}
  // Ticking it again takes the warp back from a change by hand.
  memory = {...memory, suspended: false};
  announceWarp(on && !waited ? '自動加速は自動運転が待つ間に働きます' : '');
  showBoxes();
}
/**
 * A checkbox for the one shared setting; every copy follows the others. While a change by hand holds the
 * automatic warp off, it shows the mixed state, and a press resumes. `short`: the words where there is no
 * room for the full name (beside a warp stepper, on the autopilot indicator).
 */
export function autoWarpToggle(root: Document, short = ''): HTMLLabelElement {
  const label = root.createElement('label'),
    box = root.createElement('input'),
    note = root.createElement('span');
  label.className = 'autoWarp';
  label.title =
    '自動で時間加速：自動運転が待つだけの間（噴射・遠点までの慣性飛行、降下）は時間倍率を自動で上げ、手前で1倍へ戻します。手動で変えると休止し、もう一度押すと再開します';
  box.type = 'checkbox';
  box.checked = autoWarpEnabled();
  box.onchange = () => {
    setAutoWarp(paused() || box.checked);
    box.blur();
  };
  // The copies of closed windows are forgotten.
  for (const old of boxes.keys()) if (!old.isConnected) boxes.delete(old);
  boxes.set(box, note);
  // Beside the stepper there is no room for the note: the mixed box, its colour and the status line say it.
  if (short) label.append(box, short);
  else label.append(box, '自動で時間加速', note);
  return label;
}
/** Puts the checkbox after the warp control and listens for changes of the warp by hand. */
export function mountAutoWarp(root: Document): void {
  const warp = root.querySelector('#warp'),
    home = warp?.closest('label');
  if (!warp || !home) throw Error('画面要素が見つかりません: #warp');
  const toggle = autoWarpToggle(root, '自動');
  toggle.id = 'autoWarpToggle';
  home.after(toggle);
  // The list, its stepper and the warp keys all report a change by the player as this event; the game
  // sets the value without one.
  warp.addEventListener('change', () => {
    manual = true;
    approach = point = null;
  });
}
/** Starts the warp to the ignition of this plan, for a burn flown by hand; the same plan again ends it. */
export function warpToBurn(plan: object): void {
  approach = approach === plan ? null : plan;
  point = null;
}
/** Starts the warp to a point of the orbit (30 s before it); null ends it. */
export function warpToPoint(to: WarpPoint | null): void {
  point = to;
  if (to) approach = null;
}
/** The point the warp is on its way to, or null. */
export const warpingToPoint = (): WarpPoint | null => point;
/**
 * The wait of 「ここまで早送り」 at universal time `now`; null when it does not run. It ends when the point is
 * near, an autopilot has the vessel, or a planned burn comes first (`ignitionIn` seconds from now).
 */
export function pointApproach(now: number, flown: boolean, ignitionIn: () => number): AutoWarpPhase | null {
  if (!point) return null;
  const burn = ignitionIn(),
    phase = flown ? null : pointPhase(point, now);
  if (!flown && burn > 0 && now + burn < point.universalTime) {
    point = null;
    announceWarp('「ここまで早送り」を終えました：先に噴射の予定があります');
    return null;
  }
  if (!phase) {
    if (!flown) {
      const text = point.reached ?? point.event + ' あと ' + POINT_LEAD + '秒：1倍へ戻しました';
      announceWarp(text);
      point.arrived?.(text);
    }
    point = null;
  }
  return phase;
}
/** The plan the warp is on its way to, or null. */
export const warpingToBurn = (): object | null => approach;
/**
 * The wait of 「噴射前まで早送り」 for this plan, `ignitionIn` seconds before its ignition; null when it does not
 * run. It ends by itself when the lead is reached, the plan is gone or done, or an autopilot has the vessel.
 */
export function burnApproach(
  plan: {complete?: boolean} | null | undefined,
  flown: boolean,
  ignitionIn: () => number
): AutoWarpPhase | null {
  if (!approach) return null;
  if (approach !== plan || plan.complete || flown) {
    approach = null;
    return null;
  }
  const phase = approachPhase(ignitionIn());
  if (!phase) {
    approach = null;
    announceWarp('噴射の60秒前：1倍へ戻しました');
  }
  return phase;
}
/** Whether an autopilot is waiting now, so that ticking the setting would warp: the indicator offers it there. */
export const autoWarpOffered = (): boolean => !!waited && !approach && !point;
/** What automatic time warp does now, for the autopilot indicator (which has the countdown itself); '' while there is nothing to warp. */
export const autoWarpLine = (): string => line;
/** One frame of the controller: the warp to select and the status text (null: leave as it is). */
export function stepAutoWarp(input: Omit<AutoWarpInput, 'enabled' | 'manual'>): {
  warp: number | null;
  status: string | null;
} {
  const decision = decideAutoWarp(memory, {
    ...input,
    enabled: autoWarpEnabled() || !!approach || !!point,
    manual
  });
  manual = false;
  memory = decision.memory;
  const warp = decision.warp ?? input.selected;
  // Raised again: why it went down before is old news.
  if ((decision.warp ?? 0) > input.selected) announceWarp('');
  ({status} = decision);
  waited = input.phase;
  line =
    !autoWarpEnabled() || !input.phase
      ? ''
      : decision.memory.raised
        ? '自動加速中 ×' + warp
        : (decision.status?.replace(' · ' + untilEvent(input.phase), '') ?? '');
  showBoxes();
  return decision;
}
/** This frame's status after its steps have passed: `phase` is the same wait, some moments later. */
export function autoWarpStatus(phase: AutoWarpPhase | null): string | null {
  if (status !== null && waited && phase?.key === waited.key) {
    const [then, now] = [untilEvent(waited), untilEvent(phase)];
    status = status.replace(then, now);
    waited = phase;
  }
  return status;
}
