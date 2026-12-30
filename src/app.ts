import {askEarned, partName} from './shape-names.js';
import {hasKompeito} from './kompeito.js';
import {canRevert} from './flight-menu.js';
import {placeOfPart} from './test-flight.js';
import {wireMapShift} from './map-shift.js';
import {throttleUp} from './flight-keyboard.js';
import {orbitMapOpen} from './orbit-map-ui.js';
import {watchTouchDevice} from './touch-device.js';
import {mountTouchFlight} from './touch-flight.js';
import {mountVesselControls} from './vessel-controls-panel.js';
import {mountFirstBuild} from './first-build.js';
import {mountHandednessNotice} from './handedness-notice.js';
import {wireHelp} from './help-dialog.js';
import {wireNumberFields} from './number-fields.js';
import {wireTouchPartWindows} from './touch-part-windows.js';
import {mountFailureLog} from './failure-feedback.js';
import {mountUiChrome} from './ui-chrome.js';
import {mountCraftNames} from './craft-rename.js';
import {mountToastPlace} from './toast-place.js';
import {chosenExtent} from './part-row.js';
import {mountAutopilotIndicator} from './autopilot-indicator.js';
import {mountFlightFlow} from './flight-flow-ui.js';
import './overlay-panels.js'; // import-time DOM setup (panel dock); keeps its original evaluation order
import {mountThrustOverlay} from './thrust-overlay.js';
import {beginnerRocket} from './beginner-craft.js';
import {loadPhysics} from './physics.js';
import {bootDone, bootError, bootStage} from './boot-screen.js';
import {installTranslation, currentLanguage, setLanguage} from './i18n.js';
import {closest} from './dom.js';
import {state} from './app-state.js';
import {hooks, wireHooks} from './app-hooks.js';
import {$, errorMessage} from './ui-common.js';
import {
  createRenderer,
  createView,
  createEditorMarkers,
  createSelectionOverlays,
  objects,
  resize,
  frame
} from './scene.js';
import {buildWorkshopBay, updateWorkshop} from './workshop-bay.js';
import {loadAssets} from './asset-loader.js';
import {dropThumbnailStore} from './thumbnail-cache.js';
import {holdIdleWork, idleWork} from './idle-work.js';
import {warmShaders} from './warm-shaders.js';
import {rehearse} from './craft-ahead.js';
import {transitPending} from './transition-veil.js';
import {rebuildCraft} from './craft-rebuild.js';
import {skinsToMake} from './part-visuals.js';
import {followName, prepareDress, prepareDresser} from './workshop-livery.js';
import {dropSettling} from './shape-edit.js';
import {updatePaint} from './workshop-paint.js';
import {renderAside} from './workshop-aside.js';
import {renderAsideBar} from './workshop-apart.js';
import {settleShapes} from './shape-settle.js';
import {wireEngineOffer} from './engine-cover-offer.js';
import {aimSymmetry} from './symmetry-field.js';
import {wireShapeHandles, toggleOutline} from './shape-handles.js';
import {mountShelf, shelve} from './part-shelf.js';
import {lookAtPart} from './workshop-view.js';
import {updateExploration} from './exploration-ui.js';
import {openTracking} from './station-screen.js';
import {requestSave, openLaunchLibrary} from './design-library-ui.js';
import {checkpoint} from './workshop-undo.js';
import {createWorkshopOverlays, renderInterferences} from './workshop-panels.js';
import {hitPart, pointer} from './workshop-pick.js';
import {cancelPlacement, wirePlacement, refreshPlacement, warmPlacement} from './workshop-place.js';
import {select, wireSelection} from './workshop-select.js';
import {loadData, setBay, wireWorkshopToolbar, catalog, wireCatalog} from './workshop-toolbar.js';
import {initDockingUi, wireDockingPorts, updateDocking} from './docking-ui.js';
import {mountOrbitMapPanels, wireOrbitMapControls} from './orbit-map-ui.js';
import {keys, mountFlightAudio, gameAudio} from './flight-shared.js';
import {mountPartWindowPanels, mountFlightPanels, flightPanels} from './flight-panels.js';
import {finishInfo, updateInfo, updateInfoLater} from './info-hub.js';
import {mountWarpGuard, updateDebrisList, wireFlightHud, updateNavigation} from './flight-hud.js';
import {
  startFlight,
  syncFlightControls,
  switchVessel,
  endFlight,
  stage,
  refreshDockedFlight
} from './flight-lifecycle.js';
import {wireFlightControls} from './flight-controls-ui.js';
import {persistWorkspace, restoreWorkspace, wireWorkspacePersistence} from './workspace-ui.js';
import {wireGameData, showImportNotice, showSetDownNotice} from './game-file-ui.js';
import {wireQuickSave} from './quick-save.js';
import {launchAdditional, requestLeaveFlight, requestRevert, wireLaunchButtons} from './launch-ui.js';
import {addMoonStarts} from './departure-mode.js';
import {
  refreshCenter,
  showCenter,
  enterWorkshop,
  resumeFromCenter,
  initializeCenter,
  wireCenterButtons,
  wireCenterFacilities
} from './center-ui.js';
import {wireKeyboard, wireCameraKeys} from './keyboard-input.js';
import {startFrameLoop} from './frame-loop.js';
import {buildTestWorldStep, warmFlightWorld} from './flight-world.js';
import {metrics} from './metrics.js';
import {perfRequested} from './perf-flag.js';
wireHooks({
  updateInfo,
  updateInfoLater,
  syncFlightControls,
  switchVessel,
  startFlight,
  endFlight,
  stage,
  refreshDockedFlight,
  updateDocking,
  updateNavigation,
  updateDebrisList,
  updateExploration,
  showCenter,
  refreshCenter,
  enterWorkshop,
  resumeFromCenter,
  openTracking,
  persistWorkspace,
  launchAdditional,
  rebuild,
  settle,
  select,
  cancelPlacement,
  checkpoint,
  setBay,
  loadData,
  frame,
  updateWorkshop,
  renderInterferences,
  shelve,
  // (The window of the part goes along, once there are windows.)
  selected: () => {},
  partWindow: id => openDesignWindow(id, innerWidth / 2, innerHeight / 2),
  outline: () => toggleOutline()
});
// Touch devices get body.touch (touch controls and layout); a mouse keeps the desktop layout.
watchTouchDevice();
// (Before anything else listens to the keyboard.)
wireMapShift(orbitMapOpen, () => {
  for (const code of throttleUp.codes) keys.delete(code);
});
mountTouchFlight($('#flightHud', 'div'));
mountVesselControls($('#flightHud', 'div'));
askEarned(() => hasKompeito(localStorage));
mountHandednessNotice($('#flightHud', 'div'));
wireNumberFields(document, () => !!state.flight);
wireHelp($('#help', 'button'), on => flightPanels().flightPause.hold(on));
// English display rewrites text through dist/i18n/en.json; Japanese changes nothing.
await installTranslation();
addMoonStarts($('#environment', 'select'));
for (const id of ['language', 'centerLanguage']) {
  const b = document.getElementById(id);
  if (!b) continue;
  const english = currentLanguage() === 'en';
  b.textContent = english ? 'JA' : 'EN';
  b.title = english ? '日本語で表示' : 'Show in English';
  b.onclick = () => setLanguage(english ? 'ja' : 'en');
}
// Physics runs on the Rust Wasm engine only. If it cannot load, stop with a visible error
// instead of falling back to the retired JS solver.
bootStage('physics');
try {
  await loadPhysics();
  document.documentElement.dataset.physics = 'rust';
  bootStage('setup');
} catch (error) {
  const notice = document.createElement('div');
  notice.setAttribute('role', 'alert');
  notice.style.cssText =
    'position:fixed;inset:auto 8px 8px 8px;z-index:1000;padding:8px 12px;border-radius:4px;font:14px system-ui;background:#5a1e1e;color:#fff';
  notice.textContent = '物理エンジン（Rust Wasm）を読み込めません: ' + errorMessage(error);
  document.body.append(notice);
  bootError('物理エンジンを読み込めませんでした');
  throw error;
}
addEventListener('error', e => {
  if (String(e.message).includes('Rust物理')) {
    const notice = document.createElement('div');
    notice.setAttribute('role', 'alert');
    notice.style.cssText =
      'position:fixed;inset:auto 8px 8px 8px;z-index:1000;padding:8px 12px;border-radius:4px;font:14px system-ui;background:#5a1e1e;color:#fff';
    notice.textContent = e.message;
    document.body.append(notice);
  }
});
mountWarpGuard();
const canvas = $('#scene', 'canvas'),
  viewport = $('#viewport', 'section');
const {scene} = createRenderer(canvas);
createView(viewport);
const thrustOverlay = mountThrustOverlay(scene);
buildWorkshopBay();
const {gizmo} = createEditorMarkers();
state.parts = beginnerRocket();
createWorkshopOverlays();
function rebuild(flies = !!state.flight) {
  dropSettling();
  settleShapes();
  // A rebuild in the middle of a gizmo drag (Ctrl+Z or Delete with the button held) replaces the dragged
  // object and the design: the drag is dropped, so that its release does not commit the copy taken when it began.
  state.saveDrag = null;
  rebuildCraft(flies);
  followCraft();
}
/** What stands round the craft, after its objects were made anew. */
function followCraft() {
  if (state.selected && !objects.has(state.selected)) state.selected = null;
  select(state.selected);
  updateWorkshop();
  renderAside();
  renderAsideBar();
  refreshPlacement();
  updatePaint();
  // The figures and the lists come after the picture that shows the part in its place.
  if (state.flight) {
    updateInfo();
    renderInterferences();
  } else updateInfoLater(renderInterferences);
}
function* settle() {
  settleShapes();
  state.saveDrag = null;
  const {parts} = state;
  yield;
  for (const make of skinsToMake(parts)) {
    make();
    yield;
  }
  prepareDress(parts);
  yield;
  prepareDresser(parts);
  yield;
  // The pulled meshes give way to the new ones within one frame.
  dropSettling();
  rebuildCraft(!!state.flight);
  yield;
  followCraft();
}
createSelectionOverlays();
wireSelection();
wireShapeHandles();
wireEngineOffer();
wirePlacement();
const {partWindows, designPartWindows} = mountPartWindowPanels();
hooks.selected = id => designPartWindows.follow(id);
const canOpenPartWindow = () => !state.atCenter && !state.placing && !state.movingBranch && !gizmo.dragging;
function openDesignWindow(id: string, x: number, y: number) {
  aimSymmetry(id);
  select(id);
  designPartWindows.open(id, x, y);
  // On a small screen the window takes half the picture: the part comes into the other half.
  if (document.body.classList.contains('touch')) lookAtPart(id);
}
function openPartWindow(x: number, y: number) {
  pointer({clientX: x, clientY: y});
  const hit = hitPart();
  if (!hit) return;
  if (state.flight) partWindows.open(hit.id, x, y);
  else openDesignWindow(hit.id, x, y);
}
canvas.addEventListener('pointerup', e => {
  if (
    !canOpenPartWindow() ||
    e.button !== 2 ||
    !state.pointerDown ||
    state.pointerDown.wasGizmo ||
    Math.hypot(e.clientX - state.pointerDown.x, e.clientY - state.pointerDown.y) > 5
  )
    return;
  openPartWindow(e.clientX, e.clientY);
});
wireTouchPartWindows(
  canvas,
  () => canOpenPartWindow() && !state.pointerDown?.wasGizmo,
  (x, y) => {
    state.pointerDown = null; // the release is no tap: no select / place
    openPartWindow(x, y);
  }
);
wireFlightHud();
$('.close', 'button').onclick = () => $('#modal', 'dialog').close();
$('#modal', 'dialog').addEventListener('click', e => {
  if (e.target === $('#modal', 'dialog')) $('#modal', 'dialog').close();
});
wireWorkshopToolbar();
mountFirstBuild($('#buildSteps', 'div'));
followName(rebuild);
mountOrbitMapPanels(() => {
  maneuverPanel.stop('スロットル操作');
  orbitalPanel.stop('スロットル操作');
  landingPanel.stop('スロットル操作');
  lightPanel.stop('スロットル操作');
});
wireOrbitMapControls();

wireFlightControls();
wireQuickSave();
wireLaunchButtons();
wireKeyboard();
initDockingUi({keys, gameAudio, dockingWindow: () => flightPanels().dockingWindow});
wireCameraKeys();
new ResizeObserver(resize).observe(viewport);
const failureLog = mountFailureLog(closest($('#flightStatus', 'span'), '.hudtop', 'div'), {
  place: id => {
    const last = state.lastLaunch,
      part = last?.origins.get(id);
    return last && part ? placeOfPart(part, last.design.parts, partName) : null;
  },
  mend: () => (canRevert() ? requestRevert(null, true) : requestLeaveFlight())
});
state.last = performance.now();
mountFlightAudio();
startFrameLoop(failureLog);
wireCatalog();
mountShelf();
/**
 * Background work once the first screen is up: the flight world (terrain caps, launch sites, vegetation), so that the first launch does not build it.
 */
function afterBoot() {
  try {
    // Background work (idle-work.ts) leaves the frames to a flight and to a change of screen.
    holdIdleWork(() => !!state.flight || transitPending());
    // The first flight's textures and woods start here, at the centre, not at the first workshop frame.
    warmFlightWorld();
    // Then the flight world itself (terrain caps, launch sites, vegetation), a stage a turn; a launch
    // before that builds the rest itself, as it always did.
    idleWork(left => {
      do if (buildTestWorldStep(state.universalTime)) return true;
      while (left() > 0);
      return false;
    });
    // (Those of the hall first, then two crafts as they are made there, then the rest.)
    rehearse();
    warmShaders();
    dropThumbnailStore();
    warmPlacement();
  } catch (e) {
    console.warn(e);
  }
}
async function boot() {
  try {
    bootStage('parts');
    await loadAssets((done, total) => bootStage('parts', done / total, `${done} / ${total}`));
    bootStage('workshop');
    catalog();
    restoreWorkspace();
    showImportNotice();
    showSetDownNotice();
    rebuild();
    finishInfo();
    frame();
    $('#loading', 'div').hidden = true;
    metrics.begin(state.parkedWorld ? 'resume' : 'fresh');
    bootStage('center');
    await initializeCenter();
    // The first frame of the first screen compiles its shaders: it is drawn under the loading screen, and
    // the screen goes when a second frame has followed it.
    bootStage('shaders');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    bootDone();
    afterBoot();
  } catch (e) {
    console.error(e);
    $('#loading', 'div').innerHTML =
      '<strong>部品を読み込めませんでした</strong><span>ページを再読み込みしてください。</span>';
    bootError('部品を読み込めませんでした');
  }
}
boot();
// `?perf`: the on-screen performance readout, fetched only then.
if (perfRequested(location.search))
  import('./perf-overlay.js').then(
    m => m.mountPerfOverlay(),
    e => console.warn(e)
  );

wireDockingPorts();

wireCenterButtons();
wireWorkspacePersistence();
wireGameData();

$('#save', 'button').onclick = () => requestSave();
wireCenterFacilities();

$('#load', 'button').onclick = () => {
  if (!state.flight) openLaunchLibrary('workshop');
};

const {maneuverPanel, orbitalPanel, landingPanel, lightPanel} = mountFlightPanels(thrustOverlay);
// Chrome over the finished layout: glass tier, stats bar, status line, prompts (ui-chrome.ts).
mountUiChrome();
mountCraftNames();
mountToastPlace(chosenExtent);
mountAutopilotIndicator(document, keys);
mountFlightFlow();
