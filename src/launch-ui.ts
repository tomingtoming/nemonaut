// Launch and practice: launching the workshop craft or a library
// design into the saved world or into an independent practice session, finishing practice, and the
// launch/back buttons. Calls the space center through app-hooks (center-ui imports this module).
// No import-time side effects; app.ts calls wireLaunchButtons.
import {Flight} from './core.js';
import {loadFlight} from './flight-save.js';
import {PracticeSession, type PracticeDesign} from './practice-session.js';
import {departureMode, historyActionLabel} from './departure-mode.js';
import {launchWorld} from './world-operations.js';
import {fleet, canControl} from './fleet.js';
import {launchHint} from './vessel-controls.js';
import {editingParts, gameRecord} from './game-save.js';
import {worldFromFlight, flightFromWorld} from './world-save.js';
import {blockerLabel, type LaunchSiteError} from './launch-clearance.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify, showModal} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {frame} from './scene.js';
import {canRecoverParked, recoveredFlight, retireParked, showRecovery} from './tracking-recovery.js';
import {openTracking} from './station-screen.js';
import {select} from './workshop-select.js';
import {setBay} from './workshop-toolbar.js';
import {keys, physicsClock} from './flight-shared.js';
import {updateInfo} from './info-hub.js';
import {startFlight, endFlight} from './flight-lifecycle.js';
import {parkFlight, persistWorkspace} from './workspace-ui.js';
import {metrics} from './metrics.js';
import {stagingHazards, repairStaging} from './stage-defaults.js';
import {askChoice} from './choice-dialog.js';
import {leftBehind} from './let-go.js';
import {transit} from './transition-veil.js';
/** What the veil says on the way to a start of this kind. */
export function departureLabel(environment: string): string {
  return environment === 'runway'
    ? '滑走路へ移動中…'
    : environment === 'water'
      ? '海面へ移動中…'
      : environment === 'land'
        ? '発射台へ移動中…'
        : '練習飛行を準備中…';
}
/** The departure of the workshop's craft behind the veil: the world, the terrain and the first frame take a while. */
function departDraft() {
  void transit(departureLabel($('#environment', 'select').value), launchDraft, $('#launch', 'button'));
}
/** The departure button: asks first when the staging would cut burning boosters loose at ignition. */
export function requestLaunch() {
  const hazards = stagingHazards(state.parts);
  if (!hazards.length) {
    departDraft();
    return;
  }
  askChoice(
    'このままでは点火と同時に機体がこわれます',
    [
      '段 ' +
        String(hazards[0].stage).padStart(2, '0') +
        ' で、エンジンの点火と、そのエンジンが付いた部分の切り離しが同時に起きます。',
      '「なおして出発」を選ぶと、切り離しをひとつあとの段へ移します（点火 → もう一度 Space で切り離し）。'
    ],
    [
      {
        label: 'なおして出発',
        primary: true,
        run: () => {
          hooks.cancelPlacement();
          hooks.checkpoint();
          state.parts = repairStaging(state.parts);
          hooks.rebuild();
          departDraft();
        }
      },
      {label: '組立棟で見直す'},
      {label: 'このまま出発', danger: true, run: departDraft}
    ]
  );
}
function launchDraft() {
  launchAdditional({
    parts: state.parts,
    name: $('#craftName', 'input').value,
    environment: $('#environment', 'select').value,
    bay: state.bayMode,
    ...($('#environment', 'select').value === 'orbit' && $('#targetPractice', 'select').value
      ? {practiceScenario: $('#targetPractice', 'select').value}
      : {})
  });
}
export function finishPractice() {
  if (!state.practiceSession) return;
  const home = state.practiceSession.home;
  if (state.flight) endFlight();
  state.practiceSession = null;
  state.parkedWorld = home.world;
  state.universalTime = home.world.universalTime;
  state.parts = editingParts(home);
  $('#craftName', 'input').value = home.workshop.name;
  setBay(home.workshop.bay);
  $('#environment', 'select').value = home.workshop.environment;
  keys.clear();
  physicsClock.reset();
  hooks.rebuild();
  frame();
  updateInfo();
  notify('練習を終了しました。通常世界の機体・時刻・設計に戻りました。');
}
function isLaunchSiteError(e: unknown): e is LaunchSiteError {
  return e instanceof Error && (!('blockers' in e) || e.blockers === undefined || Array.isArray(e.blockers));
}
export function launchAdditional(design: PracticeDesign & {bay?: string}) {
  if (state.flight || state.practiceSession) {
    notify('現在の飛行を終了してから出発してください');
    return;
  }
  let next: Flight | null = null,
    candidate: PracticeSession | null = null;
  const draft = {
    parts: state.parts,
    name: $('#craftName', 'input').value,
    environment: $('#environment', 'select').value,
    bay: state.bayMode
  };
  try {
    const home = gameRecord({
      world: state.parkedWorld ?? worldFromFlight(null, {universalTime: state.universalTime}),
      draft
    });
    const practice = departureMode(design.environment).mode === 'practice';
    if (practice) {
      if (state.workspaceError) throw Error('通常世界の保存エラーを解消してから練習を開始してください');
      candidate = new PracticeSession(home, design);
      candidate.saveHome(localStorage);
    }
    const launchedWorld = candidate ? candidate.initialWorld : launchWorld(home.world, design);
    const launchedRecord = flightFromWorld(launchedWorld);
    if (!launchedRecord) throw Error('出発した機体の記録がありません');
    next = loadFlight(launchedRecord);
    state.launchPartOrigins = new Map(next.parts.map((p, i) => [p.id, design.parts[i]?.id]));
    // What a restart needs: the world as it was and the craft that left (launch-ui restartFromPad).
    state.lastLaunch = {
      world: home.world,
      design: {...design, parts: structuredClone(design.parts)},
      partIds: new Set(next.parts.map(p => p.id))
    };
    state.practiceSession = candidate;
    $('#modal', 'dialog').close();
    hooks.enterWorkshop(design.bay || state.bayMode);
    state.parts = structuredClone(next.parts);
    $('#craftName', 'input').value = next.vesselName;
    $('#environment', 'select').value = next.environment;
    hooks.rebuild();
    startFlight(next);
    metrics.launch(design.parts, design.environment, practice);
    state.activeFlightName = next.vesselName;
    state.parkedWorld = launchedWorld;
    state.parts = draft.parts;
    $('#craftName', 'input').value = draft.name;
    $('#environment', 'select').value = draft.environment;
    state.bayMode = draft.bay;
    persistWorkspace();
    if (practice) notify('独立した練習を開始しました。通常世界は停止・保持されています。');
    else {
      const departure = launchedWorld.history.at(-1);
      if (!departure) throw Error('出発の記録がありません');
      // How this craft starts, from its parts; the full list is in the controls panel.
      const hint = launchHint(
        currentFlight().parts,
        document.body.classList.contains('touch'),
        currentFlight().driveEnabled
      );
      // Craft that can be flown; spent stages and wreckage are not counted.
      const others = fleet(currentFlight()).filter(canControl).length - 1;
      notify(
        historyActionLabel(departure) +
          (others ? ' · ほかに ' + others + '機が待っています' : '') +
          (hint ? ' · ' + hint : '')
      );
    }
  } catch (e) {
    if (state.practiceSession) {
      if (next === state.flight) next = null;
      finishPractice();
    }
    if (next && next !== state.flight) next.dispose();
    state.parts = draft.parts;
    $('#craftName', 'input').value = draft.name;
    $('#environment', 'select').value = draft.environment;
    state.bayMode = draft.bay;
    notify(errorMessage(e));
    if (isLaunchSiteError(e) && e.code === 'launch_site_occupied') {
      const blockers = e.blockers;
      if (!blockers) throw Error('出発地点を使用中の機体が分かりません');
      showModal('<h2>出発地点を使用中</h2><div id="launchBlockers"></div>');
      // Craft that stand there whole (a rocket that never left, one that came back) can make room at once.
      if (blockers.every(item => canRecoverParked(item.id))) {
        const clear = document.createElement('button'),
          about = document.createElement('p');
        clear.className = 'primary';
        clear.id = 'recoverAndLaunch';
        clear.textContent = '回収して出発';
        about.textContent =
          'いまある機体を回収して場所をあけ、この機体で出発します。組立棟の機体と保存設計はそのままです。';
        clear.onclick = () => {
          try {
            for (const item of blockers) retireParked(item.id, 'recover');
          } catch (error) {
            about.textContent = errorMessage(error);
            return;
          }
          $('#modal', 'dialog').close();
          void transit(departureLabel(design.environment), () => launchAdditional(design), clear);
        };
        $('#launchBlockers', 'div').before(about, clear);
      }
      for (const item of blockers) {
        const row = document.createElement('article'),
          name = document.createElement('strong'),
          button = document.createElement('button');
        row.className = 'facilityRow';
        name.textContent = blockerLabel(item);
        button.textContent = '追跡施設で確認';
        button.onclick = () => openTracking(item.id, button);
        row.append(name, button);
        $('#launchBlockers', 'div').append(row);
      }
      return;
    }
    if ($('#modal', 'dialog').open) {
      const message = document.createElement('p');
      message.textContent = errorMessage(e);
      $('#modalBody', 'div').append(message);
    }
  }
}
/** The flight menu and the 機器 drawer left open do not stay open into the next flight. */
function closeFlightMenus() {
  for (const menu of document.querySelectorAll<HTMLDetailsElement>('#flightMenu, #flightSystems'))
    menu.open = false;
}
/** Where a flight of this start stands at departure, for the buttons that go back there. */
export function launchSiteName(environment: string): string {
  // Practice starts (a drop, an orbit) have no site: "from the beginning".
  return environment === 'runway'
    ? '滑走路'
    : environment === 'water'
      ? '水上'
      : environment === 'land'
        ? '発射台'
        : 'はじめ';
}
/** Whether the flight in progress is the last departure (or a piece of it), so that it can start over. */
export function canRestart(f: Flight | null | undefined): boolean {
  const last = state.lastLaunch;
  return !!f && !!last && fleet(f).some(v => v.parts.some(p => last.partIds.has(p.id)));
}
/**
 * Starts the last departure over: the world goes back to the moment before it and the same craft
 * departs again. Everything done since (this flight, and the time that passed for the other craft) is undone.
 */
export function restartFromPad() {
  const last = state.lastLaunch;
  if (!last || !canRestart(state.flight)) return;
  if (state.practiceSession) finishPractice();
  else {
    endFlight();
    state.parkedWorld = last.world;
    state.universalTime = last.world.universalTime;
  }
  keys.clear();
  physicsClock.reset();
  launchAdditional(last.design);
}
/** restartFromPad as the player asks for it: behind the veil. */
export function requestRestart(control: Element | null = null) {
  const last = state.lastLaunch;
  if (!last || !canRestart(state.flight)) return;
  void transit('発射前の状態へもどしています…', restartFromPad, control);
}
/** leaveFlight as the player asks for it: behind the veil. */
export function requestLeaveFlight(control: Element | null = null) {
  void transit('組立棟へ移動中…', leaveFlight, control);
}
/** Recovers the craft of the flight in progress, landed whole at home, as the player asks for it: behind the veil. */
export function requestRecovery(control: Element | null = null) {
  void transit(
    '機体を回収しています…',
    () => {
      const f = state.flight;
      if (!f) return;
      const id = f.vesselId;
      closeFlightMenus();
      hooks.showCenter();
      let text: string;
      // Asked for while the craft is still there.
      const result = recoveredFlight(id);
      try {
        text = retireParked(id, 'recover');
        if (result) showRecovery(result);
      } catch (e) {
        text = errorMessage(e);
      }
      hooks.refreshCenter();
      $('#centerNotice', 'p').textContent = text;
      if (!result || !$('#modal', 'dialog').open) notify(text);
    },
    control
  );
}
/** Leaves the flight for the workshop; the craft stays where it is in the world (a practice ends). */
export function leaveFlight() {
  closeFlightMenus();
  const damaged = state.launchPartOrigins.get(state.flight?.failureEvents?.at(-1)?.partId);
  if (state.practiceSession) finishPractice();
  else {
    parkFlight();
    endFlight();
  }
  if (damaged && state.parts.some(p => p.id === damaged)) select(damaged);
  persistWorkspace();
}
export function wireLaunchButtons() {
  $('#launch', 'button').onclick = requestLaunch;
  $('#back', 'button').onclick = () => {
    // Leaving a craft that is flying and intact is asked first; a wreck or a craft at rest is not.
    const f = state.flight,
      moving = !!f && f.started && !f.crashed && !f.landed && !f.telemetry.groundContact,
      left = f && !state.practiceSession ? leftBehind(f) : null;
    if (!moving) requestLeaveFlight($('#back', 'button'));
    else
      askChoice(
        '飛行をやめて組立棟へもどりますか？',
        state.practiceSession
          ? ['練習はここで終わります。']
          : [
              '機体はいまの場所で飛んだまま残ります。宇宙センターの追跡施設から、あとで操縦にもどれます。',
              ...(left ? ['ほかの機体で時間を進めると：' + left.text] : [])
            ],
        [
          {label: '飛行をつづける', primary: true},
          {label: '組立棟へもどる', run: () => requestLeaveFlight($('#back', 'button'))}
        ]
      );
  };
}
