import {craftStop, nextStop, OWN} from './map-round.js';
import {setTargetMoon, targetMoon, targetMoonOrbit} from './moon-target.js';
import {
  BODIES,
  MOON,
  PLANETS,
  PRIMARY,
  SATELLITES,
  SUN,
  WORLDS,
  bodyById,
  isBodyId,
  moonsOf,
  orbitShape,
  satelliteById,
  type CelestialBodyId,
  type OrbitingBody,
  type Satellite
} from './bodies.js';
import {named, namedPlace} from './body-names.js';
import {RendezvousPlanBinding, type RendezvousPreview} from './rendezvous-burn.js';
import {centerOfVessel} from './relative-navigation.js';
import {launchPlaneGuide} from './launch-plane.js';
import {deliveryMapView, openOrbitView} from './map-site.js';
import {selectedDeliverySite, deliverySitePosition} from './delivery-sites.js';
import {MapBodies, mapViewVector} from './map-bodies.js';
import {mapVessels, type MapVessel, type MapVesselEntry} from './map-vessels.js';
import {
  timedRendezvousTransfer,
  timedRelativeStopPlan,
  type TimedTransferVessel,
  type TransferBurnTiming,
  type BurnTimingOptions
} from './timed-rendezvous.js';
import {
  rendezvousTransfer,
  type RendezvousTransfer,
  type RendezvousTransferOptions
} from './rendezvous-transfer.js';
import {relativeStopPlan, type RelativeStopPlan} from './relative-stop-plan.js';
import {approachAfter, nextApproach, type ClosestApproach, type NextApproach} from './closest-approach.js';
import {relativeOrbitPlane} from './relative-orbit-plane.js';
import {
  maneuverHandles,
  spreadHandles,
  placeHandles,
  draggedComponent,
  pulledHandle,
  type ManeuverHandle
} from './maneuver-gizmo.js';
import {placeLabels, type MapLabel, type MapRect} from './map-labels.js';
import {altitudeText, mapRows, untilText} from './map-rows.js';
import {apsisPlan, surfaceImpactTime} from './orbit-plan.js';
import {autopilotStatus} from './autopilot-status.js';
import {groundMarks, groundPicked, pickingGround} from './landing-map.js';
import {NAMED_PLACES, hasPlaces} from './named-places.js';
import {pointBelow, pointPosition, standsIn, type SurfacePoint} from './surface-point.js';
import {warpingToPoint, warpToPoint} from './auto-warp-ui.js';
import {POINT_LEAD, type WarpPoint} from './auto-warp.js';
import {edgeWords, followOut, homeText, leavingWarp, passAhead, type MoonLeaving} from './moon-leaving.js';
import type {EncounterPoint, MoonEncounter} from './moon-encounter.js';
import {MOON_WARP, passText, type MoonWarp} from './moon-panel.js';
import type {MoonStep, MoonStepKind} from './moon-mission.js';
import {coastDrift} from './coast-orbit.js';
import {mapPointEpoch, maneuverPreview, type ManeuverPreview, type ManeuverComponents} from './maneuver.js';
import {orbitAt} from './maneuver-chain.js';
import {planStyle} from './plan-style.js';
import * as T from 'three';
import {element, byId, closest, setText, signatureChanged} from './dom.js';
import {bodyState, type CelestialBody, type OrbitState} from './celestial.js';
import {center} from './planet.js';
import {projectTrackingPoint} from './tracking-orbits.js';
import {mapViewByKeys, MAP_KEYS} from './camera-up.js';
import {formatDistance} from './orbit-readout.js';
import {clampExtent, hitRadius, DoubleTap, Pinch} from './touch-map.js';
import {nameField} from './name-field.js';
import {
  type ScreenBox,
  clearCard,
  fitCard,
  pickVessels,
  isDrag,
  cycleSelection,
  vesselSituation,
  vesselActions
} from './map-select.js';
import {playerName} from './player-name.js';
/** The flight fields the map reads (a Flight satisfies it). */
export type FlightMapVessel = TimedTransferVessel & MapVessel & {environment?: string};
/** Orbit fields mapConic draws from. */
export type MapConicOrbit = Pick<
  OrbitState,
  'normal' | 'p' | 'eccentricity' | 'evec' | 'r' | 'body' | 'center'
>;
/** A maneuver preview, optionally with a finite-burn comparison. */
export type FlightMapPreview = (ManeuverPreview | import('./maneuver.js').NodeOrbitPreview) & {
  finite?: Pick<import('./finite-burn.js').FiniteBurnPreview, 'points' | 'orbit'> | null;
};
/** A burn on the map: the draft of the planner's fields (not made yet) or the vessel's plan. */
export interface MapBurn {
  kind: 'draft' | 'plan';
  preview: FlightMapPreview;
  /** What its handles change; null when it cannot be changed on the map, with the reason in `refusal`. */
  components: ManeuverComponents | null;
  refusal?: string;
  /** Its place in the chain: 0 the vessel's own plan. Of a draft: that of the orbit it stands on. */
  index: number;
  /** The number it is shown with; 0 while it stands alone. */
  number: number;
  /** The orbit it stands on, where that is not the one being flown. */
  base?: OrbitState;
  /** It counts on a pass of the Moon that is still to come. */
  estimate?: boolean;
}
/** What a drag on the map asks of a burn: other components, another time, or both. */
export interface MapBurnChange {
  components: ManeuverComponents;
  universalTime?: number;
}
export interface MapBurnHooks {
  /** Applies a drag; '' or why it cannot be applied (the burn then stays as it was). */
  change(kind: MapBurn['kind'], change: MapBurnChange, index: number): string;
  /** Puts the draft away: the vessel's plan is what the player pointed at. */
  leaveDraft(): void;
  /** Plan `index` was pointed at: its handles and its numbers. */
  select(index: number): void;
  /** A moment was picked on the orbit that plan `track` stands on, or would: the draft goes there. */
  draftOn(track: number, epoch: number): void;
  /** The next draft is made for the orbit being flown, in the place of the vessel's plan. */
  fromPresent(): void;
  /** The orbit the planner works on, when a plan leads to it; null for the one being flown. */
  base(): OrbitState | null;
}
/** The next plan on the way to the Moon and back, and making it ('' or why it cannot be made). */
export interface MapMoonHooks {
  /** `goal`: the moon a departure is to go to; left out: the one the flight is on its way to. */
  step(chained?: boolean, goal?: Satellite): MoonStep | null;
  /** The way home beside it (「母星へ帰る」), where the next step is another one. */
  home(): MoonStep | null;
  make(chained?: boolean, kind?: MoonStepKind, goal?: Satellite): string;
  /** That the next step is planned already, and how it is burnt. */
  words(): string;
}
/**
 * What the card beside a place on the map is about: the Moon, the planet (from the Moon), a point of the orbit,
 * or the craft in control.
 */
type MapPlace =
  | {kind: 'craft'}
  | {kind: 'body'; id: CelestialBodyId}
  | {kind: 'point'; name: string; event: string; apsis: 'apoapsis' | 'periapsis' | null; epoch: number};
/** Result of the speed-match plan: instantaneous or burn-time corrected. */
export type StopPlanResult = RelativeStopPlan & {burn?: TransferBurnTiming};
/** Result of the transfer plan: instantaneous or burn-time corrected. */
export type TransferPlanResult = RendezvousTransfer | ReturnType<typeof timedRendezvousTransfer>;
/** The plan fields rememberTimed binds to the automatic burn. */
export interface RememberedPlan {
  burn?: TransferBurnTiming;
  epoch?: number;
  location?: RelativeStopPlan['location'];
  components: ManeuverComponents;
}
export interface MapMarker {
  x: number;
  y: number;
  key: string;
}
export interface MapFocusHit {
  x: number;
  y: number;
  radius: number;
  focus: string;
}
export interface MapOrbitHit {
  x: number;
  y: number;
  point: T.Vector3;
  /** Its place along the drawn orbit: neighbours are half a degree apart. */
  index: number;
  /** Behind a body: drawn faint, and picked only where nothing in front is as near. */
  hidden: boolean;
  /** The orbit it lies on: 0 the one being flown, k the one plan k stands on or would. */
  track: number;
}
export type MapScreenHandle = ManeuverHandle & {x: number; y: number};
export interface MapDrag {
  button: number;
  x: number;
  y: number;
  /** Where the press began, and with what: a press that stays within the click slop selects. */
  x0: number;
  y0: number;
  pointerType: string;
  moved: boolean;
  handle: MapScreenHandle | null | undefined;
  /** How far the handle has been pulled (px): it goes with the pointer until it is let go. */
  pull: {x: number; y: number};
  /** The press is on the node itself: a drag slides it along the orbit. */
  node: boolean;
  /** The burn when it was taken. */
  burn: {
    kind: MapBurn['kind'];
    components: ManeuverComponents;
    universalTime: number;
    index: number;
  } | null;
}
/** Points of the conic every half degree, null where it is not drawn; `take` supplies the vectors to fill. */
export function mapConic(
  o: MapConicOrbit,
  limit: number,
  take: () => T.Vector3 = () => new T.Vector3()
): (T.Vector3 | null)[] {
  if (o.normal.lengthSq() < 0.5 || o.p < 1) return [];
  const x = o.eccentricity > 1e-7 ? o.evec.clone().normalize() : o.r.clone().normalize(),
    y = o.normal.clone().cross(x).normalize(),
    points: (T.Vector3 | null)[] = [];
  for (let i = 0; i <= 720; i++) {
    const a = (i * Math.PI) / 360,
      den = 1 + o.eccentricity * Math.cos(a),
      r = o.p / den;
    points.push(
      den > 0 && r >= o.body.radius && r <= Math.min(limit, o.body.sphereOfInfluence ?? Infinity)
        ? take()
            .copy(x)
            .multiplyScalar(r * Math.cos(a))
            .addScaledVector(y, r * Math.sin(a))
            .add(o.center)
        : null
    );
  }
  return points;
}
/** The discs of the Sun and of the home planet where they are too small for a picture. */
const SUN_DISC: readonly [string, string] = ['#fff6d8', '#ffce66'],
  HOME_DISC: readonly [string, string] = ['#628c83', '#274c63'];
/** Marker radius of a gizmo handle, and its distance from the node (px). */
const HANDLE_RADIUS = 15,
  HANDLE_REACH = 68;
/** How near its centre (px) the node itself is taken. */
const NODE_RADIUS = 13;
/** The component of the burn each handle changes. */
const COMPONENTS: Record<string, keyof ManeuverComponents> = {
  planDeltaV: 'prograde',
  planNormal: 'normal',
  planRadial: 'radial'
};
/** The burns' colours: the vessel's plan, and the lighter one of a draft. */
const PLAN_COLOR = '#7de6ef',
  DRAFT_COLOR = '#c3dfe3';
/**
 * What the panels leave free of the map on a desktop (px from each edge): the target panel, the
 * autopilot's bar, the planner, the legend. The orbit is centred and sized in it.
 */
const FRAME = {left: 274, top: 128, right: 348, bottom: 40};
/** The named places of a body are written on it from this radius on (px). */
const PLACES_FROM = 70,
  PLACE_COLOR = '#e3c3ab';
/** An orbit drawn smaller than this (its half length, px) keeps its labels for the pointer. */
const CROWDED = 60;
/** The default view. */
const YAW = 0.5,
  PITCH = 0.55;
/**
 * The colours of a path past the edge of a sphere of influence: in the Moon's, and out of it again. For the
 * orbit being flown two of their own; a burn's keep its hue, lighter and darker.
 */
const FREE_COLOR = '#e5a45b',
  FLOWN_COLOR = '#85633c';
/** An open path, cut at the craft: what lies behind it will not be flown again. The points of mapConic(). */
function passedPart(
  o: OrbitState,
  points: (T.Vector3 | null)[]
): {ahead: (T.Vector3 | null)[]; flown: (T.Vector3 | null)[] | null} {
  if (o.energy < 0 || points.length < 2) return {ahead: points, flown: null};
  const x = o.evec.clone().normalize(),
    here = Math.atan2(o.r.dot(o.normal.clone().cross(x)), o.r.dot(x)),
    // From the periapsis round: the second half is the way in.
    behind = points.map((_, i) => {
      const angle = (i / (points.length - 1)) * 2 * Math.PI;
      return (angle > Math.PI ? angle - 2 * Math.PI : angle) < here;
    });
  return {
    ahead: points.map((p, i) => (behind[i] ? null : p)),
    flown: points.map((p, i) => (behind[i] || behind[i - 1] ? p : null))
  };
}
function patchColor(color: string, patch: 'inside' | 'after'): string {
  if (color === FREE_COLOR) return patch === 'inside' ? '#f6efe2' : '#6f9ef5';
  const mix = patch === 'inside' ? 255 : 40,
    share = patch === 'inside' ? 0.6 : 0.45,
    part = (i: number) =>
      Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - share) + mix * share)
        .toString(16)
        .padStart(2, '0');
  return '#' + part(1) + part(3) + part(5);
}
const styleName = (style: boolean | 'dotted' | readonly number[]): string =>
  typeof style === 'object'
    ? 'dash:' + style.join()
    : style === 'dotted'
      ? 'dotted'
      : style
        ? 'dashed'
        : 'solid';
/** The part of an orbit that runs through the air. */
const AIR_COLOR = '#ff5d4d';
const CRAFT = '◆ 機体';
/** The points of the orbit that have a card, and how the warp to them is named. */
const POINTS = {
  apoapsis: {name: '遠点 Ap', event: '遠点 Ap まで'},
  periapsis: {name: '近点 Pe', event: '近点 Pe まで'},
  AN: {name: '昇交点 AN', event: '昇交点 AN まで'},
  DN: {name: '降交点 DN', event: '降交点 DN まで'}
} as const;
/** The moons in the list of targets. */
const entryOf = (moon: Satellite): string => 'body:' + moon.id;
/** From this extent (m) on the map shows the Sun and the planets' orbits: nearer, its disc is only in the way. */
const SOLAR = 1e9;
/** An open orbit is drawn out to here (m), where its body has no edge of its own. */
const FARTHEST = 4e11;
/** The ellipse a body goes round on, from its parent's centre: the same at all times. */
const moonOrbits = new Map<string, T.Vector3[]>();
function moonOrbit(moon: OrbitingBody): T.Vector3[] {
  let points = moonOrbits.get(moon.id);
  if (!points) {
    const {period} = orbitShape(moon);
    points = Array.from({length: 361}, (_, i) => {
      const time = (period * i) / 360;
      return bodyState(moon, time).position.sub(bodyState({id: moon.parent}, time).position);
    });
    moonOrbits.set(moon.id, points);
  }
  return points;
}
/** The selected vessel's marker and orbit. */
const SELECTED_COLOR = '#ffe27a';
export function mountFlightMap(
  canvas: HTMLCanvasElement,
  onTarget: (id: string | null) => void = () => {},
  getFlight: () => FlightMapVessel | null = () => null,
  /** Take control of the vessel with this id; `control` is the pressed button. */
  onSwitch: (id: string, control: HTMLElement) => void = () => {},
  burns: MapBurnHooks = {
    change: () => '',
    leaveDraft: () => {},
    select: () => {},
    draftOn: () => {},
    fromPresent: () => {},
    base: () => null
  },
  moonWay: MapMoonHooks = {step: () => null, home: () => null, make: () => '', words: () => ''},
  onRename: (id: string, name: string) => void = () => {}
) {
  const timedBinding = new RendezvousPlanBinding();
  const rememberTimed = (result: RememberedPlan) => {
    const f = getFlight();
    if (!result.burn) {
      timedBinding.clear();
      return;
    }
    if (!f) throw Error('飛行中の機体がありません');
    const location = result.location,
      epoch = result.epoch ?? (typeof location === 'object' ? location.universalTime : undefined);
    if (epoch === undefined) throw Error('噴射時間補正のマニューバに噴射時刻がありません');
    timedBinding.remember(
      f,
      maneuverPreview(centerOfVessel(f), f.vel, {universalTime: epoch}, result.components, f.universalTime),
      result.burn
    );
  };
  const context = canvas.getContext('2d');
  if (!context) throw Error('2D描画を初期化できません');
  const ctx = context;
  // Made when a body is first drawn on the map: its WebGL context and surface materials (which need the
  // noise volumes) do not belong in start-up. null: it could not be made.
  let bodyRenderer: MapBodies | null | undefined;
  const bodyImages = (): MapBodies | null => {
    if (bodyRenderer === undefined)
      try {
        bodyRenderer = new MapBodies();
      } catch (error) {
        bodyRenderer = null;
        console.warn('Map surface renderer unavailable', error);
      }
    return bodyRenderer;
  };
  const flightNow = () => {
      const f = getFlight();
      if (!f) throw Error('飛行中の機体がありません');
      return f;
    },
    orbitNow = () => {
      if (!current) throw Error('現在の軌道がありません');
      return current;
    };
  let current: OrbitState | null = null,
    // The burn whose handles are shown, and the vessel's plan while a draft is drawn over it.
    burn: MapBurn | null = null,
    standing: readonly MapBurn[] = [],
    /** The drawn orbits a burn can be put on, by their track. */
    tracks = new Map<number, OrbitState>(),
    /** The player folded the handles of the plan away (a click on its node). */
    folded = false,
    overNode = false,
    nodeAt: {x: number; y: number} | null = null,
    yaw = YAW,
    pitch = PITCH,
    pointer: {x: number; y: number} | null = null,
    hoverHandle: string | null = null,
    nearCraft = false,
    extent: number | null = null,
    /** The scale follows the orbit until the player zooms. */
    fitted = true,
    /** The apoapsis of the burn on the map the view was last checked against (m); 0 without one. */
    plannedReach = 0,
    focus = 'body',
    /** The moon whose orbit fills the view of the whole; null: the outermost. */
    wide: Satellite | null = null,
    drag: MapDrag | null = null,
    markers: MapMarker[] = [],
    focusHits: MapFocusHit[] = [],
    orbitHits: MapOrbitHit[] = [],
    handles: MapScreenHandle[] = [],
    vessels: MapVesselEntry[] = [],
    /** The next passes of the target, without a burn and after the one on the map. */
    encounter: ClosestApproach | null = null,
    plannedEncounter: ClosestApproach | null = null,
    planTarget: string | null = null,
    // The vessel selected on the map (its card is shown), the overlapping vessels offered as a list
    // instead, and the one under the mouse (its name is drawn).
    selected: string | null = null,
    choices: string[] = [],
    hover: string | null = null,
    /** The place whose card is open, and where the labels that can be pressed are. */
    place: MapPlace | null = null,
    placeNote = '',
    homeNote = '',
    labelHits: (MapRect & {key: string})[] = [],
    lastFlight: FlightMapVessel | null = null;
  /**
   * Opens the orbits to the viewer: from straight above a site the equator's orbits, the Moon's with them,
   * are a line. The player's own view stays when it shows them (`always`: it was the site's, not theirs).
   */
  const tiltView = (always = false) => {
    const time = current?.universalTime ?? 0,
      moon = bodyState(MOON, time),
      home = bodyState(PRIMARY, time),
      normal = moon.position
        .clone()
        .sub(home.position)
        .cross(moon.velocity.clone().sub(home.velocity))
        .normalize();
    const next = openOrbitView(normal, always ? {yaw: YAW, pitch: PITCH} : {yaw, pitch}, YAW, PITCH);
    yaw = next.yaw;
    pitch = next.pitch;
  };
  /**
   * Centres the map: on a body, the craft, its target, the whole of home's moons or the site. `passing`: only to look
   * at it, on the way round with Tab.
   */
  const lookAt = (key: string, passing = false) => {
    const fromSite = focus === 'site';
    focus = key;
    extent = null;
    wide = null;
    if (fromSite || key === 'system' || key === SUN.id) tiltView(fromSite);
    if (key === 'site') {
      const view = deliveryMapView(current?.universalTime ?? 0, selectedDeliverySite());
      yaw = view.yaw;
      pitch = view.pitch;
    }
    // A world is a place to go to: its card says how.
    const moon = satelliteById(key);
    openPlace(moon && {kind: 'body', id: moon.id}, passing);
  };
  const overlay = element(document, '#orbitOverlay', 'section'),
    header = element(overlay, '.mapHeader', 'div');
  const toolbar = document.createElement('div');
  toolbar.className = 'mapToolbar';
  for (const [key, name] of [
    ['body', '現在の天体'],
    ['craft', '機体'],
    ['target', '目標'],
    ['system', '全体'],
    ['site', selectedDeliverySite().name]
  ]) {
    const b = document.createElement('button');
    b.textContent = name;
    b.dataset.focus = key;
    b.onclick = () => lookAt(key);
    toolbar.append(b);
  }
  // The bodies in one chooser: the Sun and its planets, then the moons of each.
  const bodyChoice = document.createElement('select');
  bodyChoice.className = 'mapBodyChoice';
  bodyChoice.setAttribute('aria-label', '地図の中心にする天体');
  bodyChoice.append(new Option('天体', ''));
  for (const [name, list] of [
    ['太陽と惑星', [SUN, ...PLANETS]],
    ...PLANETS.map((p): [string, readonly CelestialBody[]] => [p.name + 'の衛星', moonsOf(p)])
  ] as const) {
    if (!list.length) continue;
    const group = document.createElement('optgroup');
    group.label = name;
    for (const b of list) group.append(new Option(b.name, b.id));
    bodyChoice.append(group);
  }
  // (A phone held upright has no room for these two as buttons: style.css.)
  const siteChoice = new Option(selectedDeliverySite().name, 'site');
  bodyChoice.append(new Option('全体', 'system'), siteChoice);
  bodyChoice.onchange = () => {
    if (bodyChoice.value) lookAt(bodyChoice.value);
    // (The arrow keys turn the map again.)
    bodyChoice.blur();
  };
  toolbar.children[2].after(bodyChoice);
  header.append(toolbar);
  const targetPanel = document.createElement('details');
  targetPanel.className = 'mapTargets';
  const targetSummary = document.createElement('summary');
  targetSummary.textContent = '目標 / 接近';
  targetPanel.append(targetSummary);
  const targetSelect = document.createElement('select');
  targetSelect.setAttribute('aria-label', 'マップの目標機体');
  const clear = document.createElement('button');
  clear.textContent = '目標解除';
  const targetRows = mapRows([
    ['distance', '距離', '自機から目標までの直線距離'],
    ['speed', '相対速度', '目標から見た自機の速さ'],
    ['plane', '相対傾斜', '自機と目標の軌道面のなす角']
  ]);
  targetPanel.append(targetSelect, clear, targetRows.element);
  overlay.append(targetPanel);
  targetSelect.onchange = () => {
    const moon = SATELLITES.find(s => entryOf(s) === targetSelect.value);
    if (moon) {
      // Not a vessel to meet: the moon's own card has the way there.
      targetSelect.value = vessels.find(v => v.target)?.id ?? '';
      tiltView(focus === 'site');
      focus = 'system';
      wide = moon;
      extent = null;
      openPlace({kind: 'body', id: moon.id});
    } else {
      setTargetMoon(null);
      onTarget(targetSelect.value || null);
    }
  };
  clear.onclick = () => {
    setTargetMoon(null);
    onTarget(null);
  };
  let targetSignature = '';
  // Why the buttons of this panel are grey now.
  const targetNeed = document.createElement('small');
  targetNeed.className = 'mapNeed';
  // The next pass of the target, with every refresh of the map (0.4 ms): it counts down and never goes stale.
  const approachRows = mapRows([
      ['time', '最接近まで', '噴射しない場合に、次に最も近づくまでの時間'],
      ['distance', '最接近時の距離'],
      ['speed', '最接近時の相対速度']
    ]),
    approachNote = document.createElement('small'),
    burnRows = mapRows([
      ['time', '噴射後の最接近まで', '地図の案、または作成した予定どおりに噴射した場合。いまからの時間'],
      ['distance', '噴射後の最接近距離'],
      ['speed', '噴射後の相対速度', '噴射後の最接近のときの相対速度']
    ]),
    burnNote = document.createElement('small'),
    prediction = document.createElement('small');
  approachNote.className = burnNote.className = 'mapNeed';
  targetPanel.append(targetNeed, approachRows.element, approachNote, burnRows.element, burnNote);
  const speedText = (speed: number) => speed.toFixed(speed < 100 ? 2 : 1) + ' m/s';
  /** Writes one approach; returns the pass the map marks, null when there is none. */
  const showApproach = (
    rows: typeof approachRows,
    note: HTMLElement,
    now: number,
    from: string,
    find: () => NextApproach
  ): ClosestApproach | null => {
    let found: NextApproach | null = null,
      text = '';
    try {
      found = find();
    } catch (error) {
      text = '計算できません：' + (error instanceof Error ? error.message : String(error));
    }
    const at = found?.approach,
      pass = found?.kind === 'pass' ? found.approach : null;
    rows.set('time', pass ? untilText(pass.epoch - now) : '—');
    rows.set('distance', pass ? formatDistance(pass.distance) : '—');
    rows.set('speed', pass ? speedText(pass.speed) : '—');
    if (found && at) {
      const span = from + untilText(at.horizon);
      text = {
        pass: span + ' の範囲で計算',
        parting: span + ' は、いまより近づきません',
        closing: '次の最接近は ' + span + ' より先です（そのとき ' + formatDistance(at.distance) + '）',
        steady: span + ' は距離がほぼ変わりません'
      }[found.kind];
    }
    setText(note, text);
    return pass;
  };
  /** Why the approach of the own orbit cannot be computed, in terms of whose orbit it is; '' when it can. */
  const approachRefusal = (own: OrbitState, other: OrbitState, plan: MapBurn | null): string => {
    if (getFlight()?.landed) return '自機が地上にあります';
    if (own.bodyId !== other.bodyId) return '目標は別の天体を回っています';
    if (plan && plan.preview.orbit.universalTime < own.universalTime) return '予定時刻を過ぎています';
    for (const [who, orbit] of [
      ['自機の軌道', own],
      ['目標の軌道', other],
      ['噴射後の軌道', plan?.preview.orbit ?? own]
    ] as const) {
      if (orbit.energy >= 0) return who + 'が天体を離れます';
      if (orbit.periapsis <= orbit.body.atmosphereTop)
        return who + (orbit.body.atmosphereTop ? 'が大気か地表を通ります' : 'が地表を通ります');
    }
    return '';
  };
  const followApproach = (own: OrbitState, target: MapVesselEntry | undefined, plan: MapBurn | null) => {
    const other = target && !target.stopped ? target.orbit : null,
      after = !!other && !!plan?.preview.burnVel && plan.preview.impulse.length() >= 0.5,
      known = (find: (orbit: OrbitState) => NextApproach, burnt: MapBurn | null) => () => {
        if (!other) throw Error('目標がありません');
        const refusal = approachRefusal(own, other, burnt);
        if (refusal) throw Error(refusal);
        return find(other);
      };
    approachRows.element.hidden = approachNote.hidden = !other;
    burnRows.element.hidden = burnNote.hidden = !after;
    encounter = other
      ? showApproach(
          approachRows,
          approachNote,
          own.universalTime,
          '噴射なしで、先の ',
          known(orbit => nextApproach(own, orbit), null)
        )
      : null;
    plannedEncounter = after
      ? showApproach(
          burnRows,
          burnNote,
          own.universalTime,
          '噴射から ',
          known(
            orbit =>
              plan?.base
                ? nextApproach(plan.preview.orbit, orbitAt(orbit, plan.preview.orbit.universalTime))
                : approachAfter(plan?.preview, orbit),
            plan
          )
        )
      : null;
  };
  const stopWhen = document.createElement('select');
  stopWhen.setAttribute('aria-label', '速度合わせの時点');
  for (const [value, name] of [
    ['closest', '最接近時'],
    ['timed', '最接近時 · 噴射時間補正'],
    ['now', '現在位置']
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    stopWhen.append(option);
  }
  targetPanel.append(stopWhen);
  const burnPower = document.createElement('select');
  burnPower.setAttribute('aria-label', '補正計算の噴射推力');
  for (const [value, label] of [
    ['0.1', '噴射 10%固定'],
    ['taper', '噴射 100→10→1%']
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    burnPower.append(option);
  }
  burnPower.title =
    '移送・速度合わせの時間補正に使用。マニューバ固定後の自動噴射へ推力・開始時刻・精密0.05m/sを引き継ぐ';
  targetPanel.append(burnPower);
  const burnOptions = () => ({burnThrottle: burnPower.value === 'taper' ? null : Number(burnPower.value)}),
    burnDescription = (burn: Pick<TransferBurnTiming, 'burnThrottle'>) =>
      burn.burnThrottle === null ? '100→10→1%' : Math.round(burn.burnThrottle * 100) + '%固定';
  const launchReadout = document.createElement('small');
  launchReadout.className = 'mapLaunchPlane';
  launchReadout.hidden = true;
  launchReadout.title =
    '地表の現在地点を固定地点として計算。目標の軌道面を通る時刻と慣性系の接線方位です。上昇時間・自転速度の補償・相手機との会合時刻は含みません';
  targetRows.element.after(launchReadout);
  const stopPlan = document.createElement('button');
  stopPlan.textContent = '速度合わせ案を作成';
  stopPlan.title =
    '選択した時点で相対速度を落とす単一の瞬間噴射案。位置は移動せず、既存マニューバへの追加ではありません';
  targetPanel.append(stopPlan, prediction);
  /**
   * The orbit a plan for the target starts from: the one the planner works on. Those timed for the engine, and
   * the one for this moment, are made for the craft as it is now.
   */
  const targetFrom = (present: boolean): {own: OrbitState; target: OrbitState | undefined} => {
    if (present) burns.fromPresent();
    const base = present ? null : burns.base(),
      target = vessels.find(v => v.target && !v.stopped)?.orbit;
    return base
      ? {own: base, target: target && orbitAt(target, base.universalTime)}
      : {own: orbitNow(), target};
  };
  stopPlan.onclick = () => {
    try {
      const from = targetFrom(stopWhen.value !== 'closest'),
        result: StopPlanResult =
          stopWhen.value === 'timed'
            ? timedRelativeStopPlan(
                flightNow(),
                mapVessels(flightNow()).find(v => v.id === targetSelect.value)?.orbit,
                burnOptions()
              )
            : relativeStopPlan(from.own, from.target, stopWhen.value),
        select = element(document, '#planLocation', 'select');
      select.value = result.location === 'now' ? 'now' : 'custom';
      if (result.location !== 'now') select.dataset.epoch = String(result.location.universalTime);
      if (result.burn) select.dataset.tolerance = '0.05';
      else delete select.dataset.tolerance;
      for (const [id, key] of [
        ['planDeltaV', 'prograde'],
        ['planNormal', 'normal'],
        ['planRadial', 'radial']
      ] as const)
        byId(id, 'input').value = String(Number(result.components[key].toFixed(6)));
      element(document, '#planEnabled', 'input').checked = true;
      element(document, '#mapPlanPanel', 'details').open = true;
      select.dispatchEvent(new Event('input', {bubbles: true}));
      rememberTimed(result);
      prediction.textContent =
        '計算時点の案 · Δv ' +
        result.deltaV.toFixed(1) +
        ' m/s · 噴射時の距離 ' +
        formatDistance(result.distance) +
        (result.burn
          ? ' · ' +
            burnDescription(result.burn) +
            ' · 開始を' +
            result.burn.offset.toFixed(2) +
            '秒前倒し · 噴射' +
            result.burn.duration.toFixed(2) +
            '秒'
          : '');
      prediction.title =
        '現在の無噴射軌道から作成。瞬間噴射直後の相対速度を0にする近似。位置の差とその後の重力差は残ります。時間補正は選択した噴射推力・精密0.05m/s停止';
    } catch (error) {
      prediction.textContent = error instanceof Error ? error.message : String(error);
    }
    draw();
  };
  const transferPanel = document.createElement('details'),
    transferSummary = document.createElement('summary');
  transferPanel.className = 'mapTransfer';
  transferSummary.textContent = '目標への移送';
  transferPanel.append(transferSummary);
  const transferDuration = document.createElement('select');
  transferDuration.setAttribute('aria-label', '移送の飛行時間');
  const automaticDuration = document.createElement('option');
  automaticDuration.value = 'auto';
  automaticDuration.textContent = '自動';
  transferDuration.append(automaticDuration);
  for (const minutes of [2, 5, 10, 20, 60]) {
    const option = document.createElement('option');
    option.value = String(minutes * 60);
    option.textContent = minutes + '分';
    transferDuration.append(option);
  }
  transferDuration.value = 'auto';
  const timedLabel = document.createElement('label'),
    timedInput = document.createElement('input');
  timedInput.type = 'checkbox';
  timedInput.setAttribute('aria-label', '噴射時間を補正');
  timedLabel.append(timedInput, document.createTextNode('噴射時間を補正'));
  timedLabel.title = '点火済み・スロットル0で計算。選択した噴射推力で、精密0.05m/sで停止する操作を仮定';
  const transferButton = document.createElement('button');
  transferButton.textContent = '移送案を作成';
  transferButton.title =
    '120秒後に出発。自動は1〜120分から大気を避ける案を探し、出発Δvと到着速度差の合計で選択。到着時の減速は別途必要';
  const transferResult = document.createElement('small');
  transferPanel.append(transferDuration, timedLabel, transferButton, transferResult);
  targetPanel.append(transferPanel);
  transferButton.onclick = () => {
    try {
      const from = targetFrom(timedInput.checked),
        options: RendezvousTransferOptions & BurnTimingOptions = {
          duration: transferDuration.value === 'auto' ? 'auto' : Number(transferDuration.value),
          ...burnOptions()
        },
        result: TransferPlanResult = timedInput.checked
          ? timedRendezvousTransfer(
              flightNow(),
              mapVessels(flightNow()).find(v => v.id === targetSelect.value)?.orbit,
              options
            )
          : rendezvousTransfer(from.own, from.target, options),
        select = element(document, '#planLocation', 'select');
      select.value = 'custom';
      select.dataset.epoch = String(result.epoch);
      if (result.burn) select.dataset.tolerance = '0.05';
      else delete select.dataset.tolerance;
      for (const [id, key] of [
        ['planDeltaV', 'prograde'],
        ['planNormal', 'normal'],
        ['planRadial', 'radial']
      ] as const)
        byId(id, 'input').value = String(Number(result.components[key].toFixed(6)));
      element(document, '#planEnabled', 'input').checked = true;
      element(document, '#mapPlanPanel', 'details').open = true;
      select.dispatchEvent(new Event('input', {bubbles: true}));
      rememberTimed(result);
      prediction.textContent = '';
      transferResult.textContent =
        result.duration / 60 +
        '分案 · 出発 Δv ' +
        result.deltaV.toFixed(1) +
        ' m/s · 到着速度差 ' +
        result.arrivalSpeed.toFixed(1) +
        ' m/s · 目標外側100m' +
        (result.burn
          ? ' · ' +
            burnDescription(result.burn) +
            ' · 開始を' +
            result.burn.offset.toFixed(2) +
            '秒前倒し · 噴射' +
            result.burn.duration.toFixed(2) +
            '秒'
          : '');
      transferResult.title =
        '計算時点の瞬間噴射案。出発UT ' +
        result.epoch.toFixed(1) +
        '、到着UT ' +
        result.arrivalTime.toFixed(1) +
        (result.burn
          ? '。選択した噴射推力、精密0.05m/s停止。姿勢・操作遅れによる誤差は残ります'
          : '。2分後の出発を仮定。噴射時間による誤差は含まない');
    } catch (error) {
      transferResult.textContent = error instanceof Error ? error.message : String(error);
    }
    draw();
  };
  overlay.addEventListener('input', e => {
    const targetId = e.target instanceof Element ? e.target.id : '';
    if (!['planEnabled', 'planLocation', 'planDeltaV', 'planNormal', 'planRadial'].includes(targetId)) return;
    timedBinding.clear();
    transferResult.textContent = '';
  });
  const status = document.createElement('span');
  status.id = 'mapScale';
  status.title = '画面の中心から端までの距離';
  toolbar.append(status);
  canvas.title =
    'ドラッグ・矢印キーで回転 · ホイール・PageUp/PageDownで拡大縮小 · 天体をダブルクリックで中心へ · 軌道クリックでマニューバ · 噴射の印をドラッグで軌道に沿って移動・色付きの丸でΔv調整（Shiftで微調整） · Tab / Shift+Tabで天体と機体を順に表示（Enterでボタンへ、Escで地図へ戻る） · 他の機体をクリックで選択（[ ] で順に選択）：操縦の切り替え・目標・中心表示・名前の変更 · 「◆ 機体」をクリックで操縦中の機体の名前';
  // The card of the selected vessel, next to its marker: who it is, where, and what can be done with it.
  // Its buttons are made once and only relabelled, so a press is never lost to a rebuild.
  const card = document.createElement('div'),
    cardName = document.createElement('strong'),
    cardCraft = nameField(onRename),
    cardSituation = document.createElement('small'),
    cardSwitch = document.createElement('button'),
    cardReason = document.createElement('small'),
    cardPilot = document.createElement('small'),
    cardTarget = document.createElement('button'),
    cardFocus = document.createElement('button'),
    cardChoices = document.createElement('div');
  card.className = 'mapVesselCard';
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', '選択した機体');
  card.hidden = true;
  cardSwitch.className = 'primary';
  cardSwitch.textContent = 'この機体へ切り替える';
  cardReason.className = 'mapVesselRefusal';
  cardPilot.className = 'mapVesselRefusal';
  cardFocus.textContent = 'ここを中心に表示';
  cardChoices.className = 'mapVesselChoices';
  card.append(
    cardName,
    cardCraft.element,
    cardSituation,
    cardSwitch,
    cardReason,
    cardPilot,
    cardTarget,
    cardFocus,
    cardChoices
  );
  overlay.append(card);
  // The card of a place: the Moon (how to go there), or a point of the orbit (how to be there soon).
  const placeCard = document.createElement('div'),
    placeName = document.createElement('strong'),
    placeCraft = nameField(onRename),
    placeText = document.createElement('small'),
    placeReason = document.createElement('small'),
    placePass = document.createElement('small'),
    placePlan = document.createElement('button'),
    placeHome = document.createElement('button'),
    placeHomeWhy = document.createElement('small'),
    placeWarp = document.createElement('button'),
    placeWhy = document.createElement('small'),
    placeFocus = document.createElement('button');
  placeCard.className = 'mapVesselCard mapPlaceCard';
  placeCard.setAttribute('role', 'group');
  placeCard.setAttribute('aria-label', '選択した場所');
  placeCard.hidden = true;
  placePlan.className = 'primary';
  placeWhy.className = 'mapVesselRefusal';
  placeFocus.textContent = 'ここを中心に表示';
  placeCard.append(
    placeName,
    placeCraft.element,
    placeText,
    placeReason,
    placePass,
    placePlan,
    placeWhy,
    placeHome,
    placeHomeWhy,
    placeWarp,
    placeFocus
  );
  overlay.append(placeCard);
  /** The moon whose card is open. */
  const placeMoon = () => (place?.kind === 'body' ? satelliteById(place.id) : null);
  /** The plane of a moon that is chosen is the one to match, unless a vessel is the target. */
  const matchPlane = () => {
    const moon = placeMoon();
    if (moon && !vessels.some(v => v.target)) setTargetMoon(moon);
  };
  /** `passing`: the card is looked at and nothing of the plan changes. */
  const openPlace = (to: MapPlace | null, passing = false) => {
    place = to;
    placeNote = homeNote = '';
    if (to) {
      selected = null;
      choices = [];
    }
    if (!passing) matchPlane();
    draw();
  };
  placePlan.onclick = () => {
    // (A card that Tab has opened has not chosen its moon yet.)
    matchPlane();
    placeNote = moonWay.make(true, undefined, placeMoon() ?? undefined);
    draw();
  };
  placeHome.onclick = () => {
    homeNote = moonWay.make(true, 'return');
    draw();
  };
  placeFocus.onclick = () => {
    if (place?.kind !== 'body' && place?.kind !== 'craft') return;
    focus = place.kind === 'craft' ? 'craft' : place.id;
    extent = null;
    draw();
  };
  /** The edge of the Moon's sphere of influence as the warp's goal, on the way in or out; null on neither. */
  const moonGoal = (): (WarpPoint & {label: string}) | null => {
    const leaving = getFlight()?.landed ? null : leavingWarp(orbitNow());
    if (leaving) return {label: edgeWords(orbitNow().body).warp, ...leaving};
    const step = moonWay.step(),
      arrival = step?.arrival,
      about = (text: string) => named(text, step?.moon);
    return arrival == null
      ? null
      : {
          label: about(MOON_WARP),
          event: about('モナカの重力圏まで'),
          universalTime: arrival + 5,
          lead: 0,
          reached: about('モナカの重力圏に入りました：1倍へ戻しました')
        };
  };
  /** The point of the open card, or the Moon. */
  const placeGoal = (): WarpPoint | null =>
    place?.kind === 'point'
      ? {event: place.event, universalTime: place.epoch}
      : place?.kind === 'body'
        ? moonGoal()
        : null;
  placeWarp.onclick = () => {
    warpToPoint(warpingToPoint() ? null : placeGoal());
    placeWarp.blur();
    draw();
  };
  /** The plan that burns next. */
  const planned = () => [burn, ...standing].find(b => b?.kind === 'plan' && b.index === 0) ?? null;
  /** Why the warp to `time` cannot start; '' when it can. */
  const warpRefusal = (time: number, lead: number): string => {
    const pilot = autopilotStatus(),
      plan = planned(),
      now = orbitNow().universalTime;
    return getFlight()?.landed
      ? '地上にいます'
      : pilot
        ? '「' + pilot.name + '」が操縦中です。待つ間の加速は、時間倍率の横の「自動」です'
        : plan && plan.preview.orbit.universalTime > now && plan.preview.orbit.universalTime < time
          ? plan.number
            ? 'その前に噴射の予定があります。マニューバ ' +
              plan.number +
              ' を選び、「噴射前まで加速」を使ってください'
            : 'その前に噴射の予定があります。マニューバの「噴射前まで加速」を使ってください'
          : time - now <= lead + 1
            ? 'まもなく着きます'
            : '';
  };
  /** The same warp for the panel of the Moon: null when there is nothing to warp to. */
  const moonWarp = (): MoonWarp | null => {
    const goal = moonGoal(),
      warping = !!warpingToPoint();
    return (
      goal && {
        label: warping ? '加速をやめる' : goal.label,
        refusal: warping ? '' : warpRefusal(goal.universalTime, 0),
        press: () => {
          warpToPoint(warping ? null : goal);
          draw();
        }
      }
    );
  };
  const showPlace = (at: {x: number; y: number; aside: number} | null) => {
    // A phone's open sheet is all there is room for; it says the same.
    const covered =
      document.body.classList.contains('touch') && !!overlay.querySelector('.mapReadings>details[open]');
    placeCard.hidden = !place || !at || covered;
    if (placeCard.hidden || place?.kind !== 'craft') placeCraft.leave();
    if (!place || !at || covered) return;
    placeCraft.element.hidden = place.kind !== 'craft';
    placeName.hidden = place.kind === 'craft';
    if (place.kind === 'craft') {
      const f = getFlight(),
        own = orbitNow();
      for (const e of [placePass, placePlan, placeWhy, placeHome, placeHomeWhy, placeWarp]) e.hidden = true;
      if (f) placeCraft.show(f.vesselId, playerName(f.vesselName) || '機体');
      setText(
        placeText,
        '操縦中 · ' +
          vesselSituation({
            orbit: own,
            landed: !!f?.landed,
            crashed: !!f?.crashed,
            place: f?.landed ? standsIn(f) : ''
          })
      );
      placeFocus.hidden = focus === 'craft';
      putCard(placeCard, at, at.aside);
      return;
    }
    const o = orbitNow(),
      now = o.universalTime,
      goal = placeGoal(),
      warping = !!goal && !!warpingToPoint(),
      refusal = !goal || warping ? '' : warpRefusal(goal.universalTime, goal.lead ?? POINT_LEAD);
    let why = refusal;
    placeWarp.hidden = !goal;
    placeWarp.disabled = !!refusal;
    const back = place.kind === 'body' ? moonWay.home() : null;
    placeHome.hidden = !back || back.planned;
    placeHomeWhy.hidden = !back;
    if (back) {
      setText(placeHome, back.action);
      placeHome.disabled = !!back.refusal;
      if (back.refusal || back.planned) homeNote = '';
      setText(placeHomeWhy, homeNote || (back.planned ? moonWay.words() : back.refusal || back.note));
      placeHomeWhy.classList.toggle('mapVesselRefusal', !!(homeNote || back.refusal));
    }
    if (place.kind === 'point') {
      placeReason.hidden = true;
      setText(placeName, place.name);
      setText(placeText, 'あと ' + untilText(place.epoch - now));
      placePass.hidden = placePlan.hidden = placeFocus.hidden = true;
      setText(placeWarp, warping ? '加速をやめる' : 'ここまで加速（' + POINT_LEAD + '秒前で止まる）');
    } else {
      const moon = placeMoon(),
        body = bodyById(place.id),
        step = moonWay.step(true, moon ?? undefined),
        // Of several burns the one that goes there: the next is flown at the Moon.
        way = [burn, ...standing].find(b => b && passAhead(b.preview.orbit)?.enter != null) ?? burn,
        shown = way && (way.preview.deltaV ?? 0) >= 0.5 ? way : null,
        pass = shown ? passAhead(shown.preview.orbit) : passAhead(o);
      setText(placeName, body.name);
      placeReason.hidden = !moon;
      setText(placeReason, moon?.reason ?? '');
      setText(
        placeText,
        '地表までの距離 ' +
          formatDistance(
            Math.max(0, o.r.clone().add(o.center).distanceTo(bodyState(body, now).position) - body.radius)
          ) +
          (moon && o.bodyId === moon.parent
            ? named(' · モナカの軌道の高さ ', moon) + altitudeText(moon.orbitRadius - PRIMARY.radius)
            : '')
      );
      placePass.hidden = !pass || pass.body !== moon;
      if (pass)
        setText(
          placePass,
          (!shown
            ? 'いまの軌道の最接近：'
            : shown.kind === 'draft'
              ? '案の最接近：'
              : 'マニューバの最接近：') +
            passText(pass) +
            '（あと ' +
            untilText(pass.time - now) +
            '）'
        );
      placeFocus.hidden = focus === place.id;
      placePlan.hidden = !step || step.planned;
      if (step) {
        placePlan.disabled = !!step.refusal;
        setText(
          placePlan,
          step.action + (planned() && !step.refusal && !step.adds ? '（今のマニューバを置き換える）' : '')
        );
        if (step.refusal || step.planned) placeNote = '';
        why = step.planned ? moonWay.words() : placeNote || step.refusal || refusal || step.note;
        placeWhy.classList.toggle('mapVesselRefusal', !step.planned && !!(placeNote || step.refusal));
      }
      setText(placeWarp, warping ? '加速をやめる' : (moonGoal()?.label ?? named(MOON_WARP, moon)));
    }
    if (place.kind === 'point') placeWhy.classList.add('mapVesselRefusal');
    setText(placeWhy, why);
    placeWhy.hidden = !why;
    putCard(placeCard, at, place.kind === 'point' ? HANDLE_REACH + 30 : at.aside);
  };
  // While a burn point is asked for: what to do, over the map (shown by body.map-picking).
  const pickHint = document.createElement('div');
  pickHint.className = 'mapPickHint';
  pickHint.setAttribute('role', 'status');
  pickHint.textContent = '軌道上をクリックして噴射地点を指定してください';
  // What each drawn line is; only the lines on the map now.
  const legend = document.createElement('div');
  legend.className = 'mapLegend';
  legend.setAttribute('role', 'group');
  legend.setAttribute('aria-label', '線の見方');
  overlay.append(pickHint, legend);
  const showLegend = (lines: readonly (readonly [color: string, style: string, name: string])[]) => {
    if (!signatureChanged(legend, JSON.stringify(lines))) return;
    legend.replaceChildren(
      ...lines.map(([color, style, name]) => {
        const item = document.createElement('span'),
          swatch = document.createElement('i');
        if (style === 'dot') {
          swatch.className = 'dot';
          swatch.style.background = color;
        } else if (style.startsWith('dash:')) {
          // The very line of the map, twice as long as its pattern at the least.
          const dash = style.slice(5).split(',').map(Number);
          let at = 0;
          const stops = dash.map((n, i) => {
            const from = at;
            at += n;
            return (i % 2 ? 'transparent ' : color + ' ') + from + 'px ' + at + 'px';
          });
          swatch.className = 'dash';
          swatch.style.background = 'repeating-linear-gradient(90deg,' + stops.join(',') + ')';
        } else swatch.style.borderTop = (style === 'band' ? '7px solid ' : '2px ' + style + ' ') + color;
        item.append(swatch, name);
        return item;
      })
    );
  };
  // Its size can change after it was placed (the English text is put in afterwards): place it again.
  new ResizeObserver(() => {
    if (!card.hidden) draw();
  }).observe(card);
  new ResizeObserver(() => {
    if (!placeCard.hidden) draw();
  }).observe(placeCard);
  // The on-screen keyboard comes and goes: the card with the name being typed stays above it.
  window.visualViewport?.addEventListener('resize', () => {
    if (!card.hidden || !placeCard.hidden) draw();
  });
  const select = (id: string | null, among: string[] = []) => {
    selected = id;
    choices = id ? [] : among;
    place = null;
    draw();
  };
  cardSwitch.onclick = () => {
    if (selected) onSwitch(selected, cardSwitch);
  };
  cardTarget.onclick = () => {
    const v = vessels.find(x => x.id === selected);
    if (v) onTarget(v.target ? null : v.id);
  };
  cardFocus.onclick = () => {
    if (!selected) return;
    focus = 'vessel:' + selected;
    extent = null;
    draw();
  };
  const showCard = (points: ReadonlyMap<string, {x: number; y: number}>) => {
    const v = vessels.find(x => x.id === selected),
      listed = choices.flatMap(id => vessels.filter(x => x.id === id)),
      // As with the card of a place: a phone's open sheet is all there is room for.
      covered =
        document.body.classList.contains('touch') && !!overlay.querySelector('.mapReadings>details[open]'),
      anchor = covered ? undefined : points.get(v?.id ?? listed[0]?.id ?? '');
    card.hidden = !anchor;
    if (!anchor || !v) cardCraft.leave();
    if (!anchor) return;
    cardName.hidden = !!v;
    cardCraft.element.hidden = !v;
    for (const e of [cardSituation, cardSwitch, cardReason, cardPilot, cardTarget, cardFocus]) e.hidden = !v;
    cardChoices.hidden = !!v;
    if (v) {
      const actions = vesselActions(v);
      cardCraft.show(v.id, v.name, vessels.indexOf(v) + 1 + '. ');
      setText(cardSituation, vesselSituation(v));
      cardSwitch.disabled = !actions.switchTo.enabled;
      cardReason.hidden = actions.switchTo.enabled;
      setText(cardReason, actions.switchTo.reason);
      // Taking another vessel ends an autopilot: said before the press.
      const pilot = actions.switchTo.enabled ? autopilotStatus() : null;
      cardPilot.hidden = !pilot;
      setText(cardPilot, pilot ? '切り替えると「' + pilot.name + '」は止まります' : '');
      setText(cardTarget, actions.target === 'clear' ? '目標解除' : '目標にする');
    } else {
      setText(cardName, '重なっている機体');
      const signature = listed.map(x => x.id + ':' + x.name).join('|');
      if (cardChoices.dataset.signature !== signature) {
        cardChoices.dataset.signature = signature;
        cardChoices.replaceChildren(
          ...listed.map(x => {
            const b = document.createElement('button');
            b.textContent = vessels.indexOf(x) + 1 + '. ' + x.name;
            b.onclick = () => select(x.id);
            return b;
          })
        );
      }
    }
    putCard(card, anchor, 18);
    const rect = canvas.getBoundingClientRect();
    // Where the marker is on the page, for tools that drive the map.
    card.dataset.marker = Math.round(rect.left + anchor.x) + ',' + Math.round(rect.top + anchor.y);
  };
  /** Beside the marker, flipped to the other side or pushed back where the map ends. */
  const putCard = (e: HTMLElement, anchor: {x: number; y: number}, aside: number) => {
    const rect = canvas.getBoundingClientRect(),
      host = overlay.getBoundingClientRect(),
      cw = e.offsetWidth,
      // The whole of it, also where it stands lowered.
      ch = e.scrollHeight + e.offsetHeight - e.clientHeight,
      x = rect.left - host.left + anchor.x,
      y = rect.top - host.top + anchor.y,
      // Clear of the panels on the right where the map is wide enough: rather under the marker than on the
      // other side, over the orbits.
      wide = host.width > 1100,
      free = host.width - 8 - (wide ? FRAME.right : 0),
      right = x + aside + cw <= free ? x + aside : null,
      beside = right ?? (!wide && x - aside - cw >= 8 ? x - aside - cw : null),
      // On a narrow screen neither side has room: under the marker, or over it near the lower edge.
      left = beside ?? Math.min(free - cw, x - cw / 2),
      below = aside + 8,
      top = beside !== null ? y - ch / 2 : y + below + ch <= host.height - 8 ? y + below : y - below - ch;
    const field = e.querySelector<HTMLElement>('.nameField input:not([hidden])')?.getBoundingClientRect(),
      strip = element(overlay, '.mapTimeStrip', 'div').getBoundingClientRect(),
      view = window.visualViewport,
      seen = Math.min(host.height, view ? view.offsetTop + view.height - host.top : Infinity),
      need = field && field.bottom - e.getBoundingClientRect().top + e.scrollTop,
      wanted = {
        left: Math.max(8, Math.min(host.width - cw - 8, left)),
        top: Math.max(70, Math.min(host.height - ch - 8, top)),
        width: cw,
        height: ch
      },
      fitted = fitCard(
        wanted,
        {left: 8, top: 8, right: host.width - 8, bottom: seen - 8},
        cardObstacles(host),
        {x, y},
        Math.max(96, need ?? 0)
      ),
      put =
        fitted ??
        clearCard(
          wanted,
          {
            width: host.width,
            bottom: seen,
            strip: strip.width
              ? {
                  left: strip.left - host.left,
                  top: strip.top - host.top,
                  right: strip.right - host.left,
                  bottom: strip.bottom - host.top
                }
              : null
          },
          need
        );
    e.style.left = put.left + 'px';
    e.style.top = put.top + 'px';
    e.style.maxHeight = fitted && fitted.height < ch ? fitted.height + 'px' : '';
  };
  /** What a card on the map must not cover. */
  const cardObstacles = (host: DOMRect): ScreenBox[] =>
    [
      ...overlay.querySelectorAll<HTMLElement>(
        '.mapToolbar,#closeOrbitMap,.mapTimeStrip,.mapReadings>details,.mapTargets,#mapThrottle>button,' +
          '#mapFlightState,#orbitCaution,.mapLegend>span,#groundHint:not([hidden])'
      ),
      ...document.querySelectorAll<HTMLElement>('#autopilotBar:not([hidden])')
    ].flatMap(o => {
      const r = o.getBoundingClientRect();
      return r.width && r.height
        ? [
            {
              left: r.left - host.left,
              top: r.top - host.top,
              right: r.right - host.left,
              bottom: r.bottom - host.top
            }
          ]
        : [];
    });
  // Touch: two fingers pinch-zoom like the wheel, a double tap re-centres like dblclick.
  const pinch = new Pinch(),
    doubleTap = new DoubleTap();
  let lastPointerType = '';
  const cancelDrag = () => {
    const taken = drag?.moved && (drag.handle || drag.node) ? drag.burn : null;
    drag = null;
    if (taken)
      burns.change(
        taken.kind,
        {
          components: taken.components,
          ...(taken.kind === 'plan' ? {universalTime: taken.universalTime} : {})
        },
        taken.index
      );
  };
  /** The pointer is on the node of the burn that can be moved. */
  const onNode = (x: number, y: number, pointerType: string) =>
    !!burn && !!nodeAt && Math.hypot(nodeAt.x - x, nodeAt.y - y) < hitRadius(NODE_RADIUS, pointerType);
  /**
   * The time of the point of orbit `track` nearest to (x, y) on screen. Where two parts of the orbit
   * run side by side there, the one nearer in time to `near` (the node stays on its side).
   */
  const orbitEpochAt = (x: number, y: number, near: number, track: number): number | null => {
    const o = tracks.get(track);
    if (!o) return null;
    const hits = orbitHits.filter(p => p.track === track),
      found = hits.map((p, i) => {
        // Between two drawn points the nearest one lies on the line that joins them.
        const next = hits[i + 1];
        let point = p.point,
          d = Math.hypot(p.x - x, p.y - y);
        if (next && next.index === p.index + 1) {
          const dx = next.x - p.x,
            dy = next.y - p.y,
            t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1))),
            to = Math.hypot(p.x + dx * t - x, p.y + dy * t - y);
          if (to < d) {
            d = to;
            point = p.point.clone().lerp(next.point, t);
          }
        }
        return {point, d};
      }),
      nearest = Math.min(...found.map(p => p.d));
    let best: number | null = null,
      gap = Infinity;
    for (const p of found) {
      if (p.d > nearest + 0.5) continue;
      try {
        // A later plan may stand some turns on: it keeps the turn it is on.
        const first = mapPointEpoch(o, p.point),
          epoch =
            track > 0 && Number.isFinite(o.period)
              ? first + Math.max(0, Math.round((near - first) / o.period)) * o.period
              : first;
        if (Math.abs(epoch - near) < gap) {
          gap = Math.abs(epoch - near);
          best = epoch;
        }
      } catch {}
    }
    return best;
  };
  /**
   * A burn asked for on the orbit: a draft of 0 m/s there. Only while the planner waits for the point of a
   * burn typed into it, that burn is kept.
   */
  const draftAt = (location: string, epoch: number | undefined, track: number) => {
    const at =
      epoch ??
      (location === 'apoapsis' || location === 'periapsis'
        ? orbitNow().universalTime + (apsisPlan(orbitNow())[location]?.time ?? 0)
        : orbitNow().universalTime);
    burns.draftOn(track, at);
    const select = element(document, '#planLocation', 'select');
    if (!document.body.classList.contains('map-picking'))
      for (const id of Object.keys(COMPONENTS)) byId(id, 'input').value = '0';
    select.value = location;
    if (epoch !== undefined) select.dataset.epoch = String(epoch);
    delete select.dataset.tolerance;
    element(document, '#planEnabled', 'input').checked = true;
    element(document, '#mapPlanPanel', 'details').open = true;
    select.dispatchEvent(new Event('input', {bubbles: true}));
  };
  const touchUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') pinch.up(e.pointerId);
  };
  /** The handle under the pointer: the nearest one, where two come close. */
  const handleAt = (x: number, y: number, pointerType: string) =>
    handles
      .map(h => ({h, d: Math.hypot(h.x - x, h.y - y)}))
      .filter(({d}) => d < hitRadius(HANDLE_RADIUS + 1, pointerType))
      .sort((a, b) => a.d - b.d)[0]?.h;
  /** The label of an apsis, a node of the target's plane or the Moon under the pointer: it stands for its marker. */
  const labelAt = (x: number, y: number): string | null =>
    labelHits.find(b => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)?.key ?? null;
  /** The craft in control under the pointer, where a burn could only be put at this very moment. */
  const onCraft = (x: number, y: number, pointerType: string): boolean =>
    focusHits.some(p => p.focus === 'craft' && Math.hypot(p.x - x, p.y - y) < hitRadius(8, pointerType));
  const labelledMoon = (key: string | null): Satellite | null =>
    key?.startsWith('body:') ? satelliteById(key.slice(5)) : null;
  /** The place of a body's ground under (x, y), as the last draw showed it. */
  let groundAt: (x: number, y: number) => SurfacePoint | null = () => null;
  /** The body under the pointer that has a card now: the Moon, and from there the planet. */
  const onBody = (x: number, y: number, pointerType: string): CelestialBodyId | null => {
    const hit = focusHits.find(
      p =>
        (satelliteById(p.focus) || (p.focus === PRIMARY.id && satelliteById(current?.bodyId))) &&
        Math.hypot(p.x - x, p.y - y) <= Math.max(p.radius, hitRadius(12, pointerType))
    );
    return hit ? (satelliteById(hit.focus)?.id ?? PRIMARY.id) : null;
  };
  /** The card of a point of the orbit, for a press on its marker, its label or the orbit. */
  const pointPlace = (key: string): MapPlace | null => {
    if (key === 'apoapsis' || key === 'periapsis')
      return {kind: 'point', ...POINTS[key], apsis: key, epoch: 0};
    if (!key.startsWith('epoch:')) return null;
    const node = relativeOrbitPlane(orbitNow(), vessels.find(v => v.target && !v.stopped)?.orbit)?.nodes.find(
      n => n.epoch !== null && Math.abs(n.epoch - Number(key.slice(6))) < 5
    );
    return {
      kind: 'point',
      ...(node ? POINTS[node.label] : {name: 'この地点', event: 'この地点まで'}),
      apsis: null,
      epoch: Number(key.slice(6))
    };
  };
  canvas.addEventListener('pointerdown', e => {
    lastPointerType = e.pointerType;
    if (e.pointerType === 'touch') {
      const rect = canvas.getBoundingClientRect();
      if (pinch.down(e.pointerId, e.clientX - rect.left, e.clientY - rect.top, extent)) {
        cancelDrag();
        doubleTap.reset();
      }
      if (pinch.count > 1) return;
    }
    const rect = canvas.getBoundingClientRect(),
      handle = handleAt(e.clientX - rect.left, e.clientY - rect.top, e.pointerType),
      grip = !handle && e.button === 0 && onNode(e.clientX - rect.left, e.clientY - rect.top, e.pointerType);
    pointer = {x: e.clientX - rect.left, y: e.clientY - rect.top};
    if (e.button !== 0 && e.button !== 2) return;
    drag = {
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      x0: e.clientX,
      y0: e.clientY,
      pointerType: e.pointerType,
      moved: false,
      handle: e.button === 0 ? handle : null,
      pull: {x: 0, y: 0},
      node: grip,
      burn:
        (handle || grip) && burn?.components
          ? {
              kind: burn.kind,
              components: {...burn.components},
              universalTime: burn.preview.orbit.universalTime,
              index: burn.index
            }
          : null
    };
    if (handle || grip) canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') {
      const rect = canvas.getBoundingClientRect(),
        zoomed = pinch.move(e.pointerId, e.clientX - rect.left, e.clientY - rect.top);
      if (zoomed !== null) {
        extent = zoomed;
        fitted = false;
        draw();
        return;
      }
    }
    if (!drag) {
      // The mouse over another vessel's marker shows its name.
      if (e.pointerType === 'mouse') {
        const rect = canvas.getBoundingClientRect(),
          x = e.clientX - rect.left,
          y = e.clientY - rect.top,
          grip = handleAt(x, y, 'mouse'),
          overHandle = grip ? grip.id + grip.sign : null,
          onBurn = !grip && onNode(x, y, 'mouse'),
          over = pickVessels(vesselMarkers(), x, y, hitRadius(22, 'mouse'))[0] ?? null,
          near = crowdedAt !== null && Math.hypot(crowdedAt.x - x, crowdedAt.y - y) < CROWDED + 20;
        pointer = {x, y};
        // On the orbit a press sets the burn point there.
        const pickable =
          !!over ||
          labelAt(x, y) !== null ||
          onCraft(x, y, 'mouse') ||
          onBody(x, y, 'mouse') !== null ||
          markers.some(m => Math.hypot(m.x - x, m.y - y) < 22) ||
          orbitHits.some(p => Math.hypot(p.x - x, p.y - y) < 14);
        canvas.style.cursor = grip || (onBurn && burn?.components) ? 'grab' : pickable ? 'pointer' : '';
        if (
          over !== hover ||
          overHandle !== hoverHandle ||
          near !== nearCraft ||
          onBurn !== overNode ||
          // Its text follows the time to the burn.
          onBurn
        ) {
          overNode = onBurn;
          hover = over;
          hoverHandle = overHandle;
          nearCraft = near;
          draw();
        }
      }
      return;
    }
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.moved ||= isDrag(e.clientX - drag.x0, e.clientY - drag.y0, drag.pointerType);
    // The card of an orbit point stays behind when the burn slides away from it: it goes.
    if (drag.node && drag.moved && place?.kind === 'point') openPlace(null);
    if (drag.handle || drag.node) {
      const taken = drag.burn;
      // A node that cannot be changed stays; the map does not turn under it either.
      if (!taken || !drag.moved) return;
      if (drag.handle) {
        const key = COMPONENTS[drag.handle.id];
        if (!key) return;
        drag.pull = {x: dx, y: dy};
        const others = Object.values(COMPONENTS)
          .filter(other => other !== key)
          .map(other => taken.components[other]);
        burns.change(
          taken.kind,
          {
            components: {
              ...taken.components,
              [key]: Number(
                draggedComponent(taken.components[key], dx, dy, drag.handle, others, e.shiftKey).toFixed(2)
              )
            },
            ...(taken.kind === 'plan' ? {universalTime: taken.universalTime} : {})
          },
          taken.index
        );
        return;
      }
      const rect = canvas.getBoundingClientRect();
      pointer = {x: e.clientX - rect.left, y: e.clientY - rect.top};
      const epoch = orbitEpochAt(
        pointer.x,
        pointer.y,
        burn?.preview.orbit.universalTime ?? taken.universalTime,
        taken.index
      );
      if (epoch !== null)
        burns.change(taken.kind, {components: taken.components, universalTime: epoch}, taken.index);
      return;
    }
    // A press that has not left the click slop turns nothing: it is still a click on what is under it.
    if (!drag.moved) return;
    yaw += dx * 0.006;
    pitch = T.MathUtils.clamp(pitch + dy * 0.006, -MAP_KEYS.pitchLimit, MAP_KEYS.pitchLimit);
    drag.x = e.clientX;
    drag.y = e.clientY;
    draw();
  });
  canvas.addEventListener('pointerup', e => {
    touchUp(e);
    if (e.pointerType === 'touch') {
      const rect = canvas.getBoundingClientRect();
      if (!drag || drag.moved) doubleTap.reset();
      else if (doubleTap.tap(e.timeStamp, e.clientX - rect.left, e.clientY - rect.top)) {
        recenter(e.clientX - rect.left, e.clientY - rect.top, hitRadius(12, 'touch'));
        drag = null;
        return;
      }
    }
    if (drag?.handle || drag?.node) {
      // A click on the plan's node folds its handles away, or brings them back.
      if (drag.node && !drag.moved && burn?.kind === 'plan') folded = !folded;
      drag = null;
      canvas.style.cursor = '';
      draw();
      return;
    }
    if (drag && drag.button === 0 && !drag.moved && pickingGround()) {
      const rect = canvas.getBoundingClientRect(),
        point = groundAt(e.clientX - rect.left, e.clientY - rect.top);
      drag = null;
      if (point) groundPicked(point);
      draw();
      return;
    }
    if (drag && drag.button === 0 && !drag.moved) {
      const rect = canvas.getBoundingClientRect(),
        hit = markers
          .map(m => ({...m, d: Math.hypot(m.x - (e.clientX - rect.left), m.y - (e.clientY - rect.top))}))
          .filter(m => m.d < hitRadius(22, e.pointerType))
          // The node over an apsis: the plan that exists is what is pointed at.
          .sort(
            (a, b) => a.d - (a.key.startsWith('node:') ? 3 : 0) - (b.d - (b.key.startsWith('node:') ? 3 : 0))
          )[0];
      // The label of the craft in control stands clear of every marker: a finger on it means that craft, also
      // where another flies close by.
      if (labelAt(e.clientX - rect.left, e.clientY - rect.top) === CRAFT) {
        openPlace({kind: 'craft'});
        drag = null;
        return;
      }
      // Another vessel: select it (its card offers the switch, the target and the focus). Overlapping
      // markers are offered as a list. A click anywhere else puts the selection away first.
      if (hit?.key?.startsWith('vessel:')) {
        const ids = pickVessels(
          vesselMarkers(),
          e.clientX - rect.left,
          e.clientY - rect.top,
          hitRadius(22, e.pointerType)
        );
        // Listed in the order of their numbers, whichever is a pixel nearer.
        if (ids.length > 1)
          select(
            null,
            vessels.map(v => v.id).filter(id => ids.includes(id))
          );
        else select(hit.key.slice(7));
        drag = null;
        return;
      }
      if (selected || choices.length) {
        select(null);
        if (!hit) {
          drag = null;
          return;
        }
      }
      const pressX = e.clientX - rect.left,
        pressY = e.clientY - rect.top,
        label = hit
          ? null
          : (labelAt(pressX, pressY) ?? (onCraft(pressX, pressY, e.pointerType) ? CRAFT : null));
      if (hit?.key.startsWith('node:')) {
        burns.leaveDraft();
        burns.select(Number(hit.key.slice(5)));
        openPlace(null);
        drag = null;
        return;
      }
      // An apsis or a node of the target's plane: its marker puts a draft there, and it or its label opens
      // the card with the warp to it. A press on the label alone makes no draft.
      if (hit?.key.startsWith('epoch:')) draftAt('custom', Number(hit.key.slice(6)), 0);
      else if (hit) draftAt(hit.key, undefined, 0);
      if (hit ?? label) {
        const moon = labelledMoon(label);
        openPlace(
          moon
            ? {kind: 'body', id: moon.id}
            : label === CRAFT
              ? {kind: 'craft'}
              : pointPlace(hit?.key ?? label ?? '')
        );
      } else {
        const x = pressX,
          y = pressY,
          near = orbitHits
            .map(p => ({...p, d: Math.hypot(p.x - x, p.y - y) + (p.hidden ? 6 : 0)}))
            .sort((a, b) => a.d - b.d)[0];
        if (near && near.d < hitRadius(14, e.pointerType)) {
          try {
            const epoch = mapPointEpoch(tracks.get(near.track) ?? orbitNow(), near.point);
            draftAt('custom', epoch, near.track);
            // The warp goes to a point of the orbit being flown only.
            if (near.track > 0) openPlace(null);
            else openPlace({kind: 'point', name: 'この地点', event: 'この地点まで', apsis: null, epoch});
          } catch (error) {
            element(document, '#mapPlanPanel', 'details').open = true;
            element(document, '#maneuverResult', 'p').textContent =
              error instanceof Error ? error.message : String(error);
          }
        } else {
          const id = onBody(x, y, e.pointerType);
          openPlace(id && {kind: 'body', id});
        }
      }
    }
    drag = null;
  });
  canvas.addEventListener('pointercancel', e => {
    touchUp(e);
    drag = null;
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    if (hover === null && hoverHandle === null && !nearCraft && !overNode) return;
    hover = hoverHandle = null;
    overNode = false;
    nearCraft = false;
    canvas.style.cursor = '';
    draw();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  const vesselMarkers = () =>
    markers.filter(m => m.key.startsWith('vessel:')).map(m => ({id: m.key.slice(7), x: m.x, y: m.y}));
  const recenter = (x: number, y: number, minRadius: number) => {
    const hit = focusHits
      .filter(p => Math.hypot(p.x - x, p.y - y) <= Math.max(p.radius, minRadius))
      .sort((a, b) => a.radius - b.radius)[0];
    if (hit) {
      focus = hit.focus;
      extent = null;
      draw();
    }
  };
  canvas.addEventListener('dblclick', e => {
    // A touch double tap is handled on pointerup; ignore the dblclick Chrome may synthesize from it.
    if (lastPointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    recenter(e.clientX - rect.left, e.clientY - rect.top, 0);
  });
  canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      extent = clampExtent((extent ?? 0) * Math.exp(e.deltaY * 0.001));
      fitted = false;
      draw();
    },
    {passive: false}
  );
  new ResizeObserver(() => draw()).observe(canvas);
  // Conic points live until the next draw (orbitHits keeps those of the own orbit), so each draw refills
  // the same vectors.
  const conicPoints: T.Vector3[] = [];
  let conicsTaken = 0;
  const conicPoint = () => (conicPoints[conicsTaken++] ??= new T.Vector3());
  /** The craft on screen while its orbit is too small for labels; null otherwise. */
  let crowdedAt: {x: number; y: number} | null = null;
  const labelMemory = new Map<string, number>();
  /** The panels over the map, in canvas px: no label goes under them. */
  const panelRects = (): MapRect[] => {
    const host = canvas.getBoundingClientRect(),
      out: MapRect[] = [];
    for (const e of [
      ...overlay.querySelectorAll(
        '.mapToolbar,#closeOrbitMap,.mapTimeStrip,.mapReadings>details,.mapTargets,#mapThrottle,.mapLegend,.mapVesselCard:not([hidden]),#orbitCaution'
      ),
      ...document.querySelectorAll('#autopilotBar:not([hidden])')
    ]) {
      const r = e.getBoundingClientRect();
      if (r.width && r.height)
        out.push({
          left: r.left - host.left,
          top: r.top - host.top,
          right: r.right - host.left,
          bottom: r.bottom - host.top
        });
    }
    return out;
  };
  function draw() {
    element(toolbar, '[data-focus=site]', 'button').textContent = selectedDeliverySite().name;
    // (Compared with the site, not with the text: the English display has another one.)
    if (siteChoice.dataset.site !== selectedDeliverySite().id) {
      siteChoice.dataset.site = selectedDeliverySite().id;
      siteChoice.text = selectedDeliverySite().name;
    }
    if (!current || overlay.hidden) return;
    const o = current,
      time = o.universalTime ?? 0,
      /** Where each body is, and the moon the map is centred on. */
      bodyAt = new Map<string, T.Vector3>(BODIES.map(b => [b.id, bodyState(b, time).position])),
      place3 = (id: string): T.Vector3 => bodyAt.get(id) ?? center,
      centred = satelliteById(focus),
      body = o.body,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const origin =
      focus === 'system' || focus === 'planet' || focus === 'site'
        ? center
        : centred || focus === SUN.id
          ? place3(focus)
          : focus === 'craft'
            ? o.r.clone().add(o.center)
            : focus === 'target'
              ? (vessels.find(v => v.target)?.position ?? o.center)
              : focus.startsWith('vessel:')
                ? (vessels.find(v => 'vessel:' + v.id === focus)?.position ?? o.center)
                : o.center;
    // A map centred on another vessel is sized to that vessel's orbit, as the default view is to ours.
    // By itself it follows an orbit that outgrows it (or the one a burn leads to), until the player zooms.
    const first = burn && (burn.preview.deltaV ?? 0) >= 0.5 ? burn : (standing[0] ?? null),
      // Of several plans the one that leads to the Moon, whichever has the handles.
      leading = [first, ...standing].find(b => b && passAhead(b.preview.orbit)?.enter != null) ?? first,
      freePass = getFlight()?.landed ? null : passAhead(o),
      planPass = leading ? passAhead(leading.preview.orbit) : null;
    const sized = (focus.startsWith('vessel:') && vessels.find(v => 'vessel:' + v.id === focus)?.orbit) || o;
    if (extent === null) fitted = true;
    if (!drag) {
      const reach = (orbit: MapConicOrbit & OrbitState) =>
          Math.max(
            orbit.body.radius * 1.5,
            Math.min(
              orbit.body.sphereOfInfluence ?? Infinity,
              Number.isFinite(orbit.apoapsis) ? orbit.body.radius + orbit.apoapsis : orbit.radius * 2
            )
          ) * 1.15,
        own = reach(sized),
        // The largest of the planned orbits, whichever has the handles.
        next = [burn, ...standing]
          .map(b => b?.preview.orbit)
          .filter(orbit => orbit !== undefined)
          .reduce<OrbitState | undefined>(
            (far, orbit) =>
              !far || (orbit.energy < 0 && orbit.bodyId === o.bodyId && orbit.apoapsis > far.apoapsis)
                ? orbit
                : far,
            undefined
          ),
        needed =
          focus === 'system'
            ? (wide ?? SATELLITES[SATELLITES.length - 1]).orbitRadius * 1.25
            : focus === SUN.id
              ? orbitShape(PLANETS[PLANETS.length - 1]).farthest * 1.1
              : centred
                ? centred.radius * 3
                : focus === 'site'
                  ? PRIMARY.radius * 1.4
                  : focus === 'planet'
                    ? PRIMARY.radius * 2
                    : focus === 'body' && planPass && o.bodyId === planPass.body.parent
                      ? planPass.body.orbitRadius * 1.25
                      : focus === 'body' && next && next.energy < 0 && next.bodyId === o.bodyId
                        ? Math.max(own, Math.min(reach(next), own * 6))
                        : own;
      // The player's own zoom stands until the plan is another one that does not fit into it.
      const planned = next && next.energy < 0 && next.bodyId === o.bodyId ? next.apoapsis : 0;
      if (Math.abs(planned - plannedReach) > Math.max(20000, plannedReach * 0.05)) {
        plannedReach = planned;
        if (planned && extent !== null && needed > extent) fitted = true;
      }
      if (fitted && (extent === null || needed > extent || needed < extent * 0.6)) extent = needed;
    }
    const size = extent ?? PRIMARY.radius * 2,
      // The part of the canvas between the panels (a phone's panels are sheets over the whole of it).
      frame =
        !document.body.classList.contains('touch') &&
        w - FRAME.left - FRAME.right > 300 &&
        h - FRAME.top - FRAME.bottom > 300
          ? FRAME
          : null,
      scale =
        (frame
          ? Math.min(w - frame.left - frame.right, h - frame.top - frame.bottom) * 0.5
          : Math.min(w, h) * 0.42) / size,
      cx = frame ? (frame.left + w - frame.right) / 2 : w / 2,
      cy = frame ? (frame.top + h - frame.bottom) / 2 : h / 2;
    /** An orbit after a burn, about its body where that is now: the moon has moved on until then. */
    const here = (orbit: OrbitState): OrbitState =>
      orbit.bodyId === o.bodyId
        ? {...orbit, center: o.center}
        : centred && orbit.bodyId === centred.id
          ? {...orbit, center: place3(centred.id)}
          : orbit;
    const project = (v: T.Vector3): [number, number, number] => {
      const p = projectTrackingPoint(v.clone().sub(origin).toArray(), yaw, pitch);
      return [cx + p[0] * scale, cy - p[1] * scale, p[2]];
    };
    ctx.fillStyle = '#03070e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = i % 7 ? '#586574' : '#bac3cf';
      ctx.fillRect((((i * 7919) % 1009) / 1009) * w, (((i * 3571) % 997) / 997) * h, i % 7 ? 1 : 1.5, 1);
    }
    const solar = size > SOLAR,
      bodies = (): [CelestialBody, T.Vector3][] =>
        BODIES.filter(b => solar || b !== SUN).map(b => [b, place3(b.id)]);
    // What hides a path point: each body's projected centre, depth and squared radius, once per draw.
    const discs = bodies().map(([b, p]) => {
      const [bx, by, bz] = project(p),
        r = b.radius * scale;
      return {bx, by, bz, rr: r * r};
    });
    const bodyDepth = project(o.center)[2];
    groundAt = (x, y) => {
      // The nearer body, where one stands before the other.
      const hit = bodies()
        .map(([b, p]) => {
          const [bx, by, bz] = project(p),
            right = (x - bx) / scale,
            up = (by - y) / scale,
            depth = b.radius ** 2 - right ** 2 - up ** 2;
          return {b, p, right, up, bz, depth};
        })
        .filter(h => h.depth >= 0)
        .sort((a, b) => b.bz - a.bz)[0];
      return hit
        ? pointBelow(
            mapViewVector(hit.right, hit.up, Math.sqrt(hit.depth), yaw, pitch).add(hit.p),
            time,
            hit.b.id
          )
        : null;
    };
    // The same arithmetic as project(), without its temporaries.
    const cosYaw = Math.cos(yaw),
      sinYaw = Math.sin(yaw),
      cosPitch = Math.cos(pitch),
      sinPitch = Math.sin(pitch);
    conicsTaken = 0;
    /** Kinds of line on the map now that the legend must explain. */
    let inAir = false,
      behind = false;
    /**
     * A path in space. What passes behind a body goes on as a faint broken line; the far side is thinner
     * than the near one. With `air`, an orbit's body and centre: what really runs below the top of its
     * atmosphere is drawn in a warning colour. The haze around the body is only its outline on screen, so
     * a tilted orbit crosses it at any height.
     */
    const path = (
      points: readonly (T.Vector3 | null)[],
      color: string,
      dashed: boolean | 'dotted' | readonly number[] = false,
      {
        pick = null,
        air = null,
        alpha = 1
      }: {pick?: number | null; air?: Pick<MapConicOrbit, 'body' | 'center'> | null; alpha?: number} = {}
    ) => {
      const top = air?.body.atmosphereTop ? air.body.radius + air.body.atmosphereTop : 0,
        // Runs of points of one look: [x, y, x, y, …], by look (1 hidden, 2 far, 4 in the air).
        runs = new Map<number, number[][]>();
      let look = -1,
        run: number[] = [];
      for (const [index, v] of points.entries()) {
        if (!v) {
          look = -1;
          continue;
        }
        const dy = v.x - origin.x,
          dz = v.y - origin.y,
          dx = v.z - origin.z,
          xx = cosYaw * dx + sinYaw * dz,
          zz = -sinYaw * dx + cosYaw * dz,
          x = cx + xx * scale,
          y = cy - (cosPitch * dy - sinPitch * zz) * scale,
          z = sinPitch * dy + cosPitch * zz,
          hidden = discs.some(d => z < d.bz && (x - d.bx) ** 2 + (y - d.by) ** 2 < d.rr),
          low = top > 0 && air !== null && v.distanceToSquared(air.center) < top * top,
          next = (hidden ? 1 : z < bodyDepth ? 2 : 0) + (low ? 4 : 0);
        if (pick !== null) orbitHits.push({x, y, point: v, index, hidden, track: pick});
        if (next !== look) {
          // Where the look changes the new run starts at the end of the last one.
          run = look < 0 ? [] : run.slice(-2);
          runs.set(next, [...(runs.get(next) ?? []), run]);
          look = next;
        }
        run.push(x, y);
      }
      for (const [key, parts] of runs) {
        const hidden = !!(key & 1),
          low = !!(key & 4);
        inAir ||= low;
        behind ||= hidden;
        ctx.strokeStyle = low ? AIR_COLOR : color;
        ctx.globalAlpha = (hidden ? 0.65 : 1) * alpha;
        ctx.lineWidth = (hidden || key & 2 ? 1.25 : 2) + (low ? 1 : 0);
        ctx.setLineDash(
          hidden || dashed === 'dotted'
            ? [2, 5]
            : typeof dashed === 'object'
              ? [...dashed]
              : dashed
                ? [7, 5]
                : []
        );
        ctx.beginPath();
        for (const p of parts)
          for (let i = 0; i < p.length; i += 2)
            if (i) ctx.lineTo(p[i] ?? 0, p[i + 1] ?? 0);
            else ctx.moveTo(p[0] ?? 0, p[1] ?? 0);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    };
    focusHits = [];
    const lines: [string, string, string][] = [];
    // Labels are asked for while the markers are drawn and placed together at the end, in this order.
    const wanted: (MapLabel & {lines: string[]; color: string; rank: number})[] = [];
    const want = (
      key: string,
      x: number,
      y: number,
      text: string,
      color: string,
      dx: number,
      dy: number,
      rank = 5
    ) => {
      ctx.font = 'bold 12px sans-serif';
      const rows = text.split('\n');
      wanted.push({
        key,
        x,
        y,
        dx,
        dy,
        w: Math.max(...rows.map(t => ctx.measureText(t).width)) + 6,
        h: rows.length * 15 + 2,
        lines: rows,
        color,
        rank
      });
    };
    for (const [b, pos] of bodies().sort((a, b) => project(a[1])[2] - project(b[1])[2])) {
      const [x, y] = project(pos),
        r = b.radius * scale;
      focusHits.push({x, y, radius: Math.max(12, r), focus: b.id});
      if (x + r < 0 || y + r < 0 || x - r > w || y - r > h) continue;
      const surface = r >= 3 && b !== SUN ? bodyImages() : null;
      if (surface) {
        ctx.drawImage(surface.image(b, yaw, pitch, time), x - r, y - r, r * 2, r * 2);
      } else {
        const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, 0, x, y, Math.max(1, r));
        const [lit, limb] = satelliteById(b.id)?.surface.disc ?? (b === SUN ? SUN_DISC : HOME_DISC);
        g.addColorStop(0, lit);
        g.addColorStop(0.65, limb);
        g.addColorStop(1, b === SUN ? limb : '#0a1726');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(b === SUN ? 5 : 2, r), 0, Math.PI * 2);
        ctx.fill();
      }
      if (b.atmosphereTop) {
        // The air as a haze on the limb, thinning out to nothing at its top: a sphere seen from outside. No
        // edge: a line there is taken for a limit that an orbit crossing it on screen has passed.
        const depth = (r * b.atmosphereTop) / b.radius,
          inner = Math.max(0, r - depth * 1.2),
          tint = satelliteById(b.id)?.surface.haze ?? '#6db4e0',
          haze = ctx.createRadialGradient(x, y, inner, x, y, r + depth);
        haze.addColorStop(0, tint + '00');
        haze.addColorStop((r - inner) / (r + depth - inner), tint + '6e');
        haze.addColorStop((r + depth * 0.35 - inner) / (r + depth - inner), tint + '2c');
        haze.addColorStop(1, tint + '00');
        ctx.fillStyle = haze;
        ctx.beginPath();
        ctx.arc(x, y, r + depth, 0, Math.PI * 2);
        ctx.arc(x, y, inner, 0, Math.PI * 2, true);
        ctx.fill();
        if (depth > 2)
          lines.push([
            b.id === PRIMARY.id ? '#5ea9d870' : tint + '70',
            'band',
            b.name + 'の大気（高度 ' + altitudeText(b.atmosphereTop) + 'まで）'
          ]);
      }
      // Seen from so far that a moon stands in its planet, the planet's name is enough.
      if ((satelliteById(b.id)?.orbitRadius ?? Infinity) * scale > 12)
        want('body:' + b.id, x, y + Math.max(2, r) + 4, b.name, '#bdc8d5', 0, 1);
      // The named places on the side one sees, once the ball is large enough to have room for them.
      if (hasPlaces(b.id) && r > PLACES_FROM) {
        const middle = project(pos)[2];
        for (const place of NAMED_PLACES.filter(p => p.landing.body === b.id))
          for (const [i, label] of place.labels.entries()) {
            const [px, py, depth] = project(pointPosition(label, time));
            if (depth <= middle || px < 4 || py < 4 || px > w - 4 || py > h - 4) continue;
            ctx.fillStyle = PLACE_COLOR;
            ctx.beginPath();
            ctx.arc(px, py, 2, 0, Math.PI * 2);
            ctx.fill();
            want('place:' + place.id + i, px, py, place.name, PLACE_COLOR, 0, -1, 7);
          }
      }
    }
    for (const vessel of vessels)
      if (!vessel.stopped)
        path(
          mapConic(vessel.orbit, FARTHEST, conicPoint),
          vessel.id === selected ? SELECTED_COLOR : vessel.target ? '#ee95e8' : '#526e78',
          vessel.id !== selected
        );
    orbitHits = [];
    tracks.clear();
    tracks.set(0, o);
    // (No orbit of a moon is drawn that would be a dot.)
    const moons = WORLDS.filter(s => s.parent !== SUN.id && s.orbitRadius * scale > 6);
    for (const s of [...(solar ? PLANETS : []), ...moons]) {
      const about = place3(s.parent);
      path(
        moonOrbit(s).map(p => p.clone().add(about)),
        '#49515c'
      );
    }
    /** The further patches of what is drawn, for the legend. */
    const patches: [string, string, string][] = [];
    /**
     * The way to the Moon: the path as it will be flown, up to where it leaves the Moon again, in place of the
     * ellipse that the Moon will not let it finish. Centred on the Moon, its part there as seen from the Moon.
     */
    const flight = (
      e: MoonEncounter,
      color: string,
      style: boolean | 'dotted' | readonly number[],
      pick: number | null = null,
      who = ''
    ) => {
      // (About the Sun or another planet a place is drawn as seen from there: the map's frame goes with home.)
      const from = e.body.parent === PRIMARY.id ? null : bodyById(e.body.parent),
        there = (p: EncounterPoint): T.Vector3 =>
          from ? p.position.clone().sub(bodyState(from, p.time).position).add(place3(from.id)) : p.position;
      // On the part before the Moon's sphere of influence a burn can be put.
      if (pick !== null && focus !== e.body.id && e.enter !== null)
        path(
          e.path.map(p => (p.time < (e.enter ?? 0) - 60 ? there(p) : null)),
          color,
          style,
          {pick, alpha: 0}
        );
      // Another colour from the edge of the Moon's sphere of influence on, as KSP has it for each patch.
      const about = focus === e.body.id,
        enter = e.enter ?? Infinity,
        inside = e.path.filter(p => p.time >= enter);
      if (!about || e.enter === null) path(e.path.filter(p => p.time <= enter).map(there), color, style);
      if (!inside.length) return;
      path(
        inside.map(p => (about ? p.position.clone().sub(p.moon).add(place3(e.body.id)) : there(p))),
        patchColor(color, 'inside'),
        style
      );
      patches.push([
        patchColor(color, 'inside'),
        styleName(style),
        who + namedPlace('モナカの重力圏の中', e.body)
      ]);
    };
    /** The way on from the Moon around the planet; close to the Moon there is no room for it. */
    const homeward: {way: MoonLeaving; color: string; name: string}[] = [];
    const leave = (
      orbit: OrbitState,
      color: string,
      style: boolean | 'dotted' | readonly number[],
      name: string,
      who = ''
    ) => {
      const way = getFlight()?.landed ? null : followOut(orbit);
      if (!way || focus === orbit.bodyId || size < (orbit.body.sphereOfInfluence ?? 0)) return;
      // Up to the edge of its sphere the path about the Moon is drawn; seen from the planet it is another curve.
      // (About the Sun it is drawn as seen from there: the frame of the map goes round with the planet.)
      const about = place3(way.orbit.bodyId),
        next = way.orbit.bodyId === SUN.id ? passAhead(way.orbit) : null;
      if (next?.enter != null) flight(next, patchColor(color, 'after'), style, null, who);
      else
        path(
          way.path
            .filter(p => p.time >= way.exit)
            .map(p => p.position.clone().sub(bodyState(way.orbit.body, p.time).position).add(about)),
          patchColor(color, 'after'),
          style,
          {air: way.orbit}
        );
      patches.push([patchColor(color, 'after'), styleName(style), who + edgeWords(orbit.body).beyond]);
      if (way.orbit.bodyId === PRIMARY.id) homeward.push({way, color: patchColor(color, 'after'), name});
    };
    const {ahead, flown} = passedPart(o, mapConic(o, FARTHEST, conicPoint));
    if (flown) {
      path(flown, FLOWN_COLOR, false, {air: o});
      patches.push([FLOWN_COLOR, 'solid', '通り過ぎた部分']);
    }
    path(ahead, FREE_COLOR, false, {
      pick: 0,
      air: o,
      alpha: freePass?.enter != null && freePass.body.parent === o.bodyId ? 0.3 : 1
    });
    // (One beyond the edge of the planet is drawn with the way out.)
    const direct = (pass: MoonEncounter | null, orbit: OrbitState): pass is MoonEncounter =>
      pass?.enter != null && pass.body.parent === orbit.bodyId;
    if (direct(freePass, o)) flight(freePass, FREE_COLOR, false);
    leave(o, FREE_COLOR, false, '');
    const own = 1 + patches.length;
    lines.unshift([FREE_COLOR, 'solid', '現在の軌道'], ...patches.splice(0));
    /** The orbit after a burn; `pick`: a burn can be put on it. */
    const after = (
      b: MapBurn,
      color: string,
      style: 'dotted' | readonly number[],
      pick: number | null = null
    ) => {
      const orbit = here(b.preview.orbit),
        pass = b === leading ? planPass : passAhead(b.preview.orbit);
      if (pick !== null) tracks.set(pick, orbit);
      const who = b.kind === 'draft' ? '案：' : b.number ? '◇ ' + b.number + '：' : '噴射後：';
      if (direct(pass, orbit)) flight(pass, color, style, pick, who);
      else path(mapConic(orbit, FARTHEST, conicPoint), color, style, {air: orbit, pick});
      leave(b.preview.orbit, color, style, b.kind === 'draft' ? '案の ' : '', who);
    };
    const planLines: [string, string, string][] = [],
      patchesOf = new Map<MapBurn, [string, string, string][]>(),
      plans = [burn, ...standing]
        .filter(b => b?.kind === 'plan')
        .filter(b => b !== null)
        .sort((a, b) => a.index - b.index);
    // Each in a colour and a broken line of its own, the one with the handles last: over the others.
    for (const b of [...plans].sort((a, b) => Number(a === burn) - Number(b === burn))) {
      const {color, dash} = planStyle(b.number);
      after(b, color, dash, b.index + 1);
      patchesOf.set(b, patches.splice(0));
    }
    for (const b of plans) {
      const {color, dash} = planStyle(b.number);
      planLines.push([
        color,
        'dash:' + dash.join(),
        b.number ? '◇ ' + b.number + ' の噴射後' + (b.estimate ? '（推定）' : '') : '噴射後の軌道'
      ]);
      planLines.push(...(patchesOf.get(b) ?? []));
    }
    if (burn?.kind === 'draft') {
      after(burn, DRAFT_COLOR, 'dotted');
      planLines.push([DRAFT_COLOR, 'dotted', '案の軌道（未作成）'], ...patches.splice(0));
    }
    lines.splice(own, 0, ...planLines);
    if (burn?.preview.finite) lines.push(['#9be888', 'solid', '噴射時間を含めた予測']);
    const flying = vessels.filter(v => !v.stopped),
      chosen = flying.find(v => v.id === selected);
    if (flying.some(v => v.target && v !== chosen)) lines.push(['#ee95e8', 'dashed', '目標の軌道']);
    if (chosen)
      lines.push([SELECTED_COLOR, 'solid', chosen.target ? '目標の軌道（選択中）' : '選択中の機体の軌道']);
    if (flying.some(v => !v.target && v !== chosen)) lines.push(['#526e78', 'dashed', '他の機体の軌道']);
    // The numbers beside the grey dots.
    if (vessels.some(v => !v.target && v.id !== selected))
      lines.push([
        '#8fa7b0',
        'dot',
        (vessels.length > 1 ? '他の機体 1〜' + vessels.length : '他の機体 1') + '（カーソルを合わせると名前）'
      ]);
    const near = [
      ...moons
        .filter(s => {
          const [x, y] = project(place3(s.parent)),
            r = s.orbitRadius * scale;
          return r > 12 && r < Math.hypot(w, h) && x > -r && y > -r && x < w + r && y < h + r;
        })
        .map(s => named('モナカの軌道', s)),
      ...(solar ? ['惑星の軌道'] : [])
    ];
    if (near.length) lines.push(['#6d7784', 'solid', near.join('・')]);
    const finite = burn?.preview.finite;
    if (finite) {
      path(finite.points, '#9be888', false, {air: o});
      path(mapConic(finite.orbit, FARTHEST, conicPoint), '#9be888', true, {air: finite.orbit});
    }
    // Beside the orbits they are about, and only when there is such a part.
    if (inAir) lines.splice(own + planLines.length, 0, [AIR_COLOR, 'solid', '大気の中を通る部分']);
    if (behind) lines.push(['#aab4bf', 'dotted', '天体の向こう側']);
    showLegend(lines);
    const [bodyX, bodyY] = project(o.center),
      craftAt = project(o.r.clone().add(o.center)),
      halfLength = Number.isFinite(o.apoapsis)
        ? (body.radius + (o.apoapsis + o.periapsis) / 2) * scale
        : Infinity;
    crowdedAt = halfLength < CROWDED ? {x: craftAt[0], y: craftAt[1]} : null;
    // Zoomed far out the whole orbit is a few pixels: its markers stay, their text waits for the pointer.
    const quiet =
      (solar && body !== SUN) ||
      (crowdedAt !== null &&
        !(pointer && Math.hypot(crowdedAt.x - pointer.x, crowdedAt.y - pointer.y) < CROWDED + 20));
    /** Away from the body's centre on screen: across the orbit there, or nearly so. */
    const outward = (x: number, y: number): [number, number] => {
      const dx = x - bodyX,
        dy = y - bodyY;
      return Math.hypot(dx, dy) < 4 ? [0, -1] : [dx, dy];
    };
    const marker = (
      pos: T.Vector3,
      label: string,
      color: string,
      key?: string | null,
      rank = 5,
      away: [number, number] | null = null
    ) => {
      const [x, y] = project(pos);
      if (x < 4 || y < 4 || x > w - 4 || y > h - 4) return;
      ctx.fillStyle = color;
      ctx.strokeStyle = '#03070e';
      ctx.lineWidth = 3;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      if (
        label &&
        !(quiet && label !== CRAFT && Math.hypot(x - craftAt[0], y - craftAt[1]) < CROWDED * 2.5)
      ) {
        const [dx, dy] = away ?? outward(x, y);
        want(key ?? label, x, y, label, color, dx, dy, rank);
      }
      if (key) markers.push({x, y, key});
    };
    markers = [];
    // Where every other vessel is on screen: its card and a double click find it there.
    const vesselPoints = new Map<string, {x: number; y: number}>();
    for (const [i, v] of vessels.entries()) {
      const named = v.id === selected || v.id === hover,
        [x, y] = project(v.position);
      vesselPoints.set(v.id, {x, y});
      focusHits.push({x, y, radius: 12, focus: 'vessel:' + v.id});
      if (v.id === selected) {
        ctx.strokeStyle = SELECTED_COLOR;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
      marker(
        v.position,
        v.target ? '◎ ' + v.name : named ? i + 1 + '. ' + v.name : String(i + 1),
        v.id === selected ? SELECTED_COLOR : v.target ? '#ee95e8' : '#8fa7b0',
        'vessel:' + v.id,
        v.id === selected || v.target || v.id === hover ? 4 : 6
      );
    }
    showCard(vesselPoints);
    /** Ap and Pe of an orbit, each with its altitude and (for the one being flown) the time to it. */
    const apsides = (
      orbit: OrbitState,
      prefix: string,
      color: string,
      live: boolean,
      rank: number,
      /** The Moon takes the craft before it gets there. */
      cut = false
    ) => {
      if (!(orbit.eccentricity > (live ? 1e-4 : 1e-3)) || orbit.normal.lengthSq() < 0.5) return;
      const axis = orbit.evec.clone().normalize(),
        plan = apsisPlan(orbit),
        impact = surfaceImpactTime(orbit);
      for (const [key, name, r, sign] of [
        ['apoapsis', 'Ap', orbit.body.radius + orbit.apoapsis, -1],
        ['periapsis', 'Pe', orbit.body.radius + orbit.periapsis, 1]
      ] as const) {
        if (cut && key === 'apoapsis') continue;
        if (!Number.isFinite(r) || r < orbit.body.radius || r >= (orbit.body.sphereOfInfluence ?? Infinity))
          continue;
        const time = plan[key]?.time;
        marker(
          axis
            .clone()
            .multiplyScalar(r * sign)
            .add(orbit.center),
          prefix +
            name +
            ' ' +
            altitudeText(r - orbit.body.radius) +
            (live && typeof time === 'number'
              ? '\n' + (time < impact ? 'あと ' + untilText(time) : '通過済み')
              : ''),
          r < orbit.body.radius + orbit.body.atmosphereTop ? AIR_COLOR : color,
          live ? key : null,
          rank
        );
      }
    };
    if (!getFlight()?.landed) apsides(o, '', '#b9dcff', true, 0, freePass?.enter != null);
    // A burn of nothing changes no apsis: only the orbit's own are named.
    if (burn && Math.hypot(...(burn.preview.impulse?.toArray() ?? [1])) >= 0.5)
      apsides(
        here(burn.preview.orbit),
        burn.kind === 'draft' ? '案 ' : burn.number ? 'マニューバ ' + burn.number + ' の後 ' : '噴射後 ',
        burn.kind === 'draft' ? DRAFT_COLOR : planStyle(burn.number).color,
        false,
        2,
        planPass?.enter != null
      );
    // Where the craft passes the Moon, with the Moon where it will be then.
    for (const [e, color, name] of [
      [
        leading ? planPass : freePass,
        leading ? (leading.kind === 'draft' ? DRAFT_COLOR : planStyle(leading.number).color) : '#ffdc70',
        leading?.kind === 'draft' ? '案のモナカ最接近 ' : 'モナカ最接近 '
      ]
    ] as const) {
      if (!e || solar !== (e.body.parent === SUN.id)) continue;
      const seen = focus === e.body.id,
        moon = place3(e.body.id),
        // Both as seen from what the two go round, where that is not home.
        round = bodyById(e.body.parent),
        shift =
          round === PRIMARY
            ? new T.Vector3()
            : place3(round.id).clone().sub(bodyState(round, e.time).position),
        then = e.moon.clone().add(shift),
        [mx, my] = project(seen ? moon : then),
        own = seen ? e.position.clone().sub(e.moon).add(moon) : e.position.clone().add(shift);
      if (seen && e.enter === null) continue;
      if (!seen) {
        ctx.strokeStyle = '#c9ced6';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(mx, my, Math.max(5, e.body.radius * scale), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        if (e.enter === null) path([own, then], color, true);
        want(
          'moon-then',
          mx,
          my + Math.max(5, e.body.radius * scale) + 3,
          namedPlace('そのときのモナカ', e.body),
          '#c9ced6',
          0,
          1,
          4
        );
      }
      marker(
        own,
        namedPlace(name, e.body) + passText(e) + '\nあと ' + untilText(e.time - time),
        color,
        null,
        1.8
      );
    }
    for (const {way, color, name} of homeward.slice(-1)) {
      const {position, time: when} = way;
      if (position && when !== null)
        marker(
          position,
          name + '母星近点 ' + homeText(way) + '\nあと ' + untilText(when - time),
          color,
          null,
          1.8
        );
    }
    const site = deliverySitePosition(time, selectedDeliverySite()),
      [sx, sy, sz] = project(site),
      [px, py, pz] = project(center),
      back = sz < pz;
    if (!solar && sx >= 16 && sx <= w - 16 && sy >= 80 && sy <= h - 50) {
      ctx.strokeStyle = '#d4ec9c';
      ctx.fillStyle = '#d4ec9c';
      ctx.lineWidth = 2;
      ctx.setLineDash(back ? [3, 3] : []);
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#03070e';
      ctx.lineWidth = 3;
      if (!quiet)
        want('site', sx, sy, selectedDeliverySite().name + (back ? ' · 裏側' : ''), '#d4ec9c', 0, 1, 8);
    }
    // The automatic landing's target and the predicted touchdown, where the ground carries them now.
    for (const mark of groundMarks()) {
      const at = pointPosition(mark.point, time),
        [x, y, z] = project(at),
        [, , bodyZ] = project(satelliteById(mark.point.body) ? place3(mark.point.body) : center),
        behindBody = z < bodyZ;
      if (x < 4 || y < 4 || x > w - 4 || y > h - 4) continue;
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = 2;
      ctx.setLineDash(behindBody ? [3, 3] : []);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.moveTo(x - 11, y);
      ctx.lineTo(x - 3, y);
      ctx.moveTo(x + 3, y);
      ctx.lineTo(x + 11, y);
      ctx.moveTo(x, y - 11);
      ctx.lineTo(x, y - 3);
      ctx.moveTo(x, y + 3);
      ctx.lineTo(x, y + 11);
      ctx.stroke();
      ctx.setLineDash([]);
      const [dx, dy] = outward(x, y);
      want(
        mark.key,
        x,
        y,
        [mark.label, ...(behindBody ? ['（裏側）'] : [])].join('\n'),
        mark.color,
        dx,
        dy,
        1.6
      );
    }
    const target = vessels.find(v => v.target && !v.stopped),
      plane = getFlight()?.landed ? null : relativeOrbitPlane(o, target?.orbit ?? targetMoonOrbit(o));
    if (plane)
      for (const node of plane.nodes)
        marker(
          node.position,
          node.label +
            (node.label === 'AN' ? ' 昇交点' : ' 降交点') +
            (node.epoch === null ? '' : '\nあと ' + untilText(node.epoch - time)),
          '#bcf18c',
          node.epoch === null ? null : 'epoch:' + node.epoch,
          5
        );
    let placeAt: {x: number; y: number; aside: number} | null = null;
    if (place?.kind === 'body') {
      const [x, y] = project(satelliteById(place.id) ? place3(place.id) : center);
      // Beside the disc, as long as that is small.
      placeAt = {
        x: Math.max(20, Math.min(w - 20, x)),
        y: Math.max(90, Math.min(h - 60, y)),
        aside: Math.min(160, Math.max(24, bodyById(place.id).radius * scale + 12))
      };
      if (place.id === PRIMARY.id && !satelliteById(o.bodyId)) place = null;
    } else if (place?.kind === 'craft') {
      const [x, y] = project(o.r.clone().add(o.center));
      placeAt = {x, y, aside: 18};
    } else if (place) {
      if (place.apsis) place.epoch = time + (apsisPlan(o)[place.apsis]?.time ?? -1);
      if (place.epoch <= time || getFlight()?.landed) place = null;
      else
        try {
          const then = coastDrift(
              o.r.clone().add(o.center),
              o.relativeVelocity.clone().add(o.bodyVelocity),
              time,
              place.epoch - time
            ).position,
            [x, y] = project(then.sub(bodyState(body, place.epoch).position).add(o.center));
          placeAt = {x, y, aside: 0};
        } catch {
          place = null;
        }
    }
    showPlace(placeAt);
    const craftPoint = project(o.r.clone().add(o.center));
    focusHits.push({x: craftPoint[0], y: craftPoint[1], radius: 16, focus: 'craft'});
    // Named before all but the apsides: where the craft is must never have to be looked for.
    marker(o.r.clone().add(o.center), CRAFT, '#ffffff', null, 1, outward(craftPoint[0], craftPoint[1]));
    const nodePoint = (b: MapBurn) => {
        const orbit = here(b.preview.orbit);
        return orbit.r.clone().add(orbit.center);
      },
      screen = (v: T.Vector3) => {
        const [x, y] = project(v);
        return {x, y};
      };
    for (const b of standing)
      marker(
        nodePoint(b),
        b.number ? '◇ ' + b.number : '◇ 噴射（作成済み）',
        planStyle(b.number).color,
        'node:' + b.index,
        3
      );
    nodeAt = burn ? screen(nodePoint(burn)) : null;
    if (burn && nodeAt) {
      const draft = burn.kind === 'draft',
        color = draft ? DRAFT_COLOR : planStyle(burn.number).color,
        name = draft ? '◇ 案（未作成）' : burn.number ? '◇ 噴射 ' + burn.number : '◇ 噴射',
        held = !!drag?.node,
        // On the node: when the burn is, and what a drag does with it.
        text =
          held || overNode
            ? name +
              '\nあと ' +
              untilText(burn.preview.orbit.universalTime - time) +
              (held
                ? ''
                : '\n' +
                  (burn.components ? 'ドラッグで軌道に沿って移動' : (burn.refusal ?? '変更できません')))
            : name;
      marker(nodePoint(burn), text, color, null, held || overNode ? -1 : 1.5);
      ctx.strokeStyle = color;
      ctx.lineWidth = held || overNode ? 3 : 1.5;
      ctx.setLineDash(draft ? [2, 3] : []);
      ctx.beginPath();
      ctx.arc(nodeAt.x, nodeAt.y, held || overNode ? 10 : 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    handles = [];
    const panels = panelRects(),
      edges = {left: 4, top: 4, right: w - 4, bottom: h - 4},
      // The lines from the node to its handles: texts keep off them too.
      stems: MapRect[] = [];
    if (burn?.components && nodeAt && !(burn.kind === 'plan' && folded)) {
      const {x, y} = nodeAt,
        draft = burn.kind === 'draft';
      for (const {handle, x: px, y: py} of placeHandles(
        spreadHandles(maneuverHandles(burn.preview, yaw, pitch)),
        x,
        y,
        {
          reach: HANDLE_REACH,
          radius: HANDLE_RADIUS,
          bounds: edges,
          covered: panels
        }
      )) {
        const held = drag?.handle?.id === handle.id && drag.handle.sign === handle.sign ? drag : null,
          on = drag?.handle ? !!held : hoverHandle === handle.id + handle.sign,
          // Along its own line, from where it was taken.
          {x: hx, y: hy} = held?.handle ? pulledHandle({x, y}, held.handle, held.pull) : {x: px, y: py},
          away = Math.hypot(hx - x, hy - y) || 1,
          key = COMPONENTS[handle.id];
        ctx.strokeStyle = handle.color;
        ctx.fillStyle = on ? handle.color : '#15212b';
        ctx.lineWidth = draft ? 1.5 : 2;
        ctx.setLineDash(draft ? [2, 3] : []);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hx, hy, HANDLE_RADIUS, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = on ? '#0a1116' : handle.color;
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(handle.label, hx, hy + 4);
        handles.push({...handle, x: hx, y: hy});
        for (const part of [0.35, 0.65]) {
          const sx = x + (hx - x) * part,
            sy = y + (hy - y) * part;
          stems.push({left: sx - 3, right: sx + 3, top: sy - 3, bottom: sy + 3});
        }
        if (on && key)
          want(
            'handle',
            hx + ((hx - x) / away) * 10,
            hy + ((hy - y) / away) * 10,
            handle.name + ' ' + Number(burn.components[key].toFixed(2)) + ' m/s',
            handle.color,
            hx - x,
            hy - y,
            -1
          );
      }
    }
    // Where both are at the next pass, about the body where it is now (the moon moves on until then).
    for (const [pass, color, name, targetName] of [
      [encounter, '#ffdc70', '最接近 ', '最接近時の目標'],
      [plannedEncounter, PLAN_COLOR, '噴射後の最接近 ', '噴射後の最接近時の目標']
    ] as const) {
      if (!pass) continue;
      const drift = o.center.clone().sub(bodyState(body, pass.epoch).position),
        own = pass.own.clone().add(drift),
        other = pass.target.clone().add(drift);
      path([own, other], color, true);
      marker(
        own,
        name + formatDistance(pass.distance) + '\nあと ' + untilText(pass.epoch - time),
        color,
        null,
        3.5
      );
      marker(other, targetName, '#ee95e8', null, 7);
    }
    // The texts, clear of each other, of the markers, the handles and the panels.
    wanted.sort((a, b) => a.rank - b.rank);
    const texts = new Map(wanted.map(l => [l.key, l])),
      placed = placeLabels(
        wanted,
        [
          ...panels,
          ...handles.map(p => ({
            left: p.x - HANDLE_RADIUS,
            right: p.x + HANDLE_RADIUS,
            top: p.y - HANDLE_RADIUS,
            bottom: p.y + HANDLE_RADIUS
          })),
          ...stems
        ],
        edges,
        labelMemory
      );
    labelHits = placed.filter(
      b => /^(apoapsis|periapsis|epoch:.*)$/.test(b.key) || b.key === CRAFT || labelledMoon(b.key)
    );
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    for (const box of placed) {
      const label = texts.get(box.key);
      if (!label) continue;
      const middle = (box.left + box.right) / 2;
      if (box.leader) {
        ctx.strokeStyle = label.color + '99';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(label.x, label.y);
        ctx.lineTo(
          Math.max(box.left, Math.min(box.right, label.x)),
          Math.max(box.top, Math.min(box.bottom, label.y))
        );
        ctx.stroke();
      }
      ctx.fillStyle = '#03070eb8';
      ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      ctx.fillStyle = label.color;
      for (const [i, line] of label.lines.entries()) ctx.fillText(line, middle, box.top + 13 + i * 15);
    }
    status.textContent = size >= 1e9 ? (size / 1e9).toFixed(1) + ' Gm' : (size / 1000).toFixed(0) + ' km';
    for (const b of toolbar.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.focus === focus));
      if (b.dataset.focus === 'target') b.disabled = !vessels.some(v => v.target);
    }
    const centredOn = isBodyId(focus) || focus === 'system' || focus === 'site' ? focus : '';
    if (bodyChoice.value !== centredOn) bodyChoice.value = centredOn;
    bodyChoice.classList.toggle('chosen', !!centredOn);
  }
  return {
    moonWarp,
    /** The view and the choices a new flight starts with. */
    reset(): void {
      yaw = YAW;
      pitch = PITCH;
      extent = null;
      focus = 'body';
      selected = null;
      choices = [];
      pointer = hover = hoverHandle = null;
      overNode = folded = false;
      encounter = plannedEncounter = null;
      planTarget = null;
      timedBinding.clear();
      labelMemory.clear();
      current = null;
      burn = null;
      standing = [];
      tracks.clear();
      card.hidden = true;
      place = null;
      placeCard.hidden = true;
      warpToPoint(null);
    },
    /**
     * Keys of the selection: `]` and `[` select the next and the previous other vessel, Escape puts the
     * selection away. True when the key was used.
     */
    selectionKey(key: string): boolean {
      if (key === 'Escape') {
        if (!selected && !choices.length && !place) return false;
        select(null);
        return true;
      }
      if (key !== '[' && key !== ']') return false;
      const next = cycleSelection(
        vessels.map(v => v.id),
        selected,
        key === ']' ? 1 : -1
      );
      if (next) select(next);
      return true;
    },
    /**
     * Tab: the map goes to the next stop of its round (map-round.ts), or the one before, and shows it as a click on it
     * and 「ここを中心に表示」 do, but only shows it: no target, plane to match or plan changes. Returns its name.
     */
    goRound(step: 1 | -1): string {
      const target = vessels.find(v => v.target),
        here = selected
          ? craftStop(selected)
          : place?.kind === 'craft'
            ? OWN
            : place?.kind === 'body'
              ? place.id
              : focus === 'target' && target
                ? craftStop(target.id)
                : focus,
        stop = nextStop(orbitNow().bodyId, vessels, here, step),
        vessel = vessels.find(v => craftStop(v.id) === stop);
      selected = null;
      choices = [];
      lookAt(stop, true);
      if (vessel) select(vessel.id);
      else if (stop === OWN) openPlace({kind: 'craft'}, true);
      return vessel
        ? vessel.name
        : stop === OWN
          ? playerName(getFlight()?.vesselName) || '操縦中の機体'
          : bodyById(stop).name;
    },
    /** Enter: the keyboard goes to the open card, or to the map's buttons. */
    enter(): void {
      const open = [card, placeCard].find(e => !e.hidden) ?? toolbar;
      [...open.querySelectorAll('button')]
        .find(b => !b.disabled && b.checkVisibility({visibilityProperty: true}))
        ?.focus();
    },
    /** Held arrow / zoom keys turn, tilt and zoom the map; a handle being dragged keeps the view still. */
    moveByKeys(held: {has(code: string): boolean}, dt: number) {
      const next =
        drag?.handle || drag?.node ? null : mapViewByKeys({yaw, pitch, extent}, held, dt, clampExtent);
      if (!next) return;
      if (next.extent !== extent) fitted = false;
      ({yaw, pitch, extent} = next);
      draw();
    },
    plannedOptions(p: RendezvousPreview) {
      return timedBinding.options(getFlight(), p);
    },
    /** `shown`: the burn with the handles; `rest`: the other plans, the next one to burn first. */
    update(
      o: OrbitState,
      shown: MapBurn | null,
      others: MapVesselEntry[] = [],
      rest: readonly MapBurn[] = []
    ) {
      timedBinding.observe(getFlight());
      vessels = others;
      // A point of the orbit belongs to the craft that was flown when it was chosen.
      if (lastFlight !== getFlight()) {
        if (lastFlight) {
          warpToPoint(null);
          if (place?.kind === 'point') place = null;
        }
        lastFlight = getFlight();
      }
      // A vessel that is no longer another vessel (the player took control of it, it docked, it is gone)
      // is not selected any more; a map centred on it follows the piloted craft.
      if (selected && !others.some(v => v.id === selected)) selected = null;
      choices = choices.filter(id => others.some(v => v.id === id));
      if (hover && !others.some(v => v.id === hover)) hover = null;
      if (focus.startsWith('vessel:') && !others.some(v => 'vessel:' + v.id === focus)) {
        focus = 'craft';
        extent = null;
      }
      const signature = JSON.stringify(others.map(v => [v.id, v.name]));
      if (signature !== targetSignature) {
        targetSelect.replaceChildren();
        const none = document.createElement('option');
        none.value = '';
        none.textContent = '目標未指定';
        targetSelect.append(none);
        for (const [i, v] of others.entries()) {
          const option = document.createElement('option');
          option.value = v.id;
          option.textContent = i + 1 + '. ' + v.name;
          targetSelect.append(option);
        }
        for (const moon of SATELLITES)
          targetSelect.append(new Option(named('モナカ（天体）へ行く…', moon), entryOf(moon)));
        targetSignature = signature;
      }
      const target = others.find(v => v.target);
      if (focus === 'target' && !target) {
        focus = 'body';
        extent = null;
      }
      stopPlan.disabled = !target || !!target.stopped;
      transferButton.disabled = !target || !!target.stopped;
      const need = !others.length
        ? '他の機体がありません。衛星へ行くには、地図の衛星か、一覧の「モナカ（天体）へ行く…」などを選びます'
        : !target
          ? '機体を選ぶと、最接近の予測・速度合わせ・移送を使えます。「モナカ（天体）へ行く…」などを選ぶと、そこへ行くマニューバを作れます'
          : target.stopped
            ? '目標は地上にあるため、接近の計算はできません'
            : '';
      setText(targetNeed, need);
      targetNeed.hidden = !need;
      if (planTarget !== (target?.id ?? null)) {
        planTarget = target?.id ?? null;
        prediction.textContent = '';
        transferResult.textContent = '';
      }
      targetSelect.value = target?.id || '';
      const grounded = !!getFlight()?.landed,
        launchGuide = grounded && target && !target.stopped ? launchPlaneGuide(o, target.orbit) : null,
        plane = !grounded && target && !target.stopped ? relativeOrbitPlane(o, target.orbit) : null;
      targetRows.element.hidden = !target;
      if (target) {
        targetRows.set('distance', formatDistance(target.distance));
        targetRows.set('speed', speedText(target.speed));
        targetRows.set('plane', plane ? plane.inclination.toFixed(2) + '°' : '—');
      }
      launchReadout.hidden = !launchGuide;
      if (launchGuide)
        launchReadout.textContent =
          '現在地点の軌道面ずれ ' +
          launchGuide.error.toFixed(2) +
          '° · ' +
          (launchGuide.status === 'unreachable'
            ? 'この緯度では軌道面を通過しません'
            : (launchGuide.status === 'always'
                ? '常に軌道面上'
                : '次の軌道面通過 ' +
                  Math.floor(launchGuide.wait / 60) +
                  '分 ' +
                  Math.floor(launchGuide.wait % 60) +
                  '秒') +
              (launchGuide.heading === null ? '' : ' · 軌道方向 ' + launchGuide.heading.toFixed(0) + '°'));
      clear.hidden = !target;
      if (current?.bodyId !== o.bodyId) extent = null;
      current = o;
      followApproach(o, target, shown);
      if (shown?.kind !== 'plan') folded = false;
      burn = shown;
      standing = rest;
      draw();
    }
  };
}
export function mountMapPanels() {
  const edit = document.createElement('button');
  edit.id = 'editManeuver';
  edit.textContent = '数値で編集';
  element(document, '#clearManeuver', 'button').before(edit);
  const cancel = document.createElement('button');
  cancel.id = 'cancelManeuverEdit';
  cancel.textContent = '編集を取消';
  cancel.hidden = true;
  element(document, '#fixManeuver', 'button').after(cancel);

  const existing = element(document, '#planDeltaV', 'input'),
    existingText = closest(existing, 'label', 'label').firstChild;
  if (!existingText) throw Error('予定Δvの表示文字が見つかりません');
  existingText.textContent = '順行 / 逆行（m/s）';
  for (const [id, name, title] of [
    ['planNormal', '軌道面 ＋ / −（m/s）', '＋は位置×速度の方向、−はその逆'],
    ['planRadial', '外向き / 内向き（m/s）', '速度に垂直な軌道面内方向。＋外向き、−内向き']
  ]) {
    const label = document.createElement('label');
    label.textContent = name;
    label.title = title;
    const input = document.createElement('input');
    input.type = 'number';
    input.id = id;
    input.min = String(-10000);
    input.max = String(10000);
    input.step = String(1);
    input.value = String(0);
    label.append(input);
    closest(existing, 'fieldset', 'fieldset').insertBefore(label, document.querySelector('#maneuverResult'));
  }

  const option = document.createElement('option');
  option.value = 'custom';
  option.textContent = 'マップ上の指定地点';
  element(document, '#planLocation', 'select').append(option);
  const readings = element(document, '.mapReadings', 'div'),
    plan = document.createElement('details');
  plan.id = 'mapPlanPanel';
  const label = document.createElement('summary');
  label.textContent = 'マニューバ';
  plan.append(label, ...readings.querySelectorAll('fieldset'));
  readings.prepend(plan);
  const info = document.createElement('details');
  info.id = 'mapOrbitPanel';
  const summary = document.createElement('summary');
  summary.textContent = '軌道情報';
  info.append(summary);
  // The orbit first, then the planner: both open, side by side with the map (on a phone they are chips).
  info.open = plan.open = true;
  readings.prepend(info);
  const closeMap = element(document, '#closeOrbitMap', 'button'),
    closeKey = document.createElement('kbd');
  closeMap.textContent = '飛行へ';
  closeKey.textContent = 'M';
  closeMap.append(' ', closeKey);
}
