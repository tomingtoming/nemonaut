// Keyboard input: the main flight/workshop key handler with quick
// save/load, and the arrow keys that orbit the camera. No import-time side effects except creating the held
// arrow set; app.ts calls wireKeyboard and wireCameraKeys at the original places (the docking autopilot's
// capture listener is registered between them by initDockingUi).
import {openFlightMenu} from './flight-menu.js';
import {cancelSlide} from './workshop-slide.js';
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
  solarWings,
  wheelBrake,
  acceptsFlightKey,
  actionGroupKey,
  isWarpKey,
  onNothing,
  tabGoesRound
} from './flight-keyboard.js';
import {keyFree, rcsState} from './rcs-keys.js';
import {wireKeyboardReturn} from './keyboard-return.js';
import {stepWarp} from './warp-gate.js';
import {fireGroup} from './action-groups-ui.js';
import {canControl, fleet} from './fleet.js';
import {vesselKey, vesselRing, nextInRing, switchQuestion} from './vessel-cycle.js';
import {autopilotStatus} from './autopilot-status.js';
import {askChoice} from './choice-dialog.js';
import {transit} from './transition-veil.js';
import {hooks} from './app-hooks.js';
import {vesselCenter} from './current-flight.js';
import {spec} from './catalog.js';
import {state} from './app-state.js';
import {$, notify} from './ui-common.js';
import {nextFlightView} from './flight-view.js';
import {closeUndoList, undo, redo} from './workshop-undo.js';
import {nudgeSelected, turnSelected} from './part-pose.js';
import {deleteSection, toggleOutline} from './shape-handles.js';
import {eraseWhat, erases, freeForHall} from './hall-keys.js';
import {cancelCraftDrag} from './craft-drag.js';
import {outlining} from './outline-handles.js';
import {shapeStep} from './build-steps.js';
import {bringBack, copyWords, setAside} from './workshop-apart.js';
import {
  cancelPlacement,
  carryBranch,
  discardCarried,
  freePlacement,
  pickUp,
  straightenPlacement,
  turnPlacement
} from './workshop-place.js';
import {setMode, deleteSelected, cancelGizmoDrag} from './workshop-select.js';
import {applySnap, workshopSymmetry} from './workshop-toolbar.js';
import {aimSymmetry, sayNextNumber, sayNoNumber} from './symmetry-field.js';
import {
  toggleOrbitMap,
  orbitMapSelectionKey,
  orbitMapOpen,
  orbitMapRound,
  orbitMapEnter
} from './orbit-map-ui.js';
import {keys} from './flight-shared.js';
import {flightPanels, partWindowPanels} from './flight-panels.js';
import {syncFlightControls, stage} from './flight-lifecycle.js';
import {quickSave, requestQuickLoad} from './quick-save.js';
import {isCameraKey} from './camera-up.js';
import {cancelPull} from './shape-handles.js';
import {frameCraft, handOnView, showView, viewOfKey} from './workshop-view.js';
import {playerName} from './player-name.js';
/** The ring ] and [ walked last (vessel-cycle.ts keeps it while the same vessels exist). */
let ring: string[] | null = null;
/**
 * ] and [ in the flight view: control goes to the next or previous controllable vessel through the same
 * switch (and veil) as 「操縦」 in the list of other vessels. An autopilot at work is given up only after
 * the player has said so.
 */
function cycleVessel(step: 1 | -1) {
  const flight = state.flight;
  if (!flight) return;
  const here = vesselCenter(flight),
    vessels = fleet(flight);
  ring = vesselRing(
    ring,
    flight.vesselId,
    vessels.map(v => ({
      id: v.vesselId,
      controllable: canControl(v),
      distance: v === flight ? 0 : vesselCenter(v).distanceTo(here)
    }))
  );
  const id = nextInRing(ring, flight.vesselId, step),
    target = vessels.find(v => v.vesselId === id);
  if (!target) {
    notify('切り替えられる他の機体がありません');
    return;
  }
  const control = target.parts.find(p => spec(p).control),
    go = () => void transit('操縦する機体を切り替えています…', () => hooks.switchVessel(target)),
    autopilot = autopilotStatus(),
    question = switchQuestion(
      autopilot,
      Number($('#warp', 'select').value) || 1,
      playerName(target.vesselName) || (control ? spec(control).name : '機体')
    );
  if (!question) go();
  else
    askChoice(question.title, question.lines, [
      {
        label: question.confirm,
        danger: true,
        run: () => {
          autopilot?.stop();
          go();
        }
      },
      {label: question.cancel, primary: true}
    ]);
}
/** The number keys as in KSP: place, move, turn, and in the place of the root part the shape. */
function useTool(code: string) {
  if (code === 'Digit1') {
    // With a part in the hand one is placing already.
    if (state.placing) return;
    toggleOutline(true);
    setMode('select');
    return;
  }
  if (state.placing) {
    notify('手の部品を置いてから使えます（Esc で手放します）');
    return;
  }
  if (code === 'Digit2') setMode('translate');
  else if (code === 'Digit3') setMode('rotate');
  else shapeStep();
}
/** The keyboard goes to the search over the parts. */
function findPart() {
  const field = $('#search', 'input');
  if (!field.checkVisibility({visibilityProperty: true}))
    document.querySelector<HTMLElement>('#panelDock button[aria-controls="library"]')?.click();
  aimSymmetry(null);
  field.focus();
  field.select();
}
/** The field in which something is typed that has not been taken yet: Ctrl+Z there is the field's own. */
let unfinished: EventTarget | null = null;
/** The part Ctrl+C was pressed on. */
let copied: string | null = null;
/** What Ctrl+X took off last, and the craft it left. */
let taken: {piece: (typeof state.aside)[number]; left: typeof state.parts} | null = null;
/** The button the mouse has pressed last: the focus it leaves there is not the keyboard's. */
let pressed: EventTarget | null = null;
export function wireKeyboard() {
  document.addEventListener(
    'pointerdown',
    e => (pressed = e.target instanceof Element ? e.target.closest('button,summary') : null),
    true
  );
  document.addEventListener('focusin', e => {
    if (e.target !== pressed) pressed = null;
  });
  document.addEventListener('input', e => (unfinished = e.target), true);
  document.addEventListener('change', () => (unfinished = null), true);
  document.addEventListener('focusout', () => (unfinished = null), true);
  wireKeyboardReturn(() => !!state.flight && !state.atCenter && !$('#modal', 'dialog').open);
  window.addEventListener('keydown', e => {
    // Outside a field "select all" would only paint the whole interface blue.
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
      const field = e.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) e.preventDefault();
    }
    if (state.atCenter) return;
    if (state.flight && ['F5', 'F9'].includes(e.code)) {
      e.preventDefault();
      if (!e.repeat) (e.code === 'F5' ? quickSave : requestQuickLoad)();
      return;
    }
    if (
      (state.flight ? !acceptsFlightKey(e.target, e.code) : !freeForHall(e, unfinished)) ||
      $('#modal', 'dialog').open
    )
      return;
    // A letter on a closed list would also choose the entry that begins with it.
    if (state.flight && e.target instanceof HTMLSelectElement) e.preventDefault();
    // Flight frames the camera with V; F is kept free for the flaps, G is the gear.
    if (state.flight && e.code === cameraFrameKey) {
      e.preventDefault();
      if (!e.repeat) nextFlightView();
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
    // On the map Tab goes round its bodies and craft while the focus is on none of its controls. For the keyboard alone
    // Enter goes on to the buttons, where Tab is the browser's again, and Escape comes back to the map.
    if (orbitMapOpen() && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.code === 'Tab') {
        if (!tabGoesRound(e.target, pressed)) return;
        e.preventDefault();
        if (e.target instanceof HTMLElement) e.target.blur();
        if (!e.repeat) orbitMapRound(e.shiftKey ? -1 : 1);
        return;
      }
      if (['Enter', 'NumpadEnter'].includes(e.code) && onNothing(e.target)) {
        e.preventDefault();
        if (!e.repeat) orbitMapEnter();
        return;
      }
      if (e.code === 'Escape' && e.target instanceof HTMLElement && !tabGoesRound(e.target, pressed)) {
        e.preventDefault();
        e.target.blur();
        return;
      }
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
    // Nothing left to close: the flight stands still and the ways on are offered, as in KSP.
    if (state.flight && e.code === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // (The key would close the dialog it has just opened.)
      e.preventDefault();
      if (!e.repeat) openFlightMenu();
      return;
    }
    if (state.flight && e.code === 'CapsLock' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) $('#precisionControl', 'button').click();
      return;
    }
    if (state.flight && flightPanels().flightPause.paused) return;
    // In the flight view ] and [ switch to the next and the previous controllable vessel, as in KSP.
    if (state.flight && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const use = vesselKey(e.key, orbitMapOpen());
      if (use?.to === 'switch') {
        e.preventDefault();
        if (!e.repeat) cycleVessel(use.step);
        return;
      }
    }
    // Time warp as in KSP: `.` one step faster, `,` one step slower, `/` back to 1×.
    if (state.flight && isWarpKey(e.code) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      stepWarp($('#warp', 'select'), e.code, e.repeat);
      return;
    }
    if (state.flight && (!canControl(state.flight) || e.ctrlKey || e.metaKey || e.altKey)) return;
    // A part in the hand: Alt lets go of every snap, the flying keys turn it (held: again and again).
    if (!state.flight && state.placing) {
      if (e.key === 'Alt') {
        e.preventDefault();
        freePlacement(true);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && turnPlacement(e.code, e.shiftKey)) {
        e.preventDefault();
        return;
      }
      if (e.code === 'Space' && straightenPlacement()) {
        e.preventDefault();
        return;
      }
    }
    // The camera keys (arrows, zoom) are not piloting: held, they neither stop time warp nor take the
    // craft from an autopilot. wireCameraKeys holds them.
    if (!isCameraKey(e.code)) keys.add(e.code);
    if ([stageKey, 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (state.flight) {
      if (e.code === toggleRcs.code) $('#' + toggleRcs.input, 'input').click();
      // Out of the air with the RCS on H and N push the craft (rcs-keys.ts).
      const own = keyFree(e.code, rcsState(state.flight));
      if (own && e.code === armChutes.code) $('#' + armChutes.button, 'button').click();
      if (e.code === stageKey) stage();
      if (e.code === wheelBrake.code) $('#' + wheelBrake.button, 'button').click();
      if (e.code === flapControl.code) $('#' + flapControl.button, 'button').click();
      if (own && e.code === spoilerControl.code) $('#' + spoilerControl.button, 'button').click();
      if (e.code === landingGear.code) $('#' + landingGear.button, 'button').click();
      if (e.code === solarWings.code) $('#' + solarWings.button, 'button').click();
      if (e.code === sasKey) $('#sas', 'button').click();
      const group = actionGroupKey(e.code);
      if (group !== null) fireGroup(group);
      if (e.code === throttleKeys[1] || e.code === throttleKeys[0]) {
        state.flight.throttle = e.code === throttleKeys[0] ? 1 : 0;
        syncFlightControls();
      }
      return;
    }
    // Ctrl on Windows and Linux, Cmd on macOS; Cmd+Shift+Z is the macOS redo.
    const command = e.ctrlKey || e.metaKey;
    if (command && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (command && e.code === 'KeyZ') {
      e.preventDefault();
      undo();
    } else if (e.code === 'Escape') {
      if (cancelPull() || cancelCraftDrag() || cancelGizmoDrag() || cancelSlide() || closeUndoList()) return;
      // Straight after Ctrl+X: what was taken off goes back.
      if (!state.placing && taken?.left === state.parts && state.aside.includes(taken.piece)) {
        bringBack(state.aside.indexOf(taken.piece));
        taken = null;
        return;
      }
      if (!state.placing && partWindowPanels().designPartWindows.closeLast()) return;
      if (!state.placing && toggleOutline(true)) return;
      cancelPlacement();
      setMode('select');
    } else if (command && e.code === 'KeyD' && state.selected) {
      e.preventDefault();
      pickUp(state.selected, true);
    } else if (command && e.code === 'KeyX' && state.selected && !state.placing) {
      e.preventDefault();
      const piece = setAside(state.selected) ? state.aside.at(-1) : undefined;
      taken = piece ? {piece, left: state.parts} : null;
    } else if (command && e.code === 'KeyS') {
      e.preventDefault();
      // (A name still being typed counts.)
      if (e.target instanceof HTMLElement && e.target.tagName === 'INPUT') e.target.blur();
      $('#save', 'button').click();
    } else if (command && e.code === 'KeyO') {
      e.preventDefault();
      $('#load', 'button').click();
    } else if (command && e.code === 'KeyC' && state.selected) {
      copied = state.selected;
      aimSymmetry(null);
      taken = null;
      notify(copyWords(state.selected));
    } else if (command && e.code === 'KeyV' && taken && state.aside.includes(taken.piece)) {
      e.preventDefault();
      carryBranch(taken.piece, state.aside.indexOf(taken.piece));
    } else if (command && e.code === 'KeyV' && copied && state.parts.some(p => p.id === copied)) {
      e.preventDefault();
      pickUp(copied, true);
    } else if (command || e.altKey) return;
    else if (e.key === '/' || e.key === '?') {
      e.preventDefault();
      if (e.key === '?') $('#help', 'button').click();
      else findPart();
    } else if (viewOfKey(e.code, e.shiftKey)) {
      const view = viewOfKey(e.code, e.shiftKey);
      if (view) showView(view);
    }
    // (Q and E are a pair on a chosen part in every mode; with nothing chosen E is the ring, as 3.)
    else if (turnSelected(e.code, e.shiftKey)) return;
    else if (/^Digit[1-4]$/.test(e.code)) useTool(e.code);
    else if (e.code === 'KeyG') setMode('translate');
    else if (e.code === 'KeyE') setMode('rotate');
    else if (e.code === 'KeyO') shapeStep();
    else if (e.code === 'KeyR') workshopSymmetry().toggle();
    else if (e.code === 'KeyX') {
      const what = workshopSymmetry().cycle(e.shiftKey);
      if (what === 'next') sayNextNumber();
      else if (what === 'none') sayNoNumber(e.shiftKey);
    } else if (e.code === 'KeyV') workshopSymmetry().toggleAxis();
    else if (e.code === 'KeyC') {
      $('#snap', 'input').checked = !$('#snap', 'input').checked;
      applySnap();
    } else if (e.code === 'KeyM') $('#com', 'button').click();
    else if (e.code === 'KeyL' && !e.shiftKey) $('#aero', 'button').click();
    else if (e.code === 'KeyF') frameCraft();
    // (A section of a body goes only while its outline is drawn; else the part goes that is chosen, whatever mark the pointer
    // happens to stand on.)
    else if (erases(e.code) && !discardCarried()) {
      const what = eraseWhat({
        outline: outlining(),
        onSection: outlining() && deleteSection(),
        chosen: !!state.selected
      });
      if (what === 'part') deleteSelected();
      else if (what === 'ask')
        notify(
          state.parts.length
            ? '消す部品をクリックで選んでください'
            : '消す部品がありません。一覧から選んで始めます'
        );
    }
  });
  window.addEventListener('keyup', e => {
    keys.delete(e.code);
    if (e.key === 'Alt') freePlacement(false);
  });
  window.addEventListener('blur', () => {
    keys.clear();
    freePlacement(false);
  });
}
// Arrow keys orbit the camera in the workshop and in flight, also for wrecks and while paused; PageUp/PageDown
// and +/- zoom it. While the orbit map is open the same keys move the map's view (frame-loop.ts routes them).
// The space center keeps arrows for facility selection; form fields and sliders keep theirs.
export const cameraKeys = new Set<string>();
export function wireCameraKeys() {
  window.addEventListener('keydown', e => {
    // With a part selected in the hall they move it (part-pose.ts); without one, the view.
    if (
      !e.altKey &&
      !$('#modal', 'dialog').open &&
      !(e.target instanceof Element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) &&
      nudgeSelected(e)
    ) {
      e.preventDefault();
      return;
    }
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
    handOnView();
    cameraKeys.add(e.code);
  });
  window.addEventListener('keyup', e => cameraKeys.delete(e.code));
  window.addEventListener('blur', () => cameraKeys.clear());
}
