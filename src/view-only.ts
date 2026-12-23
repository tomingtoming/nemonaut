// The view without the interface, in flight and on the orbit map (KSP: F2): everything but the picture is
// hidden until F2 or Escape, or a tap on a touch screen, brings it back. The flight goes on and its keys
// work. The hiding itself is in style.css (body.viewOnly).
import {state} from './app-state.js';
import {isPopupOpen} from './flight-keyboard.js';
export const VIEW_ONLY_KEY = 'F2';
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
    body.classList.toggle('viewOnly', hidden);
    clearTimeout(timer);
    note.textContent = hidden
      ? body.classList.contains('touch')
        ? '画面をタップすると計器がもどります'
        : 'F2 か Esc で計器がもどります'
      : '';
    note.classList.toggle('show', hidden);
    if (hidden) timer = setTimeout(() => note.classList.remove('show'), 3000);
  };
  window.addEventListener(
    'keydown',
    e => {
      if (e.code !== VIEW_ONLY_KEY && !(e.code === 'Escape' && on())) return;
      if (!state.flight || state.atCenter || busy()) return;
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
  new MutationObserver(() => {
    if (on() && (busy() || !body.classList.contains('flying'))) show(false);
  }).observe(body, {attributes: true, attributeFilter: ['class']});
  if (modal) new MutationObserver(() => busy() && show(false)).observe(modal, {attributeFilter: ['open']});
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
