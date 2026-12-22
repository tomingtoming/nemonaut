import {showBrakeState} from './flight-controls.js';
// Quick save and restore of the current flight: the practice
// session's temporary save, the browser save slot, and restoring a saved flight with its controls and
// autopilot. No import-time side effects (the storage key is a constant string); app.ts calls wireQuickSave.
import {QUICK_SAVE_KEY as flightSaveKey, MAX_QUICK_SAVE_LENGTH} from './game-storage.js';
import {worldFromFlight} from './world-save.js';
import {loadFlight, type SavedFlight} from './flight-save.js';
import {stoppedPilots} from './pilot-release.js';
import {demoPilotStarted} from './demo-pilot.js';
import {noteAutopilotStart} from './autopilot-status.js';
import {ReturnPilot} from './return-pilot.js';
import {LaunchPilot} from './launch-pilot.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {updateExploration} from './exploration-ui.js';
import {flightPanels} from './flight-panels.js';
import {formatDuration} from './orbit-plan.js';
import {startFlight, endFlight, precisionOn} from './flight-lifecycle.js';
import {flightRecord, persistWorkspace} from './workspace-ui.js';
import {keepFlightView} from './flight-view-keep.js';
import {transit} from './transition-veil.js';
export function quickSave() {
  if (!state.flight) return;
  try {
    updateExploration();
    if (state.practiceSession) {
      state.practiceSession.saveFlight(flightRecord());
      notify('練習中の飛行を一時保存しました。練習終了・再読込で破棄されます。');
      return;
    }
    localStorage.setItem(flightSaveKey, JSON.stringify(flightRecord()));
    notify('飛行を保存しました · T+ ' + formatDuration(state.flight.time));
  } catch (e) {
    notify('飛行を保存できませんでした：' + errorMessage(e));
  }
}
/** quickLoad as the player asks for it (the button, F9): behind the veil. */
export function requestQuickLoad() {
  void transit('保存した飛行を読み込んでいます…', quickLoad, $('#quickLoad', 'button'));
}
export function quickLoad() {
  const restoreView = keepFlightView();
  try {
    if (state.practiceSession) {
      restoreFlight(state.practiceSession.loadFlight());
      return;
    }
    const raw = localStorage.getItem(flightSaveKey);
    if (!raw) throw Error('保存された飛行がありません');
    if (raw.length > MAX_QUICK_SAVE_LENGTH) throw Error('保存データが大きすぎます');
    // The restored flight is usually earlier than the game save. It becomes the game save here, as at
    // every other screen change: an autosave counts only as a continuation of the game save, never as a
    // step back in time, so without this a page that ends after F9 would lose the flight since F9.
    if (restoreFlight(JSON.parse(raw))) persistWorkspace();
  } catch (e) {
    notify(errorMessage(e));
  } finally {
    restoreView();
  }
}
function isSavedPilot(
  value: unknown
): value is {kind: 'return' | 'launch'; done: boolean; released: boolean} {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    (value.kind === 'return' || value.kind === 'launch') &&
    'done' in value &&
    typeof value.done === 'boolean' &&
    'released' in value &&
    typeof value.released === 'boolean'
  );
}
export function restoreFlight(data: SavedFlight) {
  const draft = {
    parts: state.parts,
    name: $('#craftName', 'input').value,
    environment: $('#environment', 'select').value,
    bay: state.bayMode
  };
  let restored;
  try {
    const rawPilot = data.meta?.pilot,
      pilot = isSavedPilot(rawPilot) ? rawPilot : undefined;
    if (rawPilot && !pilot) throw Error('自動実演の保存形式が不正です');
    const restoredWorld = worldFromFlight(data);
    restored = loadFlight(data);
    // The switch for fine steering is the player's, not the flight's: loading leaves it alone.
    const precise = !!state.flight && precisionOn();
    if (state.flight) endFlight();
    state.parkedWorld = restoredWorld;
    state.parts = structuredClone(restored.parts);
    $('#craftName', 'input').value =
      typeof data.meta?.name === 'string' ? data.meta.name.slice(0, 80) : 'Restored flight';
    $('#environment', 'select').value = restored.environment;
    hooks.rebuild();
    startFlight(restored);
    if (precise) $('#precisionControl', 'button').click();
    const restoredFlight = currentFlight();
    state.activeFlightName = restoredFlight.vesselName || $('#craftName', 'input').value;
    state.parts = draft.parts;
    $('#craftName', 'input').value = draft.name;
    $('#environment', 'select').value = draft.environment;
    state.bayMode = draft.bay;
    for (const k of ['reactionEnabled', 'steeringEnabled', 'driveEnabled', 'rcsEnabled'] as const)
      $('#' + k, 'input').checked = restoredFlight[k];
    $('#throttle', 'input').value = String(restoredFlight.throttle * 100);
    $('#ballast', 'input').value = String(restoredFlight.ballast * 100);
    $('#trim', 'input').value = String(restoredFlight.trim * 100);
    $('#trimVal', 'b').textContent = Math.round(restoredFlight.trim * 100) + '%';
    $('#sas', 'button').textContent = 'SAS ' + (restoredFlight.sas ? 'ON' : 'OFF');
    $('#sas', 'button').classList.toggle('active', restoredFlight.sas);
    showBrakeState($('#brake', 'button'), restoredFlight.brake);
    // What stopped before the load belongs to the flight it replaced.
    noteAutopilotStart();
    if (pilot) {
      state.launchPilot = pilot.kind === 'return' ? new ReturnPilot() : new LaunchPilot();
      state.launchPilot.done = pilot.done;
      state.launchPilot.released = pilot.released;
      demoPilotStarted();
    }
    flightPanels().flightPause.set(true);
    const stopped = stoppedPilots(data.meta);
    notify(
      '飛行を復元しました · 一時停止 · T+ ' +
        formatDuration(restoredFlight.time) +
        (stopped.length ? ' · 自動操縦は停止：' + stopped.join('・') : '')
    );
    // An ascent or a burn that was flying at the save can go on from here: the indicator offers it.
    const {maneuverPanel, orbitalPanel} = flightPanels(),
      reason = '飛行の読み込み';
    if (stopped.includes('自動投入')) orbitalPanel.offer(restoredFlight, reason);
    else if (stopped.includes('自動噴射')) maneuverPanel.offer(restoredFlight, reason);
    return true;
  } catch (e) {
    if (restored && restored !== state.flight) restored.dispose();
    notify(errorMessage(e));
    return false;
  }
}
export function wireQuickSave() {
  $('#quickSave', 'button').onclick = quickSave;
  $('#quickLoad', 'button').onclick = requestQuickLoad;
  $('#resumeFlight', 'button').onclick = requestQuickLoad;
}
