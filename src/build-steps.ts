// The four things a player does in the hall, by name over the tool bar: 組む, 形, 塗る, 眺める. Each opens what was a
// button somewhere already; none closes a way that was there. No import-time side effects.
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {spec} from './catalog.js';
import {hooks} from './app-hooks.js';
import {outlining} from './outline-handles.js';
import {toggleOutline} from './shape-handles.js';
import {showing} from './hall-light.js';
import {$, notify} from './ui-common.js';
import {cancelPlacement} from './workshop-place.js';
import {setMode} from './workshop-select.js';

type Step = 'build' | 'shape' | 'paint' | 'show';
const OFFERED = storageKey('show-offered');
let bar: HTMLElement | null = null,
  offer: HTMLElement | null = null;
const paintOpen = () => document.getElementById('paintPanel')?.hidden === false;
const current = (): Step => (showing() ? 'show' : paintOpen() ? 'paint' : outlining() ? 'shape' : 'build');
function closePaint() {
  if (paintOpen()) $('#paintTool', 'button').click();
}
function go(step: Step, look: () => void) {
  cancelPlacement();
  offer?.remove();
  if (step !== 'paint') closePaint();
  if (step !== 'shape' && outlining()) toggleOutline(true);
  if (step === 'build') setMode('select');
  else if (step === 'paint') {
    if (!paintOpen()) $('#paintTool', 'button').click();
  } else if (step === 'show') look();
  else {
    // The outline is that of a row of bodies: of the selected one, or of the largest there is.
    const bodies = state.parts.filter(p => p.shape?.kind === 'body'),
      size = (p: (typeof bodies)[number]) => spec(p).size.reduce((a, b) => a * b, 1),
      chosen = bodies.find(p => p.id === state.selected) ?? bodies.sort((a, b) => size(b) - size(a))[0];
    if (!chosen) {
      notify('形を引ける胴体やタンクが、まだありません');
      return;
    }
    setMode('select');
    hooks.select(chosen.id);
    if (!outlining()) toggleOutline();
  }
}
export function mountBuildSteps(look: () => void): void {
  const steps = document.createElement('div'),
    buttons = new Map<Step, HTMLButtonElement>();
  steps.id = 'buildSteps';
  steps.setAttribute('role', 'group');
  steps.setAttribute('aria-label', '機体づくり');
  for (const [step, name, title] of [
    ['build', '組む', '部品を選んで付け、つかんで動かします'],
    ['shape', '形', '胴体のならび全体の輪郭を、ふちの点で引きます O'],
    ['paint', '塗る', '色とデザイン、名前や番号、手で貼るマーク'],
    ['show', '眺める', 'パネルをしまい、ゆっくり回して見ます L']
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.step = step;
    b.textContent = name;
    b.title = title;
    b.onclick = () => {
      go(step, look);
      b.blur();
      update();
    };
    buttons.set(step, b);
    steps.append(b);
  }
  $('#toolbar', 'div').after(steps);
  bar = steps;
  const update = () => {
    const now = current();
    for (const [step, b] of buttons) b.setAttribute('aria-pressed', String(step === now));
  };
  update();
  setInterval(() => {
    if (!state.flight && !state.atCenter) update();
  }, 300);
}
/** Once, after the first design is saved: what is finished deserves a look. */
export function offerShow(): void {
  if (!bar?.offsetWidth || state.atCenter || state.flight) return;
  try {
    if (localStorage.getItem(OFFERED)) return;
    localStorage.setItem(OFFERED, '1');
  } catch {
    return;
  }
  const bubble = document.createElement('button');
  bubble.type = 'button';
  bubble.id = 'showOffer';
  bubble.textContent = 'できあがりを眺めてみませんか';
  bubble.onclick = () => bar?.querySelector<HTMLButtonElement>('[data-step=show]')?.click();
  offer = bubble;
  bar.append(bubble);
  setTimeout(() => bubble.remove(), 15000);
}
