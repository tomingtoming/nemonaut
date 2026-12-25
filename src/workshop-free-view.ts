// The part of the workshop's picture that no panel covers: the craft is framed in it, and the hint of a
// placement stands under the figures at its top. Measured from the page, so every layout has its own.
export interface FreeView {
  /** Pixels covered at each edge of the view. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Where the craft's figures end (px from the top of the view). */
  metrics: number;
}
/** Room for the placement hint under the figures; a touch screen has none to give away. */
const HINT = 44;
export function freeView(root: Document = document): FreeView {
  const view = measured(root);
  if (root === globalThis.document) last = {view, at: performance.now()};
  return view;
}
let last: {view: FreeView; at: number} | null = null;
/**
 * As it was measured last, which the hall does several times a second between pictures (workshop-centre.ts). To measure in the
 * middle of a click makes the browser lay the page out on the spot, once for every line that was written before.
 */
export const recentView = (): FreeView =>
  last && performance.now() - last.at < 700 ? last.view : freeView();
function measured(root: Document): FreeView {
  const view = root.getElementById('viewport')?.getBoundingClientRect(),
    none = {left: 0, right: 0, top: 0, bottom: 0, metrics: 0};
  if (!view?.width || !view.height) return none;
  const rect = (selector: string) => {
      const e = root.querySelector(selector),
        r = e?.getBoundingClientRect();
      return e && r?.width && r.height && getComputedStyle(e).visibility !== 'hidden' ? r : null;
    },
    bar = rect('header'),
    figures = rect('#viewport>.metrics'),
    library = rect('#library'),
    // The paint panel stands where the library was, or beside it.
    paint = root.body.classList.contains('touch') ? null : rect('#paintPanel'),
    tools = rect('#toolbar'),
    stages = rect('#stageDock'),
    // The window of a part: docked at the right edge, or a sheet of a phone.
    touch = root.body.classList.contains('touch'),
    window = rect(touch ? '.floatingWindow' : '#designPartWindows .docked'),
    // Panels over the lower half take from below, over the upper half from above.
    under = (r: DOMRect | null) => (r && r.top - view.top < view.height / 2 ? r.bottom - view.top : 0),
    over = (r: DOMRect | null) => (r && r.top - view.top >= view.height / 2 ? view.bottom - r.top : 0),
    // The figures stand at the edge that leaves more free on their other side.
    low =
      !!figures &&
      !!library &&
      library.width > 0.8 * view.width &&
      figures.top - (bar?.bottom ?? view.top) > library.top - figures.bottom,
    metrics = Math.max(under(bar), low ? 0 : under(figures)),
    beside = library && library.height > view.height / 2 && library.left - view.left < 40 ? library : null,
    // A sheet as wide as the picture covers it from below.
    sheet = window && window.width > 0.8 * view.width ? window : null,
    bottom = Math.max(
      over(tools),
      figures && (low || over(figures)) ? view.bottom - figures.top : 0,
      beside ? 0 : over(library),
      sheet ? view.bottom - sheet.top : 0
    ),
    // A short list of stages leaves the picture free over or under it: it counts by its height.
    tall = stages ? Math.min(1, (1.25 * stages.height) / Math.max(1, view.height - metrics - bottom)) : 0,
    atRight = (r: DOMRect | null) => (r && r !== sheet ? Math.max(0, view.right - r.left) : 0);
  return {
    left: Math.max(beside ? beside.right - view.left : 0, paint ? paint.right - view.left : 0),
    right: Math.max(atRight(stages) * tall, atRight(window)),
    top: metrics + (touch ? 0 : HINT),
    bottom,
    metrics
  };
}
/** The least share of the picture that the craft is given, however much is covered. */
const LEAST = 0.25;
/** The middle of the free part, from the middle of the picture (px), and its share of the picture's size. */
export function freeMiddle(
  {left, right, top, bottom}: FreeView,
  w: number,
  h: number
): {x: number; y: number; wide: number; high: number} {
  if (!w || !h) return {x: 0, y: 0, wide: 1, high: 1};
  return {
    x: (left - right) / 2,
    y: (top - bottom) / 2,
    wide: Math.max(LEAST, 1 - (left + right) / w),
    high: Math.max(LEAST, 1 - (top + bottom) / h)
  };
}
