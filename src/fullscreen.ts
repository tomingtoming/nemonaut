// The whole document goes fullscreen so controls, dialogs and the other scenes stay with the view.
// Some tablets expose only the prefixed API. Do not offer a button for video-only fullscreen.
import {reportFailure} from './ui-common.js';

type WebkitRoot = HTMLElement & {webkitRequestFullscreen?: () => void | Promise<void>};
type WebkitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void | Promise<void>;
};

export function mountFullscreen(bar: Element): void {
  const doc: WebkitDocument = document,
    root: WebkitRoot = document.documentElement;
  const standard =
    doc.fullscreenEnabled &&
    typeof root.requestFullscreen === 'function' &&
    typeof doc.exitFullscreen === 'function';
  if (!standard && !(doc.webkitFullscreenEnabled && root.webkitRequestFullscreen && doc.webkitExitFullscreen))
    return;

  const button = document.createElement('button');
  button.id = 'fullscreenButton';
  button.type = 'button';
  const active = () => !!(standard ? doc.fullscreenElement : doc.webkitFullscreenElement);
  const sync = () => {
    const on = active(),
      label = on ? '全画面を終了' : '全画面';
    button.title = button.textContent = label;
    button.setAttribute('aria-label', label);
    button.classList.toggle('exit', on);
    button.disabled = false;
  };
  const failed = () => {
    sync();
    reportFailure('全画面を切り替えられませんでした');
  };
  // Browser back, Escape and system gestures can end fullscreen without a button press.
  doc.addEventListener(standard ? 'fullscreenchange' : 'webkitfullscreenchange', sync);
  doc.addEventListener(standard ? 'fullscreenerror' : 'webkitfullscreenerror', failed);
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (standard) await (active() ? doc.exitFullscreen() : root.requestFullscreen());
      else await (active() ? doc.webkitExitFullscreen?.() : root.webkitRequestFullscreen?.());
      sync();
    } catch {
      failed();
    }
  };
  sync();
  bar.prepend(button);
}
