// The map's panel for the Moon: how far it is, how near the present orbit and the planned one come to it and
// when, and one press for the plan that comes next on the way there and back (moon-mission.ts). The card of
// the Moon on the map says the same (flight-map.ts). The numbers follow the flight with every refresh.
import {setText} from './dom.js';
import {MOON, PRIMARY, bodyState, type OrbitState} from './celestial.js';
import {followEncounter, type MoonEncounter} from './moon-encounter.js';
import {altitudeText, mapRows, untilText} from './map-rows.js';
import type {MoonDoor} from './orbit-map-ui.js';

/** What a pass of the Moon is called: how high above its ground, or that it ends there. */
export const passText = (e: MoonEncounter): string =>
  e.altitude < 0 ? '月面に衝突' : altitudeText(e.altitude);
/** The span that was searched, and what was not found in it. */
export function searchText(e: MoonEncounter | null, orbit: OrbitState, from: string): string {
  if (!e)
    return orbit.energy < 0
      ? 'この軌道は月に届きません（遠点 ' + altitudeText(orbit.apoapsis) + '）'
      : 'この軌道の予測はありません';
  return (
    from +
    (orbit.energy < 0 ? '1周（' + untilText(e.horizon) + '）' : untilText(e.horizon)) +
    ' の範囲で計算' +
    (e.enter === null ? '：月の重力圏には入りません' : '') +
    (e.atEnd ? '（その先でさらに近づきます）' : '')
  );
}
/** The next step has its plan: what is left is to burn it. */
export const PLANNED = '計画はできています。「作成した計画」の「実行開始」で自動噴射します';
/** The warp to the Moon's sphere of influence: its button's words, why it cannot start, and the press. */
export interface MoonWarp {
  label: string;
  refusal: string;
  press(): void;
}
export const MOON_WARP = '月の重力圏まで加速';
export interface MoonPanel {
  /** `burn`: the draft or the vessel's plan as the map draws it. */
  update(
    o: OrbitState,
    burn: {orbit: OrbitState; deltaV?: number} | null,
    draft: boolean,
    warp: MoonWarp | null
  ): void;
}
export function mountMoonPanel(after: HTMLElement, door: MoonDoor): MoonPanel {
  const panel = document.createElement('details'),
    summary = document.createElement('summary'),
    rows = mapRows([
      ['distance', '月までの距離', '機体から月の地表まで'],
      ['height', '月の軌道の高さ', '母星の地表から月の中心まで。遠点をこの高さにすると月の軌道に届きます'],
      ['free', '最接近（噴射なし）', '月の地表からの高さ。月の重力も計算に入れています'],
      ['freeTime', '最接近まで'],
      ['burn', '最接近（噴射後）', '計画の時刻に噴射した場合の、噴射より後の最接近。月の地表からの高さ'],
      ['burnTime', '噴射後の最接近まで', 'いまからの時間']
    ]),
    note = document.createElement('small'),
    reason = document.createElement('small'),
    make = document.createElement('button'),
    fast = document.createElement('button'),
    fastWhy = document.createElement('small');
  panel.id = 'mapMoonPanel';
  summary.textContent = '月への接近';
  make.type = fast.type = 'button';
  fast.id = 'moonPanelWarp';
  fast.hidden = true;
  note.className = reason.className = fastWhy.className = 'mapNeed';
  let failed = '',
    warpNow: MoonWarp | null = null;
  panel.append(summary, rows.element, note, make, reason, fast, fastWhy);
  after.after(panel);
  make.onclick = () => {
    failed = door.make();
    make.blur();
  };
  fast.onclick = () => {
    warpNow?.press();
    fast.blur();
  };
  return {
    update(o, burn, draft, warp) {
      if (!panel.open) return;
      const step = door.step(),
        craft = o.r.clone().add(o.center),
        about = o.bodyId === 'moon',
        shown = burn && (burn.deltaV ?? 0) >= 0.5 ? burn : null,
        free = followEncounter(o),
        planned = shown ? followEncounter(shown.orbit) : null;
      rows.set(
        'distance',
        altitudeText(craft.distanceTo(bodyState(MOON, o.universalTime).position) - MOON.radius)
      );
      rows.set('height', altitudeText(MOON.orbitRadius - PRIMARY.radius));
      rows.set('free', free ? passText(free) : '—', free && free.altitude < 10000 ? 'warn' : '');
      rows.set('freeTime', free ? untilText(free.time - o.universalTime) : '—');
      rows.set('burn', planned ? passText(planned) : '—', planned && planned.altitude < 10000 ? 'warn' : '');
      rows.set('burnTime', planned ? untilText(planned.time - o.universalTime) : '—');
      setText(
        note,
        about
          ? '月の重力圏の中です。月を回る軌道の高さは「軌道情報」にあります'
          : shown
            ? (draft ? '案：' : '計画：') + searchText(planned, shown.orbit, '噴射から')
            : searchText(free, o, 'いまから')
      );
      warpNow = warp;
      fast.hidden = !warp;
      if (warp) {
        setText(fast, warp.label);
        fast.disabled = !!warp.refusal;
      }
      setText(fastWhy, warp?.refusal ?? '');
      if (!step) return;
      setText(make, step.action);
      make.hidden = step.planned;
      make.disabled = !!step.refusal;
      if (step.refusal || step.planned) failed = '';
      setText(reason, failed || (step.planned ? PLANNED : step.refusal || step.note));
    }
  };
}
