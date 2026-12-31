// Flight HUD: the coast blocker notice with its inspect button and
// the guard that drops fast physics when a flight control is used, the list of separated vessels with tracking,
// control and targeting, the navigation readout with the navball, and the lunar transfer guide. app.ts calls
// mountWarpGuard and wireFlightHud at their original places (each handler of wireFlightHud is the only one of
// its element and event). Calls up into app.ts through app-hooks. No import-time side effects.
import {fuelLeft} from './light-drive.js';
import {leanOf, leanTold} from './flight-lean.js';
import {formatDuration} from './orbit-plan.js';
import {chuteLetter, pushHelp, rcsState, spoilerLetter} from './rcs-keys.js';
import {steeredDirection, steering} from './steered-attitude.js';
import {announceWarp} from './warp-gate.js';
import {coastAnchor} from './coast-flight.js';
import * as T from 'three';
import {transit} from './transition-veil.js';
import {instrumentForward} from './command-frame.js';
import {updateSasDirections} from './ksp-layout.js';
import {frameTrackedVessel} from './camera-up.js';
import {resolveTargets, relativeState} from './relative-navigation.js';
import {targetCraft} from './target-choice.js';
import {worldReading, type WorldReading} from './world-target.js';
import {passAhead} from './moon-leaving.js';
import {farText} from './target-way.js';
import {untilText, altitudeText} from './map-rows.js';
import {powerTotals} from './power.js';
import {canControl} from './fleet.js';
import {updateFlightReadouts, autopilotFlying, markTargetFrame} from './flight-readouts.js';
import {updateAttitudeHud} from './attitude-hud.js';
import {isGone} from './gone.js';
import {speedMode, speedFrameAutomatic, ballFrame, SPEED_LABELS, type SpeedMode} from './speed-frame.js';
import {formatDistance, formatFixed} from './orbit-readout.js';
import {NAVBALL_LEGEND} from './navball-markers.js';
import {drawNavball, navigationVelocity} from './navigation.js';
import {bodyUp} from './celestial.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, notify} from './ui-common.js';
import {setText, setTitle} from './dom.js';
import type {Flight} from './core.js';
import {spec} from './catalog.js';
import {currentFlight, flightCenter} from './current-flight.js';
import {viewPoint} from './view-point.js';
import {sceneCore, flightFocus, frame} from './scene.js';
import {openTracking} from './station-screen.js';
import {updateDocking} from './docking-ui.js';
import {physicsClock} from './flight-shared.js';
import {allDebris} from './flight-visuals.js';
import {nameField, type NameField} from './name-field.js';
import {renameInFlight} from './craft-rename.js';
import {playerName} from './player-name.js';
interface DebrisRow {
  vessel: Flight;
  row: HTMLDivElement;
  name: NameField;
  text: HTMLElement;
  track: HTMLButtonElement;
  take: HTMLButtonElement;
  target: HTMLButtonElement;
}
let debrisRows: DebrisRow[] = [];
let inspect: HTMLButtonElement | null = null;
function inspectButton(): HTMLButtonElement {
  if (!inspect) throw Error('停止原因の確認ボタンがまだ作られていません');
  return inspect;
}
/** The inspect button after the warp status and the guard that returns to normal speed when a flight control is used. */
export function mountWarpGuard() {
  const warpInspect = document.createElement('button');
  warpInspect.textContent = 'その機体を追跡施設で見る';
  warpInspect.hidden = true;
  $('#warpStatus', 'small').after(warpInspect);
  inspect = warpInspect;
  warpInspect.onclick = () => {
    const id = state.lastCoastBlocker?.vesselId;
    if (!id) return;
    openTracking(id, warpInspect);
  };
  // Pointer and keyboard activation of flight controls must not leave fast physics
  // running while the pilot changes thrust, staging or attitude commands. Floating windows
  // (part, docking and descent windows) count by their content, not their pin and close buttons;
  // the sound, survey, runway and buoyancy windows hold no flight control, and the settings of the
  // automation windows (automatic burn, orbital ascent, cruise) stay adjustable while warping, as do
  // the action group selectors of a part window (an assignment operates nothing). On the orbit map only
  // the thrust buttons and the plan being flown count: looking around and planning leave the warp alone.
  const flightControls =
    '#flightHud,#inspector,#mapThrottle,#planFixed,#createAndExecute,.mapVesselCard .primary,#stageDock,' +
    // Stopping an autopilot hands the craft to the pilot: at the pilot's speed.
    '#autopilotBar:is([data-kind="flying"],[data-kind="manual"]) button,.apStop,' +
    '.floatingWindow:not(.audioWindow,.deliveryWindow,.runwayWindow,.maneuverWindow,.ascentWindow,.cruiseWindow,.attitudeWindow)' +
    ' .floatingContent:not(.buoyancyPanel)';
  // What leaves the time warp alone wherever it stands: views, readouts and settings that command nothing.
  const viewControls =
    '#openOrbitMap,#closeOrbitMap,.mapToolbar,#flightPause,.navFrameControls,#precisionControl,' +
    '.nameField,#sasAuto,#trackPrimary,#returnCamera,#trackingFocus,#flightResult';
  // An attitude command works while the physics is still stepped (up to 50×), as KSP allows it under physics
  // warp. Above that the craft coasts on rails and cannot turn: only there the command needs 1×.
  const attitudeControls = '#sasDirections [data-mode],#sasMode,#sas';
  for (const type of ['click', 'input', 'change'])
    document.addEventListener(
      type,
      event => {
        const target = event.target,
          control = target instanceof Element ? target.closest('button,input,select') : null;
        if (
          !control ||
          control.id === 'warp' ||
          control.closest('.autoWarp') ||
          control.closest('.stepper') ||
          control.classList.contains('groupSelect') ||
          control.closest(viewControls) ||
          (control.closest(attitudeControls) && Number($('#warp', 'select').value) <= 50) ||
          !state.flight ||
          !control.closest(flightControls)
        )
          return;
        if (Number($('#warp', 'select').value) > 1) {
          $('#warp', 'select').value = '1';
          physicsClock.reset();
          announceWarp(
            control.closest(attitudeControls)
              ? '通常速度へ：100倍以上では向きを変えられません'
              : '通常速度へ：画面から操縦操作'
          );
        }
      },
      true
    );
}
/** What another craft is waited for with: said after its name. */
const HELD_UP: Readonly<Record<string, string | undefined>> = {
  surface: '」が大気や地面に近いあいだは、50倍までです',
  soi: '」が重力圏の境目を通るまでは、50倍までです',
  maneuver: '」の噴射の予定時刻です。すむまで50倍までです',
  thrust: '」のエンジンが止まるまでは、50倍までです',
  thermal: '」の温度が落ち着くまでは、50倍までです'
};
/** A dropped piece by its number, not by the whole name of the craft it came from. */
function shortName(name: string): string {
  const piece = / \/ (分離 \d+)$/.exec(name)?.[1];
  return piece ? '切り離した「' + piece : '機体「' + playerName(name);
}
const forText = ({wait}: import('./coast-flight.js').CoastBlocker): string =>
  wait !== undefined && wait >= 1 ? '（あと約' + formatDuration(wait) + '）' : '';
/** Who holds up the time and until when, in one sentence that fits the line under the warp. */
export function coastBlockerText(b: import('./coast-flight.js').CoastBlocker): string {
  const {near} = b,
    flown = state.flight && coastAnchor(state.flight);
  if (!near)
    return b.vesselId === flown
      ? b.reason
      : shortName(b.vesselName) +
          (HELD_UP[b.code ?? ''] ?? '」が動いているあいだは、50倍までです') +
          forText(b);
  return (
    shortName(b.vesselId === flown ? (b.otherVesselName ?? '他の機体') : b.vesselName) +
    '」まで ' +
    Math.round(near.distance) +
    ' m。' +
    Math.ceil(near.clear / 10) * 10 +
    ' m離れるまで50倍までです' +
    forText(b)
  );
}
export function showCoastBlocker(blocked: import('./coast-flight.js').CoastBlocker | null) {
  state.lastCoastBlocker = blocked;
  // The flown craft is no matter for the tracking station.
  inspectButton().hidden =
    !blocked?.vesselId || blocked.vesselId === (state.flight && coastAnchor(state.flight));
  return blocked ? coastBlockerText(blocked) : '';
}
export function updateDebrisList() {
  const controlled = currentFlight(),
    notice = $('#trackingFocus', 'div');
  notice.hidden = !state.trackedDebris;
  if (state.trackedDebris) {
    $('#trackingName', 'span').textContent =
      '追跡：' + (playerName(state.trackedDebris.vesselName) || '分離機');
    $('#trackingName', 'span').title = playerName(state.trackedDebris.vesselName) || '分離機';
    $('#trackingControl', 'small').textContent =
      '操作・計器：' + (playerName(controlled.vesselName) || '操縦機');
    $('#trackingControl', 'small').title = playerName(controlled.vesselName) || '操縦機';
  }
  const children = allDebris(controlled),
    list = $('#debrisList', 'div');
  $('#debrisCount', 'b').textContent = String(children.length);
  // Rows are rebuilt only when the vessels change; every refresh updates their text and labels in place.
  if (
    children.length !== debrisRows.length ||
    list.childElementCount !== debrisRows.length ||
    children.some((f, i) => debrisRows[i]?.vessel !== f)
  ) {
    debrisRows = children.map(f => {
      const row = document.createElement('div'),
        name = nameField(renameInFlight),
        text = document.createElement('small'),
        track = document.createElement('button'),
        take = document.createElement('button'),
        target = document.createElement('button');
      track.onclick = () => {
        state.trackedDebris = f;
        const center = viewPoint(f);
        frameTrackedVessel(sceneCore().controls, center, bodyUp(center, currentFlight().universalTime));
        flightFocus.copy(center);
        updateDebrisList();
      };
      take.onclick = () => void transit('操縦する機体を切り替えています…', () => hooks.switchVessel(f), take);
      target.onclick = () => {
        targetCraft(f);
      };
      row.append(name.element, text, track, take, target);
      return {vessel: f, row, name, text, track, take, target};
    });
    list.replaceChildren(...debrisRows.map(r => r.row));
  }
  for (const [index, {vessel: f, name, text, track, take, target}] of debrisRows.entries()) {
    name.show(f.vesselId, playerName(f.vesselName) || '機体 ' + (index + 1));
    setText(
      text,
      f.parts.length +
        '部品 · ' +
        ((f.orbit?.altitude || 0) / 1000).toFixed(1) +
        ' km · 軌道速度 ' +
        (f.orbit?.speed ?? 0).toFixed(0) +
        ' m/s · 燃料 ' +
        Math.round(fuelLeft(f) * 100) +
        '% · 電力 ' +
        powerTotals(f.parts, f.charge).stored.toFixed(0) +
        ' EC' +
        (f.crashed ? ' · 損傷' : f.landed ? ' · 着地' : '')
    );
    setText(track, state.trackedDebris === f ? '追跡中' : '追跡');
    setText(take, canControl(f) ? '操縦' : '制御不可');
    take.disabled = !canControl(f);
    setText(target, controlled.navigationTarget === f ? '目標指定中' : '目標にする');
  }
}
export function wireFlightHud() {
  setTitle($('#navball', 'canvas'), NAVBALL_LEGEND);
  $('#trackPrimary', 'button').onclick = $('#returnCamera', 'button').onclick = () => {
    state.trackedDebris = null;
    $('#trackingFocus', 'div').hidden = true;
    frame();
  };
  $('#clearTarget', 'button').onclick = () => {
    targetCraft(null);
  };
  $('#warp', 'select').addEventListener('change', () => {
    physicsClock.reset();
    showCoastBlocker(null);
    announceWarp('');
  });
}
const headings = new WeakMap<Flight, number>();
/**
 * The heading to print. Within 2° of straight up or down the nose has no compass direction worth reading
 * (it jumps through every value): the last steady one is held, and — stands until there is one.
 */
function steadyHeading(f: Flight, heading: number | null, pitch: number): number | null {
  if (f.landed && Math.abs(pitch) > 88) headings.delete(f);
  if (heading !== null && Math.abs(pitch) <= 88) headings.set(f, heading);
  return headings.get(f) ?? null;
}
/** The speed the readout and the navball's prograde marks show now (speed-frame.ts). */
export function shownSpeedMode(f: Flight): SpeedMode {
  return speedMode(f, autopilotFlying(), targetDistance(f));
}
/** Metres to the navigation target, null without one. */
export function targetDistance(f: Flight): number | null {
  return relativeState(f, f.navigationTarget)?.distance ?? null;
}
let lastMode: {f: Flight; mode: SpeedMode} | null = null;
/** The speed readout, every frame: the number and which speed it is. */
export function updateSpeed(f: Flight, value: HTMLElement, label: HTMLElement, auto: HTMLElement) {
  const mode = shownSpeedMode(f),
    speed =
      mode === 'target'
        ? (relativeState(f, f.navigationTarget)?.speed ?? 0)
        : navigationVelocity(flightCenter(), f.vel, f.universalTime, mode).length(),
    automatic = speedFrameAutomatic(f, autopilotFlying());
  // The rule brought the target's frame up (speed-frame.ts, TARGET_NEAR): the number means something else now.
  if (automatic && mode === 'target' && lastMode?.f === f && lastMode.mode !== 'target')
    notify('目標まで10 km以内：速度の表示を「目標相対」に切り替えました');
  lastMode = {f, mode};
  // (Of a craft that is gone nothing moves any more: gone.ts.)
  setText(value, isGone(f) ? '—' : speed.toFixed(speed < 1e5 ? 1 : 0));
  setText(label, SPEED_LABELS[mode]);
  const touch = document.body.classList.contains('touch');
  setText(auto, automatic ? (touch ? '速度 自動' : '自動切替') : touch ? '速度 固定中' : '固定中');
  const pressed = String(automatic);
  if (auto.getAttribute('aria-pressed') !== pressed) auto.setAttribute('aria-pressed', pressed);
}
/** The way to meet the target that fits how far away it is. */
function approachAdvice({distance, speed}: {distance: number; speed: number}, landed: boolean): string {
  if (landed) return '目標は地上にあります';
  if (distance > 20000) return '遠いので、軌道マップで接近を計画します';
  return distance < 1000 && speed < 20
    ? document.body.classList.contains('touch')
      ? 'SAS「相対逆行」で整列後、RCSを入れて「前へ」で噴射'
      : 'SAS「相対逆行」で整列後、RCSを入れて（R）H で噴射'
    : 'SAS「相対逆行」で整列後、主エンジンで減速';
}
/** m/s, or km/s where the figure gets long. */
const paceText = (speed: number): string =>
  speed < 1e4
    ? speed.toFixed(speed < 100 ? 1 : 0) + ' m/s'
    : (speed / 1000).toFixed(speed < 1e5 ? 1 : 0) + ' km/s';
/** Under the distance to a world: the speed against it, and the next pass of it where the path has one. */
function worldDetail(f: Flight, {world, speed}: WorldReading): string {
  const pass = f.landed || !f.orbit || f.orbit.bodyId === world.id ? null : passAhead(f.orbit),
    own = f.orbit?.bodyId === world.id && !f.landed ? f.orbit : null;
  return (
    '相対速度 ' +
    paceText(speed) +
    (own
      ? ' · 近点 ' + altitudeText(own.periapsis)
      : pass?.body.id === world.id && pass.time > f.universalTime + 5
        ? ' · 最接近 ' +
          (pass.altitude < 0 ? '地面に当たる' : altitudeText(pass.altitude)) +
          '（あと ' +
          untilText(pass.time - f.universalTime) +
          '）'
        : '')
  );
}
let braking: HTMLElement | null = null;
/** Beside the speed, while the craft rolls against its brake: that it does, and what lets go of it. */
function showBraking(f: Flight): void {
  const speed = document.querySelector('.navSpeed'),
    on =
      f.brake &&
      !!f.telemetry.groundContact &&
      (f.telemetry.surfaceSpeed ?? 0) > 0.8 &&
      f.parts.some(p => spec(p).wheel);
  if (!braking) {
    if (!on || !speed) return;
    braking = document.createElement('em');
    braking.id = 'brakeNote';
    braking.setAttribute('role', 'status');
    speed.append(braking);
  }
  if (braking.hidden !== !on) braking.hidden = !on;
  speed?.classList.toggle('braking', on);
  if (on)
    setText(braking, document.body.classList.contains('touch') ? 'ブレーキ中' : 'ブレーキ中 · B で解除');
}
export function updateNavigation() {
  resolveTargets(currentFlight());
  updateDocking();
  const fl = currentFlight(),
    resolved = fl.navigationTarget,
    rcs = rcsState(fl),
    relative = relativeState(fl, resolved),
    world = relative ? null : worldReading(fl);
  // Refreshed four times a second: each text is written only when it changed (setText), so an unchanged
  // HUD costs no layout and, in English, no translation pass.
  setText(
    $('#targetInfo', 'b'),
    relative
      ? '目標まで ' + formatDistance(relative.distance) + ' · 相対速度 ' + relative.speed.toFixed(1) + ' m/s'
      : world
        ? farText(world) +
          ' · ' +
          (world.closing >= 0 ? '近づく ' : '遠ざかる ') +
          paceText(Math.abs(world.closing))
        : '目標未指定'
  );
  const detail = relative
    ? (relative.closing >= 0 ? '接近 ' : '離脱 ') +
      Math.abs(relative.closing).toFixed(2) +
      ' m/s · ' +
      (relative.braking
        ? '減速方向まで ' +
          (
            (Math.acos(
              T.MathUtils.clamp(
                instrumentForward(fl.rocketAxes, fl.instrumentRotation)
                  .applyQuaternion(fl.q)
                  .dot(relative.braking),
                -1,
                1
              )
            ) *
              180) /
            Math.PI
          ).toFixed(0) +
          '° · ' +
          approachAdvice(relative, resolved?.landed === true)
        : '速度差 0.01 m/s以下 · 噴射を停止')
    : world
      ? worldDetail(fl, world)
      : '';
  setText(
    $('#targetDetail', 'small'),
    relative && fl.portTranslationEnabled ? 'ポート基準の並進中 · 右のポート誘導で接近' : detail
  );
  setText($('#translationHelp', 'span'), pushHelp(rcs, fl.portTranslationEnabled));
  // Their letters go while H and N push the craft; a phone has no keys.
  const touch = document.body.classList.contains('touch'),
    chute = touch ? '' : chuteLetter(rcs),
    spoiler = spoilerLetter(rcs);
  setText($('#armChutes', 'button'), 'パラシュート待機' + (chute && ' ' + chute));
  setTitle(
    $('#spoilers', 'button'),
    (spoiler && spoiler + ' · ') +
      'スポイラー：格納 → 待機（接地・推力0で自動展開）→ 展開（スピードブレーキ）'
  );
  showBraking(fl);
  const none = !relative && !world;
  if ($('#clearTarget', 'button').hidden !== none) $('#clearTarget', 'button').hidden = none;
  const maneuver = updateFlightReadouts(fl),
    mode = shownSpeedMode(fl);
  const kept = steering(fl);
  const nav = drawNavball(
    $('#navball', 'canvas'),
    fl.q.clone().multiply(fl.instrumentRotation),
    fl.rocketAxes,
    flightCenter(),
    fl.vel,
    fl.universalTime,
    ballFrame(fl, mode),
    {
      maneuver,
      target: relative?.direction ?? world?.direction,
      command: kept && fl.sas ? steeredDirection(fl, kept)?.nose : null,
      hold:
        !kept && fl.sas && fl.sasMode === 'hold' && fl.holdQ && fl.rocketAxes && !fl.landed
          ? instrumentForward(fl.rocketAxes, fl.instrumentRotation).applyQuaternion(fl.holdQ)
          : null,
      ...(mode === 'target' && relative ? {velocity: relative.velocity.clone().negate()} : {}),
      precision: $('#precisionControl', 'button').getAttribute('aria-pressed') === 'true',
      scale: document.body.classList.contains('touch') ? 1.9 : 1
    }
  );
  // (Of a rocket the hall and the hints tell the lean, from straight up: it stands beside PITCH, which counts from the ground.)
  const heading = steadyHeading(fl, nav.heading, nav.pitch),
    rocket = fl.rocketAxes && !fl.landed && leanTold(fl);
  setText(
    $('#navPitch', 'small'),
    isGone(fl)
      ? 'HDG — · PITCH —'
      : (rocket
          ? 'PITCH ' + formatFixed(nav.pitch, 0) + '° · かたむき ' + Math.round(leanOf(fl)) + '°\n'
          : '') +
          'HDG ' +
          (heading === null ? '—' : String(Math.round(heading) % 360).padStart(3, '0') + '°') +
          (rocket ? '' : ' · PITCH ' + formatFixed(nav.pitch, 0) + '°')
  );
  if ($('#sasMode', 'select').value !== fl.sasMode) $('#sasMode', 'select').value = fl.sasMode;
  updateSasDirections(fl);
  markTargetFrame(fl, mode === 'target');
  updateAttitudeHud(fl, mode);
}
export function updateTransferGuide() {
  const guided = state.flight,
    g = guided?.transferGuide,
    panel = $('#transferPanel', 'section');
  panel.hidden = !g;
  if (!g || !guided) return;
  const until = g.startTime - guided.universalTime,
    remaining = g.target - g.delivered,
    early = g.firstBurnTime !== null ? g.firstBurnTime - g.startTime : null;
  $('#transferStatus', 'p').textContent =
    g.firstBurnTime === null
      ? until > 0
        ? '噴射開始まで ' + until.toFixed(1) + '秒 · SAS順行・スロットル0で待機'
        : '噴射時刻です（' + (-until).toFixed(1) + '秒経過）'
      : remaining <= 0
        ? guided.throttle > 0
          ? '目標Δv到達 — 今すぐ噴射停止'
          : '噴射完了。軌道マップで接近予測を再計算してください'
        : (remaining < 100 ? '10%へ絞って調整 · 残り ' : '噴射中 · 残り ') + remaining.toFixed(1) + ' m/s';
  $('#transferProgress', 'p').textContent =
    '順行噴射量 ' +
    g.delivered.toFixed(1) +
    ' / ' +
    g.target.toFixed(1) +
    ' m/s · 全開の目安 ' +
    g.burnTime.toFixed(1) +
    '秒' +
    (early !== null && Math.abs(early) > 2
      ? ' · 開始ずれ ' + early.toFixed(1) + '秒：到達は再予測が必要'
      : '');
  $('#transferIgnite', 'button').disabled = !canControl(guided) || guided.crashed;
}
