// The map's planner panel, after MechJeb's Maneuver Planner: choose what the burn does (circularise,
// change the apoapsis or periapsis, or a hand-made Δv) and when, read the result, then create the plan or
// create and execute it. Under it the fixed plan: its result, its times and the automatic burn's state,
// with its start and stop. An operation fills the hand-made plan's own fields (#planLocation, #planDeltaV,
// #planNormal, #planRadial), so whatever reads those works for every operation, and dragging a handle of
// an operation's plan goes on from its numbers. orbit-map-ui.ts owns the preview and the fixed node.
import {MOON, WORLDS, satelliteById, type Satellite} from './bodies.js';
import {named, namedPlace} from './body-names.js';
import * as T from 'three';
import {element, setText, setTitle, signatureChanged} from './dom.js';
import {warpingToBurn, warpToBurn} from './auto-warp-ui.js';
import {APPROACH_LEAD} from './auto-warp.js';
import {notify} from './ui-common.js';
import type {OrbitState} from './celestial.js';
import type {Flight} from './core.js';
import type {ManeuverPreview} from './maneuver.js';
import {
  maneuverEditRefusal,
  maneuverOverdue,
  maneuverUntouched,
  type ManeuverNodeRecord
} from './maneuver-node.js';
import {orbitalBasis} from './orbital-basis.js';
import {orbitInclination} from './ascent-plane.js';
import {slowness} from './chain-flight.js';
import {planLabel} from './maneuver-chain.js';
import type {DraftBase, LaterView} from './orbit-map-ui.js';
import {captureBurnEstimate} from './lunar-capture.js';
import {
  autopilotStatus,
  burnStartLabel,
  burnTiming,
  lastAutopilotStop,
  startBurnExecution,
  startThrustTurn,
  stopBurnExecution,
  turnOffer
} from './autopilot-status.js';
import {onInstrumentTick} from './instrument-tick.js';
import {
  burnPrecision,
  keepBurnPrecision,
  PRECISION_NAME,
  PRECISION_TIP,
  PRECISIONS
} from './burn-precision.js';
import {flyByHand, nodeTiming} from './node-timing.js';
import {POWERLESS, degreesTo, powerWays, turnShortage} from './autopilot-power.js';
import {TURN_LABEL} from './autopilot-indicator.js';
import {pushText, thrustTurn, turnLead, turnWithin} from './thrust-turn.js';
import {attitudeReading} from './attitude-state.js';
import {followEncounter, type MoonEncounter} from './moon-encounter.js';
import {followLeaving, homeText, passAhead} from './moon-leaving.js';
import {homePeriapsis} from './lunar-return.js';
import type {MoonStep, MoonStepKind} from './moon-mission.js';
import {closeCall, passText} from './moon-panel.js';
import {plannedOrbit, type PlanForecast} from './plan-forecast.js';
import {altitudeText, mapRows, untilText, type RowTone} from './map-rows.js';
import {airBelow} from './periapsis-watch.js';
import {
  defaultSchedule,
  isPlaneOperation,
  operationSchedules,
  plannerPlan,
  scheduleAvailability,
  soonLead,
  leastLead,
  goalPlan,
  MIN_LEAD,
  plannerGoal,
  type PlannerGoal,
  type PlannerOperation,
  type PlannerRequest,
  type PlannerSchedule
} from './maneuver-operations.js';

const BY_HAND_TIP =
  '打ち上げのときと同じように、飛行画面の案内（目標・いま・点火まで・切る時）を見ながら自分で噴射します。点火の60秒前まで時間を進めます';
/** The row of the nearest point to a moon, under that moon's name. */
function showPass(rows: ReturnType<typeof mapRows>, pass: MoonEncounter): void {
  rows.label('moon', namedPlace('噴射後のモナカ最接近', pass.body));
  rows.set('moon', passText(pass), closeCall(pass) ? 'warn' : '');
}
const HOME_TIP = 'モナカの重力圏を出たあと、母星にいちばん近づく高さ。70 kmより下は大気の中で、降りられます';
export interface PlannerHooks {
  getFlight(): Flight | null;
  /** The unit vector the craft's thrust points along. */
  forward(f: Flight): T.Vector3;
  /** Redraws the map and its panels from the fields. */
  refresh(): void;
  /** Fixes the plan in the fields; '' or why it cannot. */
  create(executionThrottle: number, auto: boolean): string;
  /** What can be done with a plan whose time has gone by; null when it needs nothing. */
  retimeChoices(): RetimeChoices | null;
  /** Gives the fixed plan another time; '' or why it cannot. */
  retime(when: 'soon' | 'orbit'): string;
  /** The plan made again on the present orbit: where it leads; null when the plan fits as it is. */
  replanChoice(forecast: PlanForecast): RetimeChoice | null;
  /** Makes it; '' or why it cannot. */
  replan(): string;
  /** The way to the Moon and back: what comes next, and making its plan. */
  moon: {
    /** `goal`: the moon a departure is to go to; left out: the one the flight is on its way to. */
    step(chained?: boolean, goal?: Satellite): MoonStep | null;
    home(chained?: boolean): MoonStep | null;
    make(chained?: boolean, kind?: MoonStepKind, goal?: Satellite): string;
  };
  /** Into an orbit by the air of the planet one comes to (rocket-landing-panel.ts); null where that is not offered. */
  air: {
    look(gently: boolean): {words: string; refusal: string} | null;
    start(gently: boolean): string;
  };
  /** The orbit the form computes on: the present one, or the one a plan leads to. */
  base(): DraftBase | null;
  /** Whether the form makes a plan after the last one or in the place of one; null without a plan to burn. */
  placement(): {value: string; options: readonly (readonly [value: string, name: string])[]} | null;
  place(value: string): void;
  /** The later plan whose numbers are shown; null while it is the vessel's own. */
  later(): LaterView | null;
  /** Moves it by whole turns of its orbit; '' or why not. */
  shift(turns: number): string;
}
/** One way on for a plan that was missed: the orbit it leads to, or why it is not to be had. */
export interface RetimeChoice {
  orbit: OrbitState | null;
  refusal: string;
  /** Seconds from now to the burn. */
  time: number;
  /** The burn is computed again for the plan's goal; otherwise its Δv stays as it is. */
  recomputed: boolean;
  /** The burn is searched for on the press: its orbit is not known before. */
  search?: boolean;
}
export interface RetimeChoices {
  soon: RetimeChoice;
  orbit: RetimeChoice;
  /** Burning what the plan says at once; null once the plan has another time. */
  now: RetimeChoice | null;
  /** The orbit the plan was made for. */
  wanted: OrbitState;
  /** The choice made, while it can still be changed. */
  chosen: 'soon' | 'orbit' | null;
}
/** What a planned burn costs in time: at full thrust, and the thrust the automatic burn will use. */
interface BurnTime {
  full: number;
  throttle: number;
  seconds: number;
}
export interface MapPlanner {
  /** The orbit the form is about: what its untouched numbers show. */
  follow(o: OrbitState, target: OrbitState | null): void;
  /** Writes the chosen operation's burn into the plan fields. */
  compute(o: OrbitState, target?: OrbitState | null): void;
  /** Shows the preview's numbers, or why there is none; true when the preview stands. */
  showCreator(preview: ManeuverPreview | null, error: string): boolean;
  /** `forecast`: where the fixed plan leads from the present orbit. */
  showPlan(o: OrbitState, target?: OrbitState | null, forecast?: PlanForecast | null): void;
  /** A plan was put into the fields from elsewhere (a transfer, an edit, a click on the orbit). */
  manual(): void;
  /** The orbit panel's circularise buttons: each makes the plan its text names. */
  circularize(at: 'apoapsis' | 'periapsis'): void;
  openCreator(open: boolean): void;
  /** The fixed plan is being changed by numbers in the fields (its draft replaces it), or no longer. */
  editing(on: boolean): void;
  /** Puts the kind and the values a plan was made with into the form, at the time it has. */
  editGoal(goal: PlannerGoal, epoch: number): void;
  /** What the operation in the form makes its burn for; null for a hand-made one. */
  goal(): PlannerGoal | null;
  /** The thrust the automatic burn is given for a burn of `dv` m/s. */
  executionThrottle(dv: number): number;
  /** Seconds from now a plan "as soon as possible" starts. */
  readonly lead: number;
  /** The same for a burn of `dv` m/s along `direction`. */
  leadFor(f: Flight, direction: T.Vector3, dv: number): number;
  reset(): void;
}
const RUN_TIP = '自動噴射：マニューバの向きへ機体を向け、時刻に点火し、残りΔvが0で止めます';
const APPROACH_TIP =
  '手動で噴射するとき：点火の60秒前まで時間を進め、1倍へ戻します。倍率の操作でいつでも止まります';
const EDIT_TIP =
  '作ったときの種類と値で開きます（手で決めたマニューバはΔvと時刻）。地図では、噴射の印と色付きの丸をドラッグして変えられます';
/** On a path that goes round nothing: the entries of the list that work there. */
const ONLY_PASSING =
  'この道すじは天体を回らないため、この種類では作れません。種類を「母星へ帰る」にすると帰る噴射を探します。自分で決めるときは「手動」、噴射地点は「今すぐ（向きがそろい次第）」です';
export const PICK_POINT = '軌道上をクリックして噴射地点を指定してください';
const OPERATIONS: readonly (readonly [
  PlannerOperation | 'manual' | 'moon' | 'home' | 'air',
  string,
  string
])[] = [
  ['circularize', '円軌道にする', '噴射地点の高度でまるい軌道にします'],
  ['apoapsis', '遠点を変更', '噴射地点の反対側の高さ（遠点 Ap）を変えます'],
  ['periapsis', '近点を変更', '噴射地点の反対側の低さ（近点 Pe）を変えます'],
  ['both', '遠点と近点を変更', '一度の噴射で遠点と近点の両方を変えます'],
  ['inclination', '傾斜角を変更', '軌道の大きさと形は保ち、赤道に対する傾きだけを変えます'],
  ['plane', '目標と軌道面を合わせる', '軌道の大きさと形は保ち、軌道面を目標の軌道面に重ねます'],
  [
    'moon',
    'モナカへ移る',
    'モナカへ行く噴射、モナカを回る軌道に入る噴射、母星へ帰る噴射のうち、次に要るもの'
  ],
  ['home', '母星へ帰る', 'いまの道すじから、母星の大気に入る帰り道へ移るいちばん少ない噴射を探します'],
  [
    'air',
    '大気ブレーキ',
    '大気の上の方を通りぬけて速さを落とし、その惑星を回る軌道に入ります。自動で操縦します'
  ],
  ['manual', '手動（Δvを直接入力）', '順行・軌道面・外向きのΔvを自分で決めます']
];
/** The entry of each further moon beside 「モナカへ移る」. */
const FURTHER = WORLDS.filter(moon => moon !== MOON).map(moon => ({moon, value: 'moon:' + moon.id}));
const SCHEDULES: readonly (readonly [PlannerSchedule, string])[] = [
  ['apoapsis', '次の遠点'],
  ['periapsis', '次の近点'],
  ['soon', 'できるだけ早く'],
  ['altitude', '指定した高度を通るとき'],
  ['cheaper', 'Δvの小さい交点（自動）'],
  ['ascending', '次の昇交点 AN'],
  ['descending', '次の降交点 DN']
];
/** Offered while a plan is changed: its burn stays where it is. */
const KEPT = ['keep', '今の時刻のまま'] as const;
export function mountMapPlanner(hooks: PlannerHooks): MapPlanner {
  const panel = element(document, '#mapPlanPanel', 'details'),
    [creatorBox, planBox] = panel.querySelectorAll('fieldset'),
    location = element(document, '#planLocation', 'select'),
    enabled = element(document, '#planEnabled', 'input'),
    message = element(document, '#maneuverResult', 'p'),
    planStatus = element(document, '#fixedManeuverStatus', 'p');
  if (!creatorBox || !planBox) throw Error('マニューバの欄が見つかりません');
  const field = (name: string, control: HTMLElement, unit = '', tip = '') => {
    const label = document.createElement('label'),
      text = document.createElement('span');
    text.textContent = name;
    if (tip) label.title = tip;
    label.append(text, control);
    if (unit) label.append(unit);
    return label;
  };
  const choice = (id: string, options: readonly (readonly [string, string, string?])[]) => {
    const select = document.createElement('select');
    select.id = id;
    for (const [value, name, tip] of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = name;
      if (tip) option.title = tip;
      select.append(option);
    }
    return select;
  };
  const kilometres = (id: string) => {
    const input = document.createElement('input');
    input.id = id;
    input.type = 'number';
    input.step = '1';
    input.min = '0';
    // The whole number is what gets replaced: a click selects it.
    input.onfocus = () => input.select();
    return input;
  };
  const button = (id: string, text: string, tip: string, className = '') => {
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.textContent = text;
    b.title = tip;
    if (className) b.className = className;
    return b;
  };

  // ── New plan ────────────────────────────────────────────────────────────────────────────────
  const creator = document.createElement('details'),
    creatorTitle = document.createElement('summary');
  creator.id = 'planCreator';
  creator.open = true;
  // The heading says what the numbers under it are: a draft, until one of the two buttons makes the plan.
  const creatorName = document.createElement('span'),
    creatorState = document.createElement('span');
  creatorName.textContent = '新しいマニューバ';
  creatorState.className = 'planDraft';
  creatorState.textContent = '案・未作成';
  creatorTitle.append(creatorName, ' ', creatorState);
  creatorBox.querySelector('legend')?.remove();
  creatorBox.before(creator);
  creator.append(creatorTitle, creatorBox);
  const operation = choice('planOperation', OPERATIONS),
    apoapsis = kilometres('planApoapsis'),
    periapsis = kilometres('planPeriapsis'),
    schedule = choice('planSchedule', [...SCHEDULES, KEPT]),
    altitude = kilometres('planAltitude'),
    inclination = kilometres('planInclination'),
    operationField = field('マニューバの種類', operation),
    apoapsisField = field('新しい遠点 Ap', apoapsis, 'km'),
    periapsisField = field('新しい近点 Pe', periapsis, 'km'),
    inclinationField = field('新しい傾斜角', inclination, '°', '0°は東向きの赤道軌道、90°は極軌道'),
    scheduleField = field('噴射時刻', schedule),
    altitudeField = field('噴射する高度', altitude, 'km'),
    passes = choice('planPasses', [
      ['gently', '数回（Δv少）', '1回目は浅く通り、何周かかけて下げます。日数がかかります'],
      ['once', '1回（早い）', '1回で低い軌道まで下げます。足りない分はエンジンで補います']
    ]),
    passesField = field('大気を通る回数', passes),
    manualFields = ['#planLocation', '#planDeltaV', '#planNormal', '#planRadial'].map(id => {
      const label = document.querySelector(id)?.closest('label');
      if (!label) throw Error('マニューバの入力欄が見つかりません: ' + id);
      return label;
    }),
    result = mapRows([
      ['time', '予定時刻まで'],
      ['dv', 'Δv', 'この噴射で変える速度'],
      [
        'burn',
        '噴射時間',
        '自動噴射の推力での所要時間。推力は「詳細（推力・精度・帰還案・比較）」で選べます'
      ],
      ['apoapsis', '噴射後の遠点 Ap'],
      ['periapsis', '噴射後の近点 Pe'],
      ['inclination', '噴射後の傾斜角'],
      ['relative', '噴射後の相対傾斜', '噴射後の軌道面と目標の軌道面のなす角'],
      ['moon', '噴射後のモナカ最接近', '噴射後の1周で、モナカの地表からいちばん近づく高さ'],
      ['home', '噴射後の母星近点', HOME_TIP]
    ]);
  inclination.max = '180';
  // Where the plan goes, and from which orbit its numbers are.
  const placement = choice('planPlacement', []),
    placementField = field(
      '作り方',
      placement,
      '',
      'あとに追加：最後のマニューバの噴射後の軌道から計算します。置き換え：そのマニューバの前の軌道から計算し、あとのマニューバはついてきます'
    ),
    fromText = document.createElement('small');
  fromText.className = 'planFrom';
  creatorBox.prepend(
    placementField,
    fromText,
    operationField,
    apoapsisField,
    periapsisField,
    inclinationField,
    scheduleField,
    altitudeField,
    passesField
  );
  message.before(result.element);
  message.classList.add('planMessage');
  const create = element(document, '#fixManeuver', 'button'),
    createAndRun = button(
      'createAndExecute',
      '作成して実行',
      'マニューバを作成し、続けて自動噴射を始めます（向きを合わせ、時刻を待って噴射します）',
      'primary'
    ),
    creatorButtons = document.createElement('div');
  creatorButtons.className = 'planButtons';
  create.textContent = 'マニューバを作成';
  create.title = 'マニューバを作成します。噴射はあとで、自動でも手動でもできます';
  create.before(creatorButtons);
  creatorButtons.append(createAndRun, create);
  const cancelEdit = document.getElementById('cancelManeuverEdit');
  if (cancelEdit) creatorButtons.append(cancelEdit);
  const drawBox = enabled.closest('label');
  if (drawBox) {
    const text = drawBox.lastChild;
    if (text) text.textContent = ' 噴射後の軌道を地図に描く';
    creatorButtons.after(drawBox);
  }
  // Everything the operations do not need: thrust, the finite-burn comparison, the return plan.
  const details = document.createElement('details'),
    detailsTitle = document.createElement('summary'),
    power = choice('planPower', [
      ['auto', '自動で選ぶ'],
      ['1', '100%'],
      ['0.1', '10%'],
      ['0.01', '1%']
    ]),
    precision = choice('planPrecision', PRECISIONS);
  details.className = 'planDetails';
  detailsTitle.textContent = '詳細（推力・精度・帰還案・比較）';
  details.append(
    detailsTitle,
    field('自動噴射の推力', power, '', '自動：100%で3秒より長い噴射は100%、短い噴射は10%'),
    field(PRECISION_NAME, precision, '', PRECISION_TIP)
  );
  precision.value = String(burnPrecision());
  precision.onchange = () => keepBurnPrecision(Number(precision.value));
  const deorbit = element(document, '#planDeorbit', 'button'),
    finite = creatorBox.querySelector('.finiteBurnControls');
  details.append(deorbit);
  if (finite) details.append(finite);
  creatorBox.append(details);
  // The transfers and the speed match live with the target; the planner says so while there is one.
  const rendezvous = button(
    'planRendezvous',
    '目標への移送・速度合わせ',
    '左の「目標 / 接近」を開きます：目標まで飛ぶ噴射の案、最接近の予測、速度合わせの案'
  );
  details.before(rendezvous);
  rendezvous.onclick = () => {
    const targets = element(document, '.mapTargets', 'details'),
      transfer = element(targets, '.mapTransfer', 'details');
    targets.open = transfer.open = true;
    transfer.scrollIntoView({block: 'nearest'});
    rendezvous.blur();
  };

  // ── Fixed plan ──────────────────────────────────────────────────────────────────────────────
  const legend = planBox.querySelector('legend');
  if (!legend) throw Error('マニューバの見出しが見つかりません');
  legend.textContent = '作成したマニューバ';
  const legendOf = () => legend;
  planBox.id = 'planFixed';
  panel.insertBefore(planBox, creator);
  const plan = mapRows([
      ['state', '状態'],
      ['ignition', '点火まで', '噴射は予定時刻をはさんで前後半分ずつ行うため、予定時刻より早く始まります'],
      ['node', '予定時刻まで'],
      ['dv', '残りΔv / 予定Δv'],
      ['burn', '噴射時間'],
      ['apoapsis', '噴射後の遠点 Ap'],
      ['periapsis', '噴射後の近点 Pe'],
      ['inclination', '噴射後の傾斜角'],
      ['relative', '噴射後の相対傾斜', '噴射後の軌道面と目標の軌道面のなす角'],
      ['moon', '噴射後のモナカ最接近', '噴射後の1周で、モナカの地表からいちばん近づく高さ'],
      ['home', '噴射後の母星近点', HOME_TIP],
      ['angle', '機首の向きの差', '機体の推力の向きと、マニューバの噴射の向きとの角度']
    ]),
    run = button('executeManeuver', '実行開始', RUN_TIP, 'primary'),
    halt = button(
      'stopManeuver',
      '停止',
      '自動噴射を止めます。スロットルは0%、マニューバは残ります',
      'danger'
    ),
    soon = button(
      'retimeSoon',
      '最も早い時刻へ移す',
      '向きを合わせられる最も早い時刻に移します。噴射後の軌道は右の値になります'
    ),
    orbit = button(
      'retimeOrbit',
      '次の周回へ',
      '同じ地点を次に通る時刻に移します。予定どおりの軌道になります'
    ),
    byHand = button('flyBurn', '自分で噴射', BY_HAND_TIP, 'primary'),
    approach = button('warpToBurn', '噴射前まで早送り', APPROACH_TIP),
    again = button(
      'replanManeuver',
      '今の軌道で計算し直す',
      'マニューバの目的に合わせて、今の軌道から噴射を計算し直します。手で決めたマニューバはΔvのままです',
      'primary'
    ),
    planButtons = document.createElement('div'),
    powerText = document.createElement('small'),
    retimeButtons = document.createElement('div'),
    hand = document.createElement('details'),
    handTitle = document.createElement('summary'),
    clear = element(document, '#clearManeuver', 'button'),
    edit = element(document, '#editManeuver', 'button');
  planButtons.className = 'planButtons planActions';
  retimeButtons.className = 'planRetime';
  const outcomeOf = (name: HTMLElement) => {
      const text = document.createElement('small');
      retimeButtons.append(name, text);
      return text;
    },
    nowName = document.createElement('span'),
    outcomes = {orbit: outcomeOf(orbit), soon: outcomeOf(soon), now: outcomeOf(nowName)},
    laterRow = document.createElement('div'),
    earlier = button('planTurnEarlier', '1周早く', '同じ地点を1周前に通るときに移します'),
    afterwards = button('planTurnLater', '1周遅く', '同じ地点を次に通るときに移します');
  nowName.textContent = '「今すぐ噴射」では';
  laterRow.className = 'planButtons';
  laterRow.append(earlier, afterwards);
  const againRow = document.createElement('div'),
    againText = document.createElement('small');
  againRow.id = 'planReplan';
  againRow.className = 'planRetime';
  againRow.append(again, againText);
  // The same for a burn flown by hand, when it is time for it.
  const turnRow = document.createElement('div'),
    turnText = document.createElement('small'),
    turn = button(
      'thrustTurn',
      TURN_LABEL,
      'SASを「噴射」にし、いちばん弱い推力で機首をマニューバの向きへ回して、そろったら推力を0にします'
    );
  turnRow.id = 'planThrustTurn';
  turnRow.className = 'planRetime';
  turnRow.append(turn, turnText);
  // Run and stop share one place; every button keeps its own, whether it can be used now or not.
  planButtons.append(run, byHand, halt, approach, edit, clear);
  planStatus.before(plan.element);
  planStatus.classList.add('planMessage');
  planStatus.before(planButtons);
  powerText.id = 'planPowerNote';
  powerText.hidden = true;
  // It ends the automatic burn as well (maneuver-stop.ts keeps it): beside the start, not among the hand's.
  const precisionRow = field(
    PRECISION_NAME,
    element(document, '#planPrecisionNow', 'select'),
    '',
    PRECISION_TIP
  );
  precisionRow.className = 'planPrecision';
  planStatus.after(powerText, turnRow, precisionRow, againRow, laterRow, retimeButtons, hand);
  hand.className = 'planDetails';
  handTitle.textContent = '手動で噴射するとき';
  hand.append(handTitle, element(document, '#alignManeuver', 'button'));
  // The stop assist (maneuver-stop.ts) was put at the end of the box.
  for (const node of [...planBox.children])
    if (
      ![
        legend,
        plan.element,
        planStatus,
        powerText,
        turnRow,
        precisionRow,
        againRow,
        laterRow,
        retimeButtons,
        planButtons,
        hand
      ].some(x => x === node)
    )
      hand.append(node);

  /** What a finished plan's burn led to, taken once when its engine is cut. */
  const results = new WeakMap<
    ManeuverNodeRecord,
    {orbit: OrbitState; pass: ReturnType<typeof followEncounter>; home: number | null}
  >();
  onInstrumentTick(() => {
    const f = hooks.getFlight(),
      node = f?.maneuver;
    if (!f?.orbit || !node?.complete || f.throttle > 0 || results.has(node)) return;
    // Loaded later, about another body: what the burn led to is not known any more.
    if (plannedOrbit(node).bodyId !== f.orbit.bodyId) return;
    results.set(node, {
      orbit: f.orbit,
      pass: passAhead(f.orbit),
      home: node.returnPlan ? homePeriapsis(f.orbit) : null
    });
  });
  // ── State ───────────────────────────────────────────────────────────────────────────────────
  let scheduleChosen = false,
    lead = 60,
    refusal = '',
    /** Why the last press on a create button made no plan, until something in the form changes. */
    failed = '',
    note = '',
    /** The note is why the automatic burn stopped: only while that is the state of the plan. */
    noteOfStop = '',
    noteEnds = Infinity,
    noted: ManeuverNodeRecord | null = null,
    shownNode: ManeuverNodeRecord | null | undefined,
    shownDone = false,
    /** The fixed plan is open in the form, in the place of its own box. */
    editingPlan = false,
    /** The goal and the time of the plan being changed, where it was made by an operation. */
    editedGoal: {goal: PlannerGoal; epoch: number} | null = null,
    goalNow: PlannerGoal | null = null,
    wasBurning: ManeuverNodeRecord | null = null,
    current: OrbitState | null = null,
    currentTarget: OrbitState | null = null;
  const isManual = () => operation.value === 'manual',
    isHome = () => operation.value === 'home',
    isAir = () => operation.value === 'air',
    gently = () => passes.value !== 'once',
    /** One of the two searches: the next step there and back, or the way home beside it. */
    /** The moon whose entry is chosen. */
    goal = (): Satellite => FURTHER.find(e => e.value === operation.value)?.moon ?? MOON,
    isMoon = () => operation.value === 'moon' || goal() !== MOON || isHome();
  const nextEntry = operation.querySelector<HTMLOptionElement>('option[value=moon]');
  for (const {moon, value} of [...FURTHER].reverse())
    nextEntry?.after(new Option(named('モナカへ移る', moon), value));
  let leaves = false,
    moonNow: MoonStep | null = null,
    homeNow: MoonStep | null = null;
  const operationNow = (): PlannerOperation | null =>
    OPERATIONS.map(([id]) => id).find(
      (id): id is PlannerOperation =>
        id === operation.value && id !== 'manual' && id !== 'moon' && id !== 'home' && id !== 'air'
    ) ?? null;
  const layout = () => {
    const op = operationNow();
    apoapsisField.hidden = !(op === 'apoapsis' || op === 'both');
    periapsisField.hidden = !(op === 'periapsis' || op === 'both');
    inclinationField.hidden = op !== 'inclination';
    scheduleField.hidden = !op;
    // Another operation, other moments: an apsis for the shape, a node for the plane.
    const offered = op ? operationSchedules(op) : [];
    for (const option of schedule.options)
      option.hidden = option.value === KEPT[0] ? !editedGoal : !offered.some(id => id === option.value);
    altitudeField.hidden = !op || schedule.value !== 'altitude';
    for (const label of manualFields) label.hidden = !!op || isMoon() || isAir();
    result.element.hidden = isMoon() || isAir();
    passesField.hidden = !isAir();
  };
  const kmText = (m: number) => (Number.isFinite(m) ? String(Math.max(0, Math.round(m / 100) / 10)) : '');
  const inclinationNow = (o: OrbitState) => orbitInclination(o.r, o.relativeVelocity);
  /** The numbers the player has set; the others show the present orbit. */
  const typed = new Set<HTMLInputElement>();
  const showPresent = () => {
    // While an engine changes the orbit the numbers the player has not touched stand still.
    if (!current || (hooks.getFlight()?.throttle ?? 0) > 0) return;
    for (const [input, text] of [
      [apoapsis, kmText(current.apoapsis)],
      [periapsis, kmText(current.periapsis)],
      [altitude, kmText((Math.max(0, current.periapsis) + current.apoapsis) / 2)],
      [inclination, degreesText(inclinationNow(current))]
    ] as const)
      if (!typed.has(input) && input !== document.activeElement && input.value !== text) input.value = text;
  };
  const prefill = () => {
    typed.clear();
    showPresent();
  };
  const degreesText = (angle: number | null) => (angle === null ? '' : String(Math.round(angle * 10) / 10));
  /**
   * The number in a field. A field the player has not touched means the present value itself; one that says
   * the present value rounded means it too, not a change by the rounding.
   */
  const wanted = (input: HTMLInputElement, scale: number, now: number | null, shown: string) => {
    if (input.value.trim() === '') return undefined;
    const value = Number(input.value);
    return now !== null &&
      Number.isFinite(now) &&
      shown !== '' &&
      (value === Number(shown) || !typed.has(input))
      ? Math.max(0, now)
      : value * scale;
  };
  const burnTime = (f: Flight, dv: number, chosen: number | null = null): BurnTime | null => {
    try {
      const estimate = captureBurnEstimate(f, dv);
      if (!estimate.enough) return null;
      const throttle =
        chosen ?? (power.value === 'auto' ? (estimate.duration < 3 ? 0.1 : 1) : Number(power.value));
      return {full: estimate.duration, throttle, seconds: estimate.duration / throttle};
    } catch {
      return null;
    }
  };
  /** Why there is no burn time: the engine is not lit, or the fuel does not reach. */
  const burnRefusal = (f: Flight, dv: number): string => {
    try {
      return captureBurnEstimate(f, dv).enough ? '' : '燃料が足りません（今の段）';
    } catch {
      return 'エンジン未点火';
    }
  };
  /** The thrust beside a burn time, with the reason when the planner took less than all of it. */
  const thrustText = (f: Flight, dv: number, throttle: number) =>
    '（推力' +
    Math.max(1, Math.round(throttle * 100)) +
    // One piece with the per cent sign: the English display knows 「%・」 by itself too.
    (throttle === 0.1 && power.value === 'auto' && burnTime(f, dv)?.throttle === 0.1
      ? '%・短い噴射のため）'
      : '%）');
  const executionThrottle = (dv: number) => {
    const f = hooks.getFlight();
    return (f && burnTime(f, dv)?.throttle) ?? (power.value === 'auto' ? 0.1 : Number(power.value));
  };
  /**
   * What the electricity has to say about turning to `direction` before an ignition `wait` seconds away: that
   * there is none, or that it will not last; with what helps this craft. '' while it is enough.
   */
  const powerNote = (f: Flight, direction: T.Vector3, wait: number) => {
    const empty = attitudeReading(f)?.sas === 'power' && degreesTo(f, direction) > 2,
      short = turnShortage(f, direction, wait);
    if (!empty && !short) return '';
    const turn = thrustTurn(f, degreesTo(f, direction), turnWithin(wait));
    return (
      (short || POWERLESS) +
      '\n' +
      // The automatic burn has a way of its own (maneuver-session.ts): what it will do.
      (short && turn
        ? (wait < turnLead(turn)
            ? '自動噴射は先に弱い噴射'
            : '自動噴射は点火の約' + Math.round(turnLead(turn) / 5) * 5 + '秒前に弱い噴射') +
          pushText(turn) +
          'で向きを合わせます' +
          (wait < turnLead(turn) ? '。点火は予定より遅れます' : '')
        : powerWays(f, document.body.classList.contains('touch')))
    );
  };
  /** Seconds to turn to `direction`, settle, and burn half of `dv`. */
  const leadFor = (f: Flight, direction: T.Vector3, dv: number) =>
    soonLead(hooks.forward(f).angleTo(direction), burnTime(f, dv)?.seconds ?? 0, slowness(f));
  /** The same for the burn in the form: on another orbit the craft comes from the burn before it. */
  const reach = (f: Flight, direction: T.Vector3, dv: number) => {
    const base = hooks.base();
    return !base?.chained
      ? leadFor(f, direction, dv)
      : Math.max(
          MIN_LEAD,
          Math.ceil(
            ((base.heading
              ? leastLead(base.heading.angleTo(direction), burnTime(f, dv)?.seconds ?? 0, slowness(f))
              : leadFor(f, direction, dv)) +
              base.halfBurn) /
              10
          ) * 10
        );
  };
  const setOperation = (value: string) => {
    if (operation.value !== value) operation.value = value;
    layout();
  };
  for (const type of ['input', 'change']) creatorBox.addEventListener(type, () => (failed = ''));
  /** Greys a button out in its place; a press on it says why instead of doing it. */
  const refuse = (b: HTMLButtonElement, reason: string, tip: string) => {
    const off = reason ? 'true' : 'false';
    if (b.getAttribute('aria-disabled') !== off) b.setAttribute('aria-disabled', off);
    setTitle(b, reason || tip);
  };
  planButtons.addEventListener(
    'click',
    e => {
      const b = e.target instanceof Element ? e.target.closest('button') : null;
      if (b?.getAttribute('aria-disabled') !== 'true') return;
      e.stopImmediatePropagation();
      outcome(b.title, 6);
    },
    true
  );
  operation.onchange = () => {
    scheduleChosen = false;
    prefill();
    layout();
    enabled.checked = true;
    hooks.refresh();
  };
  schedule.onchange = () => {
    scheduleChosen = true;
    layout();
    enabled.checked = true;
    hooks.refresh();
  };
  passes.onchange = () => {
    failed = '';
    hooks.refresh();
  };
  power.onchange = () => hooks.refresh();
  placement.onchange = () => {
    scheduleChosen = false;
    enabled.checked = true;
    typed.clear();
    hooks.place(placement.value);
  };
  for (const input of [apoapsis, periapsis, altitude, inclination])
    input.addEventListener('input', () => {
      typed.add(input);
      enabled.checked = true;
      hooks.refresh();
    });
  // The player picked 「マップ上の指定地点」 from the list: there is no point until the orbit is clicked.
  location.addEventListener('change', () => {
    if (location.value === 'custom') delete location.dataset.epoch;
    enabled.checked = true;
    hooks.refresh();
  });
  /** Says what a press led to; `seconds`: only for so long. */
  const outcome = (text: string, seconds = Infinity) => {
    note = text;
    noteOfStop = '';
    noteEnds = performance.now() + seconds * 1000;
    noted = hooks.getFlight()?.maneuver ?? null;
    hooks.refresh();
  };
  const make = (execute: boolean) => {
    if (isAir()) {
      failed = hooks.air.start(gently());
      if (failed) hooks.refresh();
      else outcome('');
      return;
    }
    if (isMoon()) {
      failed = hooks.moon.make(
        !!hooks.base()?.chained,
        isHome() ? 'return' : undefined,
        leaves ? goal() : undefined
      );
      if (failed) hooks.refresh();
      else outcome(execute ? startBurnExecution(!!hooks.later()) : '');
      return;
    }
    // The plan being flown gives way to the new one; one after it leaves it alone.
    const chained = !!hooks.base()?.chained,
      // A plan that is not the first is reached through those before it.
      whole = chained || !!hooks.placement()?.value.startsWith('insert');
    if (!chained) stopBurnExecution('マニューバの変更');
    const dv = Math.hypot(
      ...['#planDeltaV', '#planNormal', '#planRadial'].map(id => Number(element(document, id, 'input').value))
    );
    const problem = hooks.create(executionThrottle(dv), power.value === 'auto');
    failed = problem;
    if (problem) {
      hooks.refresh();
      return;
    }
    creator.open = false;
    outcome(execute && autopilotStatus()?.id !== 'burn' ? startBurnExecution(whole) : '');
  };
  create.onclick = () => make(false);
  createAndRun.onclick = () => make(true);
  run.onclick = () => outcome(startBurnExecution());
  // The other way to fly the plan: back in the flight view the hints name each step (burn-coach.ts).
  byHand.onclick = () => {
    const f = hooks.getFlight(),
      node = f?.maneuver;
    byHand.blur();
    if (!f || !node || node.complete) return;
    // From here on every clock is that of the full thrust the hints will ask for.
    flyByHand(node);
    if (!node.onAlignment && (nodeTiming(f)?.ignitionIn ?? 0) > APPROACH_LEAD + 5 && warpingToBurn() !== node)
      warpToBurn(node);
    element(document, '#closeOrbitMap', 'button').click();
    notify('自分で噴射：画面の上の案内が、向き・点火・切る時を伝えます');
  };
  approach.onclick = () => {
    const node = hooks.getFlight()?.maneuver;
    if (node) warpToBurn(node);
    approach.blur();
    hooks.refresh();
  };
  halt.onclick = () => {
    stopBurnExecution();
    hooks.refresh();
  };
  /** An orbit in a line: apsides, and the inclination where that is what differs or was asked for. */
  const orbitText = (o: OrbitState, tilt = false) =>
    (o.energy >= 0
      ? 'Ap なし（脱出）/ Pe ' + altitudeText(o.periapsis)
      : 'Ap ' + altitudeText(o.apoapsis) + ' / Pe ' + altitudeText(o.periapsis)) +
    (tilt ? ' / ' + inclinationText(o) : '');
  const tilted = (a: OrbitState, b: OrbitState) => a.normal.angleTo(b.normal) > 0.0017;
  /** The same orbit as far as a burn can tell: within 300 m and a tenth of a degree. */
  const sameOrbit = (a: OrbitState, b: OrbitState) =>
    !tilted(a, b) &&
    a.energy < 0 === b.energy < 0 &&
    Math.abs(a.periapsis - b.periapsis) < 300 &&
    (a.energy >= 0 || Math.abs(a.apoapsis - b.apoapsis) < 300);
  const move = (when: 'soon' | 'orbit') => {
    const {wanted} = hooks.retimeChoices() ?? {},
      problem = hooks.retime(when),
      node = hooks.getFlight()?.maneuver,
      after = node && plannedOrbit(node);
    outcome(
      problem ||
        (after && wanted && !sameOrbit(after, wanted)
          ? '時刻を移しました。噴射後の軌道は変わります：' +
            orbitText(after, tilted(after, wanted)) +
            '（元の予定 ' +
            orbitText(wanted, tilted(after, wanted)) +
            '）'
          : '')
    );
  };
  soon.onclick = () => move('soon');
  orbit.onclick = () => move('orbit');
  turn.onclick = () => {
    // Why it is not time for it stands beside the button.
    if (turn.getAttribute('aria-disabled') !== 'true') outcome(startThrustTurn(), 8);
  };
  again.onclick = () => outcome(hooks.replan());
  earlier.onclick = () => outcome(hooks.shift(-1), 6);
  afterwards.onclick = () => outcome(hooks.shift(1), 6);
  /** The ways on for a plan whose time has gone by, each with the orbit it leads to before it is pressed. */
  const showRetime = (choices: RetimeChoices | null) => {
    const appears = !!choices && retimeButtons.hidden;
    retimeButtons.hidden = !choices;
    if (!choices) return;
    const {wanted, chosen} = choices,
      same = (c: RetimeChoice | null) => !!c?.orbit && sameOrbit(c.orbit, wanted);
    for (const [key, b] of [
      ['orbit', orbit],
      ['soon', soon],
      ['now', null]
    ] as const) {
      const c = choices[key],
        cell = outcomes[key];
      cell.hidden = !c;
      if (!b) nowName.hidden = !c;
      if (!c) continue;
      setText(
        cell,
        c.orbit
          ? (c.time < 1 ? 'いま' : 'あと ' + untilText(c.time)) +
              ' · ' +
              (same(c) ? '予定どおり' : c.recomputed ? '計算し直し' : 'Δvは同じ') +
              '\n' +
              orbitText(c.orbit, tilted(c.orbit, wanted))
          : '選べません：' + c.refusal
      );
      cell.dataset.tone = !c.orbit ? '' : same(c) ? 'ok' : 'warn';
      if (!b) continue;
      b.disabled = !c.orbit;
      b.setAttribute('aria-pressed', String(chosen === key));
      // The press offered first is the one that gives the orbit that was planned.
      b.classList.toggle(
        'primary',
        !chosen && !!c.orbit && (key === 'orbit' ? same(c) : !same(choices.orbit))
      );
    }
    // On a low screen they open under the edge of the panel. Not while the pointer is on its buttons.
    if (appears && !panel.matches(':hover')) retimeButtons.scrollIntoView({block: 'nearest'});
  };
  layout();

  /** The angle between an orbit's plane and the target's; '' without a target about the same body. */
  const relativeText = (o: OrbitState, target: OrbitState | null) =>
    target && target.bodyId === o.bodyId && o.normal.lengthSq() > 0.5
      ? ((o.normal.angleTo(target.normal) * 180) / Math.PI).toFixed(2) + '°'
      : '';
  /** The orbit and the target of this moment: what the operations work on, also while the form is closed. */
  const follow = (o: OrbitState, target: OrbitState | null) => {
    current = o;
    currentTarget = target && target.bodyId === o.bodyId ? target : null;
    showPresent();
  };
  const compute = (o: OrbitState, target: OrbitState | null = null) => {
    follow(o, target);
    const base = hooks.base(),
      chained = !!base?.chained;
    refusal = '';
    goalNow = null;
    const f = hooks.getFlight(),
      op = operationNow();
    if (!f) return;
    if (f.landed) {
      refusal = '着地しています。マニューバは飛行中に作成できます';
      return;
    }
    const plane = operation.querySelector<HTMLOptionElement>('option[value=plane]');
    if (plane) {
      // Not only grey: the entry says what it needs.
      plane.disabled = !currentTarget && op !== 'plane';
      setText(plane, currentTarget ? '目標と軌道面を合わせる' : '目標と軌道面を合わせる（要・目標）');
    }
    // A moon's orbit has a plane to match; meeting it is what its own entry does.
    rendezvous.hidden = !currentTarget || 'moon' in currentTarget;
    moonNow = hooks.moon.step(chained);
    // Which moon to go to is a question only before the way there; from then on the flight answers it.
    const outward = moonNow?.kind === 'departure' && !moonNow.adds,
      // About another planet: home, or one of its own moons. (From such a moon there is one way, back to the planet.)
      about = o.bodyId === MOON.parent ? null : o.bodyId,
      circling = outward || (moonNow?.kind === 'return' && !moonNow.adds),
      offered = (moon: Satellite) => !!o.body.parent && (about ? circling && moon.parent === about : outward);
    leaves = about ? FURTHER.some(({moon}) => offered(moon)) : outward;
    if (goal() !== MOON && !offered(goal())) setOperation('moon');
    const onward = leaves && about ? hooks.moon.step(chained, MOON) : null;
    if (leaves) moonNow = hooks.moon.step(chained, goal());
    for (const {moon, value} of FURTHER) {
      const entry = operation.querySelector<HTMLOptionElement>('option[value="' + value + '"]');
      if (entry) entry.hidden = entry.disabled = !offered(moon);
    }
    // The way home is the first entry there already.
    homeNow = onward ? null : hooks.moon.home(chained);
    // Beside the next step while that is another one; else they are the same entry.
    const homeEntry = operation.querySelector<HTMLOptionElement>('option[value=home]');
    if (homeEntry) homeEntry.hidden = homeEntry.disabled = !homeNow;
    if (isHome() && !homeNow) setOperation('moon');
    const airEntry = operation.querySelector<HTMLOptionElement>('option[value=air]'),
      airy = !chained && !!hooks.air.look(gently());
    if (airEntry) airEntry.hidden = airEntry.disabled = !airy;
    if (isAir() && !airy) setOperation('moon');
    if (finite instanceof HTMLElement) finite.hidden = chained;
    // Another plan burns before it: there is no "now" for it.
    const nowEntry = location.querySelector<HTMLOptionElement>('option[value=now]');
    if (nowEntry) nowEntry.hidden = nowEntry.disabled = chained;
    if (chained && location.value === 'now') location.value = 'soon';
    if (base?.refusal) {
      refusal = base.refusal;
      return;
    }
    const moonEntry = operation.querySelector<HTMLOptionElement>('option[value=moon]');
    if (moonEntry && moonNow)
      setText(moonEntry, onward ? onward.name : leaves ? 'モナカへ移る' : moonNow.name);
    if (isAir()) return;
    if (isMoon()) {
      if (chained && (isHome() || !moonNow?.adds))
        refusal =
          !isHome() && moonNow?.kind === 'departure'
            ? named(
                'モナカへ移る噴射は、いま飛んでいる軌道からだけ探せます。前のマニューバを終えてから作るか、「作り方」で置き換えてください',
                moonNow.moon
              )
            : 'このマニューバは、いま飛んでいる軌道からだけ作れます';
      return;
    }
    const available = scheduleAvailability(
      o,
      op === 'plane' && currentTarget ? currentTarget.normal : undefined
    );
    for (const option of schedule.options) {
      const reason =
        SCHEDULES.map(([id]) => id)
          .filter(id => id === option.value)
          .map(id => available[id])[0] ?? '';
      option.disabled = !!reason;
      if (option.title !== reason) option.title = reason;
    }
    if (op && !scheduleChosen) {
      const best = defaultSchedule(op, o);
      if (schedule.value !== best) {
        schedule.value = best;
        layout();
      }
    }
    if (op) {
      const at = SCHEDULES.map(([id]) => id).find(id => id === schedule.value) ?? 'soon',
        request: PlannerRequest = {
          operation: op,
          schedule: at,
          apoapsis: wanted(apoapsis, 1000, o.apoapsis, kmText(o.apoapsis)),
          periapsis: wanted(periapsis, 1000, o.periapsis, kmText(o.periapsis)),
          altitude: wanted(altitude, 1000, null, ''),
          inclination: wanted(inclination, 1, inclinationNow(o), degreesText(inclinationNow(o))),
          targetNormal:
            currentTarget?.normal ??
            (op === 'plane' && editedGoal?.goal.normal ? new T.Vector3(...editedGoal.goal.normal) : null),
          lead
        },
        kept = schedule.value === KEPT[0] ? editedGoal : null;
      try {
        const goal: PlannerGoal = {
          ...plannerGoal(request),
          ...(kept ? {at: kept.goal.at, altitude: kept.goal.altitude} : {})
        };
        let planned = kept ? goalPlan(o, goal, kept.epoch - (o.universalTime ?? 0)) : plannerPlan(o, request);
        // An apsis the burn before stands on, or too soon after it: its next pass is meant.
        if (!kept && chained && planned.time < lead && Number.isFinite(o.period))
          planned = goalPlan(o, goal, planned.time + o.period);
        if (chained) planned.location = {universalTime: (o.universalTime ?? 0) + planned.time};
        goalNow = goal;
        const {prograde, normal, radial} = planned.components,
          basis = orbitalBasis(o.r, o.relativeVelocity),
          // Along the path, or nearly so, but for what turns the plane.
          direction = isPlaneOperation(op)
            ? basis.prograde
                .multiplyScalar(prograde)
                .addScaledVector(basis.normal, normal)
                .addScaledVector(basis.radial, radial)
            : o.relativeVelocity.clone().multiplyScalar(prograde < 0 ? -1 : 1);
        lead = reach(f, direction, Math.hypot(prograde, normal, radial));
        location.value = typeof planned.location === 'string' ? planned.location : 'custom';
        if (typeof planned.location === 'object')
          location.dataset.epoch = String(planned.location.universalTime);
        delete location.dataset.tolerance;
        element(document, '#planDeltaV', 'input').value = String(Number(prograde.toFixed(4)));
        element(document, '#planNormal', 'input').value = String(Number(normal.toFixed(4)));
        element(document, '#planRadial', 'input').value = String(Number(radial.toFixed(4)));
      } catch (error) {
        refusal =
          o.energy >= 0 &&
          o.body.parent &&
          moonNow?.kind !== 'departure' &&
          (homeNow || moonNow?.kind === 'return')
            ? ONLY_PASSING
            : error instanceof Error
              ? error.message
              : String(error);
      }
    } else if (location.value === 'soon') {
      const [prograde = 0, normal = 0, radial = 0] = ['#planDeltaV', '#planNormal', '#planRadial'].map(id =>
          Number(element(document, id, 'input').value)
        ),
        basis = orbitalBasis(o.r, o.relativeVelocity),
        dv = Math.hypot(prograde, normal, radial);
      if (dv >= 0.5)
        lead = reach(
          f,
          basis.prograde
            .multiplyScalar(prograde)
            .addScaledVector(basis.normal, normal)
            .addScaledVector(basis.radial, radial),
          dv
        );
    } else if (location.value === 'custom') {
      // The point picked earlier has been passed: it is asked for again.
      if (Number(location.dataset.epoch) < (chained ? o.universalTime : f.universalTime))
        delete location.dataset.epoch;
      if (!location.dataset.epoch) refusal = PICK_POINT;
    }
  };
  const inclinationText = (o: OrbitState) => {
    const value = inclinationNow(o);
    return value === null ? '—' : value.toFixed(1) + '°';
  };
  const periapsisTone = (o: OrbitState): RowTone =>
    o.periapsis < Math.max(0, o.body.atmosphereTop) ? 'danger' : airBelow(o, false) ? 'warn' : '';
  /** A plan after the vessel's own: what is expected of it now. Its burn has no clock and no engine of its own yet. */
  function showLater(f: Flight, o: OrbitState, target: OrbitState | null, view: LaterView): void {
    const {plan: later, burnTime: seconds, refusal: fixed, earlier: hasEarlier} = view,
      {node, orbit, refusal: why, estimate} = later,
      total = Math.hypot(...node.impulse);
    if (note && performance.now() > noteEnds) note = '';
    plan.set(
      'state',
      why
        ? 'このままではできません'
        : estimate
          ? named(
              '推定：モナカに着いたら計算し直します',
              satelliteById(orbit?.bodyId) ?? (orbit && followEncounter(orbit)?.body)
            )
          : '前のマニューバの噴射を待ちます',
      why ? 'warn' : ''
    );
    plan.set('node', why ? '—' : untilText(Math.max(0, node.universalTime - f.universalTime)));
    plan.set('dv', why ? '—' : total.toFixed(node.tolerance === 0.05 ? 2 : 1) + ' m/s');
    plan.set(
      'burn',
      why || seconds === null
        ? '—'
        : untilText(seconds / (node.executionThrottle ?? 1)) +
            '（推力' +
            Math.round((node.executionThrottle ?? 1) * 100) +
            '%）'
    );
    plan.set('apoapsis', !orbit ? '—' : orbit.energy >= 0 ? 'なし（脱出）' : altitudeText(orbit.apoapsis));
    plan.set('periapsis', orbit ? altitudeText(orbit.periapsis) : '—', orbit ? periapsisTone(orbit) : '');
    plan.set('inclination', orbit ? inclinationText(orbit) : '—');
    const pass = orbit && passAhead(orbit),
      relative = orbit ? relativeText(orbit, target) : '';
    plan.show('moon', !!pass);
    if (pass) showPass(plan, pass);
    const way = orbit && followLeaving(orbit);
    plan.show('home', !!way);
    if (way) plan.set('home', homeText(way), way.periapsis < 10000 ? 'warn' : '');
    plan.show('relative', !!relative);
    plan.set('relative', relative || '—');
    setText(planStatus, note || why);
    planStatus.dataset.tone = note || why ? 'warn' : '';
    powerText.hidden = turnRow.hidden = precisionRow.hidden = againRow.hidden = hand.hidden = true;
    showRetime(null);
    const moon = later.place.at === 'moon';
    laterRow.hidden = moon || !!why;
    earlier.disabled = !hasEarlier;
    refuse(edit, fixed, EDIT_TIP);
  }
  return {
    follow,
    get lead() {
      return lead;
    },
    leadFor,
    compute,
    showCreator(preview, error) {
      if (isAir()) {
        const found = hooks.air.look(gently()),
          why = refusal || (found?.refusal ?? '');
        setText(message, why || failed || (found?.words ?? ''));
        message.dataset.tone = why || failed ? 'warn' : '';
        // It is flown from its start on: there is nothing to be made and left lying.
        create.disabled = true;
        createAndRun.disabled = !!why;
        document.body.classList.remove('map-picking');
        return false;
      }
      if (isMoon()) {
        const step = isHome() ? homeNow : moonNow,
          why = refusal || (step?.refusal ?? '');
        setText(message, why || failed || (step?.note ?? ''));
        message.dataset.tone = why || failed ? 'warn' : '';
        create.disabled = createAndRun.disabled = !!why;
        document.body.classList.remove('map-picking');
        return false;
      }
      const f = hooks.getFlight(),
        problem = refusal || error,
        p = problem ? null : preview;
      const dv = p ? p.impulse.length() : 0,
        base = hooks.base(),
        chained = !!base?.chained;
      result.set('time', p && f ? untilText(chained ? p.universalTime - f.universalTime : p.time) : '—');
      result.set('dv', p ? dv.toFixed(1) + ' m/s' : '—');
      const burn = f && p && dv > 0 ? burnTime(f, dv) : null,
        why = f && p && dv > 0 && !burn ? burnRefusal(f, dv) : '';
      result.set(
        'burn',
        (f && burn && untilText(burn.seconds) + thrustText(f, dv, burn.throttle)) ||
          (why ? '—（' + why + '）' : '—'),
        why ? 'warn' : ''
      );
      const after = p?.orbit;
      result.set(
        'apoapsis',
        !after ? '—' : after.energy >= 0 ? 'なし（脱出）' : altitudeText(after.apoapsis)
      );
      result.set('periapsis', after ? altitudeText(after.periapsis) : '—', after ? periapsisTone(after) : '');
      result.set('inclination', after ? inclinationText(after) : '—');
      const relative = after ? relativeText(after, currentTarget) : '';
      result.set('relative', relative || '—');
      result.show('relative', !!currentTarget);
      const pass = after && dv >= 0.5 ? passAhead(after) : null;
      result.show('moon', !!pass);
      if (pass) showPass(result, pass);
      const way = after && dv >= 0.5 ? followLeaving(after) : null;
      result.show('home', !!way);
      if (way) result.set('home', homeText(way), way.periapsis < 10000 ? 'warn' : '');
      const caution = !after
        ? ''
        : dv < 0.5 && isManual()
          ? 'Δvを入力するか、地図の色付きの丸をドラッグしてください'
          : p && burn && location.value !== 'now' && p.time < burn.seconds / 2
            ? '点火の時刻をもう過ぎています。噴射時刻を選び直してください'
            : after.periapsis < 0
              ? '噴射後の軌道は地表と交差します'
              : after.periapsis < after.body.atmosphereTop
                ? '噴射後の軌道は大気に入ります'
                : airBelow(after, false)
                  ? '噴射後の近点は大気のすぐ上です（大気の上端 ' + after.body.atmosphereTop / 1000 + ' km）'
                  : '';
      setText(
        message,
        problem ||
          failed ||
          [
            caution,
            f && p && dv >= 0.5 && !chained ? powerNote(f, p.impulse, p.time - (burn?.seconds ?? 0) / 2) : ''
          ]
            .filter(Boolean)
            .join('\n')
      );
      const picking = problem === PICK_POINT;
      message.dataset.tone = picking ? 'ask' : 'warn';
      const none = !p || dv < 0.5;
      create.disabled = createAndRun.disabled = none;
      const waiting = picking && enabled.checked && panel.open && creator.open;
      if (document.body.classList.contains('map-picking') !== waiting)
        document.body.classList.toggle('map-picking', waiting);
      return !!p;
    },
    showPlan(o, target = null, forecast = null) {
      const f = hooks.getFlight(),
        node = f?.maneuver ?? null,
        later = hooks.later();
      if (shownNode !== node) {
        // A plan came or went: its box is what matters now, or the way to a new one.
        if (shownNode !== undefined || node) creator.open = !node && !later;
        shownNode = node;
        shownDone = false;
      }
      if (node && node.complete !== shownDone) {
        shownDone = node.complete;
      }
      if (editingPlan && !node && !later) this.editing(false);
      // While it is changed by numbers the form stands in its place: no scrolling between the two.
      const where = hooks.placement();
      // With the form of a new plan open the list over it says what is planned: one long form at a time.
      planBox.hidden = (!node && !later) || editingPlan || (!!where && creator.open);
      const base = hooks.base(),
        [mode] = (where?.value ?? '').split(':');
      placementField.hidden = !where || editingPlan;
      if (where) {
        if (signatureChanged(placement, JSON.stringify(where.options)))
          placement.replaceChildren(
            ...where.options.map(([value, name]) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = name;
              return option;
            })
          );
        if (placement.value !== where.value) placement.value = where.value;
      }
      // Which orbit the numbers of the draft start from is never left to be guessed.
      fromText.hidden = !where || !base || !!base.refusal;
      if (base && where) setText(fromText, '計算の元：' + base.from + '（' + orbitText(base.orbit) + '）');
      if (!editingPlan) setText(creatorState, '案・未作成');
      setText(
        create,
        editingPlan
          ? '変更を適用'
          : mode === 'append'
            ? 'マニューバを追加'
            : mode === 'insert'
              ? '前に入れる'
              : mode === 'replace'
                ? 'マニューバを置き換える'
                : 'マニューバを作成'
      );
      setText(
        createAndRun,
        editingPlan
          ? base?.chained
            ? '適用してすべて実行'
            : '適用して実行'
          : mode === 'append'
            ? '追加してすべて実行'
            : mode === 'insert'
              ? '入れてすべて実行'
              : mode === 'replace'
                ? base?.chained
                  ? '置き換えてすべて実行'
                  : '置き換えて実行'
                : '作成して実行'
      );
      // The burn that is flying goes on: a plan added behind it needs no start.
      createAndRun.hidden = !!where && !!base?.chained && autopilotStatus()?.id === 'burn';
      // A finished plan makes way: the next one is made at the top of the panel.
      const first = node?.complete && !later && creator.open ? creator : planBox;
      if (creator.compareDocumentPosition(planBox) & (first === planBox ? 4 : 2))
        (first === planBox ? creator : planBox).before(first);
      const alone = !later;
      for (const part of [run, halt, approach]) part.classList.toggle('planGone', !alone);
      laterRow.hidden = alone;
      setText(legendOf(), later ? later.label : (f && planLabel(f)) || '作成したマニューバ');
      plan.show('ignition', alone);
      plan.show('angle', alone);
      if (f && later) return showLater(f, o, target, later);
      if (!f || !node) return;
      if (
        note &&
        (noted !== node ||
          performance.now() > noteEnds ||
          (noteOfStop && (node.complete || lastAutopilotStop() !== noteOfStop)))
      )
        note = noteOfStop = '';
      const flying = autopilotStatus(),
        turning = flying?.id === 'turn',
        burning = flying?.id === 'burn' || turning,
        remaining = Math.hypot(...node.remaining),
        total = Math.hypot(...node.impulse),
        untouched = maneuverUntouched(node),
        overdue = !burning && maneuverOverdue(node, f.universalTime),
        // The clock the flight screen's node readout uses (node-timing.ts); the automatic burn's own while
        // it runs.
        timing = nodeTiming(f),
        automatic = burning ? burnTiming() : null,
        seconds = automatic?.burnTime ?? timing?.burnTime ?? null,
        // A burn into orbit goes on with the next stage by itself.
        across = !!timing?.staged && !!node.capture?.staged,
        known = !!timing && (timing.enough || across) && seconds !== null && Number.isFinite(seconds),
        dt = node.universalTime - f.universalTime,
        ignition =
          node.onAlignment || timing?.partial || !known ? null : (automatic?.ignitionIn ?? timing.ignitionIn),
        late = !burning && !node.complete && untouched && ignition !== null && ignition < 0;
      // The automatic burn ended without finishing this plan: why, until something else is done with it.
      if (burning) {
        wasBurning = turning ? null : node;
        note = '';
      } else if (wasBurning) {
        const why = lastAutopilotStop();
        if (wasBurning === node && !node.complete && why && !note) {
          note = '自動噴射は止まりました：' + why;
          noteOfStop = why;
          noteEnds = Infinity;
          noted = node;
        }
        wasBurning = null;
      }
      const special = !!(node.capture || node.returnPlan || node.departure || node.rendezvous),
        choices = burning || node.complete || special ? null : hooks.retimeChoices(),
        // Another orbit than the plan's own burn accounts for. A plan that is late has its ways on below,
        // which start from the present orbit too.
        drift = choices || !forecast ? '' : forecast.drift,
        redo = drift && forecast ? hooks.replanChoice(forecast) : null;
      const digits = node.tolerance === 0.05 ? 2 : 1;
      const [state, tone]: [string, 'ok' | 'warn' | ''] = node.complete
        ? ['完了', 'ok']
        : burning
          ? [(flying.warn || turning ? '' : '自動噴射中：') + flying.phase, flying.warn ? 'warn' : 'ok']
          : overdue
            ? ['予定時刻を過ぎています', 'warn']
            : late
              ? ['点火の時刻を過ぎました', 'warn']
              : drift === 'orbit' || drift === 'thrust'
                ? ['軌道が変わりました', 'warn']
                : !untouched
                  ? [f.throttle > 0 ? '噴射中' : '途中で停止', f.throttle > 0 ? 'ok' : 'warn']
                  : node.onAlignment
                    ? ['向きがそろい次第噴射', '']
                    : ['待機中（まだ噴射しません）', ''];
      plan.set('state', state, tone);
      const live = !node.complete;
      plan.set(
        'ignition',
        !live
          ? '—'
          : node.onAlignment && untouched
            ? '向きがそろい次第'
            : ignition === null
              ? '—'
              : ignition < 0
                ? untouched
                  ? untilText(-ignition) + ' 超過'
                  : '—'
                : untilText(ignition),
        late || overdue ? 'warn' : ''
      );
      plan.set(
        'node',
        node.onAlignment || !live ? '—' : dt >= 0 ? untilText(dt) : untilText(-dt) + ' 超過',
        overdue ? 'warn' : ''
      );
      // The core takes any thrust off the plan, also one that did not bring its orbit nearer.
      plan.set(
        'dv',
        remaining.toFixed(digits) + ' / ' + total.toFixed(digits) + ' m/s',
        drift === 'thrust' ? 'warn' : '',
        drift === 'thrust'
          ? 'マニューバの向きではない噴射も差し引かれています。残りを噴射してもマニューバの軌道にはなりません'
          : ''
      );
      const why = live && !known ? burnRefusal(f, remaining) : '';
      plan.set(
        'burn',
        known && live
          ? timing.slowFinish !== null && !automatic
            ? '手動 ' + untilText(seconds) + ' · 自動 ' + untilText(timing.slowFinish)
            : untilText(seconds) +
              (across
                ? '（途中で次の段に点火）'
                : timing.slowFinish !== null
                  ? '（100%・最後は絞る）'
                  : thrustText(f, total, automatic ? timing.planThrottle : timing.throttle))
          : why
            ? '—（' + why + '）'
            : '—',
        why ? 'warn' : ''
      );
      const planned = plannedOrbit(node),
        // The plans to the Moon and back name a kick in one instant; the forecast has the burn's length in it.
        compared = !!drift || !(node.departure || node.returnPlan),
        // What the finished burn led to stays as it was, wherever the craft goes afterwards.
        result = node.complete ? results.get(node) : undefined,
        settled = planned.bodyId !== o.bodyId || !compared,
        // From the orbit being flown; what was planned stands beside it where that is something else.
        after = node.complete ? (settled && result?.orbit) || planned : (forecast?.orbit ?? planned),
        reached = (wanted: number, then: number, now: number) =>
          node.complete
            ? // About another body by now, or never meant to the kilometre: nothing to compare.
              settled && (result || planned.bodyId !== o.bodyId)
              ? altitudeText(then)
              : (compared ? altitudeText(wanted) + '（現在 ' : '') +
                altitudeText(now) +
                (compared ? '）' : '')
            : altitudeText(then) +
              (compared && Number.isFinite(wanted) && Math.abs(then - wanted) > Math.max(2000, wanted * 0.01)
                ? '（予定 ' + altitudeText(wanted) + '）'
                : '');
      plan.set(
        'apoapsis',
        after.energy >= 0 ? 'なし（脱出）' : reached(planned.apoapsis, after.apoapsis, o.apoapsis)
      );
      plan.set(
        'periapsis',
        reached(planned.periapsis, after.periapsis, o.periapsis),
        node.complete ? '' : periapsisTone(after)
      );
      plan.set(
        'inclination',
        inclinationText(after) +
          (node.complete
            ? !settled
              ? '（現在 ' + inclinationText(o) + '）'
              : ''
            : Math.abs((inclinationNow(after) ?? 0) - (inclinationNow(planned) ?? 0)) > 0.2
              ? '（予定 ' + inclinationText(planned) + '）'
              : '')
      );
      const pass = result ? result.pass : passAhead(node.complete ? o : after);
      plan.show('moon', !!pass);
      if (pass) showPass(plan, pass);
      const home =
          node.complete && !node.returnPlan
            ? null
            : result
              ? result.home
              : homePeriapsis(node.complete ? o : after),
        way = node.returnPlan ? null : followLeaving(node.complete ? o : after);
      plan.show('home', home !== null || !!way);
      const aim = node.returnPlan?.targetPeriapsis,
        homeOff = home !== null && !!aim && untouched && Math.abs(home - aim) > 1000;
      if (home !== null)
        plan.set(
          'home',
          altitudeText(home) + (aim ? '（狙い ' + aim / 1000 + ' km）' : ''),
          home < 10000 ? 'warn' : '',
          aim
            ? '噴射は一瞬の加速として ' +
                aim / 1000 +
                ' kmを狙って探します。実際の噴射には時間がかかるので、その間に進むぶん近点がずれます。左の値が、時間も入れて計算した近点です'
            : ''
        );
      if (way) plan.set('home', homeText(way), way.periapsis < 10000 ? 'warn' : '');
      const relative = relativeText(after, target);
      plan.show('relative', !!relative);
      plan.set(
        'relative',
        relative + (node.complete && relative ? '（現在 ' + relativeText(o, target) + '）' : '')
      );
      const direction = new T.Vector3(...node.remaining),
        angle =
          live && direction.lengthSq() > 0 ? (hooks.forward(f).angleTo(direction) * 180) / Math.PI : null;
      plan.set(
        'angle',
        angle === null ? '—' : angle.toFixed(1) + '°',
        angle !== null && angle > 5 && dt < 60 ? 'warn' : ''
      );
      setText(
        planStatus,
        note ||
          (burning
            ? flying.next
            : node.complete
              ? f.throttle > 0
                ? '目標Δvに到達しました。スロットルを切ってください（X）'
                : ''
              : overdue || late
                ? '予定の時刻には間に合いません。下から選んでください（右は噴射後の軌道）'
                : drift === 'thrust'
                  ? '軌道が変わりました：マニューバの向きではない噴射がありました'
                  : drift === 'orbit'
                    ? '軌道が変わりました：マニューバを作ったときの軌道ではありません'
                    : drift === 'late'
                      ? '今から残りを噴射すると、マニューバとは違う軌道になります'
                      : homeOff
                        ? '母星近点が狙いとずれるのは、噴射に時間がかかるぶんです。計算に入っています'
                        : '')
      );
      planStatus.dataset.tone =
        note || overdue || late || drift || (burning && flying.warn) || (node.complete && f.throttle > 0)
          ? 'warn'
          : '';
      // Before a start, and after one that failed: another time for the burn does not bring electricity.
      const power =
        burning || node.complete || f.landed
          ? ''
          : powerNote(f, new T.Vector3(...node.remaining), Math.max(0, ignition ?? 0));
      powerText.hidden = !power;
      setText(powerText, power);
      const offer = burning ? null : turnOffer();
      turnRow.hidden = !offer;
      if (offer) {
        setText(turnText, '手で噴射するとき：' + offer.text + (offer.wait && '\n' + offer.wait));
        const off = String(!!offer.wait);
        if (turn.getAttribute('aria-disabled') !== off) turn.setAttribute('aria-disabled', off);
        turn.classList.toggle('primary', !offer.wait && offer.only);
      }
      showRetime(choices);
      againRow.hidden = !redo;
      if (redo) {
        again.disabled = !redo.orbit && !redo.search;
        again.classList.toggle('primary', !again.disabled);
        setText(
          againText,
          redo.search && !redo.refusal
            ? '噴射を探し直します'
            : redo.orbit
              ? 'あと ' +
                untilText(redo.time) +
                ' · ' +
                (redo.recomputed ? '計算し直し' : 'Δvは同じ') +
                '\n' +
                orbitText(redo.orbit, tilted(redo.orbit, planned))
              : '選べません：' + redo.refusal
        );
        againText.dataset.tone = redo.orbit || redo.search ? '' : 'warn';
        if (redo.search && redo.refusal) again.disabled = true;
      }
      const press = burnStartLabel(untouched),
        done = node.complete ? '噴射は終わっています' : '';
      run.hidden = burning;
      // How late it is stands in the rows above: the button keeps its width.
      setText(run, untouched && (overdue || late) ? '今すぐ噴射' : press.label);
      refuse(run, done, press.note || RUN_TIP);
      // Late, the plan's own orbit is only reached at another time: that is the press offered first.
      run.classList.toggle('primary', !node.complete && !overdue && !late && !(redo && !again.disabled));
      byHand.hidden = burning;
      refuse(
        byHand,
        done ||
          (overdue || late
            ? '点火の時刻を過ぎています。先に別の時刻へ移してください'
            : drift
              ? '軌道が変わりました。先に計算し直してください'
              : ''),
        BY_HAND_TIP
      );
      byHand.classList.toggle('primary', run.classList.contains('primary'));
      setText(approach, warpingToBurn() === node ? '早送りをやめる' : '噴射前まで早送り');
      refuse(
        approach,
        done ||
          (burning
            ? '自動噴射は時刻を自分で待ちます。待つ間の加速は、時間倍率の横の「自動」です'
            : node.onAlignment
              ? '向きがそろい次第の噴射です。待つ時刻はありません'
              : timing && timing.ignitionIn > 65
                ? ''
                : '点火の60秒前まで来ています。ここからは加速しません'),
        APPROACH_TIP
      );
      refuse(
        edit,
        done ||
          (burning ? '自動噴射中です。停止すると編集できます' : maneuverEditRefusal(node, f.universalTime)),
        EDIT_TIP
      );
      halt.hidden = !burning;
      precisionRow.hidden = burning || special || node.complete;
      if (precision !== document.activeElement) precision.value = String(burnPrecision());
      hand.hidden = burning || node.complete;
    },
    executionThrottle,
    goal: () => (operationNow() ? goalNow : null),
    editing(on) {
      if (cancelEdit) cancelEdit.hidden = !on;
      setText(creatorName, on ? 'マニューバの変更' : '新しいマニューバ');
      if (on) setText(creatorState, '未適用');
      if (editingPlan === on) return;
      editingPlan = on;
      if (!on) {
        editedGoal = null;
        if (schedule.value === KEPT[0]) scheduleChosen = false;
        layout();
        return;
      }
      creator.open = true;
      hooks.refresh();
      creatorButtons.scrollIntoView({block: 'nearest'});
      creatorTitle.scrollIntoView({block: 'nearest'});
    },
    manual() {
      setOperation('manual');
      enabled.checked = true;
      creator.open = true;
      panel.open = true;
    },
    editGoal(goal, epoch) {
      editedGoal = {goal, epoch};
      setOperation(goal.operation);
      typed.clear();
      showPresent();
      for (const [input, value, scale] of [
        [apoapsis, goal.apoapsis, 1000],
        [periapsis, goal.periapsis, 1000],
        [inclination, goal.inclination, 1]
      ] as const)
        if (value !== undefined) {
          input.value = String(Number((value / scale).toFixed(3)));
          typed.add(input);
        }
      schedule.value = KEPT[0];
      scheduleChosen = true;
      enabled.checked = panel.open = creator.open = true;
      layout();
    },
    circularize(at) {
      setOperation('circularize');
      schedule.value = at;
      scheduleChosen = true;
      layout();
      panel.open = true;
      // The heights the buttons name are those of the orbit being flown.
      hooks.place(hooks.placement() ? 'replace:0' : 'append');
      const base = hooks.base();
      if (base) compute(base.orbit, currentTarget);
      if (refusal) {
        // Why there is no plan is said where the plan would have been.
        creator.open = enabled.checked = true;
        hooks.refresh();
      } else make(false);
    },
    openCreator(open) {
      creator.open = open;
    },
    reset() {
      operation.value = 'circularize';
      schedule.value = 'apoapsis';
      location.value = 'soon';
      power.value = 'auto';
      typed.clear();
      altitude.value = inclination.value = '';
      for (const id of ['#planDeltaV', '#planNormal', '#planRadial'])
        element(document, id, 'input').value = '0';
      delete location.dataset.epoch;
      delete location.dataset.tolerance;
      enabled.checked = false;
      scheduleChosen = false;
      lead = 60;
      note = '';
      noted = null;
      shownNode = undefined;
      shownDone = false;
      current = null;
      creator.open = true;
      details.open = hand.open = false;
      document.body.classList.remove('map-picking');
      this.editing(false);
      layout();
    }
  };
}
