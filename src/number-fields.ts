// Typing a number replaces the old one: in the flight's and the map's number fields the click that enters a
// field selects its whole value, and so does a double click. A click into a field already being edited
// places the cursor as usual. One listener for every field, also those of windows built later.
/** Whether a finished click selects everything: it entered the field, and it was not a drag over digits. */
export function clickSelectsAll(press: {entered: boolean; dx: number; dy: number}): boolean {
  return press.entered && Math.hypot(press.dx, press.dy) <= 4;
}
const numberField = (target: EventTarget | null): HTMLInputElement | null =>
  target instanceof HTMLInputElement && (target.type === 'number' || target.inputMode === 'decimal')
    ? target
    : null;
/** `active`: whether the fields on screen now are the flight's or the map's. */
export function wireNumberFields(root: Document, active: () => boolean): void {
  let press: {field: HTMLInputElement; x: number; y: number; entered: boolean} | null = null;
  root.addEventListener(
    'pointerdown',
    e => {
      const field = active() ? numberField(e.target) : null;
      press = field && {field, x: e.clientX, y: e.clientY, entered: root.activeElement !== field};
    },
    true
  );
  root.addEventListener('click', e => {
    const field = numberField(e.target);
    if (!field || press?.field !== field) return;
    if (clickSelectsAll({entered: press.entered, dx: e.clientX - press.x, dy: e.clientY - press.y}))
      field.select();
  });
  root.addEventListener('dblclick', e => {
    if (active()) numberField(e.target)?.select();
  });
}
