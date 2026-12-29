// The one plain line at the top of the 機体の状態 panel, and the "details" switch under it. The panel used
// to open by itself full of engineering sections; in the workshop it now shows the summary, the checks,
// the selected part and the stages, and the rest only after くわしく見る. Flight shows everything it has.
import type {Finding} from './craft-findings.js';
/** What nothing can be flown with: said plainly. All else is what may come of the craft, and is no fault of it. */
const FAULTS = new Set(['control', 'loose', 'unfed', 'noengine']);
/** What was noticed, the worst of it and how many more; with nothing to say, what one can do at any time. */
export function craftSummary(found: readonly Finding[]): {ok: boolean; text: string; fault?: true} {
  const [first] = found;
  if (!first) return {ok: true, text: 'いつでも「出発」で試せます'};
  const more = found.length > 1 ? '（ほかに ' + (found.length - 1) + ' つ）' : '';
  return FAULTS.has(first.id ?? '')
    ? {ok: false, fault: true, text: first.text + more}
    : {ok: false, text: 'このままだと · ' + first.text + more};
}
/** Writes the summary into the panel, creating the line and the details switch on first use. `show`: a press on it. */
export function showCraftSummary(
  panel: HTMLElement,
  summary: {ok: boolean; text: string; fault?: true} | null,
  show: () => void
): void {
  let line = panel.querySelector<HTMLButtonElement>('#craftSummary'),
    more = panel.querySelector<HTMLButtonElement>('#craftMore');
  if (!line || !more) {
    line = document.createElement('button');
    line.id = 'craftSummary';
    line.type = 'button';
    line.setAttribute('aria-live', 'polite');
    more = document.createElement('button');
    more.id = 'craftMore';
    more.type = 'button';
    const button = more;
    const label = () => {
      const brief = panel.classList.contains('brief');
      button.textContent = brief ? 'くわしく見る' : 'かんたんな表示にもどす';
      button.setAttribute('aria-expanded', String(!brief));
    };
    panel.classList.add('brief');
    more.onclick = () => {
      panel.classList.toggle('brief');
      label();
    };
    label();
    (panel.querySelector('.panelhead') ?? panel).after(line, more);
  }
  if (line.hidden !== !summary) line.hidden = more.hidden = !summary;
  if (!summary) return;
  line.onclick = show;
  line.disabled = summary.ok;
  line.title = summary.ok ? '' : '押すと、その部品を機体の上で示します';
  if (line.textContent !== summary.text) line.textContent = summary.text;
  line.classList.toggle('warn', !!summary.fault);
}
