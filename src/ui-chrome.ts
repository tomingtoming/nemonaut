// UI chrome that belongs to no single panel (design: eval/r7/ui-spec.md). Mounted once by app.ts after the
// flight layout exists:
//  - html.glass: translucent blurred surfaces, only with ?glass in the address, on the `high` tier without
//    touch; everyone else gets the same surfaces solid (style.css), so the HUD costs no blur.
//  - the sound button joins the top bar's buttons instead of floating over the view;
//  - the craft's four numbers (mass, TWR, Δv, parts) are a stats bar over the view while building and
//    return to the vessel panel in flight;
//  - a status line under the altimeter (mission time, fuel, state; red when the vessel is damaged) with
//    warning chips beside it (fuel low or out, cabin heat, stall);
//  - a prompt above the flight console naming the next key while it matters (throttle up, ignite,
//    release the brakes).
// The timer writes text and classes only when they change and does nothing outside flight.
import {hangsFromChute} from './recovery.js';
import {revertButton} from './flight-menu.js';
import {onInstrumentTick} from './instrument-tick.js';
import {state} from './app-state.js';
import {PARTS, spec} from './catalog.js';
import {canControl} from './fleet.js';
import type {Flight} from './core.js';
import {CHUTE_KEY, type GuidePrompt} from './flight-guide.js';
import {driftText, planDrift} from './vessel-forecast.js';
import {mainRenderQuality} from './scene.js';
import {setText, setTitle, signatureChanged} from './dom.js';
import {flightPrompt, flightAlerts} from './flight-prompt.js';
import {heatClock, hotGround} from './heat-clock.js';
import {soundingAlert} from './sounding-text.js';
import {hasPoweredWheel} from './vessel-controls.js';
import {powerTotals} from './power.js';
import {isElectric, motorDemand, motorsHeld, stillPlenty} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {fuelLeft} from './light-drive.js';
import {flightGuidePrompt, hasDriven, noneFed} from './flight-flow-ui.js';
import {mountPhoneUi} from './phone-ui.js';
import {mountFlightReadouts, autopilotFlying} from './flight-readouts.js';
import {burningStageFuel} from './stage-fuel.js';
import {spinWarning} from './flight-prompt.js';
import {mountGauges} from './gauges-ui.js';
import {keys} from './flight-shared.js';
import {mountAttitudeHud} from './attitude-hud.js';
import {attitudeHelp, attitudeReading, steeringName} from './attitude-state.js';
import {mountAttitudeWindow} from './attitude-window.js';
import {steering} from './steered-attitude.js';
import {windTooStrong} from './solar-wings.js';
import {drainText, powerReport} from './power-report.js';
import {entryHeat} from './thermal-info.js';
import {mountViewOnly} from './view-only.js';
import {mountFullscreen} from './fullscreen.js';
import {mountPhoto} from './photo.js';
import {armChutes, pitchKeys, yawKeys, rollCommand, keyAxis} from './flight-keyboard.js';
import {airPrompt} from './periapsis-watch.js';
import {plannedOrbit} from './plan-forecast.js';
import {turnOffer} from './autopilot-status.js';
import {cargoDropText, cargoDropWarns, readyDrop} from './cargo-drop.js';

/** The orbit moved from under the plan: where it can be made anew. */
function driftPrompt(f: Flight, touch: boolean): GuidePrompt | null {
  const text = autopilotFlying() ? '' : driftText(planDrift(f));
  return text ? {key: touch ? '軌道マップ' : 'M', text, level: 'warn'} : null;
}
/** Cargo that could go now from an open bay: whether it would fall clear of the craft. */
function cargoPrompt(f: Flight): GuidePrompt | null {
  const drop = readyDrop(f);
  return drop && {key: '', text: cargoDropText(drop), ...(cargoDropWarns(drop) ? {level: 'warn'} : {})};
}
/** An attitude kept by numbers is changed there: a key would only interrupt it. */
const steerAdvice = (f: Flight, prompt: GuidePrompt | null): GuidePrompt | null =>
  prompt && steering(f) && /^([WASD]|姿勢 .)$/.test(prompt.key) ? {...prompt, key: '方位仰角'} : prompt;
/** A key interrupts an attitude kept by numbers, it does not end it. */
function overridePrompt(f: Flight, touch: boolean): GuidePrompt | null {
  const kept = attitudeReading(f)?.sas === 'manual' && f.sas ? steering(f) : null;
  return (
    kept && {
      key: '',
      text:
        '手動操縦中：離すと ' + steeringName(kept) + ' へ戻します（' + (touch ? '「SAS」' : 'T') + ' で終了）'
    }
  );
}
/** Where the plan being flown wants the periapsis; null without one. */
const plannedPeriapsis = (f: Flight): number | null =>
  f.maneuver && !f.maneuver.complete ? plannedOrbit(f.maneuver).periapsis : null;
/** Rotation (rad/s) at which 「回転が速い」 comes up, and below which it is no longer true. */
const SPIN_FAST = 0.45,
  SPIN_SLOW = 0.25,
  /** Faster than this no hint asks for it. */
  SPIN_WILD = 1.2,
  /** So long (ms) after a hint has asked for a key it is being pressed for that. */
  ASKED = 4500;
const fuelTitle = (outer: number | null) =>
  outer === null
    ? 'いま使っている段の燃料の残り（点火前は次に点火する段）'
    : 'つぎの段 ' +
      String(outer).padStart(2, '0') +
      ' で切り離す外側のタンクの燃料。エンジンはここから先に使います。0%で切り離せます（段の表の ' +
      String(outer).padStart(2, '0') +
      ' と同じ値）';
/** Directions of the SAS that a hint names as its key. */
const SAS_NAMED: Readonly<Record<string, string | undefined>> = {
  逆行: 'retrograde',
  順行: 'prograde',
  SAS方向: 'retrograde',
  天頂: 'radial'
};
export function mountUiChrome(body: HTMLElement = document.body): void {
  const html = document.documentElement,
    hud = document.getElementById('flightHud'),
    viewport = document.getElementById('viewport'),
    inspector = document.getElementById('inspector');
  if (!hud || !viewport || !inspector) throw Error('画面の骨組みが見つかりません');
  // Off unless the address asks for it (?glass): its frame cost could not be measured on a quiet GPU yet.
  const wantsGlass = new URLSearchParams(location.search).has('glass');
  const glass = () =>
    html.classList.toggle(
      'glass',
      wantsGlass && mainRenderQuality().tier === 'high' && !body.classList.contains('touch')
    );
  glass();
  mountFlightReadouts();

  // The sound button: in the top bar, before its right-hand group of buttons.
  const audio = document.getElementById('audioButton'),
    headright = document.querySelector('header .headright');
  if (audio && headright) headright.before(audio);
  if (headright) mountFullscreen(headright);
  // On a narrow desktop these keep their icon alone.
  for (const id of ['newCraft', 'save', 'load', 'help', 'toCenter', 'examples']) {
    const button = document.getElementById(id);
    if (button && !button.title) button.title = button.textContent?.trim() ?? '';
  }

  // Tooltips with the key, for the controls whose label does not say it. The throttle's name is not
  // drawn beside its slider either: it is the slider's tooltip and label.
  for (const [id, tip] of [
    ['throttle', 'スロットル（Shift / C で少しずつ、Z 全開、X 停止）'],
    ['openOrbitMap', '軌道マップを開く（M）'],
    ['flightPause', '一時停止 / 再開（P）'],
    ['sas', 'SAS（姿勢保持）の入 / 切（T）'],
    ['brake', '車輪ブレーキの入 / 切（B）'],
    ['stage', '点火 / 次の段へ（Space）']
  ] as const) {
    const control = document.getElementById(id);
    if (control && !control.title) control.title = tip;
  }
  document.getElementById('throttle')?.setAttribute('aria-label', 'スロットル');

  // Key letters at the end of a button label ("軌道マップ M") become keycaps: a mouse player sees the key
  // as a key, a touch player does not see it at all (style.css hides kbd on touch). The label's text
  // is unchanged, and a label rewritten later is wrapped again.
  for (const id of [
    'openOrbitMap',
    'closeOrbitMap',
    'mapCutoff',
    'stage',
    'armChutes',
    'flightPause',
    'quickSave',
    'quickLoad'
  ]) {
    const control = document.getElementById(id);
    if (!control) continue;
    const wrap = () => {
      const last = control.lastChild,
        text = last && last.nodeType === 3 ? (last.nodeValue ?? '') : '',
        match = /^(.*\S)\s+(Space|Esc|F\d{1,2}|[A-Z](?: \/ Esc)?)$/.exec(text);
      if (!last || !match) return;
      const key = document.createElement('kbd');
      key.textContent = match[2] ?? '';
      last.nodeValue = (match[1] ?? '') + ' ';
      control.append(key);
    };
    wrap();
    new MutationObserver(wrap).observe(control, {childList: true});
  }

  // Where the craft departs from is the first thing in the craft panel (it was under a long scroll).
  const site = document.getElementById('environment')?.closest('label'),
    time = document.getElementById('workshopTime');
  if (site && time) {
    const group = document.createElement('div');
    group.id = 'departureGroup';
    group.append(
      site,
      ...['targetPracticeControl', 'departureNotice'].flatMap(id => document.getElementById(id) ?? [])
    );
    time.before(group);
  }

  // Stats bar while building, vessel panel in flight.
  const metrics = inspector.querySelector('.metrics'),
    metricsHome = document.getElementById('workshopTime');
  const placeMetrics = () => {
    if (!metrics || !metricsHome) return;
    const flying = body.classList.contains('flying');
    if (flying && metrics.parentElement !== inspector) metricsHome.after(metrics);
    else if (!flying && metrics.parentElement !== viewport) viewport.append(metrics);
  };
  placeMetrics();
  new MutationObserver(() => {
    placeMetrics();
    glass();
  }).observe(body, {attributes: true, attributeFilter: ['class']});

  // Status line and warnings under the altimeter.
  const bar = document.createElement('div'),
    status = document.getElementById('flightStatus'),
    practice = document.getElementById('practiceNotice'),
    alerts = document.createElement('span');
  bar.id = 'flightStatusBar';
  alerts.id = 'flightAlerts';
  alerts.setAttribute('role', 'status');
  if (practice) bar.append(practice);
  if (status) bar.append(status);
  bar.append(alerts);
  hud.append(bar);

  // Fuel beside altitude and climb rate: a number and a gauge, of the stage that burns (named in the label,
  // so that the jump at a separation explains itself). The whole vessel's reserve is the Δv in the stage box.
  const fuelCell = document.createElement('div'),
    fuelValue = document.createElement('strong'),
    fuelFill = document.createElement('i');
  fuelCell.className = 'fuelCell';
  const fuelLabel = document.createElement('small');
  fuelLabel.textContent = '燃料';
  fuelCell.append(fuelLabel);
  fuelValue.id = 'fuelPercent';
  fuelValue.textContent = '—';
  const fuelUnit = document.createElement('span'),
    fuelGauge = document.createElement('i');
  fuelUnit.textContent = '%';
  fuelGauge.className = 'fuelGauge';
  fuelGauge.append(fuelFill);
  fuelCell.append(fuelValue, fuelUnit, fuelGauge);
  hud.querySelector('.hudreadings.altimeter')?.append(fuelCell);
  mountGauges();

  mountAttitudeHud();
  mountAttitudeWindow();

  // The next key.
  const prompt = document.createElement('div'),
    promptKey = document.createElement('kbd'),
    promptText = document.createElement('span');
  prompt.id = 'flightPrompt';
  prompt.setAttribute('role', 'status');
  prompt.hidden = true;
  prompt.append(promptKey, promptText);
  hud.append(prompt);
  // On a phone the parachute's own button is folded away with the systems: where the hint asks for it, it is the button.
  prompt.addEventListener('click', () => {
    if (!prompt.classList.contains('tap')) return;
    const {press} = prompt.dataset;
    if (press) document.querySelector<HTMLButtonElement>(`#sasDirections [data-mode=${press}]`)?.click();
    else document.getElementById(armChutes.button)?.click();
  });

  const pause = document.getElementById('flightPause');
  let spunAt = -Infinity,
    askedAt = -Infinity;
  setInterval(() => {
    const f = state.flight;
    if (!f || state.atCenter) {
      if (!prompt.hidden) prompt.hidden = true;
      return;
    }
    const thrust = f.parts.some(p => spec(p).thrust),
      launch = flightPrompt({
        started: f.started,
        // On its wheels counts as landed for the prompt (`landed` clears once the engines run).
        // (Afloat it is about to set out as well.)
        landed: f.landed || !!f.telemetry.groundContact || (f.afloat && !f.started),
        crashed: f.crashed,
        controllable: canControl(f),
        throttle: f.throttle,
        thrust,
        braked: f.brake && f.parts.some(p => spec(p).wheel),
        touch: body.classList.contains('touch'),
        car: !thrust && !f.afloat && f.driveEnabled && hasPoweredWheel(f.parts),
        driven: hasDriven(f),
        unfed: noneFed(f)
      }),
      touch = body.classList.contains('touch'),
      precise = document.getElementById('precisionControl')?.getAttribute('aria-pressed') === 'true';
    // A turn the coach asks for may be quick: its angles stay in sight, the warning comes for a real spin.
    const guide = steerAdvice(f, flightGuidePrompt(f, touch)),
      asked = !!guide && /^([WASD]|姿勢 .)$/.test(guide.key) && f.omega.length() < SPIN_WILD;
    if (asked) askedAt = performance.now();
    // Turned hard by hand (a light upper stage answers several times faster than the full stack).
    if (
      f.rocketAxes &&
      !precise &&
      f.omega.length() > SPIN_FAST &&
      (keyAxis(keys, pitchKeys) || keyAxis(keys, yawKeys) || rollCommand(keys)) &&
      !autopilotFlying() &&
      // (Nor for the press that was asked for: the hint goes out under it.)
      !(performance.now() - askedAt < ASKED && f.omega.length() < SPIN_WILD)
    )
      spunAt = performance.now();
    // After lift-off the flow owner's guide goes on (flight-guide.ts): the way up and the way home.
    const next =
      launch ??
      (guide?.first ? guide : null) ??
      (attitudeReading(f)?.losing && !autopilotFlying() ? attitudeHelp(f, touch) : null) ??
      (!precise && !asked && performance.now() - spunAt < 4000 && f.omega.length() > SPIN_SLOW
        ? spinWarning(touch)
        : null) ??
      // An SAS that cannot hold the craft: why, and what this craft has that helps (attitude-state.ts).
      (f.orbit && airPrompt(f, f.orbit, f.throttle > 0 && !autopilotFlying(), plannedPeriapsis(f), touch)) ??
      // With a plan and no charge the bar above the console says it, with the button (autopilot-indicator.ts).
      (autopilotFlying() || turnOffer()?.only ? null : attitudeHelp(f, touch)) ??
      overridePrompt(f, touch) ??
      driftPrompt(f, touch) ??
      cargoPrompt(f) ??
      guide;
    if (signatureChanged(prompt, next ? next.key + '|' + next.text : '')) {
      prompt.hidden = !next;
      if (next) {
        promptKey.textContent = next.key;
        promptKey.hidden = !next.key;
        promptText.textContent = next.text;
        prompt.classList.toggle('warn', 'level' in next && next.level === 'warn');
        // (A key that is a button of the console is one here as well.)
        const button = SAS_NAMED[next.key],
          tap = (touch && next.key === CHUTE_KEY) || !!button;
        prompt.dataset.press = button ?? '';
        prompt.classList.toggle('tap', tap);
        prompt.setAttribute('role', tap ? 'button' : 'status');
      }
    }
    const charge = attitudeReading(f)?.battery ?? null;
    // (A window on a phone covers it.)
    const goalShown = !!document.getElementById('flightGoal')?.checkVisibility({visibilityProperty: true});
    const clock = heatClock(f),
      // On the ground the goal line says it, in the same place.
      said = !!clock && f.landed && goalShown;
    const shown = flightAlerts({
      started: f.started,
      landed: f.landed,
      crashed: f.crashed,
      thrust,
      // (A propeller on electricity goes on when a rocket for the start is empty.)
      fuelRatio: f.parts.some(p => isElectric(p) && f.active.has(p.id)) ? 1 : fuelLeft(f),
      heat: said ? 'ok' : (f.heat?.state ?? 'ok'),
      clock: said ? null : clock,
      entry: entryHeat(f),
      // Where the strip has room the electricity has its own cell beside the fuel.
      battery: hangsFromChute(f) || document.getElementById('powerCell')?.offsetWidth ? null : charge,
      drain:
        // (That a propeller takes it is no news: beside it stands how long it lasts.)
        charge?.draining &&
        !(motorDemand(f.engineThrust) > 1) &&
        !hangsFromChute(f) &&
        !f.landed &&
        !f.telemetry.groundContact
          ? drainText(powerReport(f), f.telemetry.power?.generation ?? 0, touch)
          : '',
      starved: !f.crashed && motorsHeld(f.engineThrust),
      sunFed:
        !generatorOf(f)?.hot &&
        (f.telemetry.power?.generation ?? 0) > Math.max(1, 0.8 * motorDemand(f.engineThrust)),
      plenty: !!charge && stillPlenty(charge),
      heldBack: !!charge && charge.stored < 0.95 * charge.capacity && !!generatorOf(f)?.hot,
      wind: windTooStrong(
        f.parts,
        0.5 * (f.telemetry.atmosphere?.density ?? 0) * (f.telemetry.surfaceSpeed ?? 0) ** 2
      ),
      // (One surface at its limit is no stall of the craft: a good part of them is.)
      stalled:
        !f.rocketAxes &&
        !f.landed &&
        !f.telemetry.groundContact &&
        (f.telemetry.stallCount ?? 0) >= Math.max(1, f.parts.filter(p => spec(p).wing).length / 3),
      touch
    });
    const measured = soundingAlert(f, !!f.orbit && hotGround(f.orbit.body) && goalShown);
    if (measured) shown.push(measured);
    // A paused flight says so beside the status (the pause button alone was easy to miss).
    if (pause?.getAttribute('aria-pressed') === 'true') shown.unshift({level: 'warn', text: '一時停止中'});
    if (signatureChanged(alerts, JSON.stringify(shown)))
      alerts.replaceChildren(
        ...shown.map(a => {
          const chip = document.createElement('span');
          chip.className = a.level;
          chip.textContent = a.text;
          if (a.title) chip.title = a.title;
          return chip;
        })
      );
    // A phone has one line here: a warning with its reason takes the place of the clock.
    bar.classList.toggle('reasoned', !!charge?.draining);
    if (bar.classList.contains('danger') !== f.crashed) bar.classList.toggle('danger', f.crashed);
  }, 250);
  // With the staging list, so that the two gauges of a stage read alike.
  onInstrumentTick(() => {
    const f = state.flight;
    if (!f) return;
    const touch = body.classList.contains('touch'),
      thrust = f.parts.some(p => spec(p).thrust);
    const burning = thrust ? burningStageFuel(f.parts, f.fuel, f.active, f.stage) : null,
      // (A phone has no cell for the electricity: a craft that burns nothing has it here.)
      power = touch && !burning ? powerTotals(f.parts, f.charge) : null,
      percent = burning?.capacity
        ? Math.round((burning.remaining / burning.capacity) * 100)
        : power?.capacity
          ? Math.round((power.stored / power.capacity) * 100)
          : -1;
    setText(
      fuelLabel,
      !burning
        ? power?.capacity
          ? '電力'
          : '燃料'
        : burning.outer !== null
          ? touch
            ? '外側燃料'
            : '外側タンク'
          : (touch ? '段' : '段 ') + String(burning.stage).padStart(2, '0') + ' 燃料'
    );
    setTitle(
      fuelCell,
      !burning && f.parts.some(isElectric)
        ? '電動プロペラは燃料を使いません。となりの電力で飛びます'
        : fuelTitle(burning?.outer ?? null)
    );
    if (signatureChanged(fuelCell, String(percent))) {
      fuelValue.textContent = percent < 0 ? '—' : String(percent);
      fuelFill.style.transform = 'scaleX(' + Math.max(0, percent) / 100 + ')';
      fuelCell.classList.toggle('low', percent >= 0 && percent <= 10);
    }
  });
  mountPhoneUi(body);
  mountPauseVeil(body);
  mountPartSpecs();
  // Its list lies in the top layer while open: the autopilot windows cover the HUD's own layer.
  const flightMenu = document.getElementById('flightMenu'),
    flightList = flightMenu?.querySelector<HTMLElement>('.hudtop');
  if (flightMenu instanceof HTMLDetailsElement && flightList && 'showPopover' in flightList)
    flightMenu.addEventListener('toggle', () => {
      if (flightMenu.open && !body.classList.contains('touch')) {
        flightList.popover = 'manual';
        flightList.showPopover();
      } else flightList.removeAttribute('popover');
    });
  // The automatic ascent and the automatic burn are looked for under 飛行 too: entries that open the windows of
  // the 機器 drawer, there while their buttons are. (On a phone the list lies in the ☰ menu, phone-ui.ts.)
  const list = document.querySelector<HTMLElement>('.hudtop'),
    entries = (
      [
        ['openOrbitalAscent', '自動で軌道へ（自動投入）'],
        ['openManeuverAutopilot', 'マニューバを自動で噴射（自動噴射）'],
        ['openLanding', '自動で着陸・帰還（自動着陸）']
      ] as const
    ).map(([id, text]) => {
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.className = 'autopilotEntry';
      entry.textContent = text;
      entry.onclick = () => {
        if (flightMenu instanceof HTMLDetailsElement) flightMenu.open = false;
        document.getElementById(id)?.click();
      };
      return {entry, id};
    });
  mountViewOnly(body);
  mountPhoto(body);
  document.getElementById('takePicture')?.after(...entries.map(e => e.entry));
  const showEntries = () => {
    for (const {entry, id} of entries) entry.hidden = document.getElementById(id)?.hidden !== false;
  };
  for (const {id} of entries) {
    const opener = document.getElementById(id);
    if (opener)
      new MutationObserver(showEntries).observe(opener, {attributes: true, attributeFilter: ['hidden']});
  }
  showEntries();
  // The 飛行 drop-down closes when the player goes on to something else, instead of staying over the
  // panels beside it.
  document.addEventListener('pointerdown', e => {
    const menu = document.getElementById('flightMenu');
    if (
      menu instanceof HTMLDetailsElement &&
      menu.open &&
      e.target instanceof Node &&
      !menu.contains(e.target)
    )
      menu.open = false;
  });
}

/**
 * Part cards say what the part weighs, holds and pushes: one short line under the name and the same in
 * the tooltip. The cards are drawn by workshop-toolbar.ts; this adds the line whenever they are redrawn.
 */
function mountPartSpecs(): void {
  const host = document.getElementById('parts');
  if (!host) return;
  const weight = (kg: number) => (kg >= 1000 ? +(kg / 1000).toFixed(2) + ' t' : Math.round(kg) + ' kg');
  const fill = () => {
    for (const card of host.querySelectorAll<HTMLElement>('.partcard:not([data-specs])')) {
      card.dataset.specs = '1';
      const d = PARTS[card.dataset.type ?? ''];
      if (!d) continue;
      const short = [weight(d.mass)],
        long = ['質量 ' + weight(d.mass)];
      if (d.fuel) {
        if (!d.thrust) short.push('燃料 ' + weight(d.fuel));
        long.push('燃料 ' + weight(d.fuel));
      }
      if (d.thrust) {
        short.push(+(d.thrust / 1000).toFixed(1) + ' kN');
        long.push('推力 ' + +(d.thrust / 1000).toFixed(1) + ' kN');
      }
      if (d.reactionTorque) {
        const torque = +(d.reactionTorque / 1000).toFixed(1) + ' kN·m';
        // (In a capsule it is one thing of many: told on asking.)
        if (!d.control) short.push(torque);
        long.push('向きを変える力 ' + torque);
      }
      const line = document.createElement('small');
      line.className = 'partspec';
      line.textContent = short.join(' · ');
      card.append(line);
      card.title = (card.title ? card.title + '\n' : '') + long.join(' · ');
    }
  };
  fill();
  new MutationObserver(fill).observe(host, {childList: true});
}

/**
 * A paused flight dims the view and offers the way on in the middle of the screen. Presentation only:
 * the button presses the pause button (flight-pause.ts owns pausing), and the veil follows that
 * button's state. `body.paused` lets style.css quiet the prompts meanwhile.
 */
function mountPauseVeil(body: HTMLElement): void {
  const pause = document.getElementById('flightPause'),
    hud = document.getElementById('flightHud');
  if (!pause || !hud) return;
  const veil = document.createElement('div'),
    card = document.createElement('div'),
    title = document.createElement('strong'),
    resume = document.createElement('button'),
    key = document.createElement('kbd');
  veil.id = 'pauseVeil';
  veil.hidden = true;
  title.textContent = '一時停止中';
  resume.type = 'button';
  resume.className = 'primary';
  resume.textContent = '再開';
  key.textContent = 'P';
  resume.append(' ', key);
  resume.onclick = () => pause.click();
  // The way back to before the launch, as KSP has it here: the button of the flight menu (flight-flow-ui.ts).
  const again = document.createElement('button');
  again.type = 'button';
  again.id = 'pauseRestart';
  again.textContent = '発射前からやり直す';
  again.onclick = () => document.getElementById('restartFlight')?.click();
  const back = revertButton('pauseRevert');
  card.append(title, resume, back, again);
  veil.append(card);
  hud.prepend(veil);
  const sync = () => {
    const on = pause.getAttribute('aria-pressed') === 'true' && body.classList.contains('flying');
    if (veil.hidden === on) veil.hidden = !on;
    again.hidden = document.getElementById('restartFlight')?.hidden !== false;
    back.hidden = document.getElementById('revertFlight')?.hidden !== false;
    if (body.classList.contains('paused') !== on) body.classList.toggle('paused', on);
  };
  new MutationObserver(sync).observe(pause, {attributes: true, attributeFilter: ['aria-pressed']});
  new MutationObserver(sync).observe(body, {attributes: true, attributeFilter: ['class']});
  sync();
}
