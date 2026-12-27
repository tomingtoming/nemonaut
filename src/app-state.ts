// Shared mutable state of the app: every former module-level `let` of app.ts, in one object
// so that modules split out of app.ts read and write the same values. Type-only imports: this module has
// no runtime dependencies and no import-time side effects. Values that need runtime code (the starting
// craft, the frame clock) start empty here and are assigned by app.ts at their original place.
import type {PartShape} from './shape.js';
import type * as T from 'three';
import type {FlightPart, Flight} from './core.js';
import type {PartType, PartAttachment} from './catalog.js';
import type {PartBranch} from './assembly-branch.js';
import type {AsidePiece} from './craft-apart.js';
import type {SavedWorld} from './world-save.js';
import type {PracticeSession} from './practice-session.js';
import type {LastLaunch} from './test-flight.js';
import type {SpaceCenter} from './space-center.js';
import type {WorldRuntime} from './world-runtime.js';
import type {FlightScenery} from './flight-scenery.js';
import type {CoastBlocker} from './coast-flight.js';
export type EditMode = 'select' | 'translate' | 'rotate';
export type AppState = {
  linkSymmetry: boolean;
  lastCoastBlocker: CoastBlocker | null;
  workshopFloor: number;
  workshopGridSize: number;
  recoveryUndo: {before: SavedWorld; after: string; message: string} | null;
  branchDraft: PartBranch | null;
  /** The part taken off its place, with everything that moves along (its counterparts when linked). */
  movingBranch: {
    id: string;
    ids: Set<string>;
    before: string;
    parent: string | null;
    linked: boolean;
    /** The first part of the craft in the hand: the craft as it hung from it, for as long as nothing is put down. */
    was?: FlightPart[];
    turned?: FlightPart[];
  } | null;
  /** Pieces laid aside in the hall, parts at their places there (workshop-aside.ts). */
  aside: AsidePiece[];
  universalTime: number;
  practiceSession: PracticeSession | null;
  activeFlightName: string;
  atCenter: boolean;
  /** The tracking station lies over the space centre (atCenter is true as well). */
  atStation: boolean;
  centerReady: boolean;
  parkedWorld: SavedWorld | null;
  centerView: SpaceCenter | null;
  workspaceError: boolean;
  parts: FlightPart[];
  selected: string | null;
  placing: PartType | null;
  /** The shape of the part being placed, for the types that have one. */
  placingShape: PartShape | undefined;
  ghost: T.Object3D | null;
  flight: Flight | null;
  worldRuntime: WorldRuntime | null;
  category: string;
  mode: EditMode;
  bayMode: string;
  pointerDown: {x: number; y: number; button: number; wasGizmo: boolean} | null;
  saveDrag: FlightPart[] | null;
  pendingPose: {pos: T.Vector3; q: T.Quaternion; parent: string | null; attachment: PartAttachment} | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  chuteFramed: boolean;
  trackedDebris: Flight | null;
  flightScenery: FlightScenery | undefined;
  cameraKeyTime: number | null;
  launchPartOrigins: Map<string | undefined, string | undefined>;
  /** The last departure of this session: the world just before it, the craft that left and its part ids. */
  lastLaunch: LastLaunch | null;
  /** The parts in flight of every departure of this session. */
  launches: ReadonlySet<string>[];
  last: number;
  infoTime: number;
  dockingArmed: {flight: Flight | null; own: string; target: string} | null;
  explorationError: string;
};
export const state: AppState = {
  linkSymmetry: true,
  lastCoastBlocker: null,
  workshopFloor: 0,
  workshopGridSize: 80,
  recoveryUndo: null,
  branchDraft: null,
  movingBranch: null,
  aside: [],
  universalTime: 0,
  practiceSession: null,
  activeFlightName: '',
  atCenter: true,
  atStation: false,
  centerReady: false,
  parkedWorld: null,
  centerView: null,
  workspaceError: false,
  parts: [],
  selected: null,
  placing: null,
  placingShape: undefined,
  ghost: null,
  flight: null,
  worldRuntime: null,
  category: 'すべて',
  mode: 'select',
  bayMode: 'vab',
  pointerDown: null,
  saveDrag: null,
  pendingPose: null,
  timer: undefined,
  chuteFramed: false,
  trackedDebris: null,
  flightScenery: undefined,
  cameraKeyTime: null,
  launchPartOrigins: new Map(),
  lastLaunch: null,
  launches: [],
  last: 0,
  infoTime: 0,
  dockingArmed: null,
  explorationError: ''
};
