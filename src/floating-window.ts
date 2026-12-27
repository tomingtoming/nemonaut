import {acceptsFlightKey} from './flight-keyboard.js';
import {registerSheet} from './sheets.js';
let top = 30;
/** What a window does not open over: the workshop's tool bar, the flight console and the prompt above it. */
const KEEP_CLEAR = '#toolbar, .navpanel, #flightPrompt, #autopilotBar';
/** Where each window belongs while the 機体 drawer is closed: opening the drawer moves them aside. */
const homes = new WeakMap<HTMLElement, {left: number; top: number}>();
/** How far the windows step left of the open 機体 drawer in flight (it takes the right edge); 0 while closed. */
function drawerShift(): number {
  const {classList} = document.body,
    drawer = document.getElementById('inspector');
  if (!drawer || !classList.contains('flying') || classList.contains('touch')) return 0;
  const box = drawer.getBoundingClientRect();
  return classList.contains('inspector-closed') || !box.width ? 0 : innerWidth - box.left;
}
/** The buttons of the top right corner end here. */
const UNDER_BUTTONS = 104;
/** Windows asking for a corner this close below or above another's would lie on it. */
const NEAR_TOP = 80;
interface Place {
  title: string;
  left: number;
  top: number;
  /** The player put it there; else it is the place it opened at, which the 機体 drawer moves aside. */
  dragged: boolean;
}
/** Where each open window stands. */
const placed = new Map<HTMLElement, () => Place>();
let keptPlaces = new Map<string, Place>();
/**
 * Before windows are closed only to be opened again (a quick load): the next window of the same title opens
 * where this one stands. Returns the call that forgets the places nobody took.
 */
export function keepWindowPlaces(): () => void {
  keptPlaces = new Map([...placed.values()].map(place => place()).map(at => [at.title, at] as const));
  return () => keptPlaces.clear();
}
export interface FloatingWindowOptions {
  title: string;
  x: number;
  y: number;
  onClose: () => void;
  /**
   * A long window that never lies on the console, the autopilot bar or the prompt, however much of it is
   * unfolded: it ends above them and scrolls inside. Until the player drags it.
   */
  above?: boolean;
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
  {title, x, y, onClose, above = false}: FloatingWindowOptions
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
    if (above && !document.body.classList.contains('touch')) {
      if (!dragged) {
        for (const bar of document.querySelectorAll<HTMLElement>(KEEP_CLEAR)) {
          const r = bar.getBoundingClientRect();
          // The prompt under the status bar is out of its way: only what lies in the lower half counts.
          if (r.width && r.height && r.left < x + width && r.right > x && r.top > innerHeight / 2)
            floor = Math.min(floor, r.top - 8);
        }
        const most = Math.round(floor - Math.min(up, UNDER_BUTTONS) - header.offsetHeight - 2) + 'px';
        if (content.style.maxHeight !== most) content.style.maxHeight = most;
        const tall = element.offsetHeight;
        element.style.left = x + 'px';
        element.style.top = Math.max(UNDER_BUTTONS, Math.min(up, floor - tall)) + 'px';
        return;
      }
      content.style.maxHeight = '';
    }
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
  // would cover (the autopilot panels all ask for the same place under the top-right buttons). Its opener
  // gives it its class, and with it its real width, only after this: it steps again when it has it.
  const home = {left: x, top: y};
  const settle = () => {
    const width = element.offsetWidth,
      others = [...document.querySelectorAll<HTMLElement>('.floatingWindow')].flatMap(other => {
        if (other === element || other.hidden || !other.offsetWidth) return [];
        const place = homes.get(other) ?? {left: other.offsetLeft, top: other.offsetTop};
        return [{...place, right: place.left + other.offsetWidth}];
      });
    let left = Math.min(x, innerWidth - width - 4);
    for (let step = 0; step < others.length; step++) {
      const under = others.find(
        o => o.left < left + width && o.right > left && Math.abs(o.top - y) < NEAR_TOP
      );
      if (!under) break;
      left = under.left - width - 8;
    }
    home.left = Math.max(4, left);
    homes.set(element, home);
    position(home.left - drawerShift(), y, true);
  };
  settle();
  const kept = keptPlaces.get(title);
  keptPlaces.delete(title);
  if (kept && !kept.dragged) {
    home.left = kept.left;
    home.top = kept.top;
    position(home.left - drawerShift(), home.top, true);
  } else if (kept) {
    dragged = true;
    homes.delete(element);
    position(kept.left, kept.top);
  }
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
    // A window docked at the edge comes loose.
    element.classList.remove('docked');
    dragged = true;
    homes.delete(element);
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
  let lastHeight = 0,
    lastWidth = element.offsetWidth;
  const resize = () => {
    // Not on the screen it has no size and no place to be measured: it stays where it was.
    if (!element.offsetWidth) return;
    const height = element.offsetHeight,
      grown = height !== lastHeight;
    lastHeight = height;
    if (element.offsetWidth !== lastWidth && !dragged && !kept && !element.hidden) {
      lastWidth = element.offsetWidth;
      settle();
      return;
    }
    position(element.offsetLeft, above && !dragged ? y : element.offsetTop, grown && !dragged);
  };
  window.addEventListener('resize', resize);
  const grown = new ResizeObserver(() => {
    if (element.offsetWidth !== lastWidth) resize();
  });
  grown.observe(element);
  let shifted = drawerShift();
  const drawer = new MutationObserver(() => {
    const shift = drawerShift();
    if (shift === shifted) return;
    shifted = shift;
    if (!dragged) position(home.left - shift, home.top, true);
  });
  drawer.observe(document.body, {attributes: true, attributeFilter: ['class']});
  placed.set(element, () =>
    dragged
      ? {title, left: element.offsetLeft, top: element.offsetTop, dragged}
      : {title, left: home.left, top: home.top, dragged}
  );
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
      drawer.disconnect();
      grown.disconnect();
      placed.delete(element);
      element.remove();
      unregister();
    }
  };
}
