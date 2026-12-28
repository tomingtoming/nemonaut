import {wingsState} from './solar-wings.js';
import {
  flapControl,
  solarWings,
  spoilerControl,
  stabilizerTrimControl,
  armChutes,
  toggleRcs
} from './flight-keyboard.js';
import {equipmentSwitches} from './part-settings.js';
import {spec} from './catalog.js';
import {sasCaption} from './attitude-state.js';
import {canControl, type ControllableVessel} from './fleet.js';
import {element, setText} from './dom.js';
import {hasRetractableGear} from './landing-gear.js';
import {stagePressRuns, type VesselParts} from './vessel-controls.js';
import type {SpoilerMode} from './wing-section.js';

const commands = [
  ['stage', 'button'],
  ['throttle', 'input'],
  ['ballast', 'input'],
  ['trim', 'input'],
  ['sas', 'button'],
  ['brake', 'button'],
  ['gear', 'button'],
  ['sasMode', 'select'],
  ['reactionEnabled', 'input'],
  ['steeringEnabled', 'input'],
  ['driveEnabled', 'input'],
  [toggleRcs.input, 'input'],
  [armChutes.button, 'button']
] as const;

// Availability belongs to the current vessel, including after separation.
// Keep stored switch settings even when their equipment is absent.
/** The flight fields the control bar reflects. */
export interface FlightControlsVessel extends ControllableVessel {
  rcsEnabled: boolean;
  reactionEnabled: boolean;
  steeringEnabled: boolean;
  driveEnabled: boolean;
  flapStage: number;
  spoilerMode: SpoilerMode;
  stabilizer: number;
  gearDeployed: boolean;
  sas: boolean;
  /** The stage that last ran (-1 before the first) and the parts it is read against. */
  stage?: number;
  parts: VesselParts;
}
const SPOILER_LABELS: Record<SpoilerMode, string> = {
  retracted: 'SPOILER OFF',
  armed: 'SPOILER ARM',
  extended: 'SPOILER EXT'
};
/** The spoiler mode after `mode` as the spoiler button steps them: retracted, armed, extended. */
export function nextSpoilerMode(mode: SpoilerMode): SpoilerMode {
  return mode === 'retracted' ? 'armed' : mode === 'armed' ? 'extended' : 'retracted';
}
export function showBrakeState(button: HTMLButtonElement, engaged: boolean): void {
  setText(button, engaged ? 'BRAKE ON' : 'BRAKE OFF');
  button.classList.toggle('active', engaged);
  button.setAttribute('aria-pressed', String(engaged));
}
export function updateFlightControls(
  root: ParentNode,
  flight: FlightControlsVessel | null | undefined
): void {
  if (!flight) return;
  const controllable = canControl(flight),
    parts = flight.parts;
  for (const [id, tag] of commands) element(root, '#' + id, tag).disabled = !controllable;
  // Nothing left to stage: the button says so by being off (Space then only reports it).
  if (controllable && flight.stage !== undefined && !stagePressRuns(parts, flight.stage))
    element(root, '#stage', 'button').disabled = true;
  // A car has nothing to light: the button does not call for a press.
  element(root, '#stage', 'button').classList.toggle(
    'idle',
    !parts.some(p => spec(p).thrust || spec(p).decoupler || spec(p).parachute)
  );
  // The wheel brake shows on craft with wheels only ("BRAKE ON" on a rocket meant nothing).
  const brake = element(root, '#brake', 'button');
  if (brake.hidden !== !parts.some(p => spec(p).wheel)) brake.hidden = !parts.some(p => spec(p).wheel);
  // A wreck loses its SAS in the physics step (fracture), where no button is pressed.
  const sas = element(root, '#sas', 'button');
  setText(sas, sasCaption(flight));
  sas.classList.toggle('active', flight.sas);
  for (const [key, available] of [
    [toggleRcs.input, parts.some(p => spec(p)[toggleRcs.capability])],
    ...equipmentSwitches.map(({key, capability}) => [key, parts.some(p => spec(p)[capability])] as const)
  ] as const) {
    const input = element(root, '#' + key, 'input');
    input.checked = flight[key];
    input.disabled = !controllable || !available;
    const label = input.parentElement;
    if (!label) throw Error('画面要素 #' + key + ' の親要素がありません');
    label.hidden = !available;
  }
  const chute = element(root, '#' + armChutes.button, 'button');
  chute.hidden = !parts.some(p => spec(p)[armChutes.capability]);
  chute.disabled = !controllable || chute.hidden;
  element(root, '#ballastControl', 'label').hidden = !parts.some(p => spec(p).ballast);
  const flaps = element(root, '#' + flapControl.button, 'button');
  flaps.hidden = !parts.some(p => spec(p)[flapControl.capability]);
  flaps.disabled = !controllable || flaps.hidden;
  setText(flaps, 'FLAP ' + flight.flapStage);
  const spoilers = element(root, '#' + spoilerControl.button, 'button');
  spoilers.hidden = !parts.some(p => spec(p)[spoilerControl.capability]);
  spoilers.disabled = !controllable || spoilers.hidden;
  setText(spoilers, SPOILER_LABELS[flight.spoilerMode]);
  spoilers.className = flight.spoilerMode === 'retracted' ? '' : 'active';
  // The trimmable stabilizer's incidence, leading edge up positive (nose-down trim).
  const trim = element(root, '#' + stabilizerTrimControl.readout, 'output');
  trim.hidden = !parts.some(p => spec(p)[stabilizerTrimControl.capability]);
  setText(trim, 'THS ' + (flight.stabilizer < 0 ? '−' : '+') + Math.abs(flight.stabilizer).toFixed(1) + '°');
  // The gear switch shows only on a vessel with retractable gear, lit while the gear is down.
  const gear = element(root, '#gear', 'button');
  gear.hidden = !hasRetractableGear(parts);
  gear.disabled = !controllable || gear.hidden;
  gear.className = flight.gearDeployed ? 'active' : '';
  setText(gear, flight.gearDeployed ? 'GEAR DOWN' : 'GEAR UP');
  // Solar wings that fold: lit while they are open.
  const wings = element(root, '#' + solarWings.button, 'button'),
    spread = wingsState(parts);
  wings.hidden = !spread;
  wings.disabled = !controllable || !spread;
  wings.className = spread === 'open' ? 'active' : '';
  setText(wings, spread === 'open' ? 'SOLAR OPEN' : spread === 'mixed' ? 'SOLAR MIXED' : 'SOLAR FOLDED');
}
