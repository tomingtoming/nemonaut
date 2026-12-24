// Renaming craft in play: the names on the flight screen (beside the state line and at the head of the
// 機体 panel, for the craft in control), and the renaming itself for the flight (also asked for from the map
// and the list of other craft) and for the parked world (the tracking station).
import {renameCraft} from './craft-name.js';
import {nameField} from './name-field.js';
import {fleet} from './fleet.js';
import {renameWorldVessel} from './world-operations.js';
import {onInstrumentTick} from './instrument-tick.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage} from './ui-common.js';
import {playerName} from './player-name.js';

/** The same everywhere a flying craft has no name. */
const UNNAMED = '機体';
/** The names of the flight screen show the craft in control; mounted once. */
let refresh = () => {};
/** Gives a craft of the flight in progress a new name; everything that shows it follows at once, also while paused. */
export function renameInFlight(id: string, name: string): void {
  const flight = state.flight,
    craft = flight && fleet(flight).find(v => v.vesselId === id);
  // Gone while its name was typed: docked, broken up or left.
  if (!craft) return;
  renameCraft(craft, name);
  if (craft === flight) state.activeFlightName = name;
  refresh();
  hooks.updateNavigation();
  hooks.updateDebrisList();
}
/** Gives a craft of the parked world a new name and saves the world; false (and nothing changed) when it cannot. */
export function renameParked(id: string, name: string): boolean {
  const world = state.parkedWorld,
    undo = state.recoveryUndo;
  if (!world) return false;
  try {
    const undoable = !!undo && JSON.stringify(world) === undo.after,
      renamed = renameWorldVessel(world, id, name),
      // A recovery just made can still be taken back, with the new name.
      before = undoable ? renameWorldVessel(undo.before, id, name) : null;
    state.parkedWorld = renamed;
    if (!hooks.persistWorkspace()) {
      state.parkedWorld = world;
      return false;
    }
    if (undoable && before) state.recoveryUndo = {...undo, before, after: JSON.stringify(state.parkedWorld)};
    hooks.refreshCenter();
    return true;
  } catch (e) {
    $('#centerNotice', 'p').textContent = errorMessage(e);
    return false;
  }
}
export function mountCraftNames(): void {
  const chip = nameField(renameInFlight),
    head = nameField(renameInFlight);
  chip.element.id = 'flightCraftName';
  head.element.id = 'inspectorCraftName';
  $('#flightStatusBar', 'div').prepend(chip.element);
  $('#inspector', 'aside').querySelector('.panelhead')?.after(head.element);
  refresh = () => {
    const f = state.flight;
    if (!f) return;
    for (const field of [chip, head]) field.show(f.vesselId, playerName(f.vesselName) || UNNAMED);
  };
  onInstrumentTick(refresh);
}
