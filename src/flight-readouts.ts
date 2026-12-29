// The instrument rows beside the navball: the orbit (Ap, time to Ap, Pe, time to Pe, inclination, period,
// eccentricity) and the fixed maneuver plan (Δv left with its shrinking bar, ignition, burn time, how far the
// nose is off). Every row keeps its place; a value that does not apply reads —. Also the head of the speed
// readout and the marks on the SAS buttons. Refreshed with the other instruments (flight-hud.ts), and each
// text is written only when it changed. No import-time side effects.
import {fallAhead} from './fall-ahead.js';
import {height} from './flight-result.js';
import * as T from 'three';
import {ascentBurn, autopilotStatus, burnFlying, burnTiming, type AscentBurn} from './autopilot-status.js';
import {sasDirectionName} from './attitude-state.js';
import {bodyOrbitState} from './celestial.js';
import {flightCenter} from './current-flight.js';
import {element, setText, setTitle} from './dom.js';
import {dockingPilot} from './docking-ui.js';
import {sasLabel} from './ksp-layout.js';
import {flightPanels} from './flight-panels.js';
import {maneuverCountdown} from './map-throttle.js';
import {drawMarker, SAS_MARKERS, type MarkerKind} from './navball-markers.js';
import {notify} from './ui-common.js';
import {formatDuration} from './orbit-plan.js';
import {nodeTiming, noseOff, offAxisText, spendsPlan} from './node-timing.js';
import {orbitReadout} from './orbit-readout.js';
import {airBelow} from './periapsis-watch.js';
import {planNumber} from './maneuver-chain.js';
import {driftText, planDrift} from './vessel-forecast.js';
import {state} from './app-state.js';
import {storageKey} from './app-id.js';
import type {Flight} from './core.js';
interface Row {
  row: HTMLElement;
  label: HTMLElement;
  value: HTMLElement;
}
interface Readouts {
  apoapsis: Row;
  toApoapsis: Row;
  periapsis: Row;
  toPeriapsis: Row;
  inclination: Row;
  period: Row;
  eccentricity: Row;
  plan: HTMLElement;
  deltaV: Row;
  bar: HTMLElement;
  fill: HTMLElement;
  ignition: Row;
  burn: Row;
  off: Row;
}
let rows: Readouts | null = null;
export function mountFlightReadouts(): void {
  const host = document.createElement('div'),
    section = (id: string, name: string) => {
      const s = document.createElement('section');
      s.id = id;
      s.setAttribute('role', 'group');
      s.setAttribute('aria-label', name);
      host.append(s);
      return s;
    },
    add = (to: HTMLElement, name: string, title: string, className = ''): Row => {
      const row = document.createElement('div'),
        label = document.createElement('small'),
        value = document.createElement('b');
      row.className = 'readoutRow' + (className && ' ' + className);
      row.title = title;
      setText(label, name);
      setText(value, '—');
      row.append(label, value);
      to.append(row);
      return {row, label, value};
    };
  host.id = 'flightReadouts';
  const orbit = section('orbitReadout', '軌道の計器'),
    plan = section('nodeReadout', 'マニューバの計器'),
    two = '現在の速度から求めた二体軌道の値。今後の噴射・空気抵抗は含みません。',
    bar = document.createElement('i'),
    fill = document.createElement('i');
  bar.className = 'nodeBar';
  bar.append(fill);
  rows = {
    apoapsis: add(orbit, 'Ap', '遠点（最高点）の高度。' + two, 'main'),
    toApoapsis: add(orbit, 'Ap まで', '遠点（最高点）に着くまでの時間。地表へ落ちる途中は「通過」'),
    periapsis: add(
      orbit,
      'Pe',
      '近点（最低点）の高度。地表より下を通る道すじでは負の値になります。' + two,
      'main'
    ),
    toPeriapsis: add(orbit, 'Pe まで', ''),
    inclination: add(
      orbit,
      '傾斜角',
      '軌道傾斜角：赤道から何度かたむいた軌道か（東向きの赤道軌道が0°）',
      'extra'
    ),
    period: add(orbit, '周期', '軌道を1周する時間', 'extra'),
    eccentricity: add(orbit, '離心率', '0で真円、1以上で脱出軌道', 'extra'),
    plan,
    deltaV: add(plan, '噴射 Δv', 'マニューバの残りΔv。棒はマニューバ全体のうちの残り', 'main'),
    bar,
    fill,
    ignition: add(plan, '点火まで', ''),
    burn: add(plan, '噴射時間', ''),
    off: add(plan, '向きのずれ', '機首と噴射方向（ナビボールの青い印）の角度')
  };
  rows.deltaV.row.after(bar);
  element(document, '.navpanel', 'div').append(host);
  mountWanted(host);
  markSasButtons();
  // The one-line plan text of the left panel said the same with another clock (「噴射まで」): the rows
  // replace it. The element stays for the code that places it.
  element(document, '#maneuverHud', 'small').hidden = true;
}
/** The mark of an SAS button; none: the nose mark, held; dim: a direction whose mark the ball shows somewhere else now. */
function drawButtonMark(mark: HTMLCanvasElement, kind: MarkerKind | undefined, dim = false): void {
  const ratio = Math.min(3, Math.max(1, Math.ceil(devicePixelRatio || 1))),
    ctx = mark.getContext('2d');
  mark.width = mark.height = 20 * ratio;
  if (!ctx) return;
  if (dim) ctx.filter = 'grayscale(1)';
  ctx.scale(ratio, ratio);
  if (kind) drawMarker(ctx, kind, 10, 10, 5.6);
  else {
    ctx.strokeStyle = '#ffbf68';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(1, 9);
    ctx.lineTo(6, 9);
    ctx.lineTo(10, 13);
    ctx.lineTo(14, 9);
    ctx.lineTo(19, 9);
    ctx.stroke();
  }
}
/** The navball's mark on each SAS button: the buttons are the legend of the ball. */
function markSasButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('#sasDirections [data-mode]')) {
    const mark = document.createElement('canvas');
    mark.setAttribute('aria-hidden', 'true');
    drawButtonMark(mark, SAS_MARKERS[button.dataset.mode ?? '']);
    button.prepend(mark);
  }
}
let targetFrame = '';
/**
 * While the readout and the ball show the velocity against the target, 順行 follows that velocity as the
 * ball's yellow mark does (steered-attitude.ts) and says so; the retrograde of it is 相対逆行, which takes
 * its mark. 逆行 stays the flight's ground or orbit frame's: it names that frame and turns its mark grey.
 */
export function markTargetFrame(f: Flight, target: boolean): void {
  const key = target ? f.navigationFrame : '';
  if (key === targetFrame) return;
  targetFrame = key;
  for (const button of document.querySelectorAll<HTMLButtonElement>('#sasDirections [data-mode]')) {
    const mode = button.dataset.mode ?? '',
      mark = button.querySelector('canvas');
    if (!mark || !['prograde', 'retrograde', 'relativeRetrograde'].includes(mode)) continue;
    const relative = mode === 'relativeRetrograde';
    drawButtonMark(
      mark,
      relative && target ? 'retrograde' : SAS_MARKERS[mode],
      target && mode === 'retrograde'
    );
    if (relative) continue;
    if (mode === 'prograde') {
      if (target) button.dataset.steers = 'relativePrograde';
      else delete button.dataset.steers;
      sasLabel(button, target ? '相対順行' : sasDirectionName(mode, 'orbit'));
      button.title = target
        ? '相対順行：目標に対する速度の向き。軌道や地面に対する順行は、速度の表示を切り替えてから'
        : '順行';
      button.setAttribute('aria-label', 'SAS ' + (target ? '相対順行' : '順行'));
      continue;
    }
    const name = sasDirectionName(mode, target ? 'target' : 'orbit', f.navigationFrame);
    sasLabel(button, name);
    button.title = target
      ? name +
        (f.navigationFrame === 'surface'
          ? '：目標ではなく対地速度の向き。目標に対する速度を減らすには「相対逆行」'
          : '：目標ではなく軌道速度の向き。目標に対する速度を減らすには「相対逆行」')
      : name;
    button.setAttribute('aria-label', 'SAS ' + name);
  }
}
/** The plan that was still to burn at the last refresh, and whether the automatic burn flew it. */
let pending: {node: object; flown: boolean} | null = null;
/** The engine was cut at the plan's Δv (core.ts, `stopAtTarget`) during a burn flown by hand: say so. */
function noteCut(f: Flight, node: ReturnType<typeof nodeTiming>): void {
  const plan = f.maneuver;
  if (pending && pending.node === plan && node?.complete && !pending.flown)
    if (plan.stopAtTarget && f.throttle === 0 && node.remaining < 1)
      notify('マニューバのΔvに達したので推力を切りました');
  pending = plan && node && !node.complete ? {node: plan, flown: burnFlying()} : null;
}
/** The plan being burnt, until the engine rests: past its end the row asks for the throttle to go to 0. */
let ranOn: object | null = null;
/** The rows for the burn the automatic ascent makes at its apoapsis: the numbers of its own window. */
function showAscentBurn(rows: Readouts, burn: AscentBurn, f: Flight): T.Vector3 | null {
  const {remainingDv, totalDv, burnTime, ignitionIn, direction} = burn,
    burning = ignitionIn === 0 && f.throttle > 0;
  setText(rows.deltaV.label, '円軌道化 Δv');
  rows.deltaV.row.classList.remove('warn');
  setTitle(rows.deltaV.row, '自動投入が遠点で行う円軌道化の噴射。「自動投入」の窓と同じ値です');
  setText(rows.deltaV.value, remainingDv.toFixed(1) + ' m/s');
  rows.fill.style.transform = 'scaleX(' + Math.min(1, remainingDv / (totalDv || 1)) + ')';
  setText(
    rows.ignition.value,
    burning ? '噴射中' : Number.isFinite(ignitionIn) ? maneuverCountdown(ignitionIn) : '—'
  );
  setText(rows.burn.label, '噴射時間');
  setText(rows.burn.value, Number.isFinite(burnTime) ? maneuverCountdown(burnTime) : '—');
  setText(rows.off.value, direction ? offAxisText(f, direction) : '—');
  for (const row of [rows.ignition, rows.burn, rows.off]) row.row.classList.remove('warn', 'now');
  rows.ignition.row.classList.toggle('now', !burning && ignitionIn < 10);
  return direction;
}
/** An autopilot holds the attitude and the navigation frame of the piloted vessel. */
export function autopilotFlying(): boolean {
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel} = flightPanels();
  return (
    maneuverPanel.active ||
    orbitalPanel.active ||
    landingPanel.active ||
    cruisePanel.active ||
    dockingPilot.active ||
    autopilotStatus() !== null
  );
}
/** How far the parachutes are out: under them the present rate of descent tells the time to the ground. */
export function chuteOut(f: Pick<Flight, 'chutes'>): 'open' | 'reefed' | '' {
  const states = [...f.chutes.values()].map(c => c.status);
  return states.includes('open') ? 'open' : states.includes('reefed') ? 'reefed' : '';
}
/** Nearer than this (m) to its start it falls back to where it came from. */
const NEAR = 1000;
/** Refreshes the rows. Returns where the plan must be burnt, for the navball. */
export function updateFlightReadouts(f: Flight): T.Vector3 | null {
  if (!rows) return null;
  const o = f.orbit ?? bodyOrbitState(flightCenter(), f.vel, f.universalTime),
    // Said once nothing pushes it any more, or it is on its way down: until then it changes by the second.
    coasts = o.vertical < 0 || !((f.telemetry.engineForce?.lengthSq() ?? 0) > 1),
    fall = coasts ? fallAhead(f) : null,
    // (Over the pad there is nothing to tell of it.)
    falls = fall && fall.distance > NEAR ? fall : null,
    orbit = orbitReadout(
      o,
      f.landed || !!f.telemetry.groundContact,
      chuteOut(f),
      autopilotStatus()?.touchdownIn ?? (falls?.sure ? falls.time : undefined)
    );
  setText(rows.apoapsis.value, orbit.apoapsis);
  setText(rows.toApoapsis.value, orbit.toApoapsis);
  // The lowest point under the ground is no place to come to: where it meets the ground is.
  setText(rows.periapsis.label, falls ? '落ちる所' : 'Pe');
  setText(rows.periapsis.value, falls ? height(falls.distance) + ' 先' : orbit.periapsis);
  setText(rows.toPeriapsis.label, orbit.toSurface ? '地表まで' : 'Pe まで');
  setText(
    rows.toPeriapsis.value,
    falls && !falls.sure ? formatDuration(falls.time) + '以上' : orbit.toPeriapsis
  );
  setTitle(
    rows.toPeriapsis.row,
    orbit.toSurface
      ? 'この道すじで海面の高さに落ちるまでの時間。空気の中では抵抗で延びるので「以上」、パラシュートが全開なら今の降下率での見込みです（地形は含みません）'
      : '近点（最低点）に着くまでの時間'
  );
  const air = airBelow(o);
  rows.periapsis.row.classList.toggle('below', !falls && o.periapsis < 0);
  rows.periapsis.row.classList.toggle('warn', !falls && air === 'near');
  rows.periapsis.row.classList.toggle('danger', !falls && air === 'inside');
  setText(rows.inclination.value, orbit.inclination);
  setText(rows.period.value, orbit.period);
  setText(rows.eccentricity.value, orbit.eccentricity);

  const node = nodeTiming(f);
  noteCut(f, node);
  rows.plan.classList.toggle('idle', !node && !ascentBurn());
  const own = node ? null : ascentBurn();
  if (own) return showAscentBurn(rows, own, f);
  if (!node) {
    setText(rows.deltaV.label, '噴射 Δv');
    for (const row of [rows.deltaV, rows.ignition, rows.burn, rows.off]) {
      setText(row.value, '—');
      row.row.classList.remove('warn', 'now');
    }
    setText(rows.burn.label, '噴射時間');
    rows.fill.style.transform = 'scaleX(0)';
    return null;
  }
  // While the automatic burn flies, its own clock counts (its window's thrust and reference point).
  const clock = burnTiming(),
    automatic = burnFlying() ? clock : null,
    ignitionIn = automatic?.ignitionIn ?? node.ignitionIn,
    burnTime = automatic?.burnTime ?? node.burnTime,
    thrust = f.telemetry.engineForce,
    burning = !!thrust && thrust.lengthSq() > 1 && f.throttle > 0,
    spending = burning && !clock?.turning && spendsPlan(node, thrust, ignitionIn),
    overdue = !automatic && !spending && node.overdue,
    // Cut off by hand on the way: there is no ignition to count to, as on the map.
    cut = !automatic && !spending && !node.overdue && (node.partial || (!node.onAlignment && ignitionIn < 0));
  if (!burning) ranOn = null;
  // The burn that finished the plan goes on past it; a later one has nothing to do with it.
  if (burning && !node.complete) ranOn = f.maneuver ?? null;
  const past = burning && node.complete && ranOn === f.maneuver;
  const armed = !automatic && f.maneuver?.stopAtTarget === true;
  const {number, total} = planNumber(f);
  // Δv spent another way than the plan's shortens what is left without bringing its orbit nearer.
  const drift = automatic ? '' : planDrift(f);
  rows.deltaV.row.classList.toggle('warn', !!drift);
  setText(
    rows.deltaV.label,
    (drift && drift !== 'late' ? '軌道変化 Δv' : armed && !node.complete ? 'Δv 自動停止' : '噴射 Δv') +
      // Which of several plans it is: '噴射 Δv 1/3'.
      (total > 1 ? ' ' + number + '/' + total : '')
  );
  setTitle(
    rows.deltaV.row,
    driftText(drift) ||
      (armed
        ? 'マニューバの残りΔv。「マニューバのΔvに達したら噴射を止める」が入っています：残りが0になると推力を0%にします（軌道マップのマニューバで切れます）'
        : 'マニューバの残りΔv。棒はマニューバ全体のうちの残り')
  );
  // A finished plan counts nothing more: what a later burn adds is not its Δv.
  const counted = !node.complete || past || node.remaining < 1;
  setText(rows.deltaV.value, counted ? node.remaining.toFixed(1) + ' m/s' : '—');
  rows.fill.style.transform = 'scaleX(' + Math.min(1, node.remaining / (node.total || 1)) + ')';
  setText(
    rows.ignition.value,
    node.complete
      ? past
        ? '到達・推力0へ'
        : armed
          ? '自動停止済み'
          : '完了'
      : spending
        ? '噴射中'
        : overdue
          ? maneuverCountdown(-ignitionIn) + ' 超過'
          : cut
            ? '—'
            : automatic && ignitionIn === 0 && !node.onAlignment
              ? '向き待ち'
              : node.onAlignment
                ? '整列後すぐ'
                : maneuverCountdown(ignitionIn)
  );
  setTitle(
    rows.ignition.row,
    '噴射を始める時刻まで。噴射時間の半分だけ噴射地点より前に始めます（開始時刻つきのマニューバはその時刻）'
  );
  rows.ignition.row.classList.toggle('warn', overdue || past);
  rows.ignition.row.classList.toggle(
    'now',
    !node.complete && !spending && !overdue && !cut && ignitionIn < 10
  );
  setText(
    rows.burn.label,
    node.staged && !node.complete
      ? '噴射時間 要次段'
      : automatic || Math.round(node.throttle * 100) === 100
        ? '噴射時間'
        : '噴射時間 ' + Math.max(1, Math.round(node.throttle * 100)) + '%'
  );
  setText(
    rows.burn.value,
    node.complete || burnTime === null
      ? '—'
      : !node.enough && !node.staged
        ? '燃料不足'
        : maneuverCountdown(burnTime)
  );
  setTitle(
    rows.burn.row,
    burnTime === null && !node.complete
      ? '点火済みのロケットエンジンがあると表示します'
      : node.staged
        ? '今の段だけではΔvが足りません。燃え尽きたら次の段へ進めて続ける場合の、合計の噴射時間（各段の推力と重さで計算）'
        : node.slowFinish !== null && !automatic
          ? '残りΔvを自分で噴射するときの時間（100%のまま）。自動噴射は最後を絞るので ' +
            formatDuration(node.slowFinish) +
            ' かかります'
          : '残りΔvの噴射にかかる時間。待機中はマニューバの推力（指定がなければ100%）、噴射中はいまの推力で計算'
  );
  rows.burn.row.classList.toggle('warn', !node.enough && !node.complete);
  const angle = noseOff(f);
  setText(rows.off.value, offAxisText(f));
  rows.off.row.classList.toggle('warn', angle !== null && angle > 5 && (burning || ignitionIn < 60));
  return node.complete ? null : node.direction;
}

const WANTED = storageKey('orbit-numbers');
/**
 * The numbers of an orbit say nothing of a craft that flies in the air like an aircraft, or drives: there they stand behind
 * a button, and stay out for one who has pressed it.
 */
function mountWanted(host: HTMLElement): void {
  const button = document.createElement('button'),
    show = (on: boolean) => {
      document.body.classList.toggle('orbit-wanted', on);
      button.setAttribute('aria-expanded', String(on));
      setText(button, on ? '軌道の数字をしまう' : '軌道の数字');
    };
  button.id = 'orbitWanted';
  button.type = 'button';
  button.title = '遠点・近点など。宇宙へ向かうときは、ひとりでに出ます';
  let on = false;
  try {
    on = localStorage.getItem(WANTED) === '1';
  } catch {}
  show(on);
  button.onclick = () => {
    on = !on;
    show(on);
    try {
      localStorage.setItem(WANTED, on ? '1' : '0');
    } catch {}
    button.blur();
  };
  host.prepend(button);
}
/** Up to this highest point (m) an aircraft stays one. */
const IN_THE_AIR = 40000;
/** Whether an orbit has nothing to say to this craft now. */
export const noOrbit = (f: Flight): boolean =>
  !f.rocketAxes && !f.maneuver && f.orbit?.bodyId === 'planet' && f.orbit.apoapsis < IN_THE_AIR;
