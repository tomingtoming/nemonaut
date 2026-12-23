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
  const view = root.getElementById('viewport')?.getBoundingClientRect(),
    none = {left: 0, right: 0, top: 0, bottom: 0, metrics: 0};
  if (!view?.width || !view.height) return none;
  const rect = (selector: string) => {
      const r = root.querySelector(selector)?.getBoundingClientRect();
      return r?.width && r.height ? r : null;
    },
    bar = rect('header'),
    figures = rect('#viewport>.metrics'),
    library = rect('#library'),
    tools = rect('#toolbar'),
    // Panels over the lower half take from below, over the upper half from above.
    touch = root.body.classList.contains('touch'),
    under = (r: DOMRect | null) => (r && r.top - view.top < view.height / 2 ? r.bottom - view.top : 0),
    over = (r: DOMRect | null) => (r && r.top - view.top >= view.height / 2 ? view.bottom - r.top : 0),
    metrics = Math.max(under(bar), under(figures)),
    beside = library && library.height > view.height / 2 && library.left - view.left < 40 ? library : null;
  return {
    left: beside ? beside.right - view.left : 0,
    right: 0,
    top: metrics + (touch ? 0 : HINT),
    bottom: Math.max(over(tools), over(figures), beside ? 0 : over(library)),
    metrics
  };
}
