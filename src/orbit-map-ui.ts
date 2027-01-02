// Orbit and map planning: the orbit readout of the HUD, the map
// overlay with its panels (finite burn, map throttle, maneuver stop, flight map, trajectory), the burn plan
// inputs and the fixed maneuver node. app.ts calls the mount and wire functions at their original places.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {askChoice} from './choice-dialog.js';
import {targetMoonOrbit} from './moon-target.js';
import {moonTarget} from './world-target.js';
import {targetCraft, targetWorld} from './target-choice.js';
import {AZUKI, MOON, PRIMARY, SUN, homeMoonById, satelliteById, type Satellite} from './bodies.js';
import {passAhead} from './moon-leaving.js';
import {named, namedPlace} from './body-names.js';
import * as T from 'three';
import {inWater} from './flight-situation.js';
import {transit} from './transition-veil.js';
import {instrumentForward} from './command-frame.js';
import {mountFiniteBurn} from './finite-burn-panel.js';
import {deorbitPlan} from './deorbit-plan.js';
import {mountMapThrottle, maneuverCountdown} from './map-throttle.js';
import {mountManeuverStop} from './maneuver-stop.js';
import {mapVessels} from './map-vessels.js';
import {
  maneuverEditRefusal,
  maneuverEditValues,
  createManeuverNode,
  maneuverComponents,
  maneuverOverdue,
  maneuverUntouched,
  type ManeuverNodeRecord
} from './maneuver-node.js';
import {mountFlightMap, mountMapPanels, type MapBurn, type MapBurnChange} from './flight-map.js';
import {attitudeReading} from './attitude-state.js';
import {burningStageFuel} from './stage-fuel.js';
import {autopilotStatus, startBurnExecution, stopBurnExecution} from './autopilot-status.js';
import {airDoor} from './air-capture-door.js';
import {nodeTiming, spendsPlan} from './node-timing.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {burnPrecision} from './burn-precision.js';
import {airPrompt} from './periapsis-watch.js';
import {plannedOrbit, type PlanForecast} from './plan-forecast.js';
import {vesselForecast} from './vessel-forecast.js';
import {followEncounter} from './moon-encounter.js';
import {
  acrossText,
  ellipseStep,
  homeStep,
  moonStep,
  moonStepNode,
  type MoonStep,
  type MoonStepKind
} from './moon-mission.js';
import {mountMapPlanner, PICK_POINT, type RetimeChoice, type RetimeChoices} from './map-planner.js';
import {goalPlan, replanGoal} from './maneuver-operations.js';
import {
  addLater,
  captureEstimate,
  chainOf,
  chainSnapshot,
  CHAIN_LIMIT,
  clearPlans,
  orbitPoint,
  placedNode,
  placeOf,
  planCount,
  planLabel,
  planNumber,
  removePlan,
  restoreSnapshot,
  startChain,
  type ChainSnapshot,
  type LaterPlan
} from './maneuver-chain.js';
import {advanceChain, burnSeconds, craftDeltaV, followFlight, orbitNow} from './chain-flight.js';
import {mountChainPanel, planKind, type ChainRow} from './chain-panel.js';
import {mountMapTimeStrip} from './map-time-strip.js';
import {mountMapOrbitPanel} from './map-orbit-panel.js';
import {fleet} from './fleet.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';
import {maneuverPreview, type ManeuverComponents, type ManeuverPreview} from './maneuver.js';
import {mountMoonPanel} from './moon-panel.js';
import {plannedWords} from './start-words.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import type {Flight} from './core.js';
import {closest, setText} from './dom.js';
import {onInstrumentTick, refreshInstruments} from './instrument-tick.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {renameInFlight} from './craft-rename.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight, flightCenter} from './current-flight.js';
import {sceneCore} from './scene.js';
type MapPanels = {
  finiteBurnPanel: ReturnType<typeof mountFiniteBurn>;
  mapThrottle: ReturnType<typeof mountMapThrottle>;
  mapStopAssist: ReturnType<typeof mountManeuverStop>;
  flightMap: ReturnType<typeof mountFlightMap>;
  planner: ReturnType<typeof mountMapPlanner>;
  moonPanel: ReturnType<typeof mountMoonPanel>;
  strip: ReturnType<typeof mountMapTimeStrip>;
  orbitPanel: ReturnType<typeof mountMapOrbitPanel>;
  chainPanel: ReturnType<typeof mountChainPanel>;
};
let mounted: MapPanels | null = null;
function mapPanels(): MapPanels {
  if (!mounted) throw Error('軌道図のパネルがまだ作られていません');
  return mounted;
}
function showOrbitDetail(o: Pick<OrbitState, 'speed' | 'circularSpeed' | 'gravity'>) {
  setText(
    $('#orbitDetail', 'small'),
    '軌道速度 ' +
      o.speed.toFixed(1) +
      ' m/s · 円軌道速度 ' +
      o.circularSpeed.toFixed(0) +
      ' m/s · 重力 ' +
      o.gravity.toFixed(2) +
      ' m/s²'
  );
}
/** With the 機体 panel open its speed is written with the readout above the ball, every frame, from the same state. */
export function updateOrbitDetail() {
  const {orbit} = currentFlight();
  if (orbit && !document.body.classList.contains('inspector-closed')) showOrbitDetail(orbit);
}
export function updateOrbit() {
  // Called out of turn (a press in the planner), it is followed by all the others.
  refreshInstruments();
  const fl = currentFlight(),
    {scene} = sceneCore(),
    o = fl.orbit || bodyOrbitState(flightCenter(), fl.vel, fl.universalTime);
  // Body and situation only: the heights and times are the rows beside the navball (flight-readouts.ts).
  $('#orbitInfo', 'b').textContent =
    o.body.name +
    // (The dot belongs to the last three, or their first words are taken for those of a hint in English.)
    (fl.landed || fl.telemetry.groundContact
      ? ' · 地上'
      : inWater(fl)
        ? inWater(fl) === 'under'
          ? ' · 水中'
          : ' · 水上'
        : o.stable
          ? ' · 周回軌道'
          : o.energy >= 0
            ? ' · 脱出軌道'
            : o.periapsis < 0
              ? o.bodyId === SUN.id
                ? ' · このままだと太陽に落ちる道すじ'
                : ' · このままだと地表へもどる道すじ'
              : ' · このままだと大気へもどる道すじ');
  showOrbitDetail(o);
  if (!$('#orbitOverlay', 'section').hidden) updateOrbitPlan(o);
  const sky = scene.background;
  if (!(sky instanceof T.Color)) throw Error('空の色が設定されていません');
  sky
    .set('#02050d')
    .lerp(new T.Color('#8eb5c8'), o.bodyId === 'planet' ? Math.max(0, 1 - o.altitude / 70000) : 0);
  scene.fog = null;
}
export function mountOrbitMapPanels(stopPilots: () => void) {
  mountMapPanels();
  const finiteBurnPanel = mountFiniteBurn($('#fixManeuver', 'button'), () => state.flight);
  const mapThrottle = mountMapThrottle(
    $('#mapCutoff', 'button'),
    () => state.flight,
    value => {
      stopPilots();
      currentFlight().throttle = value;
      $('#throttle', 'input').value = String(value * 100);
      updateOrbit();
    }
  );
  const mapStopAssist = mountManeuverStop(
    closest($('#fixedManeuverStatus', 'p'), 'fieldset', 'fieldset'),
    () => state.flight
  );
  const flightMap = mountFlightMap(
    $('#largeOrbitMap', 'canvas'),
    id => {
      if (!state.flight) return;
      const target = id ? fleet(state.flight).find(v => v.vesselId === id) : null;
      if (id && !target) return;
      targetCraft(target ?? null);
      updateOrbit();
    },
    () => state.flight,
    // The same switch as 「操縦」 in the list of other vessels, under the same veil. The map stays open.
    (id, control) => {
      const target = state.flight && fleet(state.flight).find(v => v.vesselId === id);
      if (target) void transit('操縦する機体を切り替えています…', () => hooks.switchVessel(target), control);
    },
    {
      change: (kind, change, index) => (kind === 'plan' ? changePlan(index, change) : changeDraft(change)),
      leaveDraft,
      select: selectPlan,
      draftOn,
      fromPresent: () => (drafting = {mode: 'replace', index: 0}),
      base: () => {
        const f = state.flight;
        if (!f) return null;
        const base = draftBase(f, orbitOf(f));
        return base.chained ? base.orbit : null;
      }
    },
    moonDoor,
    (id, name) => {
      renameInFlight(id, name);
      if (state.flight) updateOrbit();
    },
    world => {
      targetWorld(world);
      if (state.flight) updateOrbit();
    }
  );
  const planner = mountMapPlanner({
    getFlight: () => state.flight,
    forward: f => instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    refresh: () => {
      if (state.flight) updateOrbit();
    },
    create: createPlan,
    retimeChoices,
    retime: retimePlan,
    replanChoice,
    replan,
    moon: moonDoor,
    air: {
      look: gently => (state.flight ? (airDoor()?.look(state.flight, gently) ?? null) : null),
      start: gently => {
        const problem = state.flight ? (airDoor()?.start(state.flight, gently) ?? '') : '';
        if (!problem) updateOrbit();
        return problem;
      }
    },
    base: () => {
      const f = state.flight;
      return f ? draftBase(f, orbitOf(f)) : null;
    },
    placement,
    place: value => {
      const [mode, index] = value.split(':');
      drafting =
        mode === 'replace' || mode === 'insert' ? {mode, index: Number(index)} : {mode: 'append', index: 0};
      retarget();
    },
    later: () => {
      const f = state.flight;
      return f && selected > 0 ? laterView(f, selected) : null;
    },
    shift: shiftPlan
  });
  const chainPanel = mountChainPanel($('#mapPlanPanel', 'details'), {
    select: selectPlan,
    remove: dropPlan,
    clear: dropAll,
    run: all => {
      leaveDraft();
      const refused = startBurnExecution(all);
      if (refused) notify(refused);
      if (state.flight) updateOrbit();
    },
    stop: () => {
      stopBurnExecution();
      if (state.flight) updateOrbit();
    },
    add: () => {
      drafting = {mode: 'append', index: 0};
      planner.openCreator(true);
      if (state.flight) updateOrbit();
    },
    undo: () => {
      const refused = undoReplacement();
      if (refused) notify(refused);
      if (state.flight) updateOrbit();
    }
  });
  const moonPanel = mountMoonPanel($('#mapPlanPanel', 'details'), moonDoor);
  const strip = mountMapTimeStrip($('#orbitOverlay', 'section')),
    orbitPanel = mountMapOrbitPanel($('#mapOrbitPanel', 'details'), at => planner.circularize(at));
  mounted = {
    finiteBurnPanel,
    mapThrottle,
    mapStopAssist,
    flightMap,
    planner,
    moonPanel,
    strip,
    orbitPanel,
    chainPanel
  };
  resetOrbitMap();
  onInstrumentTick(followPlans);
}
/** The map and the planner as a new flight finds them: nothing chosen, nothing typed, the default view. */
export function resetOrbitMap(): void {
  if (!mounted) return;
  mounted.planner.reset();
  mounted.flightMap.reset();
  selected = 0;
  drafting = {mode: 'append', index: 0};
  replaced = null;
}
/** The plan whose numbers were put into the planner's fields to be changed. */
let edited: ManeuverNodeRecord | null = null;
/** The plan whose numbers the panel shows and whose handles the map draws: 0 the vessel's own, then the later ones. */
let selected = 0;
/**
 * What the planner's form makes: a plan after the last one, one in the place of plan `index`, or one before it.
 * Without a plan to burn there is only one thing to make.
 */
let drafting: {mode: 'append' | 'replace' | 'insert'; index: number} = {mode: 'append', index: 0};
export interface DraftBase {
  /** The orbit the form computes on: the one being flown, or the one the plan before leads to. */
  orbit: OrbitState;
  /** It is one that a plan leads to. */
  chained: boolean;
  /** Which plan stands on that orbit now, or would: 0 on the one being flown. */
  index: number;
  /** Why nothing can be planned there; '' when it can. */
  refusal: string;
  /** What the form says about where it computes from. */
  from: string;
  /** Where the burn before points, and half the seconds it takes: the wait a burn soon after it needs. */
  heading: T.Vector3 | null;
  halfBurn: number;
  /** When the burn before was centred. */
  since: number;
}
const pending = (f: Flight): boolean => !!f.maneuver && !f.maneuver.complete;
/** The orbit plan `index` stands on. */
function standsOn(f: Flight, index: number, o: OrbitState): OrbitState | null {
  return index === 0 ? o : (chainOf(f).later[index - 1]?.base ?? null);
}
/** The orbit after the last plan; the vessel's own without one. */
function lastOrbit(f: Flight, o: OrbitState): OrbitState | null {
  const last = chainOf(f).later.at(-1);
  if (last) return last.orbit;
  return f.maneuver && !f.maneuver.complete ? vesselForecast(f, f.maneuver, o).orbit : o;
}
function draftBase(f: Flight, o: OrbitState): DraftBase {
  const {later, since} = chainOf(f),
    count = planCount(f),
    none = {heading: null, halfBurn: 0, since: o.universalTime};
  if (!count) return {orbit: o, chained: false, index: 0, refusal: '', from: '', ...none};
  const append = drafting.mode === 'append',
    index = append ? later.length + 1 : Math.min(drafting.index, later.length);
  if (index === 0) return {orbit: o, chained: false, index, refusal: '', from: '今の軌道', ...none};
  const orbit = append ? lastOrbit(f, o) : standsOn(f, index, o),
    before = index === 1 ? f.maneuver : later[index - 2]?.node,
    number = before === f.maneuver ? planNumber(f).number : planNumber(f, index - 1).number,
    // The burn before is flown already: the craft is on the orbit it led to.
    flown = index === 1 && !pending(f),
    dv = before ? Math.hypot(...before.impulse) : 0,
    full = flown || !dv ? 0 : (burnSeconds(f, dv) ?? 0) / (before?.executionThrottle ?? 1);
  return {
    orbit: orbit ?? o,
    chained: true,
    index,
    refusal: !orbit
      ? '前のマニューバが成り立たないため計算できません。先にそのマニューバを直すか、消してください'
      : append && planCount(f) >= CHAIN_LIMIT
        ? 'マニューバは' + CHAIN_LIMIT + '件までです'
        : orbit.energy >= 0
          ? '前のマニューバのあと、軌道が天体を離れます。そこから先のマニューバは、その軌道に乗ってから作れます'
          : '',
    from: flown
      ? '今の軌道'
      : planCount(f) === 1
        ? 'マニューバの噴射後の軌道'
        : 'マニューバ ' + number + ' の噴射後の軌道',
    heading: before ? new T.Vector3(...before.impulse) : null,
    halfBurn: full / 2,
    since: flown ? (since ?? o.universalTime) : (orbit ?? o).universalTime
  };
}
/** What the form can make, for its list; null without a plan to burn. */
function placement(): {value: string; options: readonly (readonly [value: string, name: string])[]} | null {
  const f = state.flight;
  if (!f || !planCount(f)) return null;
  const single = planCount(f) === 1,
    index = drafting.mode === 'append' ? selected : drafting.index,
    {number} = planNumber(f, index);
  return {
    value: drafting.mode === 'append' ? 'append' : drafting.mode + ':' + drafting.index,
    options: [
      ['append', '最後のマニューバのあとに追加'],
      ['replace:' + index, single ? 'このマニューバを置き換える' : 'マニューバ ' + number + ' を置き換える'],
      ...(drafting.mode === 'insert'
        ? ([
            [
              'insert:' + index,
              single ? 'このマニューバの前に入れる' : 'マニューバ ' + number + ' の前に入れる'
            ]
          ] as const)
        : [])
    ]
  };
}
/** Another orbit under the form: a moment chosen on the old one means nothing on it. */
function retarget(): void {
  const location = $('#planLocation', 'select');
  if (location.value === 'custom') delete location.dataset.epoch;
  delete location.dataset.tolerance;
  if (state.flight) updateOrbit();
}
/** The burn in the form's fields on its orbit; throws with the reason why there is none. */
function draftPreview(f: Flight, base: DraftBase): ManeuverPreview {
  if (!base.chained)
    return maneuverPreview(flightCenter(), f.vel, planLocation(), planDeltaV(), f.universalTime, 2);
  if (base.refusal) throw Error(base.refusal);
  const {orbit} = base,
    {position, velocity} = orbitPoint(orbit),
    now = orbit.universalTime,
    at = (location: import('./maneuver.js').ManeuverLocation) =>
      maneuverPreview(position, velocity, location, planDeltaV(), now, 3);
  let preview = at(planLocation());
  const least = base.halfBurn + ((burnSeconds(f, preview.deltaV) ?? 0) * (preview.deltaV >= 0.5 ? 1 : 0)) / 2;
  if (preview.time < least) {
    // The apsis the burn before stands on: the one that is meant comes a turn later.
    if (typeof planLocation() === 'string' && preview.time < 1)
      preview = at({universalTime: now + preview.time + orbit.period});
    else throw Error('前のマニューバの噴射が終わる前になります。もっとあとの時刻にしてください');
  }
  const met = followEncounter(orbit);
  if (met?.enter != null && preview.universalTime >= met.enter)
    throw Error(
      namedPlace('その前にモナカの重力圏に入ります。モナカの重力圏に入る前の時刻にしてください', met.body)
    );
  return preview;
}
/** Fixes the plan in the planner's fields as the vessel's node or as a later one; '' or why it cannot. */
function createPlan(executionThrottle: number, auto: boolean): string {
  const f = state.flight,
    {finiteBurnPanel, flightMap, planner} = mapPanels(),
    location = $('#planLocation', 'select');
  if (!f) return '飛行中の機体がありません';
  try {
    const base = draftBase(f, orbitOf(f)),
      preview = draftPreview(f, base),
      goal = planner.goal();
    if (base.chained || (drafting.mode === 'insert' && pending(f))) {
      if (!base.chained && fixedPlan(f))
        throw Error('専用のマニューバ（会合・衛星・帰還）や噴射の途中のマニューバの前には入れられません');
      const before = chainSnapshot(f),
        now = base.orbit.universalTime,
        node = createManeuverNode(preview, f.time + now - f.universalTime);
      if (goal) node.goal = goal;
      node.executionThrottle = executionThrottle;
      if (burnPrecision() === 0.05) node.tolerance = 0.05;
      if (!base.chained) putBefore(f, node);
      else {
        const {later} = chainOf(f),
          place = placeOf(base.orbit, node, base.since, {soon: location.value === 'soon', auto}),
          old = later[base.index - 1];
        if (drafting.mode === 'replace' && old) {
          if (edited === old.node) keepBurnChoices(old.node, node);
          Object.assign(old, {node, place, refusal: ''});
          chainOf(f).edits++;
          rememberReplaced(f, before, base.index);
        } else {
          addLater(f, base.index, node, place);
          if (old) closeUp(old, base.orbit, node.universalTime - now);
        }
      }
      followFlight(f);
      selected = base.index;
      edited = null;
      planned(base.chained && drafting.mode === 'replace' ? '入れ替えました。' : '');
      return '';
    }
    const options: import('./maneuver-node.js').ManeuverNodeOptions = {
      plannedThrottle: finiteBurnPanel.plannedThrottle(preview),
      ...flightMap.plannedOptions(preview)
    };
    if (location.value === 'now' && options.plannedThrottle === undefined && options.rendezvous === undefined)
      options.onAlignment = true;
    const replacement = createManeuverNode(preview, f.time, options);
    // Only the same plan, edited, keeps the choice of a cut-off: carried over to a new one it would act unasked.
    if (f.maneuver && edited === f.maneuver) keepBurnChoices(f.maneuver, replacement);
    if (goal && options.rendezvous === undefined) replacement.goal = goal;
    if (options.plannedThrottle === undefined && options.rendezvous === undefined)
      replacement.executionThrottle = executionThrottle;
    if (options.rendezvous === undefined && burnPrecision() === 0.05) replacement.tolerance = 0.05;
    if (location.dataset.tolerance === '0.05') {
      replacement.tolerance = 0.05;
      delete location.dataset.tolerance;
    }
    const instead = fixPlan(f, replacement, true);
    planned(instead ? '今までのマニューバと入れ替えました。' : '');
    return '';
  } catch (e) {
    return errorMessage(e);
  }
}
/** The form has made its plan: it closes, and the next one goes after the last again. */
function planned(replacement: string): void {
  drafting = {mode: 'append', index: 0};
  mapPanels().planner.editing(false);
  $('#planEnabled', 'input').checked = false;
  updateOrbit();
  showStart();
  notify(replacement || 'マニューバを作成しました。');
}
/**
 * A new plan stands at the top of the panel, often far over the button that made it: brings its numbers and the
 * button that burns it into view.
 */
function showStart(): void {
  const panel = $('#mapPlanPanel', 'details');
  if (!panel.open) return;
  const shown = (id: string) => {
      const e = document.getElementById(id);
      return e?.offsetParent ? e : null;
    },
    start = shown('executeAll') ?? shown('executeNext') ?? shown('executeManeuver') ?? shown('stopManeuver');
  panel.scrollIntoView({block: 'start'});
  start?.scrollIntoView({block: 'nearest'});
}
/** The vessel's plan gives way to `node`, which burns first, and goes after it. */
function putBefore(f: Flight, node: ManeuverNodeRecord): void {
  const old = planOf(f, 0),
    place = placeOf(orbitOf(f), old, node.universalTime, {auto: true});
  stopBurnExecution('マニューバの変更');
  // The place is told on the orbit of the new burn; what is far down the old one keeps its turn.
  addLater(f, 1, old, place);
  f.maneuver = node;
}
/** A burn was put before `plan`, `after` seconds from the one it was counted from: it keeps its own moment. */
function closeUp(plan: LaterPlan, base: OrbitState, after: number): void {
  const {place} = plan;
  if (place.turns !== undefined) place.turns = Math.max(0, place.turns - after / base.period);
  if (place.after !== undefined) place.after = Math.max(0, place.after - after);
}
/** The vessel's own plan is one that no other can be put before. */
const fixedPlan = (f: Flight): boolean => {
  const node = planOf(f, 0);
  return !!maneuverEditRefusal(node, f.universalTime) || !maneuverUntouched(node) || !!node.onAlignment;
};
function planOf(f: Flight, index: number): ManeuverNodeRecord {
  const node = index === 0 ? f.maneuver : chainOf(f).later[index - 1]?.node;
  if (!node) throw Error('マニューバがありません');
  return node;
}
/**
 * Makes `node` the vessel's plan; an unfinished one it takes the place of can be put back. `keep`: the plans
 * after it stay and follow. True when there was one.
 */
function fixPlan(f: Flight, node: ManeuverNodeRecord, keep = false): boolean {
  const before = planCount(f) ? chainSnapshot(f) : null;
  if (keep && pending(f)) {
    f.maneuver = node;
    chainOf(f).edits++;
    followFlight(f);
  } else startChain(f, node);
  selected = 0;
  if (before) rememberReplaced(f, before, 0);
  else replaced = null;
  return !!before;
}
/** The same for the guides of the 機体 panel (the way to the Moon and back). Returns what the player is told of the plan before. */
export function fixGuidedPlan(node: ManeuverNodeRecord): string {
  const f = currentFlight();
  stopBurnExecution('マニューバの変更');
  return fixPlan(f, node)
    ? '今までのマニューバと入れ替えました（' +
        UNDO +
        '秒以内なら軌道マップの「元のマニューバに戻す」で戻せます）。'
    : '';
}
/** The numbers of plan `index` in the panel, and the handles on the map. */
function selectPlan(index: number): void {
  selected = index;
  // A draft drawn over them, and its form, give way to the plan that is asked for.
  leaveDraft();
}
/** Takes one plan out; the ones after it move up. */
function dropPlan(index: number): void {
  const f = state.flight;
  if (!f) return;
  const before = chainSnapshot(f);
  if (index === 0) stopBurnExecution('マニューバの変更');
  removePlan(f, index);
  // The next one is worked out for the orbit being flown at once, where it can be.
  if (index === 0) advanceChain(f);
  selected = Math.max(0, Math.min(index, chainOf(f).later.length));
  dropped(f, before, index);
}
function dropAll(): void {
  const f = state.flight;
  if (!f) return;
  const before = chainSnapshot(f);
  stopBurnExecution('マニューバの変更');
  clearPlans(f);
  selected = 0;
  dropped(f, before, 0);
}
function dropped(f: Flight, before: ChainSnapshot, index: number): void {
  if (!f.maneuver && f.sasMode === 'maneuver') {
    f.sasMode = 'hold';
    f.holdQ = f.q.clone();
  }
  if (edited) leaveDraft();
  drafting = {mode: 'append', index: 0};
  rememberReplaced(f, before, index);
  updateOrbit();
}
/** One turn of its orbit later or earlier, for a later plan. '' or why not. */
function shiftPlan(turns: number): string {
  const f = state.flight,
    plan = f && chainOf(f).later[selected - 1];
  if (!f || !plan?.base) return 'マニューバがありません';
  const {place} = plan,
    kept = {...place};
  if (place.after !== undefined) place.after += turns * plan.base.period;
  else if (place.turns !== undefined) place.turns += turns;
  followFlight(f);
  if ((place.after ?? 0) >= 0 && (place.turns ?? 0) >= 0 && !plan.refusal) {
    chainOf(f).edits++;
    return '';
  }
  const why = plan.refusal || '前の噴射より前にはできません';
  Object.assign(place, kept);
  followFlight(f);
  return why;
}
/** What the panel shows of a later plan. */
export interface LaterView {
  plan: LaterPlan;
  label: string;
  burnTime: number | null;
  /** Why it cannot be changed by hand; '' when it can. */
  refusal: string;
  earlier: boolean;
}
const estimated = (plan: Pick<LaterPlan, 'orbit'>): string =>
  named(
    'モナカの重力圏に入ってから計算し直す推定のマニューバです。変えるのは入ってからにしてください',
    plan.orbit?.body
  );
function laterView(f: Flight, index: number): LaterView | null {
  const plan = chainOf(f).later[index - 1];
  if (!plan) return null;
  const {place} = plan;
  return {
    plan,
    label: planLabel(f, index),
    burnTime: burnSeconds(f, Math.hypot(...plan.node.impulse)),
    refusal: place.at === 'moon' ? estimated(plan) : plan.refusal || !plan.orbit ? plan.refusal : '',
    earlier: (place.turns ?? 0) >= 1 || (place.after ?? 0) > (plan.base?.period ?? Infinity)
  };
}
/** A place was picked on a drawn orbit, the one plan `track` stands on or would: what the form makes there. */
function draftOn(track: number, epoch: number): void {
  const f = state.flight;
  if (!f || !planCount(f)) return;
  const {later} = chainOf(f),
    index = track,
    exists = index === 0 ? pending(f) : index <= later.length,
    full = planCount(f) >= CHAIN_LIMIT;
  if (!exists) drafting = {mode: 'append', index: 0};
  else {
    // Before the plan that stands there: one more. After it the craft is on another orbit by then.
    const node = planOf(f, index),
      special = index === 0 && fixedPlan(f);
    drafting = {mode: epoch < node.universalTime && !full && !special ? 'insert' : 'replace', index};
  }
}
/** With every refresh of the instruments: the next plan takes the place of a finished one. */
let seen: {f: Flight; edits: number; count: number; done: ManeuverNodeRecord | null; since: number} | null =
  null;
/** How long (ms) a finished plan keeps its place before the next one takes it: its result is read first. */
const RESULT_SHOWN = 2500;
function followPlans(): void {
  const f = state.flight;
  if (!f || state.atCenter) {
    seen = null;
    return;
  }
  const lost = seen?.f === f && seen.count > 0 && !f.maneuver ? seen : null,
    chain = chainOf(f);
  if (lost && !chain.later.length && chain.edits === lost.edits) {
    // The craft broke up: what broke is on the notice first.
    const text = '機体が分かれたため、マニューバ' + lost.count + '件は消えました。';
    setTimeout(() => state.flight === f && notify(text), 3700);
  }
  const done = f.maneuver?.complete && !f.throttle ? f.maneuver : null,
    now = performance.now();
  if (seen?.f !== f || seen.done !== done) seen = {f, edits: 0, count: 0, done, since: now};
  seen.edits = chain.edits;
  seen.count = planCount(f);
  const pilot = autopilotStatus()?.id;
  if (!chain.later.length || pending(f) || f.throttle || pilot === 'burn' || pilot === 'turn') return;
  if (done && now - seen.since < RESULT_SHOWN) return;
  const next = planLabel(f, f.maneuver ? 1 : 0);
  if (advanceChain(f).kind !== 'next') return;
  selected = Math.max(0, selected - 1);
  if (edited || drafting.mode !== 'append') leaveDraft();
  notify('次のマニューバ：' + next + (chain.note && ' · ' + chain.note));
}
/** The moon a flight is on its way to: its path meets it, or its next plan goes there; else the targeted one, or the first. */
function moonAhead(f: Flight, o: OrbitState): Satellite {
  const met = passAhead(o),
    to = pending(f) ? f.maneuver?.departure : undefined;
  return (
    (met?.enter != null ? satelliteById(met.body.id) : null) ??
    (to ? (satelliteById(to.body) ?? MOON) : (moonTarget(f) ?? MOON))
  );
}
/** The way to a moon and back, for the map's card of the moon, its panel and the planner. */
const moonDoor = {
  /** The world that is the target, where it is one to land on. */
  aimed: (): Satellite | null => moonTarget(state.flight),
  /** `chained` false: only the step from the orbit being flown, in the place of what is planned. */
  step: (chained = true, goal?: Satellite): MoonStep | null => {
    const f = state.flight;
    if (!f) return null;
    const o = orbitOf(f);
    // About the Sun there is no way to the moons of home: what lies ahead there is a planet.
    const wanted = goal ?? moonAhead(f, o),
      to = o.bodyId === SUN.id && homeMoonById(wanted.id) ? AZUKI : wanted,
      later = chained ? laterMoonStep(f, o) : null,
      step = later && (!goal || later.moon === goal) ? later : moonStep(f, o, to);
    // On the way there, with the burn into its orbit planned already.
    return step.kind === 'capture' && !step.adds && chainOf(f).later.some(p => p.place.at === 'moon')
      ? {...step, planned: true, refusal: ''}
      : step;
  },
  /**
   * What there is beside it: the way home, on a pass that also has another next step, or the wide ellipse beside the
   * circle; null where there is none, or it is the next step.
   */
  home(chained = true): MoonStep | null {
    const f = state.flight;
    if (!f || this.step(chained)?.kind === 'return') return null;
    return ellipseStep(f, orbitOf(f)) ?? homeStep(f, orbitOf(f));
  },
  /** That it is planned already, and how it is burnt. */
  words: (): string => {
    const f = state.flight,
      way = f && pending(f) ? f.maneuver?.departure : undefined;
    if (!f) return '';
    return (
      plannedWords(f, $('#planCreator', 'details').open && !edited) +
      // Its pass lies far off as yet: that is meant.
      (way?.mend === undefined
        ? ''
        : '。噴射のあと、軌道面を移る小さな噴射（約 ' + Math.ceil(way.mend) + ' m/s）を途中で作ります')
    );
  },
  /** Why a plan that was asked about first could not be made after all. */
  failed(why: string): void {
    if (why) notify(why, 'warn');
  },
  /** Makes the plan of the next step, or the way home; '' or why there is none. */
  make(chained = true, wanted?: MoonStepKind, goal?: Satellite, sure = false): string {
    const f = state.flight;
    if (!f) return '飛行中の機体がありません';
    // Said before it leaves, not once it is there; going all the same is the player's to say.
    const next = wanted && wanted !== 'departure' && wanted !== 'return' ? null : this.step(chained, goal);
    if (next?.air && next.kind === (wanted ?? next.kind)) {
      $('#mapPlanPanel', 'details').open = true;
      mapPanels().planner.showAir();
      return '';
    }
    if (!sure && next?.kind === 'departure' && next.lack) {
      const revert = document.getElementById('revertFlight');
      askChoice(
        named('モナカへ行けます', next.moon),
        [
          named('モナカを回って母星へ帰るには、燃料があと 約 ', next.moon) + next.lack + ' m/s 要ります。',
          'そばを通るだけなら、道すじによっては帰ってこられます。'
        ],
        [
          {label: '行く', primary: true, run: () => this.failed(this.make(chained, wanted, goal, true))},
          ...(revert && !revert.hidden ? [{label: '燃料を足す（組立棟へ）', run: () => revert.click()}] : []),
          {label: 'やめる'}
        ]
      );
      return '';
    }
    const {planner} = mapPanels(),
      o = orbitOf(f);
    try {
      let said = 'マニューバを作成しました。';
      const later = chained && wanted !== 'return' && wanted !== 'ellipse' ? laterMoonStep(f, o) : null;
      if (later && (!goal || later.moon === goal)) {
        const base = lastOrbit(f, o);
        if (!base) throw Error('前のマニューバが成り立たないため計算できません');
        const placed = captureEstimate(base),
          node = placedNode(placed, null, f.time + base.universalTime - f.universalTime);
        addLater(f, chainOf(f).later.length + 1, node, {at: 'moon', body: placed.orbit.bodyId});
        followFlight(f);
        selected = chainOf(f).later.length;
      } else {
        const ahead = goal ?? moonAhead(f, o),
          to = o.bodyId === SUN.id && homeMoonById(ahead.id) ? AZUKI : ahead,
          node = moonStepNode(f, o, wanted, to);
        stopBurnExecution('マニューバの変更');
        if (fixPlan(f, node)) said = '今までのマニューバと入れ替えました。';
      }
      drafting = {mode: 'append', index: 0};
      $('#planEnabled', 'input').checked = false;
      planner.editing(false);
      planner.openCreator(false);
      $('#mapPlanPanel', 'details').open = true;
      updateOrbit();
      showStart();
      notify(said);
      return '';
    } catch (error) {
      return errorMessage(error);
    }
  }
};
/** The burn into an orbit about the Moon, after a plan that leads there; null when the last plan does not. */
function laterMoonStep(f: Flight, o: OrbitState): MoonStep | null {
  const {later} = chainOf(f);
  if (!planCount(f) || (!pending(f) && !later.length) || later.some(p => p.place.at === 'moon')) return null;
  const base = lastOrbit(f, o),
    met = base && followEncounter(base);
  const moon = met?.enter != null ? satelliteById(met.body.id) : null;
  if (!base || !moon) return null;
  let refusal = planCount(f) >= CHAIN_LIMIT ? 'マニューバは' + CHAIN_LIMIT + '件までです' : '';
  let across = '';
  try {
    const before = [f.maneuver, ...later.map(p => p.node)].reduce(
      (sum, n) => sum + (n && !n.complete ? Math.hypot(...n.remaining) : 0),
      0
    );
    across = acrossText(f, captureEstimate(base).deltaV, before);
  } catch (error) {
    refusal ||= errorMessage(error);
  }
  return {
    kind: 'capture',
    moon,
    name: named('モナカを回る軌道に入る', moon),
    action: named('モナカを回るマニューバをあとに追加', moon),
    refusal,
    note: refusal
      ? ''
      : named(
          'モナカの近点で減速し、モナカを回る円軌道に入ります。今の値は推定で、モナカの重力圏に入ったところで計算し直します',
          moon
        ) + across,
    arrival: null,
    planned: false,
    adds: true
  };
}
export type MoonDoor = typeof moonDoor;
/** The same for the goal line of the flight (target-line.ts): this step from the orbit that is flown; '' or why not. */
export const planOnWay = (kind: MoonStepKind, goal?: Satellite): string => moonDoor.make(false, kind, goal);
const orbitOf = orbitNow;
/** The vessel's plan as the map draws it, with what its handles change. */
function planOnMap(f: Flight, node: ManeuverNodeRecord, o: OrbitState, ahead: PlanForecast): MapBurn {
  const impulse = new T.Vector3(...node.remaining),
    preview = {
      original: o,
      orbit: ahead.orbit,
      universalTime: ahead.universalTime,
      burnPos: ahead.position,
      burnVel: ahead.velocity,
      afterVel: ahead.velocity.clone().add(impulse),
      impulse,
      time: ahead.universalTime - f.universalTime,
      deltaV: impulse.length()
    };
  let refusal = maneuverEditRefusal(node, f.universalTime),
    components: ManeuverComponents | null = null;
  if (!refusal)
    try {
      const {prograde, normal, radial} = maneuverEditValues(node, flightCenter(), f.vel, f.universalTime);
      components = {prograde, normal, radial};
    } catch (error) {
      refusal = errorMessage(error);
    }
  return {kind: 'plan', preview, components, refusal, index: 0, number: chainNumber(f, 0)};
}
/** The number of a plan on the map; 0 while it stands alone. */
const chainNumber = (f: Flight, index: number): number => {
  const {number, total} = planNumber(f, index);
  return total > 1 ? number : 0;
};
/** The same of a later plan; null while it has no place. */
function laterOnMap(f: Flight, index: number): MapBurn | null {
  const plan = chainOf(f).later[index - 1];
  if (!plan?.base || !plan.orbit) return null;
  const {node, base, orbit, place} = plan,
    impulse = new T.Vector3(...node.impulse),
    afterVel = new T.Vector3(...node.velocity),
    moon = place.at === 'moon';
  return {
    kind: 'plan',
    preview: {
      original: base,
      orbit,
      universalTime: node.universalTime,
      burnPos: new T.Vector3(...node.position),
      burnVel: afterVel.clone().sub(impulse),
      afterVel,
      impulse,
      time: node.universalTime - base.universalTime,
      deltaV: impulse.length()
    },
    components: moon ? null : maneuverComponents(node),
    refusal: moon ? estimated(plan) : '',
    index,
    number: chainNumber(f, index),
    base,
    estimate: plan.estimate
  };
}
/** A drag on a later plan: it goes on as a hand-shaped one, and those after it follow. */
function changeLater(f: Flight, index: number, {components, universalTime}: MapBurnChange): string {
  const plan = chainOf(f).later[index - 1];
  if (!plan?.base) return 'マニューバがありません';
  if (plan.place.at === 'moon') return estimated(plan);
  const {base} = plan,
    now = base.universalTime,
    {position, velocity} = orbitPoint(base),
    epoch = universalTime ?? plan.node.universalTime,
    since = index === 1 && !pending(f) ? (chainOf(f).since ?? now) : now,
    before = Math.hypot(...plan.node.impulse),
    preview = maneuverPreview(
      position,
      velocity,
      {universalTime: epoch},
      components,
      now,
      Math.ceil((epoch - now) / base.period) + 1
    ),
    node = createManeuverNode(preview, f.time + now - f.universalTime);
  keepBurnChoices(plan.node, node);
  keepThrust(plan.node, node, before, preview.impulse.length());
  plan.node = node;
  plan.place = placeOf(base, node, since, {auto: !!plan.place.auto});
  chainOf(f).edits++;
  followFlight(f);
  updateOrbit();
  return '';
}
/** A drag on a plan: it is changed itself, and the burn flying it stops first. */
function changePlan(index: number, change: MapBurnChange): string {
  const f = state.flight,
    node = f?.maneuver,
    {components, universalTime} = change;
  if (!f) return 'マニューバがありません';
  try {
    if (index > 0) return changeLater(f, index, change);
    if (!node) return 'マニューバがありません';
    const refusal = maneuverEditRefusal(node, f.universalTime);
    if (refusal) return refusal;
    const preview = maneuverPreview(
        flightCenter(),
        f.vel,
        {universalTime: universalTime ?? node.universalTime},
        components,
        f.universalTime,
        2
      ),
      before = Math.hypot(...node.impulse),
      changed = createManeuverNode(
        preview,
        f.time,
        node.plannedThrottle === undefined ? {} : {plannedThrottle: node.plannedThrottle}
      );
    stopBurnExecution('マニューバの変更');
    keepBurnChoices(node, changed);
    keepThrust(node, changed, before, preview.impulse.length());
    f.maneuver = changed;
    chainOf(f).edits++;
    followFlight(f);
    updateOrbit();
    return '';
  } catch (error) {
    return errorMessage(error);
  }
}
/** A drag on the draft: it goes on as a hand-made one in the planner's fields. */
function changeDraft({components, universalTime}: MapBurnChange): string {
  const location = $('#planLocation', 'select');
  if (universalTime !== undefined) {
    location.value = 'custom';
    location.dataset.epoch = String(universalTime);
  }
  for (const [id, key] of COMPONENT_FIELDS)
    $('#' + id, 'input').value = String(Number(components[key].toFixed(4)));
  $('#planDeltaV', 'input').dispatchEvent(new Event('input', {bubbles: true}));
  return '';
}
const COMPONENT_FIELDS = [
  ['planDeltaV', 'prograde'],
  ['planNormal', 'normal'],
  ['planRadial', 'radial']
] as const;
/** Puts the draft away; the vessel's plan is shown again. */
function leaveDraft(): void {
  edited = null;
  drafting = {mode: 'append', index: 0};
  const {planner} = mapPanels();
  $('#planEnabled', 'input').checked = false;
  planner.editing(false);
  planner.openCreator(false);
  if (state.flight) updateOrbit();
}
/** How the player wants the burn cut off goes on when the same plan is edited or given another time. */
function keepBurnChoices(from: ManeuverNodeRecord | null | undefined, to: ManeuverNodeRecord): void {
  if (from?.stopAtTarget !== undefined) to.stopAtTarget = from.stopAtTarget;
  // A rendezvous plan's precision is part of its contract, not a choice.
  if (from?.tolerance !== undefined && !from.rendezvous && !to.rendezvous) to.tolerance = from.tolerance;
}
/** The thrust chosen for the size of the burn follows its size; one the player chose stays. */
function keepThrust(from: ManeuverNodeRecord, to: ManeuverNodeRecord, before: number, after: number): void {
  if (from.executionThrottle === undefined) return;
  const {planner} = mapPanels();
  to.executionThrottle =
    from.executionThrottle === planner.executionThrottle(before)
      ? planner.executionThrottle(after)
      : from.executionThrottle;
}
/** For how long (s) a replaced plan can be put back. */
const UNDO = 15;
/** The plans before the last replacement or deletion, and the state of the chain it left. */
let replaced: {f: Flight; before: ChainSnapshot; index: number; edits: number; until: number} | null = null;
function rememberReplaced(f: Flight, before: ChainSnapshot, index: number): void {
  replaced = {f, before, index, edits: chainOf(f).edits, until: performance.now() + UNDO * 1000};
}
function undoable(): {deltaV: number; burnIn: number; seconds: number; count: number} | null {
  const f = state.flight,
    seconds = replaced ? (replaced.until - performance.now()) / 1000 : 0;
  if (!f || !replaced || replaced.f !== f || seconds <= 0 || chainOf(f).edits !== replaced.edits) return null;
  const {maneuver, state: chain} = replaced.before,
    node = (replaced.index === 0 && maneuver) || chain.later[Math.max(0, replaced.index - 1)]?.node;
  return node
    ? {
        deltaV: Math.hypot(...node.remaining),
        burnIn: node.universalTime - f.universalTime,
        seconds,
        count: chain.later.length + (maneuver && !maneuver.complete ? 1 : 0)
      }
    : null;
}
function undoReplacement(): string {
  const f = state.flight;
  if (!f || !replaced || !undoable()) return '元のマニューバはもう戻せません';
  stopBurnExecution('マニューバの変更');
  restoreSnapshot(f, replaced.before);
  selected = replaced.index;
  followFlight(f);
  replaced = null;
  return '';
}
/** A plan that was given another time, with the one it was made as: the other choices still start from that. */
let retimed: {node: ManeuverNodeRecord; base: ManeuverNodeRecord; chosen: 'soon' | 'orbit'} | null = null;
/**
 * The plan `base` at another time: as early as the craft can turn, or the next pass of its point. A plan made
 * for a goal is computed again for it; a hand-shaped one keeps its Δv.
 */
function retimePreview(f: Flight, base: ManeuverNodeRecord, when: 'soon' | 'orbit') {
  const {planner} = mapPanels(),
    o = bodyOrbitState(flightCenter(), f.vel, f.universalTime),
    leadOf = (impulse: T.Vector3) => planner.leadFor(f, impulse, impulse.length()),
    burnAt = (universalTime: number) => {
      const wait = universalTime - f.universalTime,
        at = (components: ManeuverComponents) =>
          maneuverPreview(flightCenter(), f.vel, {universalTime}, components, f.universalTime, 2);
      if (base.goal)
        try {
          return {preview: at(goalPlan(o, base.goal, wait).components), recomputed: true};
        } catch (error) {
          // At its own point the plan's Δv is right as it is; anywhere else it is not.
          if (when === 'soon') throw error;
        }
      return {preview: at(maneuverComponents(base)), recomputed: false};
    };
  let lead = leadOf(new T.Vector3(...base.impulse));
  if (when === 'soon') {
    const first = burnAt(f.universalTime + lead);
    if (!base.goal) return first;
    // Another burn, another turn and another length of it.
    lead = leadOf(first.preview.impulse);
    return burnAt(f.universalTime + lead);
  }
  if (!(o.energy < 0) || !Number.isFinite(o.period) || o.periapsis < 0)
    throw Error('周回軌道ではないため、次の周回はありません');
  let {universalTime} = base;
  while (universalTime < f.universalTime + lead) universalTime += o.period;
  return burnAt(universalTime);
}
function retimeChoices(): RetimeChoices | null {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node || node.complete || node.onAlignment) return null;
  const moved = retimed?.node === node && maneuverUntouched(node) ? retimed : null,
    base = moved?.base ?? node,
    {planner} = mapPanels(),
    impulse = new T.Vector3(...node.remaining),
    ignition = nodeTiming(f)?.ignitionIn ?? node.universalTime - f.universalTime,
    late = maneuverUntouched(node) && (maneuverOverdue(node, f.universalTime) || ignition < 0);
  if (!late && !moved) return null;
  const choice = (
    find: () => {preview: import('./maneuver.js').ManeuverPreview; recomputed: boolean}
  ): RetimeChoice => {
    try {
      const {preview, recomputed} = find();
      return {orbit: preview.orbit, refusal: '', time: preview.time, recomputed};
    } catch (error) {
      return {orbit: null, refusal: errorMessage(error), time: 0, recomputed: false};
    }
  };
  return {
    orbit: choice(() => retimePreview(f, base, 'orbit')),
    soon: choice(() => retimePreview(f, base, 'soon')),
    now: late
      ? choice(() => {
          // The burn itself, in space as it was planned, from where the craft is once it points along it.
          const forward = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
            wait = forward.angleTo(impulse) < 0.05 ? 0 : planner.leadFor(f, impulse, impulse.length()),
            still = {prograde: 0, normal: 0, radial: 0},
            preview = maneuverPreview(
              flightCenter(),
              f.vel,
              {universalTime: f.universalTime + wait},
              still,
              f.universalTime
            ),
            orbit = bodyOrbitState(
              preview.burnPos,
              preview.burnVel.clone().add(impulse),
              preview.universalTime,
              preview.orbit.body
            );
          return {preview: {...preview, orbit}, recomputed: false};
        })
      : null,
    wanted: plannedOrbit(base),
    chosen: moved?.chosen ?? null
  };
}
function retimePlan(when: 'soon' | 'orbit'): string {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node) return 'マニューバがありません';
  try {
    const base = retimed?.node === node ? retimed.base : node,
      {preview} = retimePreview(f, base, when),
      replacement = createManeuverNode(preview, f.time);
    keepBurnChoices(node, replacement);
    if (base.goal) replacement.goal = base.goal;
    keepThrust(node, replacement, Math.hypot(...node.impulse), preview.impulse.length());
    f.maneuver = replacement;
    retimed = {node: replacement, base, chosen: when};
    chainOf(f).edits++;
    followFlight(f);
    return '';
  } catch (e) {
    return errorMessage(e);
  }
}
/** The plan made again on the present orbit: for its goal, or a hand-shaped one with its Δv. */
function replanPreview(f: Flight, node: ManeuverNodeRecord, ahead: PlanForecast) {
  const {planner} = mapPanels(),
    o = orbitOf(f),
    leadOf = (impulse: T.Vector3) => planner.leadFor(f, impulse, impulse.length()),
    at = (location: import('./maneuver.js').ManeuverLocation, components: ManeuverComponents) =>
      maneuverPreview(flightCenter(), f.vel, location, components, f.universalTime, 2),
    lead = leadOf(new T.Vector3(...node.impulse));
  if (node.goal) {
    const {goal} = node,
      first = replanGoal(o, goal, lead),
      // Another burn, another turn and another length of it.
      plan = replanGoal(o, goal, leadOf(at(first.location, first.components).impulse));
    return {preview: at(plan.location, plan.components), recomputed: true};
  }
  let {universalTime} = node;
  if (universalTime < f.universalTime + lead)
    if (o.energy < 0 && Number.isFinite(o.period) && o.periapsis >= 0)
      while (universalTime < f.universalTime + lead) universalTime += o.period;
    else universalTime = f.universalTime + lead;
  // Spent on something else, all of the burn is still to be made; else what is left of it.
  const components = maneuverComponents(ahead.drift === 'thrust' ? node : {...node, impulse: node.remaining});
  return {preview: at({universalTime}, components), recomputed: false};
}
const moonKind = (node: ManeuverNodeRecord): MoonStepKind =>
  node.departure && node.departure.body !== PRIMARY.id ? 'departure' : node.capture ? 'capture' : 'return';
function replanChoice(ahead: PlanForecast): RetimeChoice | null {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node || node.complete || !ahead.drift) return null;
  const none = {orbit: null, time: 0, recomputed: true};
  if (node.rendezvous)
    return {...none, refusal: '目標へのマニューバです。左の「目標 / 接近」で案を作り直してください'};
  // The way to the Moon and back is a search: it is made on the press.
  if (node.departure || node.capture || node.returnPlan) {
    const o = orbitOf(f),
      kind = moonKind(node),
      step = (kind === 'return' && homeStep(f, o)) || moonStep(f, o, moonAhead(f, o));
    return {...none, refusal: step.kind === kind ? step.refusal : '今の軌道では作り直せません', search: true};
  }
  try {
    const {preview, recomputed} = replanPreview(f, node, ahead);
    return {orbit: preview.orbit, refusal: '', time: preview.time, recomputed};
  } catch (error) {
    return {...none, refusal: errorMessage(error)};
  }
}
function replan(): string {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node) return 'マニューバがありません';
  try {
    if (node.departure || node.capture || node.returnPlan) {
      const again = moonStepNode(f, orbitOf(f), moonKind(node), satelliteById(node.departure?.body) ?? MOON);
      stopBurnExecution('マニューバの変更');
      fixPlan(f, again, true);
      return '';
    }
    const {preview} = replanPreview(f, node, vesselForecast(f, node, orbitOf(f))),
      replacement = createManeuverNode(
        preview,
        f.time,
        node.plannedThrottle === undefined ? {} : {plannedThrottle: node.plannedThrottle}
      );
    stopBurnExecution('マニューバの変更');
    keepBurnChoices(node, replacement);
    if (node.goal) replacement.goal = node.goal;
    keepThrust(node, replacement, Math.hypot(...node.impulse), preview.impulse.length());
    fixPlan(f, replacement, true);
    return '';
  } catch (e) {
    return errorMessage(e);
  }
}
export function planDeltaV() {
  const value = (id: string) => {
    const raw = $('#' + id, 'input').value;
    if (raw.trim() === '') throw Error('噴射成分を入力してください');
    return Number(raw);
  };
  return {prograde: value('planDeltaV'), normal: value('planNormal'), radial: value('planRadial')};
}
export function planLocation() {
  const select = $('#planLocation', 'select');
  if (select.value === 'custom') {
    if (!select.dataset.epoch) throw Error(PICK_POINT);
    return {universalTime: Number(select.dataset.epoch)};
  }
  const f = currentFlight(),
    base = draftBase(f, orbitOf(f));
  return select.value === 'soon'
    ? {universalTime: (base.chained ? base.orbit.universalTime : f.universalTime) + mapPanels().planner.lead}
    : select.value;
}
/** The orbit map covers the flight view. */
export function orbitMapOpen(): boolean {
  return !!state.flight && !$('#orbitOverlay', 'section').hidden;
}
/** Held camera keys (arrows, zoom keys) move the map's view while it is open. */
export function moveOrbitMapByKeys(held: {has(code: string): boolean}, dt: number): void {
  mapPanels().flightMap.moveByKeys(held, dt);
}
/** A key of the map's vessel selection ([ ] Escape) while the map is open; true when it was used. */
export function orbitMapSelectionKey(key: string): boolean {
  return orbitMapOpen() && mapPanels().flightMap.selectionKey(key);
}
/** Tab on the open map: its next body or craft, named; `step` -1 the one before. */
export function orbitMapRound(step: 1 | -1): void {
  notify('地図の中心：' + mapPanels().flightMap.goRound(step));
}
/** Enter on the open map: the keyboard goes on to its buttons. */
export const orbitMapEnter = (): void => mapPanels().flightMap.enter();
/** The map has been on screen in this session: its first opening lays it out and compiles its drawing. */
let mapOpened = false;
export function toggleOrbitMap() {
  if (!state.flight) return;
  const overlay = $('#orbitOverlay', 'section'),
    flip = () => {
      if (!state.flight) return;
      overlay.hidden = !overlay.hidden;
      if (overlay.hidden) return;
      // The open list of 飛行 lies over everything, the map's own panels included.
      const menu = document.getElementById('flightMenu');
      if (menu instanceof HTMLDetailsElement) menu.open = false;
      updateOrbit();
    };
  if (!overlay.hidden || mapOpened) flip();
  else {
    mapOpened = true;
    void transit('軌道図を開いています…', flip, $('#openOrbitMap', 'button'), []);
  }
}
export function wireOrbitMapControls() {
  const {planner} = mapPanels();
  $('#openOrbitMap', 'button').onclick = toggleOrbitMap;
  $('#closeOrbitMap', 'button').onclick = () => ($('#orbitOverlay', 'section').hidden = true);
  for (const control of [
    $('#planEnabled', 'input'),
    $('#planLocation', 'select'),
    $('#planDeltaV', 'input'),
    $('#planNormal', 'input'),
    $('#planRadial', 'input')
  ])
    control.addEventListener('input', () => {
      // A plan written into the hand-made fields (typed, dragged, or by another panel) is a manual one.
      if (control.id !== 'planEnabled') planner.manual();
      if (state.flight) updateOrbit();
    });
  $('#planDeorbit', 'button').onclick = () => {
    if (!state.flight) return;
    try {
      const base = draftBase(state.flight, orbitOf(state.flight)),
        {position, velocity} = orbitPoint(base.orbit);
      if (base.refusal) throw Error(base.refusal);
      const plan = base.chained
        ? deorbitPlan(position, velocity, base.orbit.universalTime)
        : deorbitPlan(flightCenter(), state.flight.vel, state.flight.universalTime);
      $('#planLocation', 'select').value = 'custom';
      $('#planLocation', 'select').dataset.epoch = String(plan.location.universalTime);
      delete $('#planLocation', 'select').dataset.tolerance;
      $('#planDeltaV', 'input').value = String(plan.components.prograde);
      $('#planNormal', 'input').value = '0';
      $('#planRadial', 'input').value = '0';
      planner.manual();
      updateOrbit();
    } catch (e) {
      notify(errorMessage(e));
    }
  };
  $('#editManeuver', 'button').onclick = () => {
    if (!state.flight) return;
    try {
      const later = chainOf(state.flight).later[selected - 1],
        node = later?.node ?? state.flight.maneuver;
      if (!node) return;
      if (later && (later.place.at === 'moon' || !later.orbit))
        throw Error(later.refusal || estimated(later));
      const values = later
        ? maneuverComponents(node)
        : maneuverEditValues(node, flightCenter(), state.flight.vel, state.flight.universalTime);
      drafting = {mode: 'replace', index: later ? selected : 0};
      $('#planLocation', 'select').value = 'custom';
      $('#planLocation', 'select').dataset.epoch = String(node.universalTime);
      for (const [id, key] of COMPONENT_FIELDS)
        $('#' + id, 'input').value = String(Number(values[key].toFixed(6)));
      // Made by an operation it opens as that, with its value; the bare Δv is one choice in the list.
      if (node.goal && maneuverUntouched(node)) planner.editGoal(node.goal, node.universalTime);
      else planner.manual();
      planner.editing(true);
      edited = node;
      updateOrbit();
    } catch (error) {
      notify(errorMessage(error));
    }
  };
  $('#cancelManeuverEdit', 'button').onclick = leaveDraft;
  $('#alignManeuver', 'button').onclick = () => {
    if (!state.flight?.maneuver) return;
    state.flight.sas = true;
    state.flight.sasMode = 'maneuver';
    $('#sas', 'button').textContent = 'SAS ON';
    $('#sas', 'button').classList.add('active');
  };
  $('#clearManeuver', 'button').onclick = () => {
    dropPlan(selected);
  };
  $('#mapCutoff', 'button').onclick = () => {
    if (state.flight) {
      state.flight.throttle = 0;
      $('#throttle', 'input').value = '0';
      updateOrbit();
    }
  };
}
function updateOrbitPlan(o: import('./celestial.js').OrbitState) {
  const fl = currentFlight(),
    {
      finiteBurnPanel,
      mapThrottle,
      mapStopAssist,
      flightMap,
      planner,
      moonPanel,
      strip,
      orbitPanel,
      chainPanel
    } = mapPanels(),
    drawn = $('#planEnabled', 'input').checked,
    // The planner computes while it shows its numbers or draws its orbit.
    planning = drawn || ($('#mapPlanPanel', 'details').open && $('#planCreator', 'details').open);
  strip.update({
    time: fl.time,
    altitude: o.altitude,
    speed: o.speed,
    vertical: o.vertical,
    stage: burningStageFuel(fl.parts, fl.fuel, fl.active, fl.stage),
    battery: attitudeReading(fl)?.battery ?? null
  });
  mapStopAssist.update();
  const node = fl.maneuver,
    others = mapVessels(fl),
    target = others.find(v => v.target && !v.stopped)?.orbit ?? targetMoonOrbit(fl, o);
  const ahead = node ? vesselForecast(fl, node, o) : null,
    chain = chainOf(fl);
  followFlight(fl, node && ahead && !node.complete ? ahead.orbit : null);
  if (selected > chain.later.length || (selected === 0 && !node))
    selected = node || !chain.later.length ? 0 : 1;
  const base = draftBase(fl, o);
  planner.follow(base.orbit, target);
  planner.showPlan(o, target, ahead);
  chainPanel.update(fl, chainRows(fl, o, ahead), undoable(), autopilotStatus()?.id === 'burn');
  let draft: import('./maneuver.js').ManeuverPreview | null = null;
  if (planning) {
    planner.compute(base.orbit, target);
    let error = '',
      planned: import('./maneuver.js').ManeuverPreview | null = null;
    try {
      planned = draftPreview(fl, base);
    } catch (e) {
      error = errorMessage(e);
    }
    if (planner.showCreator(planned, error) && drawn) draft = planned;
  }
  // A finished plan is not drawn any more: the orbit it led to is the one being flown.
  const plan = node && ahead && !node.complete ? planOnMap(fl, node, o, ahead) : null,
    plans = [plan, ...chain.later.map((_, i) => laterOnMap(fl, i + 1))].filter(p => p !== null),
    shown = plans.find(p => p.index === selected) ?? null;
  $('#alignManeuver', 'button').disabled = !node;
  $('#clearManeuver', 'button').disabled = !node && !chain.later.length;
  // The plan that exists is the one these buttons burn; the draft's times are for a craft without one.
  mapThrottle.update(plan && node ? Math.hypot(...node.remaining) : (draft?.impulse.length() ?? null));
  // It flies the craft as it is now: for a burn after another one it has nothing to say.
  const finite = base.chained ? finiteBurnPanel.update(null, null) : finiteBurnPanel.update(draft, node),
    withFinite = (burn: MapBurn): MapBurn =>
      finite && (burn.kind === 'draft' || burn.index === 0)
        ? {...burn, preview: {...burn.preview, finite}}
        : burn;
  if (draft)
    flightMap.update(
      o,
      withFinite({
        kind: 'draft',
        preview: draft,
        components: planDeltaV(),
        index: base.index,
        number: 0,
        ...(base.chained ? {base: base.orbit} : {})
      }),
      others,
      plans
    );
  else
    flightMap.update(
      o,
      shown && withFinite(shown),
      others,
      plans.filter(p => p !== shown)
    );
  setText($('#mapFlightState', 'p'), 'スロットル ' + Math.round(fl.throttle * 100) + '%');
  const apsides = apsisPlan(o),
    impact = surfaceImpactTime(o);
  // Only a path that is not simply an orbit needs the warning.
  const touch = document.body.classList.contains('touch'),
    plannedPeriapsis = node && !node.complete ? plannedOrbit(node).periapsis : null,
    air = airPrompt(fl, o, fl.throttle > 0 && !autopilotStatus(), plannedPeriapsis, touch);
  setText(
    $('#orbitCaution', 'p'),
    air
      ? air.text + (touch ? '' : '（X）')
      : fl.landed || (o.periapsis >= o.body.atmosphereTop && apsides.kind !== 'escape' && !leavesInfluence(o))
        ? ''
        : apsides.caution
  );
  orbitPanel.update(o, apsides, impact, !!fl.landed);
  // Of several plans the one that goes to the Moon, whichever is selected.
  const there = plans.find(p => followEncounter(p.preview.orbit)?.enter != null) ?? shown;
  moonPanel.update(
    o,
    draft ?? there?.preview ?? null,
    draft ? '案：' : there?.number ? 'マニューバ ' + there.number + '：' : 'マニューバ：',
    flightMap.moonWarp()
  );
}
/** The list of the plans for the panel: null while there is only one. */
function chainRows(f: Flight, o: OrbitState, ahead: PlanForecast | null): ChainRow[] | null {
  const chain = chainOf(f),
    {total} = planNumber(f),
    // Over the form of a new plan the ones there are stand as a list, also a single one.
    forming = planCount(f) > 0 && !edited && $('#planCreator', 'details').open;
  if (!planCount(f) || (total < 2 && !forming)) return null;
  const row = (
    node: ManeuverNodeRecord,
    index: number,
    orbit: OrbitState | null,
    more: Partial<ChainRow>
  ) => ({
    index,
    number: planNumber(f, index).number,
    kind: planKind(node),
    burnIn: node.universalTime - o.universalTime,
    deltaV: Math.hypot(...node.remaining),
    orbit,
    refusal: '',
    estimate: false,
    done: node.complete,
    capture: !!node.capture,
    begun: !maneuverUntouched(node),
    selected: index === selected,
    ...more
  });
  return [
    ...(f.maneuver ? [row(f.maneuver, 0, f.maneuver.complete ? o : (ahead?.orbit ?? null), {})] : []),
    ...chain.later.map((p, i) =>
      row(p.node, i + 1, p.orbit, {
        refusal: p.refusal,
        estimate: p.estimate,
        ...(p.place.at === 'moon'
          ? {capture: true, kind: named('モナカ周回に入る', p.place.body ?? p.orbit?.body)}
          : {})
      })
    )
  ];
}
const leavesInfluence = (o: import('./celestial.js').OrbitState) =>
  o.body.sphereOfInfluence !== undefined && o.body.radius + o.apoapsis >= o.body.sphereOfInfluence;
