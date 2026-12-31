// Saves a drawn sheet as a PNG file, with the flash of a camera. No import-time side effects.
import {$, notify} from './ui-common.js';

/** `name` without what a file name cannot hold. */
export const pictureFile = (name: string): string =>
  (name.replace(/[^\p{L}\p{N}_+-]+/gu, '_').replace(/^_+|_+$/g, '') || 'Nemonaut') + '.png';
export function savePicture(sheet: HTMLCanvasElement, name: string): void {
  const viewport = $('#viewport', 'section');
  viewport.classList.add('photoFlash');
  setTimeout(() => viewport.classList.remove('photoFlash'), 220);
  // (A busy page is given its file seconds later: that the press did something is said now.)
  notify('写真をとりました');
  sheet.toBlob(image => {
    if (!image) {
      notify('写真を作れませんでした');
      return;
    }
    const a = document.createElement('a'),
      url = URL.createObjectURL(image);
    a.href = url;
    a.download = pictureFile(name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notify('写真を保存しました · ' + a.download);
  });
}
