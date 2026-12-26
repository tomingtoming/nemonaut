// 「この機体で使える操作」: a small collapsible box in the flight HUD under the quick navigation,
// listing the controls derived from the piloted vessel's parts (vessel-controls.ts) — key names with a
// keyboard, on-screen names on touch. At launch it opens on a desktop for the first three flights and
// starts collapsed after that and on touch, where the screen is small; once the viewer opens or
// collapses it, that choice is remembered per browser. A periodic check re-renders it when the vessel changes (staging, switching, docking) and keeps it
// between the quick navigation and the controls below it. Above it, always visible, are the action
// groups of the piloted vessel that have something assigned: one button per group (number and what it
// operates) that fires the group; nothing is shown for a vessel without assignments.
// No import-time side effects; app.ts mounts it.
import {state} from './app-state.js';
import {storageKey} from './app-id.js';
import {vesselControls} from './vessel-controls.js';
import {rcsState} from './rcs-keys.js';
import {groupRows} from './action-groups.js';
import {fireGroup} from './action-groups-ui.js';
import {setText, signatureChanged} from './dom.js';
import {autopilotStatus} from './autopilot-status.js';

const COLLAPSED_KEY = storageKey('vesselControlsCollapsed');
/** The viewer's last choice: true collapsed, false open, null none yet. */
const readCollapsed = (): boolean | null => {
  try {
    const value = globalThis.localStorage?.getItem(COLLAPSED_KEY);
    return value === '1' ? true : value === '0' ? false : null;
  } catch {
    return null;
  }
};
const writeCollapsed = (collapsed: boolean): void => {
  try {
    globalThis.localStorage?.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {}
};
// Flights started with the box left to its default. A first-timer sees the keys on the first flights;
// after that the box starts as its one-line title, one click away.
const FLIGHTS_KEY = storageKey('vesselControlsFlights'),
  OPEN_FOR_FLIGHTS = 3;
const countFlight = (): number => {
  try {
    const seen = (Number(globalThis.localStorage?.getItem(FLIGHTS_KEY)) || 0) + 1;
    globalThis.localStorage?.setItem(FLIGHTS_KEY, String(Math.min(seen, 99)));
    return seen;
  } catch {
    return 1;
  }
};
// Controls the box must stay above (when they are on the same side of the screen).
const BELOW = ['#touchFlight .touchRcs', '#touchStick', '#stageDock', '.navpanel', '.flightbottom'];

export function mountVesselControls(hud: HTMLElement, body: HTMLElement = document.body): HTMLDetailsElement {
  const box = document.createElement('details'),
    summary = document.createElement('summary'),
    list = document.createElement('dl');
  const groups = document.createElement('div');
  groups.id = 'actionGroups';
  groups.setAttribute('role', 'group');
  groups.setAttribute('aria-label', 'アクショングループ');
  groups.hidden = true;
  hud.append(groups);
  box.id = 'vesselControls';
  summary.textContent = 'この機体で使える操作';
  // The throttle is the player's again at the first touch of its keys: C does not take a little off, it ends the autopilot.
  const note = document.createElement('p');
  note.className = 'controlsNote';
  note.hidden = true;
  box.append(summary, note, list);
  box.hidden = true;
  hud.append(box);
  // Only the viewer's own click on the title is a choice to remember; the default set at launch is not.
  let byViewer = false;
  summary.addEventListener('click', () => (byViewer = true));
  box.addEventListener('toggle', () => {
    if (byViewer && !box.hidden) writeCollapsed(!box.open);
    byViewer = false;
  });
  let shown = '',
    flying = false;
  const place = () => {
    const nav = document.getElementById('flightQuickNav'),
      top = nav ? nav.getBoundingClientRect().bottom + 8 : 228,
      left = nav ? nav.getBoundingClientRect().left : 12,
      // On touch the rows read in one line each where the screen is wide enough (landscape).
      width = Math.max(
        nav?.getBoundingClientRect().width ?? 0,
        body.classList.contains('touch') ? Math.min(340, innerWidth * 0.4) : 200
      );
    let limit = innerHeight - 8;
    for (const selector of BELOW)
      for (const e of document.querySelectorAll(selector)) {
        const r = e.getBoundingClientRect();
        if (r.width && r.height && r.top >= top && r.left < left + width && r.right > left)
          limit = Math.min(limit, r.top - 8);
      }
    groups.style.top = top + 'px';
    groups.style.left = left + 'px';
    groups.style.width = width + 'px';
    // The groups leave room for the summary line of the box of controls, which follows below them.
    groups.style.maxHeight = Math.max(44, limit - top - 52) + 'px';
    const boxTop = groups.hidden ? top : groups.getBoundingClientRect().bottom + 6;
    box.style.top = boxTop + 'px';
    box.style.left = left + 'px';
    box.style.width = width + 'px';
    // Whole rows only: where the stage stack leaves no room for the full list, it ends after a row
    // (the rest is reached by scrolling) instead of cutting one in half.
    const room = Math.max(44, limit - boxTop),
      keys = list.querySelectorAll('dd'),
      first = keys[0],
      second = keys[1];
    let fit = room;
    if (box.open && first && second && second.offsetTop > first.offsetTop) {
      const pitch = second.offsetTop - first.offsetTop,
        rows = Math.floor((room - first.offsetTop - first.offsetHeight - 8) / pitch) + 1;
      if (rows >= 1 && rows < keys.length)
        fit = first.offsetTop + (rows - 1) * pitch + first.offsetHeight + 7;
    }
    box.style.maxHeight = fit + 'px';
  };
  // Rebuilt only when the assignments change: a button replaced between press and release gets no click.
  const showGroups = (f: NonNullable<typeof state.flight>, touch: boolean) => {
    const rows = groupRows(f.parts);
    groups.hidden = !rows.length;
    if (!signatureChanged(groups, JSON.stringify([touch, rows]))) return;
    groups.replaceChildren(
      ...rows.map(({group, summary}) => {
        const button = document.createElement('button'),
          number = document.createElement('b'),
          text = document.createElement('span');
        button.dataset.group = String(group);
        number.textContent = String(group);
        text.textContent = summary;
        button.title = touch ? '' : 'キー ' + group;
        button.append(number, text);
        button.onclick = () => fireGroup(group);
        return button;
      })
    );
  };
  const refresh = () => {
    const f = state.flight;
    if (!f || state.atCenter || !body.classList.contains('flying')) {
      box.hidden = true;
      groups.hidden = true;
      flying = false;
      shown = '';
      return;
    }
    const touch = body.classList.contains('touch'),
      flown = !!autopilotStatus(),
      rcs = rcsState(f),
      key = [
        touch,
        flown,
        f.vesselId,
        f.stage,
        f.driveEnabled,
        f.steeringEnabled,
        JSON.stringify(rcs),
        f.parts.map(p => p.type + p.stage + (p.driveEnabled ?? '') + ':' + (p.steeringEnabled ?? '')).join()
      ].join('|');
    if (!flying) {
      // A new flight: the viewer's last choice, else open on a desktop and collapsed on touch.
      flying = true;
      box.hidden = false;
      box.open = !(readCollapsed() ?? (touch || countFlight() > OPEN_FOR_FLIGHTS));
    }
    showGroups(f, touch);
    if (key !== shown) {
      shown = key;
      note.hidden = !flown;
      setText(
        note,
        touch
          ? '自動操縦中：推力の操作は自動を止めます'
          : '自動操縦中：推力キー（Shift / C / Z / X）は自動を止めます'
      );
      list.replaceChildren(
        ...vesselControls(f.parts, {
          touch,
          stage: f.stage,
          driveEnabled: f.driveEnabled,
          steeringEnabled: f.steeringEnabled,
          rcs
        }).flatMap(row => {
          const dt = document.createElement('dt'),
            dd = document.createElement('dd');
          dt.textContent = row.action;
          dd.textContent = row.how;
          dd.classList.toggle('remark', !!row.remark);
          return [dt, dd];
        })
      );
    }
    place();
  };
  setInterval(refresh, 250);
  return box;
}
