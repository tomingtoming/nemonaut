// Workspace persistence: the record of the current flight, parking
// the flight into the saved world, writing and restoring the workspace (world + workshop draft) in browser
// storage, saving it before the page unloads, and the autosave. No import-time side effects; app.ts calls
// wireWorkspacePersistence at the original place.
//
// Two kinds of save. The game save (persistWorkspace) is checked in full before it is written: every
// vessel is loaded into the physics engine and written back, a few ms for a small craft and 0.1-0.2 s for a
// full world (400 parts) on a desktop. That is fine at a screen change and far too slow during a flight. The
// autosave (autosaveWorkspace) writes the flight record and the draft unchecked, a few ms at most, to a
// key of its own; it is checked when the game starts (game-storage.ts readAutosave) and every game save
// replaces it. It runs on a timer and after flight events (autosave-plan.ts), and when the page is hidden
// or left, which is what a phone does instead of unloading.
import {saveFlight, type SavedFlightMeta} from './flight-save.js';
import {recordWithoutPilots} from './pilot-release.js';
import {editingParts, gameRecord} from './game-save.js';
import {worldFromFlight} from './world-save.js';
import {
  readStoredGame,
  writeStoredGame,
  writeAutosave,
  readAutosave,
  backupStoredGame,
  storedGameChanged,
  StaleSaveError,
  GAME_KEY,
  AUTOSAVE_KEY
} from './game-storage.js';
import {AutosavePlan} from './autosave-plan.js';
import {fleet} from './fleet.js';
import {transitPending} from './transition-veil.js';
import {updateDepartureButton} from './departure-mode.js';
import {state} from './app-state.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {updateExploration} from './exploration-ui.js';
import {setBay} from './workshop-toolbar.js';
import {keys, physicsClock} from './flight-shared.js';
import {flightPanels} from './flight-panels.js';
import {savedScars} from './scorch.js';
import {dockingPilot} from './docking-ui.js';
export function flightRecord() {
  updateExploration();
  const recorded = currentFlight();
  // Saves resume no autopilot: they are recorded as stopped, with the
  // vessel's own settings, and named so the restore can say they did not resume.
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel, lightPanel} = flightPanels(),
    meta: SavedFlightMeta = {
      name: recorded.vesselName || state.activeFlightName || $('#craftName', 'input').value,
      worldHistory: state.parkedWorld?.history ?? [],
      ...savedScars(recorded)
    },
    {record, stopped} = recordWithoutPilots(
      recorded,
      [
        maneuverPanel.release(),
        orbitalPanel.release(),
        landingPanel.release(),
        cruisePanel.release(),
        lightPanel.release(),
        dockingPilot.release()
      ],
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
  flightPanels().cruisePanel.stop('');
  flightPanels().lightPanel.stop('');
  dockingPilot.stop('cancelled');
  keys.clear();
  physicsClock.reset();
}
const SAVE_FAILED =
  'ブラウザへの保存に失敗しました。ページを閉じず、機体を「書き出す」でファイルに残してください。';
// A later save that succeeds (space freed, storage back) withdraws the failure warning it no longer applies to.
// The warning is recognised by its text node, not its text: English display rewrites that node's text in place,
// and any other message written to the notice replaces the node.
let failureShown: ChildNode | null = null,
  /** The failed save was an autosave: only then does a later autosave that works withdraw the warning. */
  failureOfAutosave = false;
function saved(autosave = false) {
  if (!autosave || failureOfAutosave) {
    const notice = $('#centerNotice', 'p');
    if (failureShown && notice.firstChild === failureShown) notice.textContent = '';
    failureShown = null;
  }
  noteSaved();
  return true;
}
/** `quiet`: a save nobody asked for says that it fails once, not every time it tries. */
function saveFailed(quiet: boolean, autosave = false) {
  const notice = $('#centerNotice', 'p'),
    shown = !!failureShown && notice.firstChild === failureShown;
  if (quiet && shown) return;
  // The centre notice keeps the warning for the next visit; the toast shows it in the workshop and in flight.
  notice.textContent = SAVE_FAILED;
  failureShown = notice.firstChild;
  failureOfAutosave = autosave;
  if (!state.atCenter) notify(SAVE_FAILED);
}
const draft = () => ({
  parts: state.parts,
  name: $('#craftName', 'input').value,
  bay: state.bayMode,
  environment: $('#environment', 'select').value
});
/** `background`: not at a screen change (the page was hidden); a failure is then reported once only. */
export function persistWorkspace({background = false}: {background?: boolean} = {}) {
  if (state.workspaceError) return false;
  try {
    if (state.practiceSession) {
      state.practiceSession.saveHome(localStorage);
      return saved();
    }
    const world = state.flight
      ? worldFromFlight(flightRecord())
      : (state.parkedWorld ?? worldFromFlight(null, {universalTime: state.universalTime}));
    writeStoredGame(localStorage, gameRecord({world, draft: draft()}));
    return saved();
  } catch (e) {
    if (e instanceof StaleSaveError) {
      savedElsewhere();
      return false;
    }
    saveFailed(background);
    return false;
  }
}
// The autosave (see the head of this file).
const autosavePlan = new AutosavePlan();
/**
 * What the autosave would save now, null when there is nothing for it: at the centre (the game save was
 * written on arrival and nothing changes there), in a practice session (it is not kept by design), while
 * a screen change is pending, and when saving has been stopped.
 */
function autosaveLook(duringTransit = false): {signature: string; events: string} | null {
  if (
    !state.centerReady ||
    state.workspaceError ||
    state.practiceSession ||
    state.atCenter ||
    (transitPending() && !duringTransit)
  )
    return null;
  const f = state.flight;
  // In flight the clock tells every change (it stands still while paused); the draft cannot change then.
  // Except a craft renamed (craft-rename.ts), which can be done while it stands still.
  if (f) {
    const names = fleet(f).map(v => v.vesselName);
    return {
      signature: 'flight:' + f.vesselId + ':' + f.universalTime + ':' + JSON.stringify(names),
      events: [f.vesselId, f.stage, f.parts.length, f.landed, f.crashed, JSON.stringify(names)].join(':')
    };
  }
  return {signature: 'workshop:' + JSON.stringify(draft()), events: ''};
}
/** Any save was written: of the state as it is now, also in the middle of a screen change. */
function noteSaved() {
  const look = autosaveLook(true);
  autosavePlan.saved(performance.now(), look?.signature ?? '', look?.events ?? '');
}
/**
 * Writes the autosave when one is due (`now`: whenever the state has changed since the last save).
 * Says nothing when it works; a failure is reported once. Returns true when it wrote.
 */
export function autosaveWorkspace(now = false): boolean {
  const look = autosaveLook(),
    time = performance.now();
  if (!look) return false;
  if (now ? autosavePlan.isSaved(look.signature) : !autosavePlan.due(time, look.signature, look.events))
    return false;
  try {
    writeAutosave(localStorage, {flight: state.flight ? flightRecord() : null, workshop: draft()});
    saved(true);
    return true;
  } catch (e) {
    autosavePlan.failed(time);
    if (e instanceof StaleSaveError) savedElsewhere();
    else saveFailed(true, true);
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
    let game = readStoredGame(storage),
      autosave = '';
    // An autosave is there only when the page ended without its game save: a crash, or a phone that
    // dropped the tab. It carries on from the game save; one that cannot be read is left aside.
    try {
      const continued = readAutosave(storage, game);
      if (continued) {
        game = continued;
        autosave = '前回は保存の前にページが終了したため、自動保存から再開します。';
      }
    } catch (e) {
      console.warn(e);
      autosave = '自動保存を読めなかったため、その前の保存から再開します。';
    }
    if (!game) return;
    const w = game.workshop;
    $('#centerNotice', 'p').textContent = autosave;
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
        $('#centerNotice', 'p').textContent =
          '以前の保存をブラウザ内のバックアップへ退避しました。「セーブデータ」から書き出せます。';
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
  // A phone hides and later drops a page without unloading it: the autosave is written at once (cheap), and
  // the full game save follows while nobody is looking.
  const leaving = () => {
    autosaveWorkspace(true);
    setTimeout(() => {
      if (document.hidden && state.centerReady && !state.atCenter && !transitPending())
        persistWorkspace({background: true});
    }, 0);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leaving();
  });
  window.addEventListener('pagehide', () => autosaveWorkspace(true));
  // Once a second: is a save due? It then runs when the browser has a moment between frames.
  let queued = false;
  const run = () => {
    queued = false;
    autosaveWorkspace();
  };
  setInterval(() => {
    if (queued || document.hidden) return;
    const look = autosaveLook();
    if (!look || !autosavePlan.due(performance.now(), look.signature, look.events)) return;
    queued = true;
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, {timeout: 1500});
    else setTimeout(run, 0);
  }, 1000);
  window.addEventListener('storage', e => {
    try {
      if (e.storageArea !== localStorage || (e.key !== null && e.key !== GAME_KEY && e.key !== AUTOSAVE_KEY))
        return;
      if (!state.workspaceError && storedGameChanged(localStorage)) savedElsewhere();
    } catch {}
  });
}
