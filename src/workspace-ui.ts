// Workspace persistence: the record of the current flight, parking
// the flight into the saved world, writing and restoring the workspace (world + workshop draft) in browser
// storage, and saving it before the page unloads. No import-time side effects; app.ts calls
// wireWorkspacePersistence at the original place.
import {ReturnPilot} from './return-pilot.js';
import {saveFlight, type SavedFlightMeta} from './flight-save.js';
import {recordWithoutPilots} from './pilot-release.js';
import {editingParts, gameRecord} from './game-save.js';
import {worldFromFlight} from './world-save.js';
import {
  readStoredGame,
  writeStoredGame,
  backupStoredGame,
  storedGameChanged,
  StaleSaveError,
  GAME_KEY
} from './game-storage.js';
import {updateDepartureButton} from './departure-mode.js';
import {state} from './app-state.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {updateExploration} from './exploration-ui.js';
import {setBay} from './workshop-toolbar.js';
import {keys, physicsClock} from './flight-shared.js';
import {flightPanels} from './flight-panels.js';
import {dockingPilot} from './docking-ui.js';
export function flightRecord() {
  updateExploration();
  const recorded = currentFlight(),
    pilot = state.launchPilot
      ? {
          kind: state.launchPilot instanceof ReturnPilot ? 'return' : 'launch',
          done: state.launchPilot.done,
          released: !!state.launchPilot.released
        }
      : null;
  // Saves resume only the launch/return demo: the other autopilots are recorded as stopped, with the
  // vessel's own settings, and named so the restore can say they did not resume.
  const {maneuverPanel, orbitalPanel, cruisePanel} = flightPanels(),
    meta: SavedFlightMeta = {
      name: recorded.vesselName || state.activeFlightName || $('#craftName', 'input').value,
      pilot,
      worldHistory: state.parkedWorld?.history ?? []
    },
    {record, stopped} = recordWithoutPilots(
      recorded,
      [maneuverPanel.release(), orbitalPanel.release(), cruisePanel.release(), dockingPilot.release()],
      () => saveFlight(recorded, meta)
    );
  if (stopped.length) record.meta = {...record.meta, stoppedPilots: stopped};
  return record;
}
export function parkFlight() {
  if (state.flight) {
    state.universalTime = state.flight.universalTime;
    state.parkedWorld = worldFromFlight(flightRecord());
  }
  flightPanels().cruisePanel.stop();
  dockingPilot.stop('cancelled');
  keys.clear();
  physicsClock.reset();
}
const SAVE_FAILED =
  'ブラウザへの保存に失敗しました。ページを閉じず、機体JSON出力・飛行保存を確認してください。';
// A later save that succeeds (space freed, storage back) withdraws the failure warning it no longer applies to.
// The warning is recognised by its text node, not its text: English display rewrites that node's text in place,
// and any other message written to the notice replaces the node.
let failureShown: ChildNode | null = null;
function saved() {
  const notice = $('#centerNotice', 'p');
  if (failureShown && notice.firstChild === failureShown) notice.textContent = '';
  failureShown = null;
  return true;
}
export function persistWorkspace() {
  if (state.workspaceError) return false;
  try {
    if (state.practiceSession) {
      state.practiceSession.saveHome(localStorage);
      return saved();
    }
    const world = state.flight
      ? worldFromFlight(flightRecord())
      : (state.parkedWorld ?? worldFromFlight(null, {universalTime: state.universalTime}));
    writeStoredGame(
      localStorage,
      gameRecord({
        world,
        draft: {
          parts: state.parts,
          name: $('#craftName', 'input').value,
          bay: state.bayMode,
          environment: $('#environment', 'select').value
        }
      })
    );
    return saved();
  } catch (e) {
    if (e instanceof StaleSaveError) {
      savedElsewhere();
      return false;
    }
    // The centre notice keeps the warning for the next visit; the toast shows it in the workshop and in flight.
    const notice = $('#centerNotice', 'p');
    notice.textContent = SAVE_FAILED;
    failureShown = notice.firstChild;
    if (!state.atCenter) notify(SAVE_FAILED);
    return false;
  }
}
// Storage the browser refuses outright (site data blocked: reading localStorage throws, or it is missing) is
// not a damaged save. Nothing can be saved, so autosave stops and the notice says why.
const STORAGE_UNAVAILABLE =
  'このブラウザでは保存できません。サイトデータの保存がブロックされているため、タブを閉じると進行は失われます。';
function usableStorage(): Storage | null {
  try {
    const storage = window.localStorage;
    storage.getItem(GAME_KEY);
    return storage;
  } catch {
    return null;
  }
}
export function restoreWorkspace() {
  const storage = usableStorage();
  if (!storage) {
    state.workspaceError = true;
    $('#centerNotice', 'p').textContent = STORAGE_UNAVAILABLE;
    return;
  }
  try {
    const game = readStoredGame(storage);
    if (!game) return;
    const w = game.workshop;
    $('#centerNotice', 'p').textContent = '';
    state.universalTime = game.world.universalTime;
    state.parts = editingParts(game);
    $('#craftName', 'input').value = w.name;
    setBay(w.bay);
    $('#environment', 'select').value = w.environment;
    updateDepartureButton(document, w.environment);
    state.parkedWorld = game.world;
  } catch (e) {
    state.workspaceError = true;
    $('#centerNotice', 'p').textContent =
      '保存を復元できませんでした。元データを残して自動保存を停止しています。' + errorMessage(e);
    const reset = document.createElement('button');
    reset.textContent = '元データを退避して新しく始める';
    reset.onclick = () => {
      try {
        backupStoredGame(localStorage);
        state.workspaceError = false;
        if (!persistWorkspace()) {
          state.workspaceError = true;
          throw Error('新しい保存を作成できませんでした');
        }
        $('#centerNotice', 'p').textContent = '以前の保存をブラウザ内のバックアップへ退避しました。';
        reset.remove();
      } catch {
        state.workspaceError = true;
        reset.textContent = '退避または保存に失敗しました。保存容量を確認してください';
      }
    };
    $('#centerNotice', 'p').after(reset);
  }
}
// Another tab saved the game after this page read it. Writing now would replace that newer world with this
// page's older one, so autosave stops here and the player is offered a reload, which shows the newer save.
const SAVED_ELSEWHERE =
  '別のタブでゲームが保存されました。古い状態で上書きしないよう、このタブの自動保存を停止しています。';
let elsewhereShown = false;
function savedElsewhere() {
  state.workspaceError = true;
  if (!state.atCenter) notify(SAVED_ELSEWHERE);
  if (elsewhereShown) return;
  elsewhereShown = true;
  const notice = $('#centerNotice', 'p');
  notice.textContent = SAVED_ELSEWHERE;
  const reload = document.createElement('button');
  reload.textContent = '再読み込みして最新の保存を開く';
  reload.onclick = () => location.reload();
  notice.after(reload);
}
export function wireWorkspacePersistence() {
  window.addEventListener('beforeunload', () => {
    if (state.centerReady) persistWorkspace();
  });
  window.addEventListener('storage', e => {
    try {
      if (e.storageArea !== localStorage || (e.key !== null && e.key !== GAME_KEY)) return;
      if (!state.workspaceError && storedGameChanged(localStorage)) savedElsewhere();
    } catch {}
  });
}
