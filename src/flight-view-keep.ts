// A quick load goes back in time, not to another screen: the autopilot windows, the 機器 and 機体 panels and
// the camera's distance and angle are what the player set up, so they are put back after the flight has been
// replaced (starting a flight closes and reframes everything). No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {bodyUp} from './celestial.js';
import {viewPoint} from './view-point.js';
import {keepWindowPlaces} from './floating-window.js';
import {showInspector} from './overlay-panels.js';
import {behindView} from './behind-view.js';
import {lookFromBehind, sceneCore} from './scene.js';
/** The windows a flight ends with, and the button that opens each. */
const WINDOWS = [
  ['.maneuverWindow', '#openManeuverAutopilot'],
  ['.ascentWindow', '#openOrbitalAscent'],
  ['.landingWindow', '#openLanding'],
  ['.cruiseWindow', '#openCruise'],
  ['.dockingWindow', '#openDocking'],
  ['.attitudeWindow', '#sasAuto']
] as const;
const visible = (selector: string) => {
  const e = document.querySelector<HTMLElement>(selector);
  return !!e && !e.hidden;
};
const upright = (up: T.Vector3) => new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), up);
/** Remembers the view of the flight in progress; the returned call puts it back on the flight that replaced it. */
export function keepFlightView(): () => void {
  const flight = state.flight;
  if (!flight) return () => {};
  const {camera, controls} = sceneCore(),
    // On a phone every window is a sheet over the view: only the camera is kept there.
    touch = document.body.classList.contains('touch'),
    open = touch
      ? []
      : WINDOWS.filter(([element]) => visible(element)).sort(([a], [b]) => stacking(a) - stacking(b)),
    systems = document.querySelector<HTMLDetailsElement>('#flightSystems')?.open ?? false,
    inspector = !document.body.classList.contains('inspector-closed'),
    followed = state.trackedDebris ?? flight,
    center = viewPoint(followed),
    level = upright(bodyUp(center, flight.universalTime)).invert(),
    target = controls.target.clone().sub(center).applyQuaternion(level),
    eye = camera.position.clone().sub(controls.target).applyQuaternion(level),
    behind = behindView.following,
    away = camera.position.distanceTo(controls.target),
    forgetPlaces = keepWindowPlaces();
  return () => {
    const next = state.flight;
    if (next && next !== flight) {
      const at = viewPoint(next),
        turn = upright(bodyUp(at, next.universalTime));
      controls.target.copy(target).applyQuaternion(turn).add(at);
      camera.position.copy(eye).applyQuaternion(turn).add(controls.target);
      controls.update();
      if (behind) {
        lookFromBehind();
        camera.position.sub(controls.target).setLength(away).add(controls.target);
      }
      const details = document.querySelector<HTMLDetailsElement>('#flightSystems');
      if (details && !touch) details.open = systems;
      if (inspector && !touch) showInspector();
      for (const [element, button] of open)
        if (!visible(element)) document.querySelector<HTMLButtonElement>(button)?.click();
    }
    forgetPlaces();
  };
}
function stacking(selector: string): number {
  return Number(document.querySelector<HTMLElement>(selector)?.style.zIndex) || 0;
}
