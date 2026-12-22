// The one plain line at the top of the 機体の状態 panel, and the "details" switch under it. The panel used
// to open by itself full of engineering sections; in the workshop it now shows the summary, the checks,
// the selected part and the stages, and the rest only after くわしく見る. Flight shows everything it has.
/** The summary of a list of design checks (ok, text): all fine, or the first thing to fix and how many more. */
export function craftSummary(checks: readonly (readonly [boolean, string])[]): {ok: boolean; text: string} {
  const failed = checks.filter(([ok]) => !ok),
    first = failed[0];
  if (!first) return {ok: true, text: 'この機体は出発できます'};
  return {
    ok: false,
    text:
      failed.length > 1
        ? 'なおすところが ' + failed.length + ' つあります：' + first[1]
        : 'なおすところ：' + first[1]
  };
}
/** Writes the summary into the panel, creating the line and the details switch on first use. */
export function showCraftSummary(panel: HTMLElement, summary: {ok: boolean; text: string} | null): void {
  let line = panel.querySelector<HTMLElement>('#craftSummary'),
    more = panel.querySelector<HTMLButtonElement>('#craftMore');
  if (!line || !more) {
    line = document.createElement('p');
    line.id = 'craftSummary';
    line.setAttribute('role', 'status');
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
  if (line.textContent !== summary.text) line.textContent = summary.text;
  if (line.classList.contains('warn') === summary.ok) line.classList.toggle('warn', !summary.ok);
}
