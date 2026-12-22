// The demonstration autopilots (the sample launch and the sample return, state.launchPilot): the one
// place that ends them, says why, and tells the status module what they are doing.
import {state} from './app-state.js';
import {holdAttitude} from './attitude-hold.js';
import {$} from './ui-common.js';
import {isControlTarget, preserveManualControlEdit} from './manual-control-edit.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {formatDuration} from './orbit-plan.js';
import {ReturnPilot} from './return-pilot.js';
import {noteAutopilotStart, noteAutopilotStop, registerAutopilot} from './autopilot-status.js';
import {attitudeHeld, takeoverControl, takeoverKey} from './pilot-takeover.js';

const name = () => (state.launchPilot instanceof ReturnPilot ? '帰還実演' : '自動実演');
/** The demonstration just started has the vessel. */
export function demoPilotStarted(): void {
  noteAutopilotStart();
  $('#autoLaunch', 'button').textContent = '自動実演を解除';
}
/**
 * Ends the running demonstration, if any. With a reason the engine is cut and the reason is shown;
 * without one (the flight itself ends) it goes silently.
 */
export function stopDemoPilot(reason = '', {done = false}: {done?: boolean} = {}): void {
  const running = state.launchPilot;
  if (running) {
    if (reason) {
      if (state.flight) {
        state.flight.throttle = 0;
        if (!state.flight.landed) holdAttitude(state.flight);
      }
      noteAutopilotStop(name(), reason, {done});
    }
    state.launchPilot = null;
  }
  $('#autoLaunch', 'button').textContent = '自動軌道投入（見本用）';
}
/** What the return demonstration does after the phase it is in. */
function next(): string {
  const p = state.launchPilot,
    f = state.flight;
  if (!(p instanceof ReturnPilot) || !f) return '';
  if (p.phase === '逆行へ整列') return '逆行へ向いたら減速噴射';
  if (p.phase === '逆噴射') return '近点 25 km で噴射停止・カプセル分離';
  const down = -(f.orbit?.vertical ?? 0);
  return p.phase === 'パラシュート降下' && down > 1
    ? '着地まで約 ' + formatDuration((f.orbit?.altitude ?? 0) / down)
    : 'パラシュートは低高度で自動展開';
}
export function mountDemoPilot(keys: ReadonlySet<string>): void {
  registerAutopilot(() => {
    const p = state.launchPilot;
    if (!p || p.done || !state.flight || state.atCenter) return null;
    return {
      id: p instanceof ReturnPilot ? 'return' : 'launch-demo',
      name: name(),
      phase: p.phase,
      next: next(),
      manual: attitudeHeld(keys),
      stop: () => stopDemoPilot('停止ボタン')
    };
  });
  // Before the control's own handler, which then acts on the vessel the demonstration gave back.
  for (const type of ['input', 'click', 'change'])
    document.addEventListener(
      type,
      e => {
        const target = e.target;
        if (!state.launchPilot || !isControlTarget(target)) return;
        // The two demonstration buttons run and end the demonstrations themselves.
        if (target.closest?.('#autoLaunch,#autoReturn')) return;
        const reason = takeoverControl(target);
        if (reason) preserveManualControlEdit(target, () => stopDemoPilot(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      if (!state.launchPilot || !acceptsFlightKey(e.target, e.code)) return;
      const reason = takeoverKey(e);
      if (reason) stopDemoPilot(reason);
    },
    true
  );
}
