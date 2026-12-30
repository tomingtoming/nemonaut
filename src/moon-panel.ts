// The map's panel for a moon: how far it is, how near the present orbit and the planned one come to it and
// when, and one press for the plan that comes next on the way there and back (moon-mission.ts). The card of
// the Moon on the map says the same (flight-map.ts). The numbers follow the flight with every refresh.
import {setText} from './dom.js';
import {MOON, PRIMARY, SUN, satelliteById, type Satellite} from './bodies.js';
import {named, namedPlace} from './body-names.js';
import {bodyState, type OrbitState} from './celestial.js';
import {targetMoon} from './moon-target.js';
import {passAhead} from './moon-leaving.js';
import type {MoonEncounter} from './moon-encounter.js';
import {altitudeText, mapRows, untilText} from './map-rows.js';
import type {MoonDoor} from './orbit-map-ui.js';

/** What a pass of the Moon is called: how high above its ground, or that it ends there. */
export const passText = (e: MoonEncounter): string =>
  e.altitude >= 0
    ? altitudeText(e.altitude)
    : toMend(e)
      ? 'ほぼ正面（着く前に直せます）'
      : namedPlace('モナカに衝突', e.body);
/** A pass of a planet days ahead: a small burn on the way shifts it as one likes, so it is no danger yet. */
const toMend = (e: MoonEncounter): boolean =>
  e.body.parent === SUN.id && e.time - (e.path[0]?.time ?? e.time) > 5 * 21600;
/** A pass to be warned of: into the ground, or nearly. */
export const closeCall = (e: MoonEncounter): boolean => e.altitude < 10000 && !toMend(e);
/** The span that was searched, and what was not found in it. */
export function searchText(
  e: MoonEncounter | null,
  orbit: OrbitState,
  from: string,
  moon: Satellite = MOON
): string {
  if (!e)
    return orbit.energy < 0
      ? named('この軌道はモナカに届きません（遠点 ', moon) + altitudeText(orbit.apoapsis) + '）'
      : 'この軌道の予測はありません';
  return (
    from +
    (orbit.energy < 0 ? '1周（' + untilText(e.horizon) + '）' : untilText(e.horizon)) +
    ' の範囲で計算' +
    (e.enter === null ? namedPlace('：モナカの重力圏には入りません', e.body) : '') +
    (e.atEnd ? '（その先でさらに近づきます）' : '')
  );
}
/** The warp to the Moon's sphere of influence: its button's words, why it cannot start, and the press. */
export interface MoonWarp {
  label: string;
  refusal: string;
  press(): void;
}
export const MOON_WARP = 'モナカの重力圏まで早送り';
export interface MoonPanel {
  /** `burn`: the draft or the plan of the vessel that goes to the Moon, and what it is called. */
  update(
    o: OrbitState,
    burn: {orbit: OrbitState; deltaV?: number} | null,
    name: string,
    warp: MoonWarp | null
  ): void;
}
export function mountMoonPanel(after: HTMLElement, door: MoonDoor): MoonPanel {
  const panel = document.createElement('details'),
    summary = document.createElement('summary'),
    rows = mapRows([
      ['distance', 'モナカまでの距離', '機体からモナカの地表まで'],
      [
        'height',
        'モナカの軌道の高さ',
        '母星の地表からモナカの中心まで。遠点をこの高さにするとモナカの軌道に届きます'
      ],
      ['free', '最接近（噴射なし）', 'モナカの地表からの高さ。モナカの重力も計算に入れています'],
      ['freeTime', '最接近まで'],
      ['burn', '最接近（噴射後）', '予定時刻に噴射した場合の、噴射より後の最接近。モナカの地表からの高さ'],
      ['burnTime', '噴射後の最接近まで', 'いまからの時間']
    ]),
    note = document.createElement('small'),
    reason = document.createElement('small'),
    make = document.createElement('button'),
    home = document.createElement('button'),
    homeWhy = document.createElement('small'),
    fast = document.createElement('button'),
    fastWhy = document.createElement('small');
  panel.id = 'mapMoonPanel';
  summary.textContent = 'モナカへの接近';
  make.type = home.type = fast.type = 'button';
  home.id = 'moonPanelHome';
  fast.id = 'moonPanelWarp';
  fast.hidden = true;
  note.className = reason.className = homeWhy.className = fastWhy.className = 'mapNeed';
  let titled: string | null = null,
    failed = '',
    homeFailed = '',
    warpNow: MoonWarp | null = null;
  panel.append(summary, rows.element, note, make, reason, home, homeWhy, fast, fastWhy);
  after.after(panel);
  make.onclick = () => {
    failed = door.make();
    make.blur();
  };
  home.onclick = () => {
    homeFailed = door.make(true, door.home()?.kind ?? 'return');
    home.blur();
  };
  fast.onclick = () => {
    warpNow?.press();
    fast.blur();
  };
  return {
    update(o, burn, name, warp) {
      // Closed it only names its moon.
      if (!panel.open) {
        const moon = satelliteById(o.bodyId) ?? satelliteById(passAhead(o)?.body.id) ?? targetMoon() ?? MOON;
        setText(summary, named('モナカへの接近', moon));
        titled = null;
        return;
      }
      const step = door.step(),
        craft = o.r.clone().add(o.center),
        moon = step?.moon ?? satelliteById(o.bodyId) ?? MOON,
        about = !!satelliteById(o.bodyId),
        shown = burn && (burn.deltaV ?? 0) >= 0.5 ? burn : null,
        free = passAhead(o),
        planned = shown ? passAhead(shown.orbit) : null;
      // The words of the panel are about the moon it is about.
      if (titled !== moon.id) {
        titled = moon.id;
        setText(summary, named('モナカへの接近', moon));
        rows.label('distance', named('モナカまでの距離', moon));
        rows.label('height', named('モナカの軌道の高さ', moon));
      }
      rows.set(
        'distance',
        altitudeText(craft.distanceTo(bodyState(moon, o.universalTime).position) - moon.radius)
      );
      rows.set('height', altitudeText(moon.orbitRadius - PRIMARY.radius));
      rows.set('free', free ? passText(free) : '—', free && closeCall(free) ? 'warn' : '');
      rows.set('freeTime', free ? untilText(free.time - o.universalTime) : '—');
      rows.set('burn', planned ? passText(planned) : '—', planned && closeCall(planned) ? 'warn' : '');
      rows.set('burnTime', planned ? untilText(planned.time - o.universalTime) : '—');
      setText(
        note,
        about
          ? named('モナカの重力圏の中です。モナカを回る軌道の高さは「軌道情報」にあります', moon)
          : shown
            ? satelliteById(shown.orbit.bodyId)
              ? named('モナカを回る軌道に入ります（遠点 ', shown.orbit.body) +
                altitudeText(shown.orbit.apoapsis) +
                ' / 近点 ' +
                altitudeText(shown.orbit.periapsis) +
                '）'
              : name + searchText(planned, shown.orbit, '噴射から', moon)
            : searchText(free, o, 'いまから', moon)
      );
      warpNow = warp;
      fast.hidden = !warp;
      if (warp) {
        setText(fast, warp.label);
        fast.disabled = !!warp.refusal;
      }
      setText(fastWhy, warp?.refusal ?? '');
      const back = door.home();
      home.hidden = !back || back.planned;
      homeWhy.hidden = !back;
      if (back) {
        setText(home, back.action);
        home.disabled = !!back.refusal;
        if (back.refusal || back.planned) homeFailed = '';
        setText(homeWhy, homeFailed || (back.planned ? door.words() : back.refusal || back.note));
      }
      if (!step) return;
      setText(make, step.action);
      make.hidden = step.planned;
      make.disabled = !!step.refusal;
      if (step.refusal || step.planned) failed = '';
      setText(reason, failed || (step.planned ? door.words() : step.refusal || step.note));
    }
  };
}
