// The loading screen: the full-viewport #boot overlay of index.html (markup, critical CSS and the first
// quarter of the bar are inline there, so it is on screen before any module is fetched). From the first
// module on this file drives it: a stage name, a bar that follows BootProgress, an error text instead of
// both when start-up fails, and the fade-out once the first screen has drawn a frame.
import {BootProgress, type BootStageId} from './boot-progress.js';

const progress = new BootProgress();
const element = <E extends HTMLElement>(id: string, type: new () => E): E | null => {
  const e = document.getElementById(id);
  return e instanceof type ? e : null;
};
/** Shows `stage` at `fraction` of it; `detail` (a count such as "12 / 66") follows the stage's name. */
export function bootStage(stage: BootStageId, fraction = 0, detail = ''): void {
  const boot = element('boot', HTMLDivElement),
    fill = element('bootFill', HTMLElement),
    status = element('bootStatus', HTMLParagraphElement);
  if (!boot) return;
  // The inline script stops counting modules once a module has taken over.
  boot.dataset.live = '1';
  progress.set(stage, fraction);
  if (fill) fill.style.transform = `scaleX(${progress.value.toFixed(4)})`;
  const text = progress.stage.label + (detail ? ' ' + detail : '');
  if (status && status.dataset.shown !== text) {
    status.dataset.shown = text;
    status.textContent = text;
  }
}
/** Start-up cannot go on: the message replaces the bar and stays. */
export function bootError(message: string, hint = 'ページを再読み込みしてください。'): void {
  const boot = element('boot', HTMLDivElement),
    error = element('bootError', HTMLParagraphElement);
  if (!boot || !error) return;
  boot.dataset.live = '1';
  boot.classList.add('failed');
  boot.classList.remove('done');
  boot.hidden = false;
  error.replaceChildren(
    Object.assign(document.createElement('strong'), {textContent: message}),
    document.createElement('br'),
    hint
  );
  error.hidden = false;
}
/** The first screen is up: fills the bar, fades the overlay out and takes it out of the page. */
export function bootDone(): void {
  const boot = element('boot', HTMLDivElement),
    fill = element('bootFill', HTMLElement);
  if (!boot || boot.classList.contains('failed')) return;
  if (fill) fill.style.transform = 'scaleX(1)';
  boot.classList.add('done');
  // Longer than the CSS fade (0.6 s); with reduced motion there is no fade and this only tidies up.
  setTimeout(() => {
    boot.hidden = true;
  }, 800);
}
