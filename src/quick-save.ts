import {showBrakeState} from './flight-controls.js';
// Quick save and restore of the current flight: the practice
// session's temporary save, the browser save slot, and restoring a saved flight with its controls and
// autopilot. No import-time side effects (the storage key is a constant string); app.ts calls wireQuickSave.
import {QUICK_SAVE_KEY as flightSaveKey, MAX_QUICK_SAVE_LENGTH} from './game-storage.js';
import {readSave, saveText} from './paint-save.js';
import {SET_DOWN, craftSetDown} from './set-down.js';
import {worldFromFlight} from './world-save.js';
import {loadFlight, type SavedFlight} from './flight-save.js';
import {savedDemo, stoppedPilots} from './pilot-release.js';
import {LANDING_NAME} from './rocket-landing-panel.js';
import {noteAutopilotStart} from './autopilot-status.js';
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
import type {Needed} from './asset-loader.js';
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
    localStorage.setItem(flightSaveKey, saveText(flightRecord()));
    notify('飛行を保存しました · T+ ' + formatDuration(state.flight.time));
  } catch (e) {
    notify('飛行を保存できませんでした：' + errorMessage(e));
  }
}
/** Whether F9 has something to go back to. */
export function hasQuickSave(): boolean {
  if (state.practiceSession) return true;
  try {
    return !!localStorage.getItem(flightSaveKey);
  } catch {
    return false;
  }
}
/** quickLoad as the player asks for it (the button, F9): behind the veil. */
export function requestQuickLoad() {
  let parts: readonly Needed[] | null = [];
  try {
    parts = partsIn(savedFlight());
  } catch {
    // (quickLoad says what is wrong.)
  }
  void transit('保存した飛行を読み込んでいます…', quickLoad, $('#quickLoad', 'button'), parts);
}
/** The parts of all craft of a saved flight, for their models (asset-loader.ts); `null` where that cannot be told. */
export function partsIn(record: SavedFlight): Needed[] | null {
  try {
    return worldFromFlight(record).vessels.flatMap(craft => craft.parts);
  } catch {
    return null;
  }
}
/** The flight that was saved; throws where there is none that can be read. */
function savedFlight(): SavedFlight {
  if (state.practiceSession) return state.practiceSession.loadFlight();
  const raw = localStorage.getItem(flightSaveKey);
  if (!raw) throw Error('保存された飛行がありません');
  if (raw.length > MAX_QUICK_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  return readSave(raw);
}
export function quickLoad() {
  const restoreView = keepFlightView();
  try {
    const saved = savedFlight();
    if (state.practiceSession) {
      restoreFlight(saved);
      return;
    }
    // The restored flight is usually earlier than the game save. It becomes the game save here, as at
    // every other screen change: an autosave counts only as a continuation of the game save, never as a
    // step back in time, so without this a page that ends after F9 would lose the flight since F9.
    if (restoreFlight(saved)) persistWorkspace();
  } catch (e) {
    notify(errorMessage(e));
  } finally {
    restoreView();
  }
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
    craftSetDown();
    const restoredWorld = worldFromFlight(data);
    restored = loadFlight(data);
    const moved = craftSetDown() > 0;
    // The switch for fine steering is the player's, not the flight's: loading leaves it alone.
    const precise = !!state.flight && precisionOn();
    if (state.flight) endFlight();
    state.parkedWorld = restoredWorld;
    state.parts = structuredClone(restored.parts);
    $('#craftName', 'input').value =
      typeof data.meta?.name === 'string' ? data.meta.name.slice(0, 80) : 'Restored flight';
    $('#environment', 'select').value = restored.environment;
    hooks.rebuild(true);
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
    flightPanels().flightPause.set(true);
    const stopped = stoppedPilots(data.meta),
      demo = savedDemo(data.meta);
    notify(
      '飛行を復元しました · 一時停止 · T+ ' +
        formatDuration(restoredFlight.time) +
        (stopped.length ? ' · 自動操縦は停止：' + stopped.join('・') : '') +
        (moved ? ' · ' + SET_DOWN : '') +
        (demo ? ' · 実演はなくなりました。続きは「' + demo + '」で飛べます' : '')
    );
    // An ascent or a burn that was flying at the save can go on from here: the indicator offers it.
    const {maneuverPanel, orbitalPanel, landingPanel} = flightPanels(),
      reason = '飛行の読み込み';
    if (stopped.includes('自動投入') || demo === '自動投入') orbitalPanel.offer(restoredFlight, reason);
    else if (stopped.includes('自動噴射')) maneuverPanel.offer(restoredFlight, reason);
    else if ((stopped.includes(LANDING_NAME) || demo) && restoredFlight.rocketAxes)
      landingPanel.offer(restoredFlight, reason);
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
