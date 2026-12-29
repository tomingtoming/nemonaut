// The permanent autopilot indicator: which autopilot has the vessel, what it does, what comes next and
// when, and its stop button. In flight it sits directly above the navball console, on the map at the top
// centre, whatever windows and menus are open. After a stop it says for a while which autopilot stopped
// and why, and offers to engage it again. Reads autopilot-status.ts only.
import {state} from './app-state.js';
import {
  RELEASED,
  autopilotStatus,
  lastStoppedAutopilot,
  startThrustTurn,
  turnOffer,
  type AutopilotStop
} from './autopilot-status.js';
import {onInstrumentTick, refreshInstruments} from './instrument-tick.js';
import {autoWarpLine, autoWarpOffered, autoWarpToggle, warpToBurn, warpingToBurn} from './auto-warp-ui.js';
import {attitudeHeld} from './pilot-takeover.js';
import {setText} from './dom.js';
import type {Flight} from './core.js';
import {attitudeReading, sasDirectionName, sasFails, steeringName} from './attitude-state.js';
import {steering} from './steered-attitude.js';
import {powerWays} from './autopilot-power.js';
import {topSheet} from './sheets.js';
import {notify} from './ui-common.js';
/** The button that turns a craft without electricity with its engine: here and in the map's plan. */
export const TURN_LABEL = '弱い噴射で向きを合わせる';
/** How long (ms) an end that leaves nothing to resume stays on the indicator. A stop that can be resumed stays until then, until × or the next start. */
export const STOP_SHOWN = 10000;

/** An autopilot that handed over its own vessel: what the craft does now is news beside the reason. */
const autopilotLeft = (last: AutopilotStop, f: Flight): boolean =>
  !f.landed && (f.rocketAxes || last.name !== '自動着陸');
/** What the craft does now that nobody flies it: its thrust and its attitude, as they are at this moment. */
function heldText(f: Flight, shown: boolean): string {
  if (!shown || f.crashed) return '';
  const reading = attitudeReading(f),
    thrust = f.throttle ? '推力 ' + Math.round(f.throttle * 100) + '%・' : '推力0%・';
  if (!f.sas) return thrust + 'SAS OFF';
  const kept = steering(f);
  if (kept) return thrust + 'SAS ' + steeringName(kept);
  if (f.sasMode !== 'hold') return thrust + 'SAS ' + sasDirectionName(f.sasMode, 'orbit');
  if (sasFails(reading))
    return reading?.sas === 'power'
      ? // With nothing left to burn there is no direction to turn to.
        !f.maneuver || f.maneuver.complete
        ? thrust + '電力切れで向きを保てません'
        : thrust + '電力切れ：' + powerWays(f, document.body.classList.contains('touch'))
      : thrust + 'トルク不足で向きを保てません';
  // Without thrust a rocket without fins turns over in the air whatever its wheels do.
  if (reading?.pushed && (reading.error ?? 0) > 5)
    return (
      thrust +
      '空気に押されて向きがずれる（' +
      Math.round(reading.error ?? 0) +
      '°）' +
      (f.throttle || document.body.classList.contains('touch') ? '' : '。噴射すれば戻せます')
    );
  return thrust + '姿勢を保持';
}
export function mountAutopilotIndicator(root: Document, keys: ReadonlySet<string>): void {
  const bar = root.createElement('div'),
    head = root.createElement('p'),
    name = root.createElement('b'),
    phase = root.createElement('span'),
    tail = root.createElement('p'),
    next = root.createElement('span'),
    warp = root.createElement('small'),
    button = root.createElement('button'),
    dismiss = root.createElement('button'),
    // The setting itself, where the wait is: on a phone the one beside the warp is inside the menu.
    fast = autoWarpToggle(root, '自動加速');
  bar.id = 'autopilotBar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '自動操縦の状態');
  bar.hidden = true;
  button.type = 'button';
  head.append(name, phase);
  tail.append(next, warp);
  dismiss.type = 'button';
  dismiss.className = 'apDismiss';
  dismiss.textContent = '×';
  dismiss.title = 'この表示を閉じる（自動操縦は止まったまま）';
  dismiss.setAttribute('aria-label', dismiss.title);
  fast.hidden = true;
  bar.append(head, tail, fast, button, dismiss);
  root.body.append(bar);
  let run: (() => void) | null = null;
  button.onclick = () => {
    run?.();
    button.blur();
    refreshInstruments();
  };
  let dismissed: AutopilotStop | null = null;
  dismiss.onclick = () => {
    dismissed = lastStoppedAutopilot();
    dismiss.blur();
    refresh();
  };
  const show = (kind: string, texts: readonly [string, string, string, string, string], act: typeof run) => {
    if (bar.dataset.kind !== kind) bar.dataset.kind = kind;
    [name, phase, next, warp, button].forEach((node, i) => setText(node, texts[i]));
    button.hidden = !act;
    fast.hidden = !(kind === 'flying' && autoWarpOffered());
    dismiss.hidden = kind === 'flying' || kind === 'manual' || kind === 'warned' || kind === 'offer';
    run = act;
  };
  function refresh(): void {
    const f = state.flight,
      flying = f && !state.atCenter ? autopilotStatus() : null,
      last = lastStoppedAutopilot(),
      map = root.getElementById('orbitOverlay')?.hidden === false,
      offer = flying ? null : turnOffer();
    if (flying) {
      const manual = !!flying.manual && attitudeHeld(keys);
      show(
        manual ? 'manual' : flying.warn ? 'warned' : 'flying',
        [
          flying.name,
          manual ? '手動操縦中' : flying.phase,
          manual ? (flying.released ?? RELEASED) : flying.next,
          // What helps needs the whole line; the warp says for itself that it waits.
          flying.warn && !manual ? '' : autoWarpLine(),
          '停止'
        ],
        () => flying.stop()
      );
    } else if (
      f &&
      !state.atCenter &&
      last &&
      last !== dismissed &&
      // The end of one plan is no news any more once the next one asks for something.
      !(last.done && offer?.only) &&
      (last.resume ? last.resumable?.() : Date.now() - last.at < STOP_SHOWN)
    ) {
      const {resume} = last;
      show(
        last.done ? 'done' : 'stopped',
        [
          last.name,
          last.done ? '終了：' + last.reason : '停止：' + last.reason,
          heldText(f, autopilotLeft(last, f)),
          '',
          // The pause has a 再開 of its own in the middle of the screen.
          last.resumeLabel ?? (root.body.classList.contains('paused') ? last.name + 'を再開' : '再開')
        ],
        resume
          ? () => {
              const refused = resume();
              if (refused) notify(last.name + '：' + refused);
            }
          : null
      );
    } else if (f && !state.atCenter && f.sas && offer?.only) {
      // The burn is the player's, and only its engine turns the craft: when, for how much, and the button.
      const plan = f.maneuver,
        warping = !!plan && warpingToBurn() === plan;
      show(
        'offer',
        [
          '電力切れ',
          offer.text,
          offer.wait,
          '',
          offer.early ? (warping ? '早送りをやめる' : '噴射前まで早送り') : TURN_LABEL
        ],
        offer.wait && !offer.early
          ? null
          : offer.early
            ? () => plan && warpToBurn(plan)
            : () => {
                const refused = startThrustTurn();
                if (refused) notify(refused);
              }
      );
    } else {
      if (!bar.hidden) {
        bar.hidden = true;
        root.body.classList.remove('autopilot-bar');
      }
      return;
    }
    if (bar.hidden) {
      bar.hidden = false;
      root.body.classList.add('autopilot-bar');
    }
    bar.classList.toggle('onMap', map);
    const bottom = map ? '' : Math.round(innerHeight - floor(bar) + 8) + 'px';
    if (bar.style.bottom !== bottom) bar.style.bottom = bottom;
  }
  /**
   * The line the indicator stands on in flight: the console's top edge; on a phone also clear of the
   * stick, the thrust buttons and an open sheet, which it must not cover.
   */
  function floor(self: HTMLElement): number {
    const top = (e: Element | null | undefined) => {
      const r = e?.getBoundingClientRect();
      return r?.height ? r.top : innerHeight;
    };
    let line = top(root.querySelector('.navpanel'));
    if (root.body.classList.contains('touch')) {
      const own = self.getBoundingClientRect(),
        sheet = topSheet();
      for (const group of root.querySelectorAll('#touchFlight > *')) {
        const r = group.getBoundingClientRect();
        if (r.height && r.left < own.right && r.right > own.left) line = Math.min(line, r.top);
      }
      // A sheet that fills the screen leaves no room above it: the indicator then stays under the bar.
      // In landscape the sheet stands at the side, and the indicator beside it (style.css).
      if (sheet && sheet.getBoundingClientRect().left < innerWidth / 4)
        line = Math.max(Math.min(line, top(sheet)), own.height + 60);
    }
    return line;
  }
  // With the other instruments; without a flight there are none, and the indicator goes.
  onInstrumentTick(refresh);
  setInterval(() => {
    if (!state.flight || state.atCenter) refresh();
  }, 200);
  // A key or a press shows its effect at once, on every instrument.
  for (const type of ['keydown', 'keyup', 'click'])
    window.addEventListener(type, e => {
      if (state.flight && !(e instanceof KeyboardEvent && e.repeat)) refreshInstruments();
    });
}
