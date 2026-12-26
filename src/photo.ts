// Pictures of what one sees, saved as a file: F1 in flight, on the orbit map and in the workshop (KSP: F1; there the
// interface comes along unless F2 has hidden it, here the picture is always the view alone). The workshop's own photo,
// with the craft's name on it, is workshop-view.ts. No import-time side effects.
import {state} from './app-state.js';
import {sceneCore} from './scene.js';
import {takePhoto} from './workshop-view.js';
import {savePicture} from './save-picture.js';
import {errorMessage, notify} from './ui-common.js';

export const PHOTO_KEY = 'F1';
/** What a picture of a flight is called: the craft and the time of its flight, so that a series sorts itself. */
export function flightPictureName(vessel: string, seconds: number, map: boolean): string {
  const t = Math.max(0, Math.floor(seconds)),
    two = (n: number) => String(n).padStart(2, '0');
  return `${vessel} T+${two(Math.floor(t / 3600))}-${two(Math.floor(t / 60) % 60)}-${two(t % 60)}${map ? ' map' : ''}`;
}
/** The map as it is drawn, or null while it is shut. */
function mapSheet(): HTMLCanvasElement | null {
  const overlay = document.getElementById('orbitOverlay');
  if (!overlay || overlay.hidden) return null;
  return (
    [...overlay.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null
  );
}
/** The view as it stands, without the interface. */
export function photograph(): void {
  if (state.atCenter) return;
  const {flight} = state;
  if (!flight) {
    takePhoto();
    return;
  }
  const map = mapSheet(),
    sheet = document.createElement('canvas'),
    pen = sheet.getContext('2d');
  try {
    if (!pen) throw Error('写真を作れませんでした');
    const {scene, camera, pipeline, canvas} = sceneCore();
    // In the same turn as the drawing: afterwards the browser may have cleared the canvas.
    if (!map) pipeline.render(scene, camera, performance.now());
    const from = map ?? canvas;
    sheet.width = from.width;
    sheet.height = from.height;
    if (map) {
      pen.fillStyle = '#02060a';
      pen.fillRect(0, 0, sheet.width, sheet.height);
    }
    pen.drawImage(from, 0, 0);
  } catch (e) {
    notify(errorMessage(e));
    return;
  }
  savePicture(sheet, flightPictureName(flight.vesselName || 'Nemonaut', flight.time, !!map));
}
/** The key, and the button beside the one that hides the instruments. */
export function mountPhoto(body: HTMLElement = document.body): void {
  const modal = document.getElementById('modal'),
    entry = document.createElement('button'),
    key = document.createElement('kbd');
  window.addEventListener(
    'keydown',
    e => {
      if (e.code !== PHOTO_KEY || e.ctrlKey || e.metaKey || e.altKey) return;
      // (The browser's own help would open.)
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || body.dataset.transit || (modal instanceof HTMLDialogElement && modal.open)) return;
      photograph();
    },
    true
  );
  entry.id = 'takePicture';
  entry.type = 'button';
  entry.title = 'いま見えている景色を、計器なしのPNGで保存します';
  key.textContent = PHOTO_KEY;
  entry.append('写真をとる ', key);
  entry.onclick = () => {
    const menu = document.getElementById('flightMenu');
    if (menu instanceof HTMLDetailsElement) menu.open = false;
    entry.blur();
    photograph();
  };
  document.getElementById('hideInterface')?.after(entry);
}
