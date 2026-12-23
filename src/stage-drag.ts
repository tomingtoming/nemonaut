// Dragging a stage icon in the workshop's stage box: onto another stage, or into the gap between two, which
// opens a new one. Works with a mouse and a finger; a press that does not move is still a click (it selects
// the part). The rules of what moves are in staging.ts (insertStage) and symmetry.ts; this is the hand.
export type StageDrop = {into: number} | {between: number};
/** Pixels an icon is pulled before it comes along. */
const PULL = 5;
/**
 * What a height in the box means: the middle of a row its stage, the edge between two rows a new stage
 * there. `rows` stand top first, the latest stage on top; `between` is the number the new stage takes.
 */
export function stageDrop(
  rows: readonly {stage: number; top: number; bottom: number}[],
  y: number
): StageDrop | null {
  if (!rows.length) return null;
  for (const {stage, top, bottom} of rows) {
    const edge = Math.min(14, (bottom - top) * 0.25);
    if (y < top + edge) return {between: stage + 1};
    if (y <= bottom - edge) return {into: stage};
  }
  return {between: rows[rows.length - 1].stage};
}
export function wireStageIcon(icon: HTMLElement, host: HTMLElement, drop: (at: StageDrop) => void): void {
  icon.addEventListener('pointerdown', down => {
    if (down.button !== 0) return;
    let ghost: HTMLElement | null = null,
      mark: HTMLElement | null = null,
      at: StageDrop | null = null;
    const rows = () => [...host.querySelectorAll<HTMLElement>('.stageStackRow[data-stage]')],
      end = () => {
        ghost?.remove();
        mark?.remove();
        for (const row of rows()) row.classList.remove('dropInto');
        icon.classList.remove('pulled');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', end);
        window.removeEventListener('keydown', stop, true);
      },
      move = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        if (!ghost) {
          if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < PULL) return;
          const {width, height} = icon.getBoundingClientRect(),
            copy = icon.cloneNode(true);
          if (!(copy instanceof HTMLElement)) return;
          ghost = copy;
          ghost.classList.add('stageGhost');
          ghost.style.width = width + 'px';
          ghost.style.height = height + 'px';
          document.body.append(ghost);
          mark = document.createElement('i');
          mark.className = 'stageGap';
          mark.dataset.word = '新しい段';
          document.body.append(mark);
          icon.classList.add('pulled');
        }
        ghost.style.transform = `translate(${e.clientX - ghost.offsetWidth / 2}px,${e.clientY - ghost.offsetHeight / 2}px)`;
        const box = host.getBoundingClientRect(),
          near = e.clientX > box.left - 60 && e.clientX < box.right + 60,
          list = rows(),
          places = list.map(row => {
            const {top, bottom} = row.getBoundingClientRect();
            return {stage: Number(row.dataset.stage), top, bottom};
          });
        at = near ? stageDrop(places, e.clientY) : null;
        for (const [i, row] of list.entries())
          row.classList.toggle('dropInto', !!at && 'into' in at && at.into === places[i].stage);
        if (!mark) return;
        const gap = at && 'between' in at ? at.between : null;
        mark.hidden = gap === null;
        if (gap === null) return;
        const above = places.find(p => p.stage === gap),
          below = places.find(p => p.stage === gap - 1),
          y =
            above && below
              ? (above.bottom + below.top) / 2
              : above
                ? above.bottom + 3
                : (below?.top ?? 0) - 3;
        mark.style.left = box.left + 'px';
        mark.style.width = box.width + 'px';
        mark.style.top = y + 'px';
      },
      up = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        const where = at,
          pulled = !!ghost;
        end();
        if (!pulled) return;
        // The release is a drop, not a click on the icon.
        icon.addEventListener('click', c => c.stopImmediatePropagation(), {capture: true, once: true});
        if (where) drop(where);
      },
      stop = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopImmediatePropagation();
        end();
      };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', stop, true);
  });
}
