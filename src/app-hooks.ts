// Late-bound calls "up" into app.ts. Modules split out of app.ts call these slots instead of
// importing the module that imports them, which keeps the runtime import graph acyclic. app.ts assigns the
// real functions once at start-up; a slot that is called before that throws instead of doing nothing.
// Type-only imports: no runtime dependencies and no import-time side effects.
import type {Flight} from './core.js';
import type {PartBranch} from './assembly-branch.js';
import type {SavedCraftInput} from './craft-save.js';
import type {SavedWorld} from './world-save.js';
import type {PracticeDesign} from './practice-session.js';
export type AppHooks = {
  updateInfo: () => void;
  /** After the next picture, a little at a time (workshop). */
  updateInfoLater: () => void;
  syncFlightControls: () => void;
  switchVessel: (target: Flight) => void;
  startFlight: (restored?: Flight | null) => void;
  endFlight: () => void;
  stage: () => void;
  refreshDockedFlight: (next: Flight) => void;
  updateDocking: () => void;
  updateNavigation: () => void;
  updateDebrisList: () => void;
  updateExploration: () => void;
  showCenter: () => void;
  refreshCenter: () => void;
  enterWorkshop: (bay: string) => void;
  resumeFromCenter: (selection?: {world: SavedWorld; observe: string | null} | null) => void;
  openTracking: (focusId?: string | null) => void;
  persistWorkspace: (options?: {background?: boolean}) => boolean;
  launchAdditional: (design: PracticeDesign & {bay?: string}) => void;
  /** `flies`: what is in state.parts is a craft in flight, also while state.flight is not there yet (craft-rebuild.ts). */
  rebuild: (flies?: boolean) => void;
  /** The same in pieces, for the end of a pull whose picture is right already: the caller runs one a time. */
  settle: () => Iterator<void>;
  select: (id: string | null) => void;
  cancelPlacement: () => void;
  checkpoint: () => void;
  setBay: (b: string) => void;
  /** `then`: once it stands in the hall, which is a moment later (craft-ahead.ts). */
  loadData: (data: SavedCraftInput, then?: () => void) => void;
  frame: () => void;
  updateWorkshop: () => void;
  renderInterferences: () => void;
  /** Puts a sub-assembly on the shelf (part-shelf.ts). */
  shelve: (branch: PartBranch) => void;
  /** Another part is chosen in the workshop, or none. */
  selected: (id: string | null) => void;
  /** Opens the window of a part in the workshop. */
  partWindow: (id: string) => void;
  /** The outline of the row the selected body stands in, to be pulled as a whole. */
  outline: () => void;
};
const unwired = (name: string) => () => {
  throw Error('app-hooks: ' + name + ' is not wired');
};
export const hooks: AppHooks = {
  updateInfo: unwired('updateInfo'),
  updateInfoLater: unwired('updateInfoLater'),
  syncFlightControls: unwired('syncFlightControls'),
  switchVessel: unwired('switchVessel'),
  startFlight: unwired('startFlight'),
  endFlight: unwired('endFlight'),
  stage: unwired('stage'),
  refreshDockedFlight: unwired('refreshDockedFlight'),
  updateDocking: unwired('updateDocking'),
  updateNavigation: unwired('updateNavigation'),
  updateDebrisList: unwired('updateDebrisList'),
  updateExploration: unwired('updateExploration'),
  showCenter: unwired('showCenter'),
  refreshCenter: unwired('refreshCenter'),
  enterWorkshop: unwired('enterWorkshop'),
  resumeFromCenter: unwired('resumeFromCenter'),
  openTracking: unwired('openTracking'),
  persistWorkspace: unwired('persistWorkspace'),
  launchAdditional: unwired('launchAdditional'),
  rebuild: unwired('rebuild'),
  settle: unwired('settle'),
  select: unwired('select'),
  cancelPlacement: unwired('cancelPlacement'),
  checkpoint: unwired('checkpoint'),
  setBay: unwired('setBay'),
  loadData: unwired('loadData'),
  frame: unwired('frame'),
  updateWorkshop: unwired('updateWorkshop'),
  renderInterferences: unwired('renderInterferences'),
  shelve: unwired('shelve'),
  selected: () => {},
  partWindow: unwired('partWindow'),
  outline: unwired('outline')
};
/** Called once by app.ts with its real functions; the object type makes it list every slot. */
export function wireHooks(real: AppHooks) {
  Object.assign(hooks, real);
}
