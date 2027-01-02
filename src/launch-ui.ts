// Launch and practice: launching the workshop craft or a library
// design into the saved world or into an independent practice session, finishing practice, and the
// launch/back buttons. Calls the space center through app-hooks (center-ui imports this module).
// No import-time side effects; app.ts calls wireLaunchButtons.
import * as T from 'three';
import {Flight} from './core.js';
import {loadFlight} from './flight-save.js';
import {PracticeSession, type PracticeDesign} from './practice-session.js';
import {departureMode, historyActionLabel, updateDepartureButton} from './departure-mode.js';
import {cameHome} from './after-flight.js';
import {everReached} from './flight-milestones.js';
import {launchWorld} from './world-operations.js';
import {fleet, canControl} from './fleet.js';
import {launchHint} from './vessel-controls.js';
import {editingParts, gameRecord} from './game-save.js';
import {worldFromFlight, flightFromWorld, type WorldVessel} from './world-save.js';
import {PRIMARY} from './bodies.js';
import {blockerLabel, type LaunchSiteError} from './launch-clearance.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify, offerInToast, showModal} from './ui-common.js';
import {lessonFor} from './flight-lesson.js';
import {currentFlight} from './current-flight.js';
import {frame} from './scene.js';
import {showParts} from './show-parts.js';
import {partName} from './shape-names.js';
import {formatDuration} from './orbit-plan.js';
import {leaveBench, lookAtBench, returnToBench} from './workbench.js';
import {isTheTest, lostParts, oldTests, placeOfPart, revertRefusal, type LastLaunch} from './test-flight.js';
import {bodyAltitude, bodyOrbitState, referenceBody} from './celestial.js';
import {
  canRecoverParked,
  recoveredFlight,
  retireAllParked,
  retireParked,
  showRecovery
} from './tracking-recovery.js';
import {openTracking} from './station-screen.js';
import {select} from './workshop-select.js';
import {layCraftAside, offerFormer} from './workshop-undo.js';
import {setBay} from './workshop-toolbar.js';
import {keys, physicsClock} from './flight-shared.js';
import {updateInfo} from './info-hub.js';
import {startFlight, endFlight} from './flight-lifecycle.js';
import {parkFlight, persistWorkspace} from './workspace-ui.js';
import {metrics} from './metrics.js';
import {runwayObstacle} from './runway-sight.js';
import {askChoice} from './choice-dialog.js';
import {leftBehind} from './let-go.js';
import type {Needed} from './asset-loader.js';
import {everyPart} from './late-models.js';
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
/** What the veil waits for before this design flies among the others. */
const withDesign = ({parts}: {parts: readonly Needed[]}): Needed[] => [...everyPart(), ...parts];
/** The departure of the workshop's craft behind the veil: the world, the terrain and the first frame take a while. */
function departDraft() {
  void transit(departureLabel($('#environment', 'select').value), launchDraft, $('#launch', 'button'));
}
/** The departure button. Whatever the hall foresees, one may set out: it says so beside the craft, and holds nobody back. */
export function requestLaunch() {
  departDraft();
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
/** Down at home or falling back to it: not on a way round, nor beyond the air. */
function nearHome(v: WorldVessel): boolean {
  const at = new T.Vector3(...v.pos),
    [x, y, z] = v.vel,
    body = referenceBody(at, v.universalTime),
    altitude = bodyAltitude(at, v.universalTime, body);
  return (
    body.id === PRIMARY.id &&
    altitude < body.atmosphereTop &&
    !bodyOrbitState(at, new T.Vector3(x, y, z), v.universalTime, body).stable
  );
}
function isLaunchSiteError(e: unknown): e is LaunchSiteError {
  return e instanceof Error && (!('blockers' in e) || e.blockers === undefined || Array.isArray(e.blockers));
}
/**
 * Something stands on the runway in the way of a craft that is about to roll: it is asked first. True when it was; the
 * answer sets out itself.
 */
function askWayClear(next: Flight, depart: () => void): boolean {
  const obstacle = next.environment === 'runway' ? runwayObstacle(next, fleet(next)) : null;
  if (!obstacle) return false;
  const whole = canRecoverParked(obstacle.id),
    clear = whole ? '回収して出発' : '片づけて出発';
  askChoice(
    '滑走路の ' + Math.round(obstacle.ahead / 10) * 10 + ' m先に「' + obstacle.name + '」がいます',
    [
      whole
        ? '回収すると、滑走路が空きます。設計はそのまま残ります。'
        : '片づけると、滑走路が空きます。設計はそのまま残ります。',
      'そのまま出発すると、手前で飛び上がるか、よけて走ることになります。'
    ],
    [
      {
        label: clear,
        primary: true,
        run: () => {
          try {
            retireParked(obstacle.id, whole ? 'recover' : 'terminate');
          } catch (e) {
            notify(errorMessage(e));
            return;
          }
          depart();
        }
      },
      {label: 'そのまま出発', run: depart},
      {label: 'やめる'}
    ]
  );
  return true;
}
export function launchAdditional(design: PracticeDesign & {bay?: string}, wayAsked = false) {
  if (state.flight || state.practiceSession) {
    notify('現在の飛行を終了してから出発してください');
    return;
  }
  const bench = state.atCenter ? null : lookAtBench();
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
    if (
      !practice &&
      !wayAsked &&
      askWayClear(
        next,
        () =>
          void transit(
            departureLabel(design.environment),
            () => launchAdditional(design, true),
            $('#launch', 'button'),
            withDesign(design)
          )
      )
    ) {
      next.dispose();
      return;
    }
    state.launchPartOrigins = new Map(next.parts.map((p, i) => [p.id, design.parts[i]?.id]));
    // What a restart needs: the world as it was and the craft that left (launch-ui restartFromPad).
    state.lastLaunch = {
      world: home.world,
      design: {...design, parts: structuredClone(design.parts)},
      // (Of a craft from the list of designs nothing stands there.)
      aside: alike(draft.parts, design.parts) ? structuredClone(state.aside) : [],
      partIds: new Set(next.parts.map(p => p.id)),
      origins: new Map(
        next.parts.flatMap((p, i) => (design.parts[i] ? [[p.id, design.parts[i].id] as const] : []))
      ),
      since: ''
    };
    if (!practice) state.launches = [...state.launches, state.lastLaunch.partIds];
    state.practiceSession = candidate;
    $('#modal', 'dialog').close();
    hooks.enterWorkshop(design.bay || state.bayMode);
    leaveBench(bench);
    state.parts = structuredClone(next.parts);
    $('#craftName', 'input').value = next.vesselName;
    $('#environment', 'select').value = next.environment;
    hooks.rebuild(true);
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
      const old = oldTests(
        state.parkedWorld?.vessels ?? [],
        blockers.map(b => b.id),
        state.launches,
        nearHome
      );
      // The craft one has just tried and left there: it goes, and the next one departs.
      if (old) {
        const clear = document.createElement('button'),
          about = document.createElement('p');
        clear.className = 'primary';
        clear.id = 'clearAndLaunch';
        clear.textContent = '前の試験機を片づけて出発';
        about.textContent =
          'さっき出発した機体がまだここにいます。' +
          (old.length > 1 ? 'はずれた部品もあわせて ' + old.length + ' つを' : '') +
          '片づけて場所をあけ、この機体で出発します。設計はそのままです。';
        clear.onclick = () => {
          try {
            retireAllParked(old.map(v => ({id: v.vesselId, mode: 'terminate'})));
          } catch (error) {
            about.textContent = errorMessage(error);
            return;
          }
          $('#modal', 'dialog').close();
          void transit(
            departureLabel(design.environment),
            () => launchAdditional(design),
            clear,
            withDesign(design)
          );
        };
        $('#launchBlockers', 'div').before(about, clear);
      }
      // Craft that stand there whole (a rocket that never left, one that came back) can make room at once.
      else if (blockers.every(item => canRecoverParked(item.id))) {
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
          void transit(
            departureLabel(design.environment),
            () => launchAdditional(design),
            clear,
            withDesign(design)
          );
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
  return !!f && !revertRefusal(f, state.lastLaunch);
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
    state.parkedWorld = structuredClone(last.world);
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
  void transit('発射前の状態へもどしています…', restartFromPad, control, withDesign(last.design));
}
/** Whether the design that left is still the one on the bench. */
const alike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/**
 * Back to the hall as if the flight had not been, as KSP's Revert to VAB: the world as it was before the departure and
 * the craft as it was designed, in the hall it came from. `show`: with the parts lit up that the flight has cost.
 */
export function revertToWorkshop(show = false): void {
  const last = state.lastLaunch,
    f = state.flight;
  if (!last || !f || !canRestart(f)) return;
  const lost = lostParts({failureEvents: f.failureEvents, detached: fleet(f).slice(1)}, last.origins);
  closeFlightMenus();
  if (state.practiceSession) finishPractice();
  else {
    endFlight();
    state.parkedWorld = structuredClone(last.world);
    state.universalTime = last.world.universalTime;
    // What could be brought back was taken from a world that is not there any more.
    state.recoveryUndo = null;
  }
  state.lastLaunch = null;
  keys.clear();
  physicsClock.reset();
  const {design} = last;
  let another = false;
  // A craft that left from the list of designs: it is what one wants to change now. The other one stays within reach
  // with its own history; the same craft changed since is one undo away.
  // What was taken off it and stood aside there stands there again.
  if (!alike(state.parts, design.parts) || !alike(state.aside, last.aside)) {
    another = !state.parts.some(p => design.parts.some(q => q.id === p.id));
    if (another) layCraftAside();
    else hooks.checkpoint();
    state.parts = structuredClone(design.parts);
    state.aside = structuredClone([...last.aside]);
    $('#craftName', 'input').value = design.name;
    hooks.rebuild();
  }
  setBay(design.bay ?? state.bayMode);
  $('#environment', 'select').value = design.environment;
  updateDepartureButton(document, design.environment);
  returnToBench();
  updateInfo();
  persistWorkspace();
  tellLosses(lost, show, '出発の前にもどりました。作った機体はそのままです');
  if (another) offerFormer();
}
/** Lights up what the flight has broken, and says it. `choose`: the first of them is chosen too. */
function tellLosses(lost: readonly string[], choose: boolean, otherwise = ''): void {
  const here = lost.filter(id => state.parts.some(p => p.id === id));
  if (!here.length) {
    if (otherwise) notify(otherwise);
    return;
  }
  // It was shot far off and hit: that it broke there is what was to be, and no frame is put round it unasked.
  if (lessonFor(state.parts)?.id === 'far') {
    notify('出発の前にもどりました。作った機体はそのままです');
    offerInToast('さっきの飛行で壊れた所', () => showParts(here, {lost: true}));
    return;
  }
  // Where nearly all of it broke a frame round everything tells nothing: what went first does.
  const all = here.length > 3 && here.length > 0.5 * state.parts.length;
  if (choose || !state.selected) select(here[0]);
  showParts(all ? here.slice(0, 1) : here, {lost: true});
  if (all) {
    notify('さっきの飛行で、はじめにこわれた部品：' + (placeOfPart(here[0], state.parts, partName) ?? ''));
    return;
  }
  const names = here.slice(0, 3).map(id => placeOfPart(id, state.parts, partName) ?? '');
  notify(
    'さっきの飛行でこわれた・はずれた部品：' +
      names.join('、') +
      (here.length > names.length ? ' ほか' + (here.length - names.length) : '')
  );
}
/** A flight this long (s) is not thrown away with one press. */
const LONG_FLIGHT = 300;
/** Down whole at home after a flight: it is worth more than a way back to the drawing board. */
export const downWhole = (f: Flight): boolean =>
  !f.crashed && f.orbit?.bodyId === PRIMARY.id && !f.failureEvents.length && f.landed && f.maxAltitude > 100;
/** revertToWorkshop as the player asks for it: behind the veil, and asked first where there is something to lose. */
export function requestRevert(control: Element | null = null, show = false) {
  const f = state.flight;
  if (!f || !canRestart(f)) return;
  const go = () => void transit('出発の前の組立棟へもどっています…', () => revertToWorkshop(show), control),
    whole = downWhole(f),
    // (A wreck, and nobody else whose time would go back with it.)
    nothingLost =
      (f.crashed || (f.landed && f.failureEvents.length > 0)) && !state.lastLaunch?.world.vessels.length;
  if (state.practiceSession || nothingLost || (f.time < LONG_FLIGHT && !whole)) go();
  else
    askChoice(
      '組立棟に戻って、設計を変えますか？',
      [
        '作った機体の設計は、そのまま残ります。',
        '消えるのは、いま飛ばしたこの1機（' +
          formatDuration(f.time) +
          ' の飛行）だけです。' +
          (state.lastLaunch?.world.vessels.length ? 'ほかの機体は、出発の前の時刻にもどります。' : ''),
        ...(everReached(localStorage).size ? ['宇宙などに届いた記録は消えません。'] : [])
      ],
      [
        ...(whole ? [{label: '機体を回収して戻る', primary: true, run: () => requestRecovery(control)}] : []),
        {label: '組立棟へ戻って変える', primary: !whole, run: go},
        {label: '飛行をつづける'}
      ]
    );
}
/** leaveFlight as the player asks for it: behind the veil. */
export function requestLeaveFlight(control: Element | null = null) {
  void transit('組立棟へ移動中…', () => leaveFlight(), control);
}
/** Recovers the craft of the flight in progress, landed whole at home, and goes back to the hall: behind the veil. */
export function requestRecovery(control: Element | null = null) {
  void transit(
    '機体を回収しています…',
    () => {
      const f = state.flight;
      if (!f) return;
      const id = f.vesselId;
      // (What was let go on the way has gone to pieces somewhere: that is no loss of a craft that came home whole.)
      if (downWhole(f)) cameHome(state.lastLaunch?.design.parts ?? []);
      leaveFlight(!downWhole(f));
      // Asked for while the craft is still there.
      const result = recoveredFlight(id);
      let text: string;
      try {
        text = retireParked(id, 'recover');
        if (result) showRecovery(result);
      } catch (e) {
        text = errorMessage(e);
      }
      if (!result || !$('#modal', 'dialog').open) notify(text);
    },
    control
  );
}
/** Leaves the flight for the workshop; the craft stays where it is in the world (a practice ends). */
export function leaveFlight(tellLost = true) {
  closeFlightMenus();
  const f = state.flight,
    last = state.lastLaunch,
    lost =
      f && last && isTheTest(f, last)
        ? lostParts({failureEvents: f.failureEvents, detached: fleet(f).slice(1)}, last.origins)
        : [];
  if (state.practiceSession) finishPractice();
  else {
    parkFlight();
    endFlight();
  }
  returnToBench();
  if (tellLost) tellLosses(lost, false);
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
          {label: '機体をここに残して戻る', run: () => requestLeaveFlight($('#back', 'button'))}
        ]
      );
  };
}
