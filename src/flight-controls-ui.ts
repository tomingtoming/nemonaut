// Flight control handlers: the control toggles, parachutes, the
// navigation frame and SAS mode, stage, throttle, ballast, SAS, brake, precision
// control and the lunar transfer guide buttons. app.ts calls wireFlightControls at the original place of the
// first of them; each handler is the only one of its element and event, so assigning them together keeps
// behaviour. No import-time side effects.
import {closest} from './dom.js';
import {updateNavigationFrame} from './navigation-frame.js';
import {cycleSpeedMode, toggleSpeedAutomatic} from './speed-frame.js';
import {autopilotFlying} from './flight-readouts.js';
import {TARGET_MODES} from './relative-navigation.js';
import {canControl} from './fleet.js';
import {state} from './app-state.js';
import {$, blurActive, notify} from './ui-common.js';
import {stage} from './flight-lifecycle.js';
import {shownSpeedMode, targetDistance, updateNavigation, updateTransferGuide} from './flight-hud.js';
import {endSteering, steer} from './steered-attitude.js';
import {worldTarget} from './world-target.js';
import {setGear} from './landing-gear.js';
import {SHUT_IN, wingsShutIn} from './enclosed.js';
import {setSolarWings, wingsState} from './solar-wings.js';
import {flapControl, solarWings, spoilerControl, armChutes} from './flight-keyboard.js';
import {showBrakeState, updateFlightControls, nextSpoilerMode} from './flight-controls.js';
import {metrics} from './metrics.js';
import {flightPanels} from './flight-panels.js';
export function wireFlightControls() {
  for (const key of ['reactionEnabled', 'steeringEnabled', 'driveEnabled', 'rcsEnabled'] as const)
    $('#' + key, 'input').onchange = () => {
      const input = $('#' + key, 'input');
      if (state.flight) state.flight[key] = input.checked;
      input.blur();
    };
  $('#' + armChutes.button, 'button').onclick = () => {
    state.flight?.armParachutes();
    blurActive();
  };
  // The speed readout: a click anywhere on it steps ground → orbit → target speed and holds it
  // (speed-frame.ts). The button in it is the same switch for the keyboard and for screen readers.
  const readout = closest($('#speed', 'strong'), 'div', 'div');
  readout.title = $('#navigationFrame', 'button').title;
  readout.onclick = (e: MouseEvent) => {
    if (!state.flight || (e.target instanceof Element && e.target.closest('#navigationAuto'))) return;
    cycleSpeedMode(state.flight, autopilotFlying(), targetDistance(state.flight));
    updateNavigation();
    blurActive();
  };
  $('#sasMode', 'select').onchange = () => {
    const sasMode = $('#sasMode', 'select');
    if (!state.flight) return;
    endSteering(state.flight);
    const world = sasMode.value === 'target' && worldTarget(state.flight);
    state.flight.sasMode =
      (sasMode.value === 'maneuver' && !state.flight.maneuver) ||
      (TARGET_MODES.includes(sasMode.value) && !state.flight.navigationTarget) ||
      (sasMode.value === 'dock' && !state.flight.dockingPorts)
        ? 'hold'
        : sasMode.value;
    state.flight.holdQ = state.flight.q.clone();
    state.flight.sas = true;
    // (The core turns to a craft; to a world the loop beside it does: steered-attitude.ts.)
    if (world) steer(state.flight, {mode: 'towards', heading: 0, pitch: 0, roll: null});
    // Beside the ball's prograde of the speed against the target the button means that one.
    if (
      sasMode.value === 'prograde' &&
      state.flight.navigationTarget &&
      shownSpeedMode(state.flight) === 'target'
    )
      steer(state.flight, {mode: 'relativePrograde', heading: 0, pitch: 0, roll: null});
    $('#sas', 'button').textContent = 'SAS ON';
    $('#sas', 'button').classList.add('active');
    sasMode.blur();
  };
  $('#stage', 'button').onclick = stage;
  $('#throttle', 'input').oninput = () => {
    if (state.flight) {
      state.flight.throttle = +$('#throttle', 'input').value / 100;
      $('#throttleVal', 'b').textContent = Math.round(state.flight.throttle * 100) + '%';
    }
  };
  $('#ballast', 'input').oninput = () => {
    if (state.flight) state.flight.ballast = +$('#ballast', 'input').value / 100;
  };
  $('#sas', 'button').onclick = () => {
    if (!state.flight) return;
    state.flight.sas = !state.flight.sas;
    $('#sas', 'button').classList.toggle('active', state.flight.sas);
    $('#sas', 'button').textContent = 'SAS ' + (state.flight.sas ? 'ON' : 'OFF');
  };
  $('#brake', 'button').onclick = () => {
    if (!state.flight) return;
    state.flight.brake = !state.flight.brake;
    showBrakeState($('#brake', 'button'), state.flight.brake);
  };
  // Flaps step through four stages; the flap key presses this button.
  $('#' + flapControl.button, 'button').onclick = () => {
    const f = state.flight;
    if (!f || !canControl(f)) return;
    f.flapStage = (f.flapStage + 1) % 4;
    updateFlightControls(document, f);
    blurActive();
  };
  // Spoilers step retracted → armed (ground spoilers) → extended (speedbrakes); N presses this button.
  $('#' + spoilerControl.button, 'button').onclick = () => {
    const f = state.flight;
    if (!f || !canControl(f)) return;
    f.spoilerMode = nextSpoilerMode(f.spoilerMode);
    updateFlightControls(document, f);
    blurActive();
  };
  // Gear up / down: G and the touch 「ギア」 button press this button.
  $('#gear', 'button').onclick = () => {
    const f = state.flight;
    if (!f || !canControl(f)) return;
    if (setGear(f, !f.gearDeployed) === 'refused') notify('接地中はギアを格納できません');
    updateFlightControls(document, f);
    $('#gear', 'button').blur();
  };
  // Solar wings: any folded one opens them all, else they fold. Y and the touch button press this button.
  $('#' + solarWings.button, 'button').onclick = () => {
    const f = state.flight;
    if (!f || !canControl(f)) return;
    // What still waits behind closed doors is left out: the others open and fold without it.
    const shut = wingsShutIn(f.parts),
      free = f.parts.filter(p => !shut.has(p.id)),
      spread = wingsState(free);
    if (spread) setSolarWings(f, spread !== 'open', new Set(free.map(p => p.id)));
    else if (shut.size) notify(SHUT_IN);
    updateFlightControls(document, f);
    blurActive();
  };
  $('#precisionControl', 'button').onclick = () => {
    const button = $('#precisionControl', 'button'),
      on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    button.textContent = on ? '精密操縦 ON' : '精密操縦 OFF';
    button.classList.toggle('active', on);
    button.blur();
  };
  $('#navigationAuto', 'button').onclick = () => {
    if (!state.flight) return;
    const piloted = autopilotFlying();
    toggleSpeedAutomatic(state.flight, piloted, targetDistance(state.flight));
    if (!piloted) updateNavigationFrame(state.flight, {reset: true});
    updateNavigation();
    blurActive();
  };
  $('#transferIgnite', 'button').onclick = () => {
    if (!state.flight || !canControl(state.flight) || state.flight.crashed) return;
    if (state.flight.stage < 0) stage();
    state.flight.throttle = 1;
    $('#throttle', 'input').value = '100';
    updateTransferGuide();
  };
  $('#transferCutoff', 'button').onclick = () => {
    if (!state.flight) return;
    state.flight.throttle = 0;
    $('#throttle', 'input').value = '0';
    updateTransferGuide();
  };
  $('#transferFine', 'button').onclick = () => {
    if (!state.flight || !canControl(state.flight) || state.flight.crashed) return;
    state.flight.throttle = 0.1;
    $('#throttle', 'input').value = '10';
    updateTransferGuide();
  };
}
