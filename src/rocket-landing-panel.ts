// The window 「自動着陸」 and its twin among the map's panels: the target on the ground, the touchdown speed,
// 「この近くに着陸」 and 「目標地点に着陸」, what is expected before the start and what happens after it. It
// chooses the pilot for the craft: down under the parachute (capsule-landing.ts) or on the engine
// (rocket-landing.ts), reports it to the indicator, and stops it by the common rules (pilot-takeover.ts).
import type {Vector3} from 'three';
import {LOW_ENOUGH, captureWords} from './air-capture.js';
import {registerAirDoor} from './air-capture-door.js';
import {NAMED_PLACES} from './named-places.js';
import {AirCapture} from './air-capture-pilot.js';
import {HELD} from './attitude-hold.js';
import {attitudeReading} from './attitude-state.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import type {AutoWarpPhase} from './auto-warp.js';
import {readoutRows, type ReadoutRows} from './autopilot-rows.js';
import {
  RELEASED,
  autopilotStatus,
  noteAutopilotStart,
  noteAutopilotStop,
  registerAutopilot
} from './autopilot-status.js';
import {CapsuleLanding} from './capsule-landing.js';
import {spec} from './catalog.js';
import {bodyById, satelliteById} from './bodies.js';
import {named} from './body-names.js';
import {referenceBody} from './celestial.js';
import type {Flight} from './core.js';
import {DELIVERY_SITES} from './delivery-sites.js';
import {PRIMARY} from './celestial.js';
import {setText, setTitle} from './dom.js';
import {hasVacuumEngine} from './engine-medium.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {onInstrumentTick, refreshInstruments} from './instrument-tick.js';
import {
  TOUCHDOWN,
  landingHere,
  landingSettings,
  setLanding,
  type LandingSettings
} from './lander-settings.js';
import {LandingRefusal, nearestReach} from './landing-reach.js';
import {pickGround, pickingGround, registerGroundMarks, type GroundMark} from './landing-map.js';
import {
  accuracyText,
  firstText,
  waitText,
  homeWarning,
  landingPhase,
  landingRows,
  landingWait,
  landingWarpRefusal,
  pilotForecast,
  placeText,
  touchedDown,
  type LandingForecastView,
  type LandingPilot
} from './landing-readout.js';
import {sinks} from './lander-guidance.js';
import {homeBudget} from './lunar-launch.js';
import {isControlTarget, preserveManualControlEdit} from './manual-control-edit.js';
import {altitudeText, untilText} from './map-rows.js';
import {burntAside, forgetPlansAside, givePlansBack, plansAside, setPlansAside} from './landing-plans.js';
import {planCount} from './maneuver-chain.js';
import {metrics} from './metrics.js';
import type {PilotRelease} from './pilot-release.js';
import {takeoverControl, takeoverKey} from './pilot-takeover.js';
import {comesHomeByChute} from './return-stages.js';
import {landsByChute} from './planet-air.js';
import {reliefAt} from './terrain.js';
import {groundTime, heatClock, hotGround} from './heat-clock.js';
import {crewed} from './fleet.js';
import type {CelestialBody} from './celestial.js';
import {formatDuration} from './orbit-plan.js';
import {RocketLanding} from './rocket-landing.js';
import {
  pointBelow,
  pointDistance,
  pointFromUnit,
  pointText,
  validPoint,
  type SurfacePoint
} from './surface-point.js';
export const LANDING_NAME = '自動着陸',
  AIR_NAME = '大気ブレーキ';
const nameOf = (p: LandingPilot | null): string => (p instanceof AirCapture ? AIR_NAME : LANDING_NAME);
const DEG = 180 / Math.PI,
  /** Milliseconds between two forecasts of a landing that has not been started. */
  LOOK_EVERY = 4000;
export interface RocketLandingState {
  flight: Flight | null | undefined;
  atCenter: boolean;
}
export interface RocketLandingHooks {
  claim(): void;
  sync(): void;
  onRemoved(id: string): void;
}
export interface RocketLandingPanel {
  update(): void;
  /** Starts at once, to the target that was chosen or else near here, its window beside it where there is room; '' or why it cannot. */
  begin(): string;
  step(f: Flight, dt: number, manual?: boolean): void;
  /** Offers on the indicator to go on with the landing this vessel was flying when it was saved. */
  offer(f: Flight, reason: string): void;
  stop(reason?: string): void;
  close(): void;
  readonly active: boolean;
  autoWarp(): AutoWarpPhase | null;
  /** Why the flying landing refuses this warp level, '' when it does not. */
  warpRefusal(level: number): string;
  /** Seconds that may pass on rails before the landing has to steer again. */
  warpBudget(f: Flight): number;
  /** Of a capsule on its way down: that what is under it is let go before the air; '' otherwise. */
  readonly sheds: string;
  /** It goes tail first through thin air, or turns for it (landing-readout.ts THIN_WARP). */
  readonly thinAir: boolean;
  release(): PilotRelease | null;
}
interface View {
  host: HTMLElement;
  update(): void;
}
/** What releasing the key does while the ground comes up. */
const HURRY = 'すぐに離すと自動が立て直す（長く押すと地面までに止まれません）';
const AIMED_TIP = '要るときは軌道面を合わせ、目標の真上を通る道すじへ移して、目標に着陸します';
const PICKING = '地図で、着陸したい所の表面を押してください（裏側はドラッグで回す）';
const TARGET_SET = '着陸目標を決めました。「着陸・帰還（自動着陸）」から始められます';
/** Named places the player can choose. */
const PLACES: readonly {id: string; name: string; point: SurfacePoint}[] = [
  {id: 'pad', name: '発射台', point: {body: 'planet', latitude: 0, longitude: 0}},
  ...DELIVERY_SITES.map(s => ({
    id: s.id,
    name: s.name,
    point: {
      body: 'planet' as const,
      latitude: (s.north / PRIMARY.radius) * DEG,
      longitude: (s.east / PRIMARY.radius) * DEG
    }
  })),
  ...NAMED_PLACES.map(p => ({id: p.landing.body + '-' + p.id, name: p.name, point: p.landing}))
];
/** What waits at a hot ground, said before the descent; '' elsewhere. */
function heatText(f: Flight, body: CelestialBody, unit: Vector3): string {
  if (!hotGround(body)) return '';
  // In that air already the clock over the flight says it, to the second.
  if (heatClock(f)) return '';
  const lasts = groundTime(f.parts, body, f, reliefAt(unit, body)),
    works =
      lasts === null
        ? ''
        : lasts > 0
          ? named('モナカの地上で電子機器が動くのは 約 ', body) + formatDuration(Math.round(lasts / 10) * 10)
          : '降りきる前に、熱で電子機器が止まります';
  return works && crewed(f) ? works + '（乗員は戻ってこられません）' : works;
}
const placeName = (p: SurfacePoint): string =>
  PLACES.find(q => q.point.body === p.body && pointDistance(q.point, p) < 5)?.name ?? '';
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Milliseconds the map may take to open. */
const MAP_COMES = 20000;
export function mountRocketLanding(
  root: Document,
  getState: () => RocketLandingState,
  {claim, sync, onRemoved}: RocketLandingHooks
): RocketLandingPanel {
  let pilot: LandingPilot | null = null,
    /** Whether the piloted craft would come down under its parachute, for the parts it was asked for. */
    kind: {parts: unknown; chutes: string; body: string; capsule: boolean} | null = null,
    message = '',
    messageOf: Flight | null = null,
    /** That message is about a craft on the ground: over once it has left it. */
    landedNews = false,
    /** That message is why a start was refused: over once a landing is possible. */
    refusedAt = Infinity,
    window_: FloatingWindow | null = null,
    looked = -Infinity,
    expected: {flight: Flight; view: LandingForecastView | null; refusal: string; near?: Vector3} | null =
      null;
  const views: View[] = [];
  const systems = root.querySelector('#flightSystems'),
    readings = root.querySelector('.mapReadings');
  if (!systems || !readings) throw Error('画面要素が見つかりません: #flightSystems');
  const button = root.createElement('button');
  button.id = 'openLanding';
  button.textContent = LANDING_NAME;
  systems.append(button);
  const flying = (): Flight | null => pilot?.owner ?? null,
    current = (): Flight | null => {
      const {flight, atCenter} = getState();
      return flight && !atCenter ? flight : null;
    };
  /** A craft that could ever be landed by this: a rocket, or anything that has a parachute left. */
  const suits = (f: Flight): boolean =>
    !f.crashed && ((f.rocketAxes && hasVacuumEngine(f.parts)) || f.parts.some(p => spec(p).parachute));
  const byCapsule = (f: Flight): boolean => {
    const body = referenceBody(f.pos, f.universalTime);
    if (!landsByChute(body)) return false;
    const chutes = [...f.chutes.values()].map(c => c.status).join();
    if (kind?.parts !== f.parts || kind.chutes !== chutes || kind.body !== body.id)
      kind = {parts: f.parts, chutes, body: body.id, capsule: comesHomeByChute(f, body)};
    // Parachutes that do not carry it, and no engine either: the capsule's refusal says so.
    return kind.capsule || !hasVacuumEngine(f.parts);
  };
  /** What starting now would do; worked out again every few seconds while somebody looks. */
  const look = (f: Flight): NonNullable<typeof expected> => {
    const now = performance.now();
    if (expected?.flight === f && now - looked < LOOK_EVERY) return expected;
    looked = now;
    const settings = landingHere(f);
    try {
      if (byCapsule(f)) {
        const {plan} = CapsuleLanding.plan(f, settings),
          body = referenceBody(f.pos, f.universalTime);
        expected = {
          flight: f,
          refusal: '',
          view: {
            place: pointFromUnit(body.id, plan.forecast.place),
            miss: settings.target
              ? pointDistance(pointFromUnit(body.id, plan.forecast.place), settings.target)
              : NaN,
            touchdown: plan.forecast.touchdown,
            deltaV: (plan.plane?.deltaV.length() ?? 0) + (plan.burn?.deltaV.length() ?? 0),
            first:
              heatText(f, body, plan.forecast.place) ||
              (settings.target ? firstText(plan, f.universalTime) : '')
          }
        };
      } else {
        const {forecast, goal, burns} = RocketLanding.plan(f, settings).plan,
          place = pointFromUnit(goal.body.id, forecast.place),
          moon = satelliteById(goal.body.id);
        expected = {
          flight: f,
          refusal: '',
          view: {
            place,
            miss: settings.target ? pointDistance(place, settings.target) : NaN,
            touchdown: forecast.touchdown,
            deltaV: forecast.deltaV,
            first: settings.target ? waitText(burns[0]?.time ?? NaN, f.universalTime) : '',
            home: moon ? homeBudget(f, forecast.deltaV, forecast.place, forecast.touchdown, moon) : null
          }
        };
      }
    } catch (e) {
      expected = {
        flight: f,
        view: null,
        refusal: words(e),
        ...(e instanceof LandingRefusal && e.near ? {near: e.near} : {})
      };
    }
    return expected;
  };
  const change = (f: Flight, settings: Partial<LandingSettings>): void => {
    try {
      // (A target elsewhere is kept when only the speed is changed.)
      setLanding(f, {...landingSettings(f), ...settings});
      if (messageOf === f) message = '';
    } catch (e) {
      message = words(e);
      messageOf = f;
    }
    looked = -Infinity;
    refresh();
  };
  /** The landing gave the vessel back: say why, here until the next start and on the indicator. */
  const ended = (f: Flight, reason: string, done = false) => {
    const {target} = landingHere(f),
      where = done ? placeText(touchedDown(f, target)) : '';
    if (pilot) burntAside(f, pilot.spent);
    if (done || f.crashed) forgetPlansAside(f);
    messageOf = f;
    landedNews = done;
    refusedAt = Infinity;
    if (pilot instanceof AirCapture) {
      const {gently} = pilot;
      message = '';
      noteAutopilotStop(
        AIR_NAME,
        reason,
        done
          ? {done}
          : {
              resume: () => brake(f, gently),
              resumable: () => getState().flight === f && !f.crashed && !airLook(f, gently)?.refusal
            }
      );
      looked = -Infinity;
      return;
    }
    message = done
      ? reason +
        ' · ' +
        where +
        (satelliteById(f.orbit?.bodyId) ? ' · ' + named(TAKE_OFF, f.orbit?.body) : '')
      : '停止：' + reason + ' · 着陸のボタンで今の状態から再開';
    noteAutopilotStop(
      LANDING_NAME,
      done ? reason + ' · ' + where : reason,
      done
        ? {done}
        : {
            resume: () => engage(f, !!landingHere(f).target, true),
            resumable: () => getState().flight === f && !f.crashed && !f.landed
          }
    );
    looked = -Infinity;
  };
  let airKnown: {
    flight: Flight;
    gently: boolean;
    at: number;
    found: {words: string; refusal: string} | null;
  } | null = null;
  const airLook = (f: Flight, gently: boolean): {words: string; refusal: string} | null => {
    const now = performance.now();
    if (airKnown?.flight === f && airKnown.gently === gently && now - airKnown.at < LOOK_EVERY)
      return airKnown.found;
    const body = f.orbit?.body;
    let found: {words: string; refusal: string} | null = null;
    if (body && !f.landed && !f.crashed && f.rocketAxes && sinks(body) && !(f.orbit.apoapsis < LOW_ENOUGH))
      try {
        const {plan, body: about} = AirCapture.look(f, gently);
        found = {words: captureWords(plan, about), refusal: ''};
      } catch (e) {
        found = {words: '', refusal: words(e)};
      }
    airKnown = {flight: f, gently, at: now, found};
    return found;
  };
  /** Starts the braking by air; '' or why it does not. */
  const brake = (f: Flight, gently: boolean): string => {
    try {
      AirCapture.look(f, gently);
      claim();
      setPlansAside(f);
      const next = new AirCapture();
      next.begin(f, gently);
      pilot = next;
      metrics.autopilot('landing');
      noteAutopilotStart();
      airKnown = null;
      sync();
      return '';
    } catch (e) {
      return words(e);
    } finally {
      refresh();
    }
  };
  const stop = (reason = '停止ボタン') => {
    const f = flying();
    if (!f || !pilot) return;
    pilot.stop('cancelled', reason);
    if (reason) ended(f, reason);
    else message = '';
    sync();
  };
  /** Starts the landing from the state the vessel is in; returns '' or why it does not. */
  const engage = (f: Flight, aimed: boolean, fallback = false): string => {
    const settings = {...landingHere(f), ...(aimed ? {} : {target: null})};
    try {
      if (aimed && !settings.target) throw Error('目標地点を決めてください（地図で選ぶ・場所・緯度と経度）');
      const next: LandingPilot = byCapsule(f) ? new CapsuleLanding() : new RocketLanding(),
        planned = planCount(f);
      // Asked before anybody else is stopped: a refusal leaves everything as it is.
      if (next instanceof CapsuleLanding) CapsuleLanding.plan(f, settings, fallback);
      else RocketLanding.plan(f, settings, fallback);
      claim();
      setPlansAside(f);
      next.start(f, settings, fallback);
      pilot = next;
      metrics.autopilot('landing');
      refusedAt = Infinity;
      noteAutopilotStart();
      messageOf = f;
      message = [
        next.diverted ? '目標地点には届かないため、この先で降りられる場所へ向かいます' : '',
        shedText(next),
        planned
          ? 'マニューバ ' + planned + '件を外しました（停止すると「外したマニューバを戻す」が出ます）'
          : ''
      ]
        .filter(Boolean)
        .join(' · ');
      sync();
    } catch (e) {
      message = words(e);
      messageOf = f;
      refusedAt = performance.now();
      return message;
    } finally {
      refresh();
    }
    return '';
  };
  /** Moves a target that is out of reach to the nearest ground the craft can land on. */
  const reach = (f: Flight) => {
    const {near} = look(f),
      settings = landingHere(f),
      {target} = settings;
    if (!near || !target) return;
    const found = nearestReach(target, near, place => {
      try {
        if (byCapsule(f)) CapsuleLanding.plan(f, {...settings, target: place});
        else RocketLanding.plan(f, {...settings, target: place});
        return true;
      } catch {
        return false;
      }
    });
    if (found) change(f, {target: found.place});
    messageOf = f;
    refusedAt = Infinity;
    message = found
      ? '目標を、届く所へ移しました（元の目標から約 ' + altitudeText(found.distance) + '）'
      : 'この軌道の下にも、いま降りられる所がありません';
    refresh();
  };
  const mapOpen = () => root.getElementById('orbitOverlay')?.hidden === false;
  /** Opens the map, if it is not, and lets the next press on the ground be the target. */
  const pick = () => {
    if (pickingGround()) {
      pickGround(null);
      refresh();
      return;
    }
    const f = current();
    if (!f) return;
    if (mapOpen()) {
      pickOn(f);
      return;
    }
    root.querySelector<HTMLButtonElement>('#openOrbitMap')?.click();
    // The first time the map takes a moment to come: before it is there no press could be meant for it.
    const until = performance.now() + MAP_COMES,
      wait = () => {
        if (current() !== f || pickingGround()) return;
        if (mapOpen()) pickOn(f);
        else if (performance.now() < until) setTimeout(wait, 50);
      };
    wait();
  };
  const pickOn = (f: Flight) => {
    root.querySelector<HTMLButtonElement>('.mapToolbar [data-focus=body]')?.click();
    const sheet = mapPanel,
      touch = root.body.classList.contains('touch');
    // On a phone the open panel lies over the map.
    sheet.open = !touch;
    pickGround(point => {
      root.body.classList.remove('ground-picking');
      if (point && current() === f) {
        change(f, {target: point});
        if (!landingHere(f).target) {
          message = bodyById(point.body).name + 'の目標は、着いてから使います';
          messageOf = f;
        }
      }
      // On a phone the end of this very tap would fall on whatever opens under the finger.
      if (!touch) sheet.open = true;
      else if (point)
        told = {text: messageOf === f && message ? message : TARGET_SET, until: performance.now() + 8000};
      refresh();
    });
    root.body.classList.add('ground-picking');
    refresh();
  };
  function view(host: HTMLElement): View {
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
        const e = root.createElement(tag);
        if (text) e.textContent = text;
        return e;
      },
      push = (text: string, act: () => void, title = '') => {
        const b = make('button', text);
        b.type = 'button';
        b.title = title;
        b.onclick = () => {
          act();
          b.blur();
          refreshInstruments();
        };
        return b;
      },
      setting = (label: string, control: HTMLElement) => {
        const row = make('label', label);
        row.className = 'apSetting';
        row.append(control);
        return row;
      },
      field = (label: string, most: number, step: string) => {
        const input = make('input');
        input.type = 'number';
        input.min = String(-most);
        input.max = String(most);
        input.step = step;
        input.setAttribute('aria-label', label);
        return input;
      },
      target = make('p'),
      targetName = make('b'),
      targetText = make('span'),
      latitude = field('緯度（北が＋）', 90, '0.01'),
      longitude = field('経度（東が＋）', 180, '0.01'),
      touchdown = field('接地速度', TOUCHDOWN.most, '0.1'),
      places = make('select'),
      picker = push('地図で選ぶ', pick, '軌道マップの天体の表面を押した所を目標にします'),
      forget = push('目標を消す', () => {
        const f = current();
        if (f) change(f, {target: null});
      }),
      near = push(
        'この近くに着陸',
        () => {
          const f = current();
          if (f) engage(f, false);
        },
        '目標を決めず、この先で少ない燃料で早く降りられる場所に着陸します'
      ),
      aimed = push(
        '目標地点に着陸',
        () => {
          const f = current();
          if (f) engage(f, true);
        },
        AIMED_TIP
      ),
      reachable = push(
        '届く一番近い所を目標にする',
        () => {
          const f = current();
          if (f) reach(f);
        },
        'いまの軌道と残りのΔvで降りられる所のうち、目標に一番近い所を新しい目標にします'
      ),
      halt = push('停止', () => stop()),
      giveBack = push(
        '外したマニューバを戻す',
        () => {
          const f = current();
          if (!f) return;
          const count = plansAside(f),
            back = givePlansBack(f);
          messageOf = f;
          message =
            'マニューバ ' +
            back +
            '件を戻しました' +
            (back < count ? '（衛星・会合のマニューバは、軌道が変わったため作り直してください）' : '');
          noteAutopilotStart();
          refresh();
        },
        '自動着陸を始めたときに外したマニューバを戻します。軌道が変わっていれば、今の軌道で計算し直します'
      ),
      output = make('output'),
      note = make('small'),
      row = (cls: string, ...children: HTMLElement[]) => {
        const div = make('div');
        div.className = cls;
        div.append(...children);
        return div;
      },
      reachRow = row('landingButtons', reachable),
      /** Why the target cannot be flown to: beside the button that does not work, not below the fold. */
      refused = make('small'),
      readout: ReadoutRows = readoutRows(root);
    touchdown.min = String(TOUCHDOWN.least);
    halt.className = 'apStop';
    target.className = 'landingTarget';
    target.append(targetName, targetText);
    output.setAttribute('role', 'status');
    note.className = refused.className = 'apLocked';
    places.setAttribute('aria-label', '目標の場所');
    const option = (value: string, text: string) => {
      const o = make('option', text);
      o.value = value;
      places.append(o);
      return o;
    };
    option('', '場所から選ぶ…');
    const named = PLACES.map(p => ({entry: option(p.id, p.name), body: p.point.body}));
    option('below', '機体の真下');
    const foreseen = option('foreseen', 'いまの予測着地点');
    places.onchange = () => {
      const f = current(),
        id = places.value;
      places.value = '';
      places.blur();
      if (!f) return;
      const body = referenceBody(f.pos, f.universalTime).id,
        point =
          id === 'below'
            ? pointBelow(f.pos, f.universalTime, body)
            : id === 'foreseen'
              ? (forecastNow(f)?.place ?? null)
              : (PLACES.find(p => p.id === id)?.point ?? null);
      if (point) change(f, {target: point});
    };
    latitude.onchange = longitude.onchange = () => {
      const f = current();
      if (!f || latitude.value.trim() === '' || longitude.value.trim() === '') return;
      const point = validPoint({
        body: referenceBody(f.pos, f.universalTime).id,
        latitude: Number(latitude.value),
        longitude: Number(longitude.value)
      });
      if (point) change(f, {target: point});
      else {
        message = '緯度は−90〜90°、経度は−180〜180°で入力してください';
        messageOf = f;
        refresh();
      }
    };
    touchdown.onchange = () => {
      const f = current();
      if (f) change(f, {touchdown: Number(touchdown.value)});
    };
    const speedRow = setting('接地速度 m/s', touchdown);
    speedRow.title = 'エンジンで降りるときに脚が地面へ触れる速さ。パラシュートのときは使いません';
    const coordinates = make('fieldset'),
      legend = make('legend', '目標地点');
    coordinates.className = 'landingPlace';
    coordinates.append(
      legend,
      target,
      row('landingButtons', picker, places, forget),
      row('landingLatLon', setting('緯度 °', latitude), setting('経度 °', longitude))
    );
    host.append(
      coordinates,
      speedRow,
      row('landingButtons', near, aimed, halt),
      refused,
      reachRow,
      giveBack,
      autoWarpToggle(root),
      readout.element,
      output,
      note
    );
    let filled = false;
    const fill = (input: HTMLInputElement, text: string) => {
      if (root.activeElement !== input && input.value !== text) input.value = text;
    };
    return {
      host,
      update() {
        const f = current();
        if (!f) return;
        const settings = landingHere(f),
          own = pilot?.owner === f ? pilot : null,
          point = settings.target,
          grounded = f.landed || !!f.telemetry.groundContact,
          name = point ? placeName(point) : '',
          here = referenceBody(f.pos, f.universalTime).id,
          ahead = own || grounded || f.crashed ? null : look(f),
          expected = own
            ? pilotForecast(own, point)
            : grounded && !f.crashed
              ? touchedDown(f, point)
              : (ahead?.view ?? null);
        if (ahead?.view && looked > refusedAt) {
          message = '';
          refusedAt = Infinity;
        }
        setText(targetName, point ? name || bodyById(point.body).name + 'の地点' : 'なし');
        setText(targetText, point ? pointText(point) : 'この先の降りやすい場所に着陸します');
        // Without a target the first of the two numbers waits for the second: only a removed one is wiped.
        if (point || filled) {
          fill(latitude, point ? String(Number(point.latitude.toFixed(3))) : '');
          fill(longitude, point ? String(Number(point.longitude.toFixed(3))) : '');
        }
        filled = !!point;
        fill(touchdown, String(settings.touchdown));
        for (const {entry, body} of named) entry.hidden = entry.disabled = body !== here;
        foreseen.disabled = !expected?.place;
        setText(picker, pickingGround() ? '選ぶのをやめる' : '地図で選ぶ');
        const locked = !!own;
        for (const e of [latitude, longitude, touchdown, places, picker, forget]) e.disabled = locked;
        if (!point) forget.disabled = true;
        near.disabled = locked || grounded || f.crashed;
        // The reason stands above the numbers.
        aimed.disabled = near.disabled || !point || !!ahead?.refusal;
        setTitle(aimed, (point && ahead?.refusal) || AIMED_TIP);
        reachRow.hidden = !ahead?.near || !point;
        // Or how long it waits first.
        const why = (point && ahead?.refusal) || '',
          beside = why || ahead?.view?.first || '';
        refused.hidden = !beside;
        refused.classList.toggle(
          'landingRefused',
          !!why || (!!ahead && crewed(f) && hotGround(referenceBody(f.pos, f.universalTime)))
        );
        speedRow.hidden = !!why;
        setText(refused, beside);
        halt.disabled = !own;
        giveBack.hidden = !!own || !plansAside(f);
        const told = own ? autopilotStatus() : null,
          said = own ? landingPhase(own, f) : null;
        readout.set(
          own
            ? own.manual
              ? '手動操縦中'
              : told?.warn
                ? told.phase
                : (said?.phase ?? '')
            : idle(f, grounded),
          own
            ? own.manual
              ? own.phase === 'brake' || own.phase === 'final'
                ? HURRY
                : RELEASED
              : told?.warn
                ? told.next
                : (said?.next ?? '')
            : ahead
              ? ahead.refusal ||
                (point ? '「目標地点に着陸」の見込み' : '「この近くに着陸」の見込み') +
                  (expected ? '：着地まで ' + untilText(expected.touchdown - f.universalTime) : '')
              : '',
          landingRows(f, expected)
        );
        setText(
          output,
          pickingGround()
            ? PICKING
            : messageOf === f
              ? message
              : !own && homeWarning(expected?.home)
                ? homeWarning(expected?.home)
                : !own && !grounded && planCount(f)
                  ? '着陸を始めると、残りのマニューバ' + planCount(f) + '件は外れます（停止すれば戻せます）'
                  : grounded && here !== PRIMARY.id
                    ? TAKE_OFF
                    : ''
        );
        setText(
          note,
          locked
            ? '飛行中は変えられません。停止してから変更し、「再開」か着陸のボタンで続けます'
            : grounded
              ? ''
              : accuracyText(byCapsule(f))
        );
      }
    };
  }
  const idle = (f: Flight, grounded: boolean): string =>
    f.crashed ? '機体損傷' : grounded ? '地上にいます' : '待機';
  const forecastNow = (f: Flight): LandingForecastView | null =>
    pilot?.owner === f ? pilotForecast(pilot, landingHere(f).target) : look(f).view;
  // Among the map's panels: the window lies under the map.
  const mapPanel = root.createElement('details'),
    summary = root.createElement('summary');
  mapPanel.id = 'mapLandingPanel';
  summary.textContent = '着陸・帰還（自動着陸）';
  mapPanel.append(summary);
  readings.append(mapPanel);
  const onMap = view(mapPanel);
  views.push(onMap);
  // Said on the map itself while the ground is chosen: no message of the flight view is seen there, and a
  // phone has no Esc.
  const hint = root.createElement('div'),
    hintText = root.createElement('span'),
    hintEnd = root.createElement('button');
  let told: {text: string; until: number} | null = null;
  hint.id = 'groundHint';
  hint.setAttribute('role', 'status');
  hint.hidden = true;
  hintEnd.type = 'button';
  hintEnd.textContent = '選ぶのをやめる';
  hintEnd.onclick = () => {
    pickGround(null);
    refresh();
  };
  hint.append(hintText, hintEnd);
  root.getElementById('orbitOverlay')?.append(hint);
  const showHint = () => {
    const picking = pickingGround();
    if (told && (picking || performance.now() > told.until)) told = null;
    hint.hidden = !picking && !told;
    hintEnd.hidden = !picking;
    setText(hintText, picking ? PICKING : (told?.text ?? ''));
  };
  const seen = (v: View) => (v === onMap ? mapOpen() && mapPanel.open : !!window_);
  const close = () => {
    window_?.remove();
    window_ = null;
    views.length = 1;
  };
  function update() {
    const f = current(),
      own = flying();
    if (own && own !== f) stop('機体の切り替え');
    if (landedNews && messageOf === f && f && !f.landed && !f.telemetry.groundContact && !own) {
      message = '';
      landedNews = false;
    }
    if (messageOf && messageOf !== f) {
      message = '';
      messageOf = null;
    }
    const shown = !!f && suits(f);
    button.hidden = !shown;
    mapPanel.hidden = !shown;
    if (!f || !shown) {
      if (pickingGround()) pickGround(null);
      close();
      return;
    }
    if (pickingGround() && !mapOpen()) pickGround(null);
    setText(button, pilot?.owner === f ? nameOf(pilot) + ' · ' + landingPhase(pilot, f).phase : LANDING_NAME);
  }
  function refresh() {
    update();
    showHint();
    for (const v of views) if (seen(v)) v.update();
  }
  const open = () => {
    if (window_) {
      window_.front();
      return;
    }
    window_ = floatingWindow(root.body, {
      title: LANDING_NAME,
      x: innerWidth - 330,
      y: 150,
      onClose: close,
      above: true
    });
    window_.element.classList.add('landingWindow');
    views.push(view(window_.content));
    looked = -Infinity;
    refresh();
    window_.clamp();
  };
  button.onclick = open;
  mapPanel.addEventListener('toggle', () => {
    looked = -Infinity;
    if (!mapPanel.open) return;
    refresh();
    // The last of the panels: opened, it lies under the edge of the screen.
    if (!root.body.classList.contains('touch')) mapPanel.scrollIntoView({block: 'nearest'});
  });
  onInstrumentTick(() => {
    refresh();
    window_?.clamp();
  });
  registerGroundMarks(() => {
    const f = current();
    if (!f) return [];
    // On the map a target at another body is seen too, on that body.
    const {target} = landingSettings(f),
      own = pilot?.owner === f ? pilot : null,
      forecast = own
        ? pilotForecast(own, landingHere(f).target)
        : views.some(seen) && !f.landed
          ? look(f).view
          : null,
      wait = forecast ? forecast.touchdown - f.universalTime : NaN,
      marks: GroundMark[] = [],
      near = !!target && !!forecast?.place && forecast.miss < 3000;
    if (target)
      marks.push({
        key: 'landing-target',
        point: target,
        label:
          '着陸目標' +
          (near && forecast
            ? [
                '',
                '予測とのずれ ' + altitudeText(forecast.miss) + (wait >= 0 ? '・あと ' + untilText(wait) : '')
              ].join('\n')
            : ''),
        color: '#ffa8f0'
      });
    if (forecast?.place && !near)
      marks.push({
        key: 'landing-forecast',
        point: forecast.place,
        label: '予測着地点' + (wait >= 0 ? '\nあと ' + untilText(wait) : ''),
        color: '#8ff0c4'
      });
    return marks;
  });
  registerAirDoor({look: airLook, start: brake});
  registerAutopilot(() => {
    const f = flying();
    if (!f || !pilot) return null;
    const {phase, next} = landingPhase(pilot, f),
      powerless = pilot.byThrust && attitudeReading(f)?.sas === 'power',
      touchdownIn = (pilotForecast(pilot)?.touchdown ?? NaN) - f.universalTime;
    return {
      id: 'landing',
      ...(touchdownIn > 0 ? {touchdownIn} : {}),
      name: nameOf(pilot),
      phase:
        phase +
        (powerless && !pilot.turning ? '（電力切れ）' : '') +
        // The player asked for another place: said for as long as it is not flown to.
        (pilot.diverted ? '（目標外の地点へ）' : ''),
      next: powerless ? next + ' · 向きはその前に弱い噴射で合わせます' : next,
      // Wheels without electricity are no trouble where the engine steers.
      steers: powerless || f.throttle > 0,
      warn: powerless,
      manual: pilot.manual,
      // Here the ground does not wait (flown: a second or two is made good, four are not).
      ...(pilot.phase === 'brake' || pilot.phase === 'final' ? {released: HURRY} : {}),
      stop: () => {
        stop();
        refresh();
      }
    };
  });
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const {target} = e;
        if (!flying() || !isControlTarget(target)) return;
        const reason = takeoverControl(target);
        if (reason) preserveManualControlEdit(target, () => stop(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      if (e.code === 'Escape' && pickingGround()) {
        pickGround(null);
        e.preventDefault();
        e.stopImmediatePropagation();
        refresh();
        return;
      }
      const f = flying();
      if (!f || !acceptsFlightKey(e.target, e.code)) return;
      const reason = takeoverKey(e);
      if (!reason) return;
      stop(reason);
      if (e.code === 'KeyX' || e.code === 'KeyZ') {
        f.throttle = e.code === 'KeyZ' ? 1 : 0;
        sync();
      }
      refresh();
    },
    true
  );
  return {
    update,
    begin() {
      const f = current();
      if (!f) return '';
      const refused = engage(f, !!landingHere(f).target, true);
      if (!root.body.classList.contains('touch')) open();
      return refused;
    },
    step(f, dt, manual = false) {
      const was = flying();
      if (!was || !pilot) return;
      const ids = new Set(f.parts.map(p => p.id)),
        {stage, sas} = f;
      pilot.step(f, dt, manual);
      if (f.parts.length !== ids.size) {
        const kept = new Set(f.parts.map(p => p.id));
        for (const id of ids) if (!kept.has(id)) onRemoved(id);
      }
      if (!pilot.owner) ended(was, pilot.message, pilot.state === 'complete');
      if (stage !== f.stage || sas !== f.sas || !pilot.owner) sync();
    },
    offer(f, reason) {
      ended(f, reason);
    },
    stop,
    close,
    get active() {
      return !!flying();
    },
    autoWarp: () => {
      const f = flying();
      return f && pilot ? landingWait(pilot, f) : null;
    },
    warpRefusal: level => {
      const f = flying();
      return f && pilot ? landingWarpRefusal(pilot, f, level) : '';
    },
    get sheds() {
      return flying() && pilot ? shedText(pilot) : '';
    },
    get thinAir() {
      const f = flying();
      return !!f && pilot instanceof AirCapture && pilot.thinAir(f.universalTime) !== null;
    },
    warpBudget: f => {
      if (flying() !== f || !pilot) return Infinity;
      return landingWait(pilot, f)?.coast ?? 0;
    },
    release: () => {
      const f = flying();
      return f ? {name: nameOf(pilot), owner: f, settings: {...HELD, throttle: 0}} : null;
    }
  };
}
/** Said before it happens: the engine and its fuel do not come down with the capsule. */
const shedText = (p: LandingPilot): string =>
  p instanceof CapsuleLanding && !p.separated
    ? 'カプセルだけが降ります。エンジンの段は、大気の手前で自動で切り離します'
    : '';
/** The way up again. */
export const TAKE_OFF =
  'モナカから上がるには「機器」→「自動投入」（手で飛ぶなら「機体」パネルの「モナカから再離陸・周回へ」）';
