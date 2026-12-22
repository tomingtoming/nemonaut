// Phone sheets. On a touch device every floating window, menu and panel is drawn by style.css as one
// opaque sheet (bottom sheet in portrait, right drawer in landscape) instead of a window laid over the HUD.
// This module only keeps count: the sheet opened last is the one shown, the others wait under it with the
// class `sheetUnder` (hidden, not closed: closing an autopilot window would stop nothing, but closing a
// part window forgets its place), and body carries `sheet-open` while any is open so the HUD can step
// aside. With a mouse the classes are set too and style.css ignores them. No measuring, no timers.
interface Sheet {
  element: HTMLElement;
  isOpen: () => boolean;
  opened: number;
}
const sheets: Sheet[] = [];
let clock = 0,
  watching = false;

/** Recounts the open sheets; called by the observers below and by anything that opens one in another way. */
export function sheetsChanged(): void {
  let top: Sheet | null = null;
  for (const s of sheets) {
    const open = s.isOpen();
    if (!open) s.opened = 0;
    else if (!s.opened) s.opened = ++clock;
    if (open && (!top || s.opened > top.opened)) top = s;
  }
  for (const s of sheets) {
    const under = s.opened > 0 && s !== top;
    if (s.element.classList.contains('sheetUnder') !== under) s.element.classList.toggle('sheetUnder', under);
  }
  const body = document.body;
  if (body.classList.contains('sheet-open') !== !!top) body.classList.toggle('sheet-open', !!top);
}
/**
 * Registers an element that is a sheet on phones. `isOpen` defaults to "in the page and not hidden"; a
 * change of the element's `hidden`/`open` attributes or of the body's classes recounts.
 */
export function registerSheet(
  element: HTMLElement,
  isOpen: () => boolean = () => element.isConnected && !element.hidden
): () => void {
  const sheet: Sheet = {element, isOpen, opened: 0};
  sheets.push(sheet);
  const observer = new MutationObserver(sheetsChanged);
  observer.observe(element, {attributes: true, attributeFilter: ['hidden', 'open']});
  if (!watching) {
    watching = true;
    new MutationObserver(sheetsChanged).observe(document.body, {
      attributes: true,
      attributeFilter: ['class']
    });
  }
  sheetsChanged();
  return () => {
    observer.disconnect();
    const index = sheets.indexOf(sheet);
    if (index >= 0) sheets.splice(index, 1);
    element.classList.remove('sheetUnder');
    sheetsChanged();
  };
}
/** The sheet on top, if any (the one a "close" gesture should close). */
export function topSheet(): HTMLElement | null {
  let top: Sheet | null = null;
  for (const s of sheets) if (s.opened && (!top || s.opened > top.opened)) top = s;
  return top?.element ?? null;
}
