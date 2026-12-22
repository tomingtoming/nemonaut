// Keyboard input: the main flight/workshop key handler with quick
// save/load, and the arrow keys that orbit the camera. No import-time side effects except creating the held
// arrow set; app.ts calls wireKeyboard and wireCameraKeys at the original places (the docking autopilot's
// capture listener is registered between them by initDockingUi).
import {
  flapControl,
  spoilerControl,
  stageKey,
  sasKey,
  cameraFrameKey,
  throttleKeys,
  armChutes,
  toggleRcs,
  landingGear,
  wheelBrake,
  acceptsFlightKey,
  actionGroupKey,
  warpKeys,
  warpKeyIndex
} from './flight-keyboard.js';
import {fireGroup} from './action-groups-ui.js';
import {canControl} from './fleet.js';
import {state} from './app-state.js';
import {$} from './ui-common.js';
import {frame} from './scene.js';
import {undo, redo} from './workshop-undo.js';
import {cancelPlacement} from './workshop-place.js';
import {setMode, deleteSelected, cancelGizmoDrag} from './workshop-select.js';
import {applySnap, workshopSymmetry} from './workshop-toolbar.js';
import {toggleOrbitMap, orbitMapSelectionKey} from './orbit-map-ui.js';
import {keys} from './flight-shared.js';
import {flightPanels} from './flight-panels.js';
import {syncFlightControls, stage} from './flight-lifecycle.js';
import {quickSave, requestQuickLoad} from './quick-save.js';
import {isCameraKey} from './camera-up.js';
export function wireKeyboard() {
  window.addEventListener('keydown', e => {
    if (state.atCenter) return;
    if (state.flight && ['F5', 'F9'].includes(e.code)) {
      e.preventDefault();
      if (!e.repeat) (e.code === 'F5' ? quickSave : requestQuickLoad)();
      return;
    }
    if (
      (state.flight
        ? !acceptsFlightKey(e.target, e.code)
        : e.target instanceof Element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) ||
      $('#modal', 'dialog').open
    )
      return;
    // Flight frames the camera with V; F is kept free for the flaps, G is the gear.
    if (state.flight && e.code === cameraFrameKey) {
      e.preventDefault();
      if (!e.repeat) frame();
      return;
    }
    if (state.flight && e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) flightPanels().flightPause.toggle();
      return;
    }
    if (state.flight && e.code === 'KeyM') {
      if (!e.repeat) toggleOrbitMap();
      return;
    }
    // On the map, [ and ] (by the printed key: they sit elsewhere on a Japanese keyboard) select another
    // vessel and Escape first puts that selection away.
    if (state.flight && !e.ctrlKey && !e.metaKey && !e.altKey && orbitMapSelectionKey(e.key)) {
      e.preventDefault();
      return;
    }
    if (e.code === 'Escape' && !$('#orbitOverlay', 'section').hidden) {
      $('#orbitOverlay', 'section').hidden = true;
      return;
    }
    if (state.flight && e.code === 'CapsLock' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) $('#precisionControl', 'button').click();
      return;
    }
    if (state.flight && flightPanels().flightPause.paused) return;
    // Time warp as in KSP: `.` one step faster, `,` one step slower, `/` back to 1×. The list's own change
    // handler decides whether the step is allowed, as for the on-screen stepper.
    if (state.flight && e.code in warpKeys && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const warp = $('#warp', 'select'),
        next = warpKeyIndex(e.code, warp.selectedIndex, warp.options.length);
      // Reported also when the list is already there (`/` at 1×): the player has spoken for this warp,
      // and automatic time warp leaves it alone for the rest of the wait (auto-warp.ts).
      if (!warp.disabled && (next !== warp.selectedIndex || !e.repeat)) {
        warp.selectedIndex = next;
        warp.dispatchEvent(new Event('change', {bubbles: true}));
      }
      return;
    }
    if (state.flight && (!canControl(state.flight) || e.ctrlKey || e.metaKey || e.altKey)) return;
    // The camera keys (arrows, zoom) are not piloting: held, they neither stop time warp nor take the
    // craft from an autopilot. wireCameraKeys holds them.
    if (!isCameraKey(e.code)) keys.add(e.code);
    if ([stageKey, 'Delete', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (state.flight) {
      if (e.code === toggleRcs.code) $('#' + toggleRcs.input, 'input').click();
      if (e.code === armChutes.code) $('#' + armChutes.button, 'button').click();
      if (e.code === stageKey) stage();
      if (e.code === wheelBrake.code) $('#' + wheelBrake.button, 'button').click();
      if (e.code === flapControl.code) $('#' + flapControl.button, 'button').click();
      if (e.code === spoilerControl.code) $('#' + spoilerControl.button, 'button').click();
      if (e.code === landingGear.code) $('#' + landingGear.button, 'button').click();
      if (e.code === sasKey) $('#sas', 'button').click();
      const group = actionGroupKey(e.code);
      if (group !== null) fireGroup(group);
      if (e.code === throttleKeys[1] || e.code === throttleKeys[0]) {
        state.launchPilot = null;
        $('#autoLaunch', 'button').textContent = '自動軌道投入（見本用）';
        state.flight.throttle = e.code === throttleKeys[0] ? 1 : 0;
        syncFlightControls();
      }
      return;
    }
    // Ctrl on Windows and Linux, Cmd on macOS; Cmd+Shift+Z is the macOS redo.
    const command = e.ctrlKey || e.metaKey;
    if (command && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.metaKey && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (command && e.code === 'KeyZ') {
      e.preventDefault();
      undo();
    } else if (e.code === 'Escape') {
      if (cancelGizmoDrag()) return;
      cancelPlacement();
      setMode('select');
    } else if (e.code === 'KeyG') setMode('translate');
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyR') workshopSymmetry().toggle();
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyX') workshopSymmetry().cycle(e.shiftKey);
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyV') workshopSymmetry().toggleAxis();
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyC') {
      $('#snap', 'input').checked = !$('#snap', 'input').checked;
      applySnap();
    } else if (e.code === 'KeyE') setMode('rotate');
    else if (e.code === 'KeyF') frame();
    else if (e.code === 'Delete') deleteSelected();
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
}
// Arrow keys orbit the camera in the workshop and in flight, also for wrecks and while paused; PageUp/PageDown
// and +/- zoom it. While the orbit map is open the same keys move the map's view (frame-loop.ts routes them).
// The space center keeps arrows for facility selection; form fields and sliders keep theirs.
export const cameraKeys = new Set<string>();
export function wireCameraKeys() {
  window.addEventListener('keydown', e => {
    if (
      state.atCenter ||
      !isCameraKey(e.code) ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      $('#modal', 'dialog').open ||
      !acceptsFlightKey(e.target, e.code)
    )
      return;
    e.preventDefault();
    cameraKeys.add(e.code);
  });
  window.addEventListener('keyup', e => cameraKeys.delete(e.code));
  window.addEventListener('blur', () => cameraKeys.clear());
}
