// The view without the interface, in flight and on the orbit map (KSP: F2) and in the workshop (H or F2):
// everything but the picture is hidden until the key or Escape, or a tap on a touch screen, brings it back.
// The flight goes on and its keys work. The hiding itself is in style.css (body.viewOnly).
import {state} from './app-state.js';
import {isPopupOpen} from './flight-keyboard.js';
export const VIEW_ONLY_KEY = 'F2';
/** The workshop's own key: H is free there (in flight it arms the parachutes). */
const WORKSHOP_KEY = 'KeyH';
let hide: () => void = () => {};
/** Hides the interface, as the key does. */
export const hideInterface = (): void => hide();
/** A press that moves less than this (px) is a tap, not a turn of the camera. */
const TAP = 10;
export function mountViewOnly(body: HTMLElement = document.body): void {
  const note = document.createElement('div'),
    entry = document.createElement('button'),
    key = document.createElement('kbd'),
    modal = document.getElementById('modal');
  note.id = 'viewOnlyNote';
  note.setAttribute('role', 'status');
  body.append(note);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const on = () => body.classList.contains('viewOnly'),
    busy = () => modal instanceof HTMLDialogElement && modal.open;
  const show = (hidden: boolean) => {
    if (hidden === on()) return;
    const flying = body.classList.contains('flying');
    body.classList.toggle('viewOnly', hidden);
    clearTimeout(timer);
    note.textContent = hidden
      ? body.classList.contains('touch')
        ? flying
          ? '画面をタップすると計器がもどります'
          : '画面をタップするとパネルがもどります'
        : flying
          ? 'F2 か Esc で計器がもどります'
          : 'H か Esc でパネルがもどります'
      : '';
    note.classList.toggle('show', hidden);
    if (hidden) timer = setTimeout(() => note.classList.remove('show'), 3000);
  };
  window.addEventListener(
    'keydown',
    e => {
      const own = e.code === WORKSHOP_KEY && !state.flight && !e.ctrlKey && !e.metaKey && !e.altKey;
      if (e.code !== VIEW_ONLY_KEY && !own && !(e.code === 'Escape' && on())) return;
      if (state.atCenter || busy() || body.classList.contains('showView')) return;
      if (own && e.target instanceof HTMLInputElement && !['checkbox', 'range'].includes(e.target.type))
        return;
      if (e.target instanceof HTMLSelectElement && isPopupOpen(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) show(!on());
    },
    true
  );
  let press: {x: number; y: number; id: number} | null = null;
  window.addEventListener(
    'pointerdown',
    e => {
      // A second finger is a pinch.
      press =
        on() && e.pointerType === 'touch' && !press ? {x: e.clientX, y: e.clientY, id: e.pointerId} : null;
    },
    true
  );
  window.addEventListener(
    'pointerup',
    e => {
      const tapped = press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) < TAP;
      press = null;
      if (tapped) show(false);
    },
    true
  );
  // A question, the pause for help or the way out of the flight need their screens.
  let place = '';
  new MutationObserver(() => {
    const now = String(body.classList.contains('flying')) + body.classList.contains('at-center');
    if (on() && (busy() || now !== place)) show(false);
    place = now;
  }).observe(body, {attributes: true, attributeFilter: ['class']});
  if (modal) new MutationObserver(() => busy() && show(false)).observe(modal, {attributeFilter: ['open']});
  hide = () => show(true);
  entry.id = 'hideInterface';
  entry.type = 'button';
  entry.title = '景色だけを表示します。F2 か Esc（タッチではタップ）でもどります';
  key.textContent = VIEW_ONLY_KEY;
  entry.append('計器をかくす ', key);
  entry.onclick = () => {
    const menu = document.getElementById('flightMenu');
    if (menu instanceof HTMLDetailsElement) menu.open = false;
    show(true);
    entry.blur();
  };
  document.getElementById('quickLoad')?.after(entry);
}
