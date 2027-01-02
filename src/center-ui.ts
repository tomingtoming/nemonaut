// Space center UI: the world history list, the center summary and
// guidance, returning to the center, entering a workshop, resuming a parked flight, the 3D center and its
// facility buttons. No import-time side effects; app.ts calls wireCenterButtons and wireCenterFacilities at
// the original places and awaits initializeCenter in boot.
import {returnToBench} from './workbench.js';
import {noteSince} from './test-flight.js';
import {renderFirstSteps, isFirstVisit} from './first-steps.js';
import {beginnerRocket, isStarterCraft, BEGINNER_NAME} from './beginner-craft.js';
import {hooks} from './app-hooks.js';
import {frameTrackedVessel} from './camera-up.js';
import {everReached} from './flight-milestones.js';
import {historyActionLabel} from './departure-mode.js';
import {formatUniversalTime} from './universal-time.js';
import {fleet} from './fleet.js';
import {spec} from './catalog.js';
import {CENTER_FACILITIES, centerGuidance} from './center-facilities.js';
import {SpaceCenter} from './space-center.js';
import {flightFromWorld, type SavedWorld} from './world-save.js';
import {bodyUp} from './celestial.js';
import {state} from './app-state.js';
import {$, notify} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {viewPoint} from './view-point.js';
import {sceneCore, flightFocus, resize, frame} from './scene.js';
import {closeStation, openTracking} from './station-screen.js';
import {loadDesigns, openLaunchLibrary} from './design-library-ui.js';
import {cancelPlacement} from './workshop-place.js';
import {setBay, offerAircraftSamples} from './workshop-toolbar.js';
import {keys} from './flight-shared.js';
import {flightPanels, partWindowPanels} from './flight-panels.js';
import {endFlight} from './flight-lifecycle.js';
import {parkFlight, persistWorkspace} from './workspace-ui.js';
import {offerBack} from './blast-aftermath.js';
import {restoreFlight} from './quick-save.js';
import {finishPractice} from './launch-ui.js';
import {transit} from './transition-veil.js';
import {hallParts} from './late-models.js';
import {askChoice} from './choice-dialog.js';
import {leftBehind} from './let-go.js';
import {playerName} from './player-name.js';
/**
 * Into a workshop behind the veil (the hall's first frame compiles its shaders). `samples`: the aircraft
 * samples are offered on arrival when the starter rocket stands in the horizontal bay.
 */
function walkToWorkshop(bay: string, control: Element, samples = false) {
  if (!state.centerReady) return;
  void transit(
    bay === 'sph' ? '航空機格納庫へ移動中…' : 'ロケット組立棟へ移動中…',
    () => {
      enterWorkshop(bay);
      returnToBench();
    },
    control,
    hallParts()
  ).then(arrived => {
    if (arrived && samples) offerAircraftSamples();
  });
}
/** The craft the card of the flight in progress is about. */
let resumes: string | null = null;
function reachedEver() {
  try {
    return everReached(localStorage);
  } catch {
    return new Set<never>();
  }
}
function refreshHistory() {
  const list = $('#worldHistoryRows', 'ol');
  list.replaceChildren();
  const events = state.parkedWorld?.history ?? [];
  $('#worldHistoryCount', 'span').textContent = String(events.length);
  if (!events.length) {
    const empty = document.createElement('p');
    empty.textContent = '出発・回収・片づけの記録はまだありません。旧保存の過去の操作は記録されません。';
    list.append(empty);
    return;
  }
  for (const event of [...events].reverse().slice(0, 50)) {
    const row = document.createElement('li');
    row.textContent =
      formatUniversalTime(event.universalTime) +
      ' · ' +
      playerName(event.name) +
      ' · ' +
      historyActionLabel(event, events) +
      ' · ' +
      event.parts +
      '部品' +
      (event.type === 'launch' ? '' : ' · T+ ' + event.missionTime.toFixed(1) + ' s');
    list.append(row);
  }
  if (events.length > 50) {
    const note = document.createElement('p');
    note.textContent = '最新50件を表示しています。過去の記録も保存しています。';
    list.append(note);
  }
}
export function refreshCenter() {
  flightPanels().deliveryPanel.update();
  refreshHistory();
  offerBack();
  $('#centerTime', 'p').textContent = formatUniversalTime(state.universalTime) + ' · 共通時刻は停止中';
  let designCount = 0,
    libraryError = false;
  try {
    designCount = loadDesigns().designs.length;
  } catch {
    libraryError = true;
  }
  const vesselCount = state.parkedWorld?.vessels.length ?? 0,
    history = state.parkedWorld?.history ?? [];
  renderFirstSteps($('#centerFirstSteps', 'section'), {
    visible: !libraryError && isFirstVisit({historyCount: history.length, vesselCount, designCount}),
    onStart: () => {
      // The first rocket can come home (beginner-craft.ts); a design already worked on is left alone.
      if (isStarterCraft(state.parts)) {
        state.parts = beginnerRocket();
        state.selected = null;
        $('#craftName', 'input').value = BEGINNER_NAME;
        $('#environment', 'select').value = 'land';
        hooks.rebuild();
      }
      walkToWorkshop('vab', $('#enterVAB', 'button'));
    }
  });
  const guide = $('#centerGuide', 'ol');
  guide.replaceChildren();
  for (const item of centerGuidance({
    partCount: state.parts.length,
    designCount,
    vesselCount,
    libraryError,
    history,
    reached: reachedEver()
  })) {
    const row = document.createElement('li'),
      title = document.createElement('b'),
      text = document.createElement('span');
    title.textContent = item.title;
    text.textContent = item.text;
    row.classList.toggle('completed', item.completed);
    row.append(title, text);
    guide.append(row);
  }
  const name = $('#craftName', 'input').value;
  $('#centerDraft', 'p').textContent =
    playerName(name) + ' · ' + state.parts.length + '部品 · ' + state.bayMode.toUpperCase();
  const centerWorld = state.parkedWorld,
    // (A stage let go or a piece that broke off is no flight in progress.)
    flown = (centerWorld?.vessels ?? []).filter(v => v.parts.some(p => spec(p).control)),
    active = flown.find(v => v.vesselId === centerWorld?.activeVesselId) ?? flown[0];
  // Other craft: the ones with a control part. Spent stages and wreckage are not "craft" to a player.
  const others = (centerWorld?.vessels ?? []).filter(
    v => v !== active && v.parts.some(p => spec(p).control)
  ).length;
  resumes = active?.vesselId ?? null;
  $('#centerResume', 'button').disabled = !state.centerReady || !active;
  const flightInfo =
    active && centerWorld
      ? (playerName(active.vesselName) || '機体') +
        ' · T+ ' +
        active.state.time.toFixed(1) +
        's · ' +
        active.parts.length +
        (others ? '部品 · ほかに ' + others + '機' : '部品') +
        ' · 一時停止中'
      : '進行中の飛行はありません。';
  $('#centerFlightInfo', 'p').textContent = flightInfo;
  // A flight in progress is the first thing a returning player wants: its card leads the column.
  $('#centerResumeCard', 'section').hidden = !active;
  $('#centerResumeInfo', 'p').textContent = flightInfo;
}
export function showCenter() {
  closeStation();
  partWindowPanels().designPartWindows.clear();
  if (state.practiceSession) finishPractice();
  else {
    parkFlight();
    if (state.flight) endFlight();
  }
  cancelPlacement();
  $('#orbitOverlay', 'section').hidden = true;
  state.atCenter = true;
  flightPanels().buoyancyPanel.update();
  flightPanels().aeroPanel.update(null);
  document.title = 'Nemonaut · 宇宙センター';
  document.body.classList.add('at-center');
  $('#spaceCenter', 'section').hidden = false;
  keys.clear();
  persistWorkspace();
  refreshCenter();
  state.centerView?.resize();
}
export function enterWorkshop(bay: string) {
  if (!state.centerReady) return;
  closeStation();
  state.atCenter = false;
  document.title = 'Nemonaut · ' + bay.toUpperCase();
  $('#spaceCenter', 'section').hidden = true;
  document.body.classList.remove('at-center');
  setBay(bay);
  keys.clear();
  state.last = performance.now();
  resize();
  frame();
  hooks.updateInfo();
  persistWorkspace();
}
export function resumeFromCenter(selection: {world: SavedWorld; observe: string | null} | null = null) {
  if (!state.parkedWorld?.vessels.length) return;
  const draft = {
    parts: state.parts,
    name: $('#craftName', 'input').value,
    environment: $('#environment', 'select').value,
    bay: state.bayMode
  };
  const record = flightFromWorld(selection?.world || state.parkedWorld);
  enterWorkshop(state.bayMode);
  if (record && restoreFlight(record)) {
    if (!selection?.observe)
      noteSince(
        state.lastLaunch,
        currentFlight().parts,
        'このあと別の機体（' +
          (playerName(currentFlight().vesselName) || '名称未設定') +
          '）を操縦したので、もう戻せません'
      );
    state.parts = draft.parts;
    $('#craftName', 'input').value = draft.name;
    $('#environment', 'select').value = draft.environment;
    state.bayMode = draft.bay;
    state.parkedWorld = selection?.world || state.parkedWorld;
    if (selection?.observe) {
      const resumed = currentFlight(),
        observed = fleet(resumed).find(v => v.vesselId === selection.observe);
      if (!observed) throw Error('観察する機体が見つかりません');
      state.trackedDebris = observed;
      const focus = viewPoint(observed);
      frameTrackedVessel(sceneCore().controls, focus, bodyUp(focus, resumed.universalTime));
      flightFocus.copy(focus);
    }
    persistWorkspace();
  } else {
    if (!record) notify('再開する機体の記録がありません');
    showCenter();
  }
}
export async function initializeCenter() {
  state.centerReady = true;
  $('#enterVAB', 'button').disabled = false;
  $('#enterSPH', 'button').disabled = false;
  for (const id of ['centerTracking', 'centerPad', 'centerRunway']) $('#' + id, 'button').disabled = false;
  state.centerView = new SpaceCenter(
    $('#centerScene', 'canvas'),
    openCenterFacility,
    highlightCenterFacility
  );
  try {
    await state.centerView.load();
    $('#centerLoading', 'div').hidden = true;
  } catch (e) {
    $('#centerLoading', 'div').textContent = '3D施設を読み込めませんでした。左のボタンから組立棟へ入れます。';
    console.error(e);
  }
  refreshCenter();
}
export function wireCenterButtons() {
  $('#toCenter', 'button').onclick = () => {
    const go = () => void transit('宇宙センターへ移動中…', showCenter, $('#toCenter', 'button'), []),
      left = state.flight && !state.practiceSession ? leftBehind(state.flight) : null;
    // Before a craft is lost for want of a pilot, the player is asked.
    if (left?.urgent)
      askChoice(
        '宇宙センターへ行きますか？',
        [left.text],
        [
          {label: '飛行をつづける', primary: true},
          {label: '宇宙センターへ', run: go}
        ]
      );
    else {
      go();
      if (left) notify(left.text);
    }
  };
  $('#enterVAB', 'button').onclick = () => walkToWorkshop('vab', $('#enterVAB', 'button'));
  $('#enterSPH', 'button').onclick = () => walkToWorkshop('sph', $('#enterSPH', 'button'), true);
  $('#centerResume', 'button').onclick = () =>
    void transit(
      '飛行を再開しています…',
      () => {
        const world = state.parkedWorld;
        // The craft the card names, not a piece of it.
        resumeFromCenter(
          world && resumes && resumes !== world.activeVesselId
            ? {world: {...world, activeVesselId: resumes}, observe: null}
            : null
        );
      },
      $('#centerResume', 'button')
    );
}
function highlightCenterFacility(id: string | null) {
  const facility = Object.entries(CENTER_FACILITIES).find(([key]) => key === id)?.[1];
  $('#centerFacilityName', 'h2').textContent = facility?.name || '施設を選んで出発';
  $('#centerFacilityDescription', 'p').textContent =
    facility?.description ||
    (document.body.classList.contains('touch')
      ? '建物をタップすると、その施設が開きます。'
      : '建物にポインターを合わせると役割を表示します。');
  for (const [key, item] of Object.entries(CENTER_FACILITIES))
    $('#' + item.button, 'button').classList.toggle('facilityHighlighted', key === id);
}
function openCenterFacility(id: string) {
  if (id === 'vab' || id === 'sph') {
    walkToWorkshop(id, $(id === 'vab' ? '#enterVAB' : '#enterSPH', 'button'));
    return;
  }
  if (id === 'tracking') openTracking(null, $('#centerTracking', 'button'));
  else if (id === 'pad' || id === 'runway') openLaunchLibrary(id);
}
export function wireCenterFacilities() {
  for (const [id, item] of Object.entries(CENTER_FACILITIES)) {
    const button = $('#' + item.button, 'button');
    button.addEventListener('pointerenter', () => state.centerView?.pointFacility(id));
    button.addEventListener('pointerleave', () => state.centerView?.pointFacility(null));
    button.addEventListener('focus', () => state.centerView?.focusFacility(id));
    button.addEventListener('blur', () => state.centerView?.focusFacility(null));
  }
  $('#centerTracking', 'button').onclick = () => openTracking(null, $('#centerTracking', 'button'));
  $('#centerPad', 'button').onclick = () => openLaunchLibrary('pad');
  $('#centerRunway', 'button').onclick = () => openLaunchLibrary('runway');
}
