import {storageKey} from './app-id.js';
import {siteApproachText} from './site-approach.js';
import {precisionLandingStatus} from './precision-landing.js';
import {dayAndNight, type DayNight, type Observer} from './day-night.js';
import {qualitySummary} from './observation-quality.js';
import {observationStatus} from './observation.js';
import {surveyProgress} from './surface-survey.js';
import {deliveryStation} from './delivery-station.js';
import {fleet, type FleetNode} from './fleet.js';
import {projectDeliverySite} from './site-marker.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {
  DELIVERY_SITES,
  selectedDeliverySite,
  selectDeliverySite,
  deliveryBearing,
  SURVEY_TARGET_SECONDS
} from './delivery-sites.js';
import {deliveryTelemetry} from './surface-delivery.js';
import {element, missing, setText} from './dom.js';
import {playerName} from './player-name.js';
const key = storageKey('delivery-guide');
export type DeliveryStationVessel = import('./surface-survey.js').SurveyVessel &
  import('./observation.js').ObservationStatusVessel &
  Observer;
/** A saved world vessel as the station and survey lookups read it. */
export type DeliveryWorldVessel = import('./surface-survey.js').SurveyStationVessel &
  Partial<Pick<Observer, 'q' | 'universalTime'>> & {
    vesselName?: string | null;
    parts: Observer['parts'];
  };
export type DeliveryPanelFlightBase = import('./surface-delivery.js').DeliveryVessel &
  import('./site-approach.js').SiteApproachVessel &
  import('./precision-landing.js').PrecisionStatusVessel &
  DeliveryStationVessel;
export interface DeliveryPanelFlight extends DeliveryPanelFlightBase, FleetNode<DeliveryPanelFlight> {}
export interface DeliveryPanelState {
  flight: DeliveryPanelFlight | null | undefined;
  history: readonly import('./world-history.js').WorldHistoryEvent[];
  practice: boolean;
  atCenter: boolean;
  world?: {vessels: readonly DeliveryWorldVessel[]} | null;
}
export interface DeliveryPanel {
  update(): void;
  close(): void;
  updateMarker(camera: import('three').Camera, width: number, height: number): void;
}
/** How the hours of an observation are waited out. */
const WAITING =
  '機体が止まっていれば、ここで時間倍率（WARP）を上げて待てます。別の機体で飛んでいる間も観測は進みます。';
export function mountDeliveryPanel(
  root: Document,
  getState: () => DeliveryPanelState,
  notify: (message: string) => void,
  onVisit: (probePartId: string | undefined) => void
): DeliveryPanel {
  let challenge = 'delivery';
  try {
    if (localStorage.getItem(storageKey('challenge')) === 'precision') challenge = 'precision';
  } catch {}
  let followed = false,
    openedIn = '',
    window: FloatingWindow | null = null,
    qualityMarkup: string | null = null,
    comparedMarkup = '',
    /** The day at the site, worked out once for the station as it stands. */
    compared: {key: string; is: DayNight} | null = null;
  try {
    followed = localStorage.getItem(key) === '1';
  } catch {}
  const centerButton = document.createElement('button');
  centerButton.id = 'centerDelivery';
  centerButton.textContent = '探査計画';
  element(root, '#centerTracking', 'button').after(centerButton);
  const hud = document.createElement('button');
  hud.id = 'deliveryGuide';
  hud.hidden = true;
  hud.setAttribute('aria-label', '観測点への案内');
  // Where it lies, and under it what the task asks for: two lines of their own, so the box does not jump.
  const guidePlace = document.createElement('span'),
    guideState = document.createElement('span');
  hud.append(guidePlace, guideState);
  const menuButton = document.createElement('button');
  menuButton.textContent = '探査計画';
  menuButton.id = 'flightDelivery';
  element(root, '#flightQuickNav', 'div').append(menuButton, hud);
  const marker = document.createElement('button');
  marker.id = 'deliverySiteMarker';
  marker.hidden = true;
  marker.textContent = '◇ 北観測点';
  marker.setAttribute('aria-label', '北観測点の位置');
  element(root, '#flightHud', 'div').append(marker);
  const close = () => {
    window?.remove();
    window = null;
  };
  function open() {
    if (window) {
      window.front();
      return;
    }
    window = floatingWindow(root.body, {title: '探査計画', x: innerWidth - 340, y: 140, onClose: close});
    window.element.classList.add('deliveryWindow');
    qualityMarkup = null;
    comparedMarkup = '';
    compared = null;
    window.content.innerHTML =
      '<select class="deliverySelect" aria-label="観測地点"></select><select class="challengeSelect" aria-label="課題"><option value="delivery">設置・観測</option><option value="precision">精密着陸</option></select><p class="deliveryLocation"></p><p class="deliveryInstructions">探査コアと太陽電池を届け、運搬機から分離して設置。</p><p class="deliveryResult" role="status"></p><button class="deliveryFollow"></button><p class="deliveryStation"></p><button class="deliveryVisit">観測機へ</button><section class="surveyProgress"><b>昼夜の比較観測</b><label>日照 <progress class="surveyDay"></progress><output class="surveyDayValue"></output></label><label>夜間 <progress class="surveyNight"></progress><output class="surveyNightValue"></output></label><p class="surveyResult"></p><p class="surveyWait"></p><table class="dayNight" hidden><caption>この地点の昼と夜（1日を通した計算値）</caption><thead><tr><th></th><th>日照</th><th>夜間</th></tr></thead><tbody></tbody></table></section><section class="precisionChallenge"><p class="precisionResult" role="status"></p><p>通常出発し、対地100 m以上へ上昇。円内に最初の接地をして、無損傷・地表速度0.5 m/s未満で停止。機体の種類は自由。</p></section><details class="surveyQuality"><summary>観測品質</summary><table><thead><tr><th>地点</th><th>取得</th><th>欠測</th><th>取得率</th></tr></thead><tbody></tbody></table><p>観測ON・接地静止中の計測分。旧版の欠測は未計測。機体がない地点は達成時の記録。</p></details><details class="deliveryConditions"><summary>達成条件</summary><p>通常出発した部品で、車輪・主エンジンを残さず、電力のある観測機を無損傷で接地・静止させます。運搬方法は自由。設置した機体は世界に残ります。設置したコアを右クリックして観測をONにし、日照・夜間それぞれ150分のデータを集めます。中断してもデータは残ります。</p></details>';
    const task = element(window.content, '.challengeSelect', 'select');
    task.value = challenge;
    task.onchange = () => {
      challenge = task.value;
      try {
        localStorage.setItem(storageKey('challenge'), challenge);
      } catch {}
      update();
      (window ?? missing('探査計画の窓')).clamp();
    };
    for (const details of window.content.querySelectorAll('details'))
      details.ontoggle = () => window?.clamp();
    const select = element(window.content, '.deliverySelect', 'select');
    for (const site of DELIVERY_SITES) {
      const option = document.createElement('option');
      option.value = site.id;
      option.textContent = site.name;
      select.append(option);
    }
    select.value = selectedDeliverySite().id;
    select.onchange = () => {
      selectDeliverySite(select.value);
      update();
      (window ?? missing('探査計画の窓')).clamp();
    };
    element(window.content, '.deliveryVisit', 'button').onclick = () => {
      const state = getState(),
        record = state.history.find(e => e.type === 'delivery' && e.siteId === selectedDeliverySite().id);
      if (record && !state.practice) {
        close();
        onVisit(record.probePartId);
      }
    };
    element(window.content, '.deliveryFollow', 'button').onclick = () => {
      followed = !followed;
      try {
        localStorage.setItem(key, followed ? '1' : '0');
      } catch {
        notify('案内表示の設定を保存できません');
      }
      update();
    };
    update();
    window.clamp();
  }
  centerButton.onclick = open;
  menuButton.onclick = open;
  hud.onclick = open;
  marker.onclick = open;
  function update() {
    const site = selectedDeliverySite(),
      {flight, history, practice, atCenter, world} = getState(),
      // Opened in the centre or in one flight, it does not go along into the hall or into the next.
      place = atCenter ? 'center' : (flight?.vesselId ?? 'hall'),
      done = history.find(e => e.type === 'delivery' && e.siteId === selectedDeliverySite().id);
    const precise = challenge === 'precision',
      precisionDone = history.some(e => e.type === 'precision-landing' && e.siteId === site.id);
    if (place !== openedIn) close();
    openedIn = place;
    centerButton.textContent = (precise ? precisionDone : done) ? '探査計画 ✓' : '探査計画';
    const d = flight ? deliveryTelemetry(flight, history, {practice, site}) : null;
    hud.hidden = !followed || !flight || atCenter;
    if (!hud.hidden && flight && d) {
      const center = flight.pos.clone().add(flight.stats.com.clone().applyQuaternion(flight.q)),
        bearing = deliveryBearing(center, flight.universalTime, site),
        distance = d.distance < 1000 ? Math.round(d.distance) + ' m' : (d.distance / 1000).toFixed(1) + ' km';
      setText(
        guidePlace,
        site.name + ' · ' + distance + (bearing === null ? '' : ' · ' + (Math.round(bearing) % 360) + '°')
      );
      setText(
        guideState,
        precise ? siteApproachText(flight, site) || '—' : done ? '記録済み' : d.reason || '設置条件達成'
      );
      hud.title = precise ? precisionLandingStatus(flight, history, site) : '';
    }
    if (window) {
      element(window.content, '.precisionResult', 'p').textContent = practice
        ? '練習中：達成記録の対象外'
        : precisionLandingStatus(flight, history, site);
      element(window.content, '.deliveryInstructions', 'p').hidden = !!done;
      element(window.content, '.deliveryLocation', 'p').textContent =
        '発射台から' +
        (site.east ? '東へ ' + (site.east / 1000).toFixed(1) + ' km' : '北へ ' + site.north + ' m') +
        ' · 半径' +
        site.radius +
        ' m';
      element(window.content, '.deliveryResult', 'p').textContent = done
        ? '✓ 設置記録 · ' + done.name
        : practice
          ? '練習中：達成記録の対象外'
          : d
            ? d.reason || '設置条件達成'
            : '未達成';
      element(window.content, '.deliveryFollow', 'button').textContent = followed
        ? '案内を非表示'
        : '目的地を案内';
      const station = practice
          ? null
          : deliveryStation(history, flight ? fleet(flight) : (world?.vessels ?? []), site),
        text = element(window.content, '.deliveryStation', 'p'),
        visit = element(window.content, '.deliveryVisit', 'button');
      // world vessels (saved records) only reach observationStatus when !flight, i.e. paused, which reads just state/thermal/observations.
      text.hidden = !station;
      visit.hidden = !station?.vessel;
      const survey = surveyProgress(
        history,
        practice ? [] : flight ? fleet(flight) : (world?.vessels ?? []),
        site
      );
      element(window.content, '.surveyProgress', 'section').hidden = practice;
      for (const key of ['day', 'night'] as const) {
        const suffix = key === 'day' ? 'Day' : 'Night',
          bar = element(window.content, '.survey' + suffix, 'progress');
        bar.max = SURVEY_TARGET_SECONDS;
        bar.value = survey[key];
        bar.setAttribute('aria-label', key === 'day' ? '日照の観測進捗' : '夜間の観測進捗');
        element(window.content, '.survey' + suffix + 'Value', 'output').textContent =
          Math.min(150, Math.floor(survey[key] / 60)) + ' / 150 分';
      }
      element(window.content, '.surveyResult', 'p').textContent = survey.completed
        ? '✓ 昼夜観測を完了'
        : station?.vessel
          ? station.distance > site.radius
            ? 'この観測点の範囲外'
            : observationStatus(station.vessel, station.record.probePartId ?? missing('観測機の部品ID'), {
                paused: atCenter || !flight
              })
          : station
            ? '観測機は現在の世界にありません'
            : '観測機を設置してください';
      // What makes the hours pass: asked for next to a craft at rest, where nothing else is left to do.
      const wait = element(window.content, '.surveyWait', 'p');
      wait.hidden = !station?.vessel || !!survey.completed;
      wait.textContent = WAITING;
      compare(site, survey, practice ? null : (station?.vessel ?? null), flight);
      const qualityPanel = element(window.content, '.surveyQuality', 'details');
      qualityPanel.hidden = practice;
      const rows = DELIVERY_SITES.flatMap(location => {
        const progress = surveyProgress(history, flight ? fleet(flight) : (world?.vessels ?? []), location);
        return ['day', 'night'].map(period => {
          const q = qualitySummary(progress.quality, period),
            name = location.name.replace('観測点', '') + ' · ' + (period === 'day' ? '日照' : '夜間');
          return (
            '<tr><th>' +
            name +
            '</th><td>' +
            (q ? (q.received / 60).toFixed(1) + '分' : '—') +
            '</td><td>' +
            (q ? (q.missed / 60).toFixed(1) + '分' : '—') +
            '</td><td>' +
            (q?.ratio !== null && q?.ratio !== undefined ? Math.round(q.ratio * 100) + '%' : '—') +
            '</td></tr>'
          );
        });
      });
      const markup = rows.join('');
      if (markup !== qualityMarkup) {
        element(window.content, '.surveyQuality tbody', 'tbody').innerHTML = markup;
        qualityMarkup = markup;
      }
      for (const [selector, tag] of [
        ['.deliveryResult', 'p'],
        ['.deliveryStation', 'p'],
        ['.deliveryVisit', 'button'],
        ['.surveyProgress', 'section'],
        ['.surveyQuality', 'details'],
        ['.deliveryConditions', 'details'],
        ['.deliveryInstructions', 'p']
      ] as const) {
        const e = element(window.content, selector, tag);
        if (precise) e.hidden = true;
      }
      element(window.content, '.precisionChallenge', 'section').hidden = !precise;
      element(window.content, '.deliveryResult', 'p').hidden = precise;
      element(window.content, '.deliveryConditions', 'details').hidden = precise;
      if (station)
        text.textContent = station.vessel
          ? (playerName(station.vessel.vesselName) || '観測機') +
            ' · ' +
            (station.damaged ? '損傷' : station.landed ? '接地' : '飛行中') +
            ' · 観測点から ' +
            Math.round(station.distance) +
            ' m · ' +
            station.power.stored.toFixed(0) +
            ' / ' +
            station.power.capacity +
            ' EC'
          : '観測機は現在の世界にありません';
    }
  }
  /** The table of day and night at the site: a column for each period once it is observed in full. */
  function compare(
    site: (typeof DELIVERY_SITES)[number],
    survey: {day: number; night: number},
    vessel: (object & Partial<Observer>) | null,
    flight: DeliveryPanelFlight | null | undefined
  ): void {
    if (!window) return;
    const table = element(window.content, '.dayNight', 'table');
    const seen = {day: survey.day >= SURVEY_TARGET_SECONDS, night: survey.night >= SURVEY_TARGET_SECONDS};
    const shown = !table.hidden;
    table.hidden = !(seen.day || seen.night);
    if (table.hidden) return;
    // The window grows by it: it stays on the screen.
    if (!shown) requestAnimationFrame(() => window?.clamp());
    const {parts, q, universalTime} = vessel ?? {},
      observer = parts && q && universalTime !== undefined ? {parts, q, universalTime} : null,
      key = [site.id, vessel && 'vesselId' in vessel ? vessel.vesselId : '', parts?.length].join();
    if (compared?.key !== key)
      compared = {key, is: dayAndNight(site, observer, flight?.universalTime ?? universalTime ?? 0)};
    const {day, night} = compared.is,
      row = (name: string, show: (p: DayNight['day'], most: string) => string): string =>
        '<tr><th>' +
        name +
        '</th><td>' +
        (seen.day ? show(day, '最高 ') : '—') +
        '</td><td>' +
        (seen.night ? show(night, '最低 ') : '—') +
        '</td></tr>',
      markup =
        row('太陽の高さ', (p, most) => most + Math.round(p.sun) + '°') +
        row('発電', p => (p.power === null ? '—' : (p.power ? '最大 ' : '') + p.power.toFixed(1) + ' EC/s')) +
        row('観測機の機内', (p, most) => (p.inside === null ? '—' : most + Math.round(p.inside) + ' K'));
    if (markup === comparedMarkup) return;
    comparedMarkup = markup;
    element(table, 'tbody', 'tbody').innerHTML = markup;
  }
  // What may cover the marker. The rectangles are read again after input (a drag moves a window), when
  // the window resizes, and otherwise four times a second, not every frame.
  const coverSelector =
    '#flightQuickNav,.navpanel,.hudreadings,#inspector,#flightMenu,#flightSystems,#stageDock,.floatingWindow,#panelDock';
  let covers: DOMRect[] | null = null,
    coversRead = 0,
    labelled: string | null = null,
    placed = '';
  const forget = () => {
    covers = null;
  };
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'wheel', 'click', 'input', 'toggle'])
    root.addEventListener(type, forget, {capture: true, passive: true});
  root.addEventListener(
    'pointermove',
    e => {
      if (e.buttons) forget();
    },
    {capture: true, passive: true}
  );
  root.defaultView?.addEventListener('resize', forget);
  const orbitOverlay = element(root, '#orbitOverlay', 'section');
  function updateMarker(camera: import('three').Camera, width: number, height: number): void {
    const {flight, atCenter} = getState();
    const visible = followed && flight && !atCenter && orbitOverlay.hidden;
    if (!visible) {
      if (!marker.hidden) marker.hidden = true;
      return;
    }
    const site = selectedDeliverySite();
    setText(marker, '◇ ' + site.name);
    if (labelled !== site.name) {
      labelled = site.name;
      marker.setAttribute('aria-label', site.name + 'の位置');
    }
    const p = projectDeliverySite(camera, flight.universalTime, width, height, site);
    if (!p) {
      if (!marker.hidden) marker.hidden = true;
      return;
    }
    // Measured while shown, as the rectangle of a hidden marker is empty.
    if (marker.hidden) marker.hidden = false;
    const at = p.x + 'px,' + p.y + 'px';
    if (placed !== at) {
      placed = at;
      marker.style.left = p.x + 'px';
      marker.style.top = p.y + 'px';
    }
    // Keep the world anchor truthful; the guide still supplies distance/bearing
    // when another instrument occupies its projected screen position.
    const m = marker.getBoundingClientRect(),
      now = performance.now();
    if (!covers || now - coversRead > 250) {
      coversRead = now;
      covers = [];
      for (const el of root.querySelectorAll(coverSelector)) {
        if (getComputedStyle(el).visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) covers.push(r);
      }
    }
    if (
      covers.some(
        r => m.left < r.right + 4 && m.right > r.left - 4 && m.top < r.bottom + 4 && m.bottom > r.top - 4
      )
    )
      marker.hidden = true;
  }
  return {update, close, updateMarker};
}
