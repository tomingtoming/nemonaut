// Flight lifecycle: starting a flight from the workshop craft or a
// restored flight, syncing the flight controls, switching the controlled vessel, ending the flight, staging,
// and replacing the flight after docking (kept separate from switchVessel: it does not select the vessel
// through the fleet and does not notify). Calls up into app.ts through app-hooks. No import-time side effects.
import {partedText} from './tether.js';
import {carryScars} from './scorch.js';
import {playerName} from './player-name.js';
import {isGone} from './gone.js';
import {noteSince} from './test-flight.js';
import {closeAttitudeWindow} from './attitude-window.js';
import {startAtMoon} from './flight-environments.js';
import {named} from './body-names.js';
import {frozenLivery} from './craft-livery.js';
import {element} from './dom.js';
import * as T from 'three';
import {createEnginePlume} from './engine-plume.js';
import {releaseFlightEffects} from './flight-fx.js';
import {releaseBand} from './kompeito-view.js';
import {showBrakeState, updateFlightControls} from './flight-controls.js';
import {WorldRuntime} from './world-runtime.js';
import {selectVessel, canControl} from './fleet.js';
import {spec} from './catalog.js';
import {readyToDrive} from './wheel-steer.js';
import {Flight} from './core.js';
import {ignitionHint} from './first-steps.js';
import {launchHint, stagePressRuns} from './vessel-controls.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {hideInspector} from './overlay-panels.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight} from './current-flight.js';
import {sceneCore, editorMarkers, selectionOverlays, objects, partObject, frame} from './scene.js';
import {cloneModel} from './part-visuals.js';
import {buildTestWorld} from './flight-world.js';
import {clearInterferenceHighlight} from './workshop-panels.js';
import {cancelPlacement} from './workshop-place.js';
import {setBay} from './workshop-toolbar.js';
import {leaveWorkshopLighting} from './workshop-bay.js';
import {resetOrbitMap, updateOrbit} from './orbit-map-ui.js';
import {keys, physicsClock, gameAudio} from './flight-shared.js';
import {flightPanels, partWindowPanels} from './flight-panels.js';
import {dockingPilot} from './docking-ui.js';
import {autopilotStatus, noteAutopilotStart} from './autopilot-status.js';
import {updateInfo} from './info-hub.js';
import {leftBehind} from './let-go.js';
import {parachuteVisuals, debrisVisuals, exhaust} from './flight-visuals.js';
import {showCoastBlocker, updateDebrisList, updateNavigation} from './flight-hud.js';
// 精密操縦 lives in its button, whose click handler (flight-controls-ui.ts) switches it.
export const precisionOn = () => $('#precisionControl', 'button').getAttribute('aria-pressed') === 'true';
/** startFlight for the flight already in progress (vessel switch, docking): keeps the precision mode a new flight resets. */
function continueFlight(next: Flight) {
  const precise = precisionOn();
  startFlight(next);
  if (precise) $('#precisionControl', 'button').click();
}
export function startFlight(restored: Flight | null = null) {
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel, lightPanel} = flightPanels(),
    {partWindows, designPartWindows} = partWindowPanels(),
    {scene, controls, bay, testWorld, craftRoot} = sceneCore(),
    {gizmo, comMarker, aeroMarker} = editorMarkers(),
    {highlight} = selectionOverlays();
  maneuverPanel.stop('');
  orbitalPanel.stop('');
  landingPanel.stop('');
  cruisePanel.stop('');
  lightPanel.stop('');
  partWindows.clear();
  designPartWindows.clear();
  // (A flight may be gone on with, of whose craft nothing is left: gone.ts.)
  const gone = restored instanceof Flight && isGone(restored);
  if (!state.parts.length && !gone) {
    notify('まず機体を組み立ててください');
    return;
  }
  if (!(restored instanceof Flight) && !state.parts.some(p => spec(p).control)) {
    notify('試験には操縦する部品が必要です');
    return;
  }
  if (state.parts.filter(p => !p.parent).length !== 1 && !gone) {
    notify('独立した部品を接続してから試験してください');
    return;
  }
  cancelPlacement();
  clearInterferenceHighlight();
  gizmo.detach();
  highlight.visible = false;
  comMarker.visible = false;
  aeroMarker.visible = false;
  state.flight =
    restored instanceof Flight
      ? restored
      : new Flight(
          frozenLivery([...readyToDrive(state.parts)], $('#craftName', 'input').value),
          $('#environment', 'select').value,
          state.universalTime
        );
  if (!(restored instanceof Flight)) state.flight.universalTime = state.universalTime;
  state.universalTime = state.flight.universalTime;
  if (state.worldRuntime) state.worldRuntime.replace(state.flight);
  else state.worldRuntime = new WorldRuntime(state.flight);
  updateFlightControls(document, state.flight);
  if (!(restored instanceof Flight)) state.activeFlightName = $('#craftName', 'input').value;
  physicsClock.reset();
  state.trackedDebris = null;
  debrisVisuals.clear();
  buildTestWorld(state.flight.universalTime);
  parachuteVisuals.clear();
  state.chuteFramed = false;
  for (const p of state.flight.parts)
    if (spec(p).parachute) {
      const canopy = cloneModel('parachute-open');
      canopy.visible = false;
      testWorld.add(canopy);
      parachuteVisuals.set(p.id, canopy);
    }
  testWorld.visible = true;
  bay.visible = false;
  leaveWorkshopLighting();
  scene.background = new T.Color('#8eb5c8');
  scene.fog = new T.Fog('#9fbdc5', 300, 2000);
  document.body.classList.add('flying');
  // Every way into a flight (departure, resume, quick load) starts with the menus shut and without the
  // workshop's craft panel over the view.
  for (const menu of document.querySelectorAll<HTMLDetailsElement>('#flightMenu, #flightSystems'))
    menu.open = false;
  hideInspector();
  $('#flightHud', 'div').hidden = false;
  $('#launch', 'button').disabled = true;
  $('#throttle', 'input').value = '0';
  $('#ballast', 'input').value = '0';
  $('#trim', 'input').value = '0';
  $('#trimVal', 'b').textContent = '0%';
  $('#sas', 'button').classList.add('active');
  $('#sas', 'button').textContent = 'SAS ON';
  if (precisionOn()) $('#precisionControl', 'button').click();
  showBrakeState($('#brake', 'button'), state.flight.brake);
  controls.maxDistance = 2000000;
  $('#warp', 'select').value = '1';
  $('#warpStatus', 'small').textContent = '通常速度 · 1倍';
  showCoastBlocker(null);
  for (const p of state.parts) {
    // A screw has no visible exhaust: neither the water screws nor the airscrews (thrust falling with airspeed).
    if (spec(p).thrust && spec(p).thrustMedium !== 'water' && !spec(p).thrustLapseSpeed && !spec(p).motor) {
      const object = partObject(p.id),
        flame = createEnginePlume(spec(p), !!object.userData.gimbal);
      const target = object.userData.gimbal || object;
      target.add(flame);
      exhaust.push({id: p.id, mesh: flame});
    }
  }
  craftRoot.position.copy(state.flight.pos);
  craftRoot.quaternion.copy(state.flight.q);
  for (const [id, o] of objects) o.visible = state.flight.parts.some(p => p.id === id);
  frame();
  updateInfo();
  // The ballast is what a submarine is flown with: its slider is not to be searched for.
  if (state.flight.parts.some(p => spec(p).ballast)) element(document, '.flightExtra', 'details').open = true;
  if (state.flight.transferGuide) $('#inspector', 'aside').scrollTop = 0;
  const start = startAtMoon(state.flight.environment);
  notify(
    start?.place === 'surface'
      ? named('モナカで待機。右の再離陸手順を開き、Space点火・30%で上昇。', start.moon)
      : start
        ? named('モナカの高度20 km円軌道から開始。モナカ基準の速度を表示します。', start.moon).replace(
            '20 km',
            start.moon.guide.start / 1000 + ' km'
          )
        : state.flight.environment === 'orbit'
          ? '高度80 kmの初期円軌道から開始。無推力で周回します。'
          : launchHint(
              state.flight.parts,
              document.body.classList.contains('touch'),
              state.flight.driveEnabled
            ) || '使える操作は左の「この機体で使える操作」にあります'
  );
}
export function syncFlightControls() {
  const fl = currentFlight();
  for (const k of ['reactionEnabled', 'steeringEnabled', 'driveEnabled', 'rcsEnabled'] as const)
    $('#' + k, 'input').checked = fl[k];
  $('#throttle', 'input').value = String(fl.throttle * 100);
  $('#ballast', 'input').value = String(fl.ballast * 100);
  $('#trim', 'input').value = String(fl.trim * 100);
  $('#trimVal', 'b').textContent = Math.round(fl.trim * 100) + '%';
  $('#sas', 'button').textContent = 'SAS ' + (fl.sas ? 'ON' : 'OFF');
  $('#sas', 'button').classList.toggle('active', fl.sas);
  showBrakeState($('#brake', 'button'), fl.brake);
  updateInfo();
  updateNavigation();
  updateOrbit();
  updateDebrisList();
}
export function switchVessel(target: Flight) {
  try {
    const left = state.practiceSession ? null : leftBehind(currentFlight()),
      next = selectVessel(currentFlight(), target),
      blueprint = state.parts;
    keys.clear();
    const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel, lightPanel} = flightPanels();
    for (const panel of [maneuverPanel, orbitalPanel, landingPanel, cruisePanel, lightPanel])
      panel.stop('機体の切り替え');
    releaseFlightEffects();
    releaseBand();
    carryScars(currentFlight(), next);
    state.flight = next;
    noteSince(
      state.lastLaunch,
      next.parts,
      'この飛行の途中で別の機体（' +
        (playerName(next.vesselName) || '名称未設定') +
        '）も操縦したので、もう戻せません'
    );
    state.parts = structuredClone(next.parts);
    hooks.rebuild();
    continueFlight(next);
    state.parts = blueprint;
    syncFlightControls();
    const control = currentFlight().parts.find(p => spec(p).control);
    if (!control) throw Error('操縦する部品が見つかりません');
    notify(
      '操縦対象を変更しました · ' +
        spec(control).name +
        (left ? '\n' + left.text + (left.urgent ? '。もどるには、もう一度その機体に切り替えます' : '') : ''),
      left?.urgent ? 'warn' : ''
    );
  } catch (e) {
    notify(errorMessage(e));
  }
}
export function endFlight() {
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel, lightPanel, flightPause, dockingWindow} =
      flightPanels(),
    {partWindows, designPartWindows} = partWindowPanels(),
    {scene, controls, ambient, sun, bay, testWorld, craftRoot} = sceneCore();
  maneuverPanel.stop('');
  maneuverPanel.close();
  orbitalPanel.stop('');
  orbitalPanel.close();
  landingPanel.stop('');
  landingPanel.close();
  cruisePanel.stop('');
  lightPanel.stop('');
  cruisePanel.close();
  dockingPilot.clear();
  // The next flight begins without news of this one's autopilots.
  noteAutopilotStart();
  flightPause.set(false);
  dockingWindow.close();
  closeAttitudeWindow();
  partWindows.clear();
  designPartWindows.clear();
  sun.intensity = 2.4;
  ambient.intensity = 0.9;
  state.flightScenery?.leave(scene, sun, ambient);
  if (state.flight) state.universalTime = state.flight.universalTime;
  $('#dockingPanel', 'details').hidden = true;
  state.trackedDebris = null;
  debrisVisuals.clear();
  $('#orbitOverlay', 'section').hidden = true;
  resetOrbitMap();
  state.flight?.dispose();
  state.flight = null;
  // What was shown on the craft before it flew is shown again: the buttons say so still.
  const {comMarker, aeroMarker} = editorMarkers();
  comMarker.visible = $('#com', 'button').classList.contains('active');
  aeroMarker.visible = $('#aero', 'button').classList.contains('active');
  state.worldRuntime = null;
  releaseFlightEffects();
  releaseBand();
  craftRoot.position.set(0, 0, 0);
  craftRoot.quaternion.identity();
  testWorld.visible = false;
  bay.visible = true;
  scene.background = new T.Color('#293c49');
  scene.fog = new T.Fog('#293c49', 55, 135);
  document.body.classList.remove('flying');
  $('#flightHud', 'div').hidden = true;
  $('#launch', 'button').disabled = false;
  controls.maxDistance = 80;
  sun.position.set(12, 24, 12);
  sun.target.position.set(0, 0, 0);
  hooks.rebuild();
  frame();
  const environment = $('#environment', 'select').value;
  setBay(state.bayMode);
  $('#environment', 'select').value = environment;
}
export function stage() {
  if (!state.flight || !canControl(state.flight)) return;
  const parted = partedText(state.flight);
  if (parted) {
    notify(parted, 'warn');
    return;
  }
  // A press with nothing left to stage changes nothing, so it gets a notice instead of the staging sound and toast.
  if (!stagePressRuns(state.flight.parts, state.flight.stage)) {
    state.flight.stageNext({keepBrake: true});
    notify('次の段はありません');
    return;
  }
  // An ascent that leaves the staging to the player has the throttle.
  const firstStage = !state.flight.started && !autopilotStatus(),
    removed = state.flight.stageNext({keepBrake: true}),
    hint = ignitionHint({
      firstStage,
      throttle: state.flight.throttle,
      touch: document.body.classList.contains('touch'),
      thrust: state.flight.parts.some(p => spec(p).thrust),
      braked: state.flight.brake && state.flight.parts.some(p => spec(p).wheel)
    });
  // (What comes off is heard by itself, whoever let it go.)
  if (!removed.size) gameAudio().play('switch');
  updateFlightControls(document, state.flight);
  for (const id of removed) {
    const o = objects.get(id);
    if (o) o.visible = false;
  }
  notify(
    `ステージ ${String(state.flight.stage).padStart(2, '0')} 実行${removed.size ? ' / ' + removed.size + ' 部品分離' : ''}` +
      (hint ? ' · ' + hint : '')
  );
  showBrakeState($('#brake', 'button'), state.flight.brake);
}
export function refreshDockedFlight(next: Flight) {
  const blueprint = state.parts;
  keys.clear();
  releaseFlightEffects();
  releaseBand();
  if (state.flight) carryScars(state.flight, next);
  state.flight = next;
  state.parts = structuredClone(next.parts);
  hooks.rebuild();
  continueFlight(next);
  state.parts = blueprint;
  syncFlightControls();
}
