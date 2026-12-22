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
import {state} from './app-state.js';
import {PARTS} from './catalog.js';
import {canControl} from './fleet.js';
import {mainRenderQuality} from './scene.js';
import {signatureChanged} from './dom.js';
import {flightPrompt, flightAlerts} from './flight-prompt.js';
import {flightGuidePrompt} from './flight-flow-ui.js';
import {mountPhoneUi} from './phone-ui.js';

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

  // The sound button: in the top bar, before its right-hand group of buttons.
  const audio = document.getElementById('audioButton'),
    headright = document.querySelector('header .headright');
  if (audio && headright) headright.before(audio);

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

  // Fuel beside altitude and climb rate: a number and a gauge (the status line only had it as text).
  const fuelCell = document.createElement('div'),
    fuelValue = document.createElement('strong'),
    fuelFill = document.createElement('i');
  fuelCell.className = 'fuelCell';
  fuelCell.innerHTML = '<small>燃料</small>';
  fuelValue.id = 'fuelPercent';
  fuelValue.textContent = '—';
  const fuelUnit = document.createElement('span'),
    fuelGauge = document.createElement('i');
  fuelUnit.textContent = '%';
  fuelGauge.className = 'fuelGauge';
  fuelGauge.append(fuelFill);
  fuelCell.append(fuelValue, fuelUnit, fuelGauge);
  hud.querySelector('.hudreadings.altimeter')?.append(fuelCell);

  // The next key.
  const prompt = document.createElement('div'),
    promptKey = document.createElement('kbd'),
    promptText = document.createElement('span');
  prompt.id = 'flightPrompt';
  prompt.setAttribute('role', 'status');
  prompt.hidden = true;
  prompt.append(promptKey, promptText);
  hud.append(prompt);

  const pause = document.getElementById('flightPause');
  setInterval(() => {
    const f = state.flight;
    if (!f || state.atCenter) {
      if (!prompt.hidden) prompt.hidden = true;
      return;
    }
    const thrust = f.parts.some(p => PARTS[p.type].thrust),
      launch = flightPrompt({
        started: f.started,
        // On its wheels counts as landed for the prompt (`landed` clears once the engines run).
        landed: f.landed || !!f.telemetry.groundContact,
        crashed: f.crashed,
        controllable: canControl(f),
        throttle: f.throttle,
        thrust,
        braked: f.brake && f.parts.some(p => PARTS[p.type].wheel),
        touch: body.classList.contains('touch')
      }),
      // After lift-off the flow owner's guide goes on (flight-guide.ts): the way up and the way home.
      next = launch ?? flightGuidePrompt(f, body.classList.contains('touch'));
    if (signatureChanged(prompt, next ? next.key + '|' + next.text : '')) {
      prompt.hidden = !next;
      if (next) {
        promptKey.textContent = next.key;
        promptKey.hidden = !next.key;
        promptText.textContent = next.text;
        prompt.classList.toggle('warn', 'level' in next && next.level === 'warn');
      }
    }
    const shown = flightAlerts({
      started: f.started,
      landed: f.landed,
      crashed: f.crashed,
      thrust,
      fuelRatio: f.fuelRatio,
      heat: f.heat?.state ?? 'ok',
      stalled: !f.rocketAxes && !f.landed && !f.telemetry.groundContact && (f.telemetry.stallCount ?? 0) > 0
    });
    // A paused flight says so beside the status (the pause button alone was easy to miss).
    if (pause?.getAttribute('aria-pressed') === 'true') shown.unshift({level: 'warn', text: '一時停止中'});
    if (signatureChanged(alerts, JSON.stringify(shown)))
      alerts.replaceChildren(
        ...shown.map(a => {
          const chip = document.createElement('span');
          chip.className = a.level;
          chip.textContent = a.text;
          return chip;
        })
      );
    if (bar.classList.contains('danger') !== f.crashed) bar.classList.toggle('danger', f.crashed);
    const percent = thrust ? Math.round(Math.max(0, Math.min(1, f.fuelRatio)) * 100) : -1;
    if (signatureChanged(fuelCell, String(percent))) {
      fuelValue.textContent = percent < 0 ? '—' : String(percent);
      fuelFill.style.transform = 'scaleX(' + Math.max(0, percent) / 100 + ')';
      fuelCell.classList.toggle('low', percent >= 0 && percent <= 10);
    }
  }, 250);
  mountPhoneUi(body);
  mountPauseVeil(body);
  mountPartSpecs();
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
        short.push('燃料 ' + weight(d.fuel));
        long.push('燃料 ' + weight(d.fuel));
      }
      if (d.thrust) {
        short.push(+(d.thrust / 1000).toFixed(1) + ' kN');
        long.push('推力 ' + +(d.thrust / 1000).toFixed(1) + ' kN');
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
  card.append(title, resume);
  veil.append(card);
  hud.prepend(veil);
  const sync = () => {
    const on = pause.getAttribute('aria-pressed') === 'true' && body.classList.contains('flying');
    if (veil.hidden === on) veil.hidden = !on;
    if (body.classList.contains('paused') !== on) body.classList.toggle('paused', on);
  };
  new MutationObserver(sync).observe(pause, {attributes: true, attributeFilter: ['aria-pressed']});
  new MutationObserver(sync).observe(body, {attributes: true, attributeFilter: ['class']});
  sync();
}
