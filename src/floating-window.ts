import {acceptsFlightKey} from './flight-keyboard.js';
import {registerSheet} from './sheets.js';
let top = 30;
/** What a window does not open over: the workshop's tool bar, the flight console and the prompt above it. */
const KEEP_CLEAR = '#toolbar, .navpanel, #flightPrompt';
export interface FloatingWindowOptions {
  title: string;
  x: number;
  y: number;
  onClose: () => void;
}
export interface FloatingWindow {
  readonly element: HTMLElement;
  readonly content: HTMLDivElement;
  readonly pinned: boolean;
  front(): number;
  clamp(): void;
  remove(): void;
}
export function floatingWindow(
  host: ParentNode,
  {title, x, y, onClose}: FloatingWindowOptions
): FloatingWindow {
  const element = document.createElement('section');
  element.className = 'floatingWindow';
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', title);
  const header = document.createElement('header'),
    name = document.createElement('b'),
    pin = document.createElement('button'),
    close = document.createElement('button'),
    content = document.createElement('div');
  name.textContent = title;
  content.className = 'floatingContent';
  pin.textContent = '⌖';
  pin.setAttribute('aria-label', '窓を固定');
  pin.setAttribute('aria-pressed', 'false');
  close.textContent = '×';
  close.setAttribute('aria-label', '閉じる');
  header.append(name, pin, close);
  element.append(header, content);
  host.append(element);
  let pinned = false,
    dragged = false,
    drag: {x: number; y: number; left: number; top: number} | null = null;
  const front = () => {
    element.style.zIndex = String(++top);
    return top;
  };
  // `clear`: the window is being opened or has grown (not dragged). Then it ends above the workshop's
  // tool bar and the flight console where it would cover them, if it fits above; where the player drags
  // it afterwards is their choice. Phones draw the window as a sheet and ignore the position.
  const position = (left: number, up: number, clear = false) => {
    const width = element.offsetWidth,
      height = element.offsetHeight,
      x = Math.max(4, Math.min(left, innerWidth - width - 4));
    let floor = innerHeight - 4;
    if (clear && !document.body.classList.contains('touch'))
      for (const bar of document.querySelectorAll<HTMLElement>(KEEP_CLEAR)) {
        const r = bar.getBoundingClientRect();
        if (r.width && r.height && r.left < x + width && r.right > x && r.top - 8 - height >= 56)
          floor = Math.min(floor, r.top - 8);
      }
    element.style.left = x + 'px';
    element.style.top = Math.max(4, Math.min(up, floor - height)) + 'px';
  };
  // A new window does not open on top of another one: it steps to the left of a window whose corner it
  // would cover (the autopilot panels all ask for the same place under the top-right buttons).
  let left = x;
  for (const other of document.querySelectorAll<HTMLElement>('.floatingWindow')) {
    if (other === element || other.hidden || !other.offsetWidth) continue;
    if (Math.abs(other.offsetLeft - left) < 80 && Math.abs(other.offsetTop - y) < 80)
      left = other.offsetLeft - element.offsetWidth - 8;
  }
  position(left, y, true);
  front();
  element.addEventListener('pointerdown', front);
  pin.onclick = () => {
    pinned = !pinned;
    pin.setAttribute('aria-pressed', String(pinned));
  };
  close.onclick = onClose;
  header.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return;
    drag = {x: e.clientX, y: e.clientY, left: element.offsetLeft, top: element.offsetTop};
    dragged = true;
    header.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  header.addEventListener('pointermove', e => {
    if (drag) position(drag.left + e.clientX - drag.x, drag.top + e.clientY - drag.y);
  });
  for (const type of ['pointerup', 'pointercancel']) header.addEventListener(type, () => (drag = null));
  // Escape closes this window only. Other keys stay inside while they belong to a field being edited;
  // from a button, a slider's flight keys or the window itself they reach the flight and workshop
  // handlers on window, so piloting keeps working after a click in here.
  element.addEventListener('keydown', e => {
    if (e.code === 'Escape') {
      onClose();
      e.preventDefault();
      e.stopPropagation();
    } else if (!acceptsFlightKey(e.target, e.code)) e.stopPropagation();
  });
  // A clicked button or checkbox gives focus back, so Space stages instead of pressing it again.
  element.addEventListener('click', e => {
    if (e.target instanceof Element)
      e.target.closest<HTMLElement>('button,input[type=checkbox],input[type=radio]')?.blur();
  });
  // Re-clamped after its content was filled or changed: the bars are looked for again only when the
  // window has changed height and the player has not put it somewhere by hand.
  let lastHeight = 0;
  const resize = () => {
    const height = element.offsetHeight,
      grown = height !== lastHeight;
    lastHeight = height;
    position(element.offsetLeft, element.offsetTop, grown && !dragged);
  };
  window.addEventListener('resize', resize);
  // On phones the window is a sheet (style.css): one at a time, the newest on top.
  const unregister = registerSheet(element);
  return {
    element,
    content,
    get pinned() {
      return pinned;
    },
    front,
    clamp: resize,
    remove() {
      window.removeEventListener('resize', resize);
      element.remove();
      unregister();
    }
  };
}
