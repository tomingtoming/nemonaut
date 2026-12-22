// Orbit and map planning: the orbit readout of the HUD, the map
// overlay with its panels (finite burn, map throttle, maneuver stop, flight map, trajectory), the burn plan
// inputs and the fixed maneuver node. app.ts calls the mount and wire functions at their original places.
// Calls up into app.ts through app-hooks. No import-time side effects.
import * as T from 'three';
import {stopDemoPilot} from './demo-pilot.js';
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
import {autopilotStatus, stopBurnExecution} from './autopilot-status.js';
import {nodeTiming, spendsPlan} from './node-timing.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {burnPrecision} from './burn-precision.js';
import {airPrompt} from './periapsis-watch.js';
import {plannedOrbit, type PlanForecast} from './plan-forecast.js';
import {vesselForecast} from './vessel-forecast.js';
import {followEncounter} from './moon-encounter.js';
import {homePeriapsis, moonStep, moonStepNode} from './moon-mission.js';
import {mountMapPlanner, PICK_POINT, type RetimeChoice, type RetimeChoices} from './map-planner.js';
import {goalPlan, replanGoal} from './maneuver-operations.js';
import {mountMapTimeStrip} from './map-time-strip.js';
import {mountMapOrbitPanel} from './map-orbit-panel.js';
import {fleet} from './fleet.js';
import {setTarget} from './relative-navigation.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';
import {maneuverPreview, type ManeuverComponents} from './maneuver.js';
import {mountMoonPanel} from './moon-panel.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import type {Flight} from './core.js';
import {closest, setText} from './dom.js';
import {refreshInstruments} from './instrument-tick.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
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
    ' · ' +
    (fl.landed || fl.telemetry.groundContact
      ? '地上'
      : o.stable
        ? '周回軌道'
        : o.energy >= 0
          ? '脱出軌道'
          : o.periapsis < 0
            ? 'このままだと地表へもどる道すじ'
            : 'このままだと大気へもどる道すじ');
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
      stopDemoPilot('スロットル操作');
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
      setTarget(state.flight, state.flight, target);
      hooks.updateNavigation();
      hooks.updateDebrisList();
      updateOrbit();
    },
    () => state.flight,
    // The same switch as 「操縦」 in the list of other vessels, under the same veil. The map stays open.
    (id, control) => {
      const target = state.flight && fleet(state.flight).find(v => v.vesselId === id);
      if (target) void transit('操縦する機体を切り替えています…', () => hooks.switchVessel(target), control);
    },
    {
      change: (kind, change) => (kind === 'plan' ? changePlan(change) : changeDraft(change)),
      leaveDraft
    },
    moonDoor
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
    undo: undoReplacement,
    undoable,
    moon: moonDoor
  });
  const moonPanel = mountMoonPanel($('#mapPlanPanel', 'details'), moonDoor);
  const strip = mountMapTimeStrip($('#orbitOverlay', 'section')),
    orbitPanel = mountMapOrbitPanel($('#mapOrbitPanel', 'details'), at => planner.circularize(at));
  mounted = {finiteBurnPanel, mapThrottle, mapStopAssist, flightMap, planner, moonPanel, strip, orbitPanel};
  resetOrbitMap();
}
/** The map and the planner as a new flight finds them: nothing chosen, nothing typed, the default view. */
export function resetOrbitMap(): void {
  if (!mounted) return;
  mounted.planner.reset();
  mounted.flightMap.reset();
}
/** The plan whose numbers were put into the planner's fields to be changed. */
let edited: ManeuverNodeRecord | null = null;
/** Fixes the plan in the planner's fields as the vessel's node; '' or why it cannot. */
function createPlan(executionThrottle: number): string {
  const f = state.flight,
    {finiteBurnPanel, flightMap} = mapPanels(),
    location = $('#planLocation', 'select');
  if (!f) return '飛行中の機体がありません';
  try {
    const preview = maneuverPreview(flightCenter(), f.vel, planLocation(), planDeltaV(), f.universalTime, 2),
      options: import('./maneuver-node.js').ManeuverNodeOptions = {
        plannedThrottle: finiteBurnPanel.plannedThrottle(preview),
        ...flightMap.plannedOptions(preview)
      };
    if (location.value === 'now' && options.plannedThrottle === undefined && options.rendezvous === undefined)
      options.onAlignment = true;
    const replacement = createManeuverNode(preview, f.time, options);
    // Only the same plan, edited, keeps the choice of a cut-off: carried over to a new one it would act unasked.
    if (f.maneuver && edited === f.maneuver) keepBurnChoices(f.maneuver, replacement);
    const goal = mapPanels().planner.goal();
    if (goal && options.rendezvous === undefined) replacement.goal = goal;
    if (options.plannedThrottle === undefined && options.rendezvous === undefined)
      replacement.executionThrottle = executionThrottle;
    if (options.rendezvous === undefined && burnPrecision() === 0.05) replacement.tolerance = 0.05;
    if (location.dataset.tolerance === '0.05') {
      replacement.tolerance = 0.05;
      delete location.dataset.tolerance;
    }
    const instead = fixPlan(f, replacement);
    mapPanels().planner.editing(false);
    $('#planEnabled', 'input').checked = false;
    updateOrbit();
    notify(instead ? '今までの計画と入れ替えました。' : '噴射計画を作成しました。');
    return '';
  } catch (e) {
    return errorMessage(e);
  }
}
/** Makes `node` the vessel's plan; an unfinished one it takes the place of can be put back. True when there was one. */
function fixPlan(f: Flight, node: ManeuverNodeRecord): boolean {
  const before = f.maneuver;
  replaced = before && !before.complete ? {by: node, before, until: performance.now() + UNDO * 1000} : null;
  f.maneuver = node;
  return !!replaced;
}
/** The same for the guides of the 機体 panel (the way to the Moon and back). Returns what the player is told of the plan before. */
export function fixGuidedPlan(node: ManeuverNodeRecord): string {
  const f = currentFlight();
  stopBurnExecution('計画の変更');
  return fixPlan(f, node)
    ? '今までの計画と入れ替えました（' + UNDO + '秒以内なら軌道マップの「元の計画に戻す」で戻せます）。'
    : '';
}
/** The way to the Moon and back, for the map's card of the Moon, its panel and the planner. */
const moonDoor = {
  step: () => {
    const f = state.flight;
    return f ? moonStep(f, orbitOf(f)) : null;
  },
  /** Makes the plan of the next step; '' or why there is none. */
  make(): string {
    const f = state.flight;
    if (!f) return '飛行中の機体がありません';
    const {planner} = mapPanels();
    try {
      const node = moonStepNode(f, orbitOf(f));
      stopBurnExecution('計画の変更');
      const instead = fixPlan(f, node);
      $('#planEnabled', 'input').checked = false;
      planner.editing(false);
      planner.openCreator(false);
      $('#mapPlanPanel', 'details').open = true;
      updateOrbit();
      notify(instead ? '今までの計画と入れ替えました。' : '噴射計画を作成しました。');
      return '';
    } catch (error) {
      return errorMessage(error);
    }
  }
};
export type MoonDoor = typeof moonDoor;
const orbitOf = (f: Flight): OrbitState => bodyOrbitState(flightCenter(), f.vel, f.universalTime);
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
  return {kind: 'plan', preview, components, refusal};
}
/** A drag on the vessel's plan: it is changed itself, and the burn flying it stops first. */
function changePlan({components, universalTime}: MapBurnChange): string {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node) return '計画がありません';
  try {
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
    stopBurnExecution('計画の変更');
    keepBurnChoices(node, changed);
    keepThrust(node, changed, before, preview.impulse.length());
    f.maneuver = changed;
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
/** The plan the last one took the place of. */
let replaced: {by: ManeuverNodeRecord; before: ManeuverNodeRecord; until: number} | null = null;
function undoable(): {deltaV: number; burnIn: number; seconds: number} | null {
  const seconds = replaced ? (replaced.until - performance.now()) / 1000 : 0;
  if (!replaced || seconds <= 0 || state.flight?.maneuver !== replaced.by) return null;
  return {
    deltaV: Math.hypot(...replaced.before.remaining),
    burnIn: replaced.before.universalTime - state.flight.universalTime,
    seconds
  };
}
function undoReplacement(): string {
  if (!state.flight || !replaced || !undoable()) return '元の計画はもう戻せません';
  stopBurnExecution('計画の変更');
  state.flight.maneuver = replaced.before;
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
  if (!f || !node) return '計画がありません';
  try {
    const base = retimed?.node === node ? retimed.base : node,
      {preview} = retimePreview(f, base, when),
      replacement = createManeuverNode(preview, f.time);
    keepBurnChoices(node, replacement);
    if (base.goal) replacement.goal = base.goal;
    keepThrust(node, replacement, Math.hypot(...node.impulse), preview.impulse.length());
    f.maneuver = replacement;
    retimed = {node: replacement, base, chosen: when};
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
function replanChoice(ahead: PlanForecast): RetimeChoice | null {
  const f = state.flight,
    node = f?.maneuver;
  if (!f || !node || node.complete || !ahead.drift) return null;
  const none = {orbit: null, time: 0, recomputed: true};
  if (node.rendezvous)
    return {...none, refusal: '目標への計画です。左の「目標 / 接近」で案を作り直してください'};
  // The way to the Moon and back is a search: it is made on the press.
  if (node.departure || node.capture || node.returnPlan) {
    const step = moonStep(f, orbitOf(f)),
      kind = node.departure ? 'departure' : node.capture ? 'capture' : 'return';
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
  if (!f || !node) return '計画がありません';
  try {
    if (node.departure || node.capture || node.returnPlan) return moonDoor.make();
    const {preview} = replanPreview(f, node, vesselForecast(f, node, orbitOf(f))),
      replacement = createManeuverNode(
        preview,
        f.time,
        node.plannedThrottle === undefined ? {} : {plannedThrottle: node.plannedThrottle}
      );
    stopBurnExecution('計画の変更');
    keepBurnChoices(node, replacement);
    if (node.goal) replacement.goal = node.goal;
    keepThrust(node, replacement, Math.hypot(...node.impulse), preview.impulse.length());
    fixPlan(f, replacement);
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
  return select.value === 'soon'
    ? {universalTime: currentFlight().universalTime + mapPanels().planner.lead}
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
/** The map has been on screen in this session: its first opening lays it out and compiles its drawing. */
let mapOpened = false;
export function toggleOrbitMap() {
  if (!state.flight) return;
  const overlay = $('#orbitOverlay', 'section'),
    flip = () => {
      if (!state.flight) return;
      overlay.hidden = !overlay.hidden;
      if (!overlay.hidden) updateOrbit();
    };
  if (!overlay.hidden || mapOpened) flip();
  else {
    mapOpened = true;
    void transit('軌道図を開いています…', flip, $('#openOrbitMap', 'button'));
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
      const plan = deorbitPlan(flightCenter(), state.flight.vel, state.flight.universalTime);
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
      const node = state.flight.maneuver;
      if (!node) return;
      const values = maneuverEditValues(node, flightCenter(), state.flight.vel, state.flight.universalTime);
      $('#planLocation', 'select').value = 'custom';
      $('#planLocation', 'select').dataset.epoch = String(node.universalTime);
      for (const [id, key] of COMPONENT_FIELDS)
        $('#' + id, 'input').value = String(Number(values[key].toFixed(6)));
      planner.manual();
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
    stopDemoPilot('SAS操作');
    state.flight.sas = true;
    state.flight.sasMode = 'maneuver';
    $('#sas', 'button').textContent = 'SAS ON';
    $('#sas', 'button').classList.add('active');
  };
  $('#clearManeuver', 'button').onclick = () => {
    if (!state.flight) return;
    state.flight.maneuver = null;
    if (state.flight.sasMode === 'maneuver') {
      state.flight.sasMode = 'hold';
      state.flight.holdQ = state.flight.q.clone();
    }
    updateOrbit();
  };
  $('#mapCutoff', 'button').onclick = () => {
    if (state.flight) {
      stopDemoPilot('スロットル操作');
      state.flight.throttle = 0;
      $('#throttle', 'input').value = '0';
      updateOrbit();
    }
  };
}
function updateOrbitPlan(o: import('./celestial.js').OrbitState) {
  const fl = currentFlight(),
    {finiteBurnPanel, mapThrottle, mapStopAssist, flightMap, planner, moonPanel, strip, orbitPanel} =
      mapPanels(),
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
    target = others.find(v => v.target && !v.stopped)?.orbit ?? null;
  const ahead = node ? vesselForecast(fl, node, o) : null;
  planner.showPlan(o, target, ahead);
  let draft: import('./maneuver.js').ManeuverPreview | null = null;
  if (planning) {
    planner.compute(o, target);
    let error = '',
      planned: import('./maneuver.js').ManeuverPreview | null = null;
    try {
      planned = maneuverPreview(flightCenter(), fl.vel, planLocation(), planDeltaV(), fl.universalTime, 2);
    } catch (e) {
      error = errorMessage(e);
    }
    if (planner.showCreator(planned, error) && drawn) draft = planned;
  }
  // A finished plan is not drawn any more: the orbit it led to is the one being flown.
  const plan = node && ahead && !node.complete ? planOnMap(fl, node, o, ahead) : null;
  $('#alignManeuver', 'button').disabled = $('#clearManeuver', 'button').disabled = !node;
  // The plan that exists is the one these buttons burn; the draft's times are for a craft without one.
  mapThrottle.update(
    plan && node ? Math.hypot(...node.remaining) : (draft?.impulse.length() ?? null),
    plan && node ? (nodeTiming(fl)?.slowFinish ?? null) : null
  );
  const finite = finiteBurnPanel.update(draft, node),
    withFinite = (burn: MapBurn): MapBurn => (finite ? {...burn, preview: {...burn.preview, finite}} : burn);
  if (draft)
    flightMap.update(o, withFinite({kind: 'draft', preview: draft, components: planDeltaV()}), others, plan);
  else flightMap.update(o, plan && withFinite(plan), others);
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
  moonPanel.update(o, draft ?? plan?.preview ?? null, !!draft, flightMap.moonWarp());
}
const leavesInfluence = (o: import('./celestial.js').OrbitState) =>
  o.body.sphereOfInfluence !== undefined && o.body.radius + o.apoapsis >= o.body.sphereOfInfluence;
