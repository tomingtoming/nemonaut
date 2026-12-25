// The pictures of a survey on the screen (survey-camera.ts): a small one that fills line by line while it is sent, all of
// them large on a tap, and a row of them on the card at the end of the flight.
import {satelliteById} from './bodies.js';
import {named} from './body-names.js';
import type {Flight} from './core.js';
import {soundingOf} from './sounding-text.js';
import {SOUNDING, soundingReport, type SoundingReport} from './sounding.js';
import {forgetSurvey, surveyOf} from './survey-camera.js';
import {FRAME} from './survey-develop.js';
import {$, showModal} from './ui-common.js';

const EMPTY = '#0c1114',
  EDGE = '#7fe8c4';
/** What had come home when the probe of a flight was last heard of. */
let heard: {flight: Flight; report: SoundingReport} | null = null,
  dock: {box: HTMLButtonElement; sheet: HTMLCanvasElement; label: HTMLElement; shown: string} | null = null,
  album: {paint: () => void; body: HTMLElement; shown: string} | null = null;
/** Lines of a picture that are home, 0 to all. */
const linesOf = (index: number, r: SoundingReport): number =>
  index < r.viewsHome ? FRAME.high : index === r.viewsHome ? Math.floor(r.sending * FRAME.high) : 0;
const newSheet = (): HTMLCanvasElement => {
  const sheet = document.createElement('canvas');
  sheet.width = FRAME.wide;
  sheet.height = FRAME.high;
  return sheet;
};
/** Shows what is home of a picture; under it the line that is just being written. */
function paint(sheet: HTMLCanvasElement, f: Flight, index: number, report: SoundingReport): void {
  const pen = sheet.getContext('2d'),
    from = surveyOf(f)?.pictures[index],
    lines = from ? linesOf(index, report) : 0,
    {wide, high} = FRAME;
  if (!pen) return;
  pen.fillStyle = EMPTY;
  pen.fillRect(0, 0, wide, high);
  if (!from || !lines) return;
  pen.drawImage(from.sheet, 0, 0, wide, lines, 0, 0, wide, lines);
  if (lines < high && !f.crashed) {
    pen.fillStyle = EDGE;
    pen.fillRect(0, lines, wide, 2);
  }
}
/** Its caption: which it is, what it shows, how much of it is home. */
function caption(f: Flight, index: number, report: SoundingReport): string {
  const from = surveyOf(f)?.pictures[index],
    lines = linesOf(index, report);
  if (!from) return f.crashed ? '撮れませんでした' : '撮影を待っています（時間加速中は撮れません）';
  if (lines >= FRAME.high) return from.name;
  const share = Math.floor((100 * lines) / FRAME.high);
  return f.crashed
    ? lines
      ? from.name + ' · ' + share + '%で途切れました'
      : '届きませんでした'
    : index > report.viewsHome
      ? '送信を待っています'
      : from.name + ' · 受信中 ' + share + '%';
}
/** All pictures of a flight in a window, `index` large. */
export function openAlbum(f: Flight, index: number): void {
  const survey = surveyOf(f);
  if (!survey) return;
  showModal('');
  let chosen = index;
  const body = $('#modalBody', 'div'),
    title = document.createElement('h2'),
    large = newSheet(),
    label = document.createElement('p'),
    row = document.createElement('div'),
    note = document.createElement('small');
  title.textContent = named('モナカの写真', satelliteById(survey.bodyId));
  large.className = 'surveyLarge';
  label.className = 'surveyCaption';
  row.className = 'surveyRow';
  note.textContent = '写真は、この飛行をとじると消えます。';
  const thumbs = Array.from({length: SOUNDING.views}, (_, k) =>
    thumb(k, () => {
      chosen = k;
      album?.paint();
    })
  );
  row.append(...thumbs.map(t => t.button));
  body.append(title, large, label, row, note);
  album = {
    body: title,
    shown: '',
    paint: () => {
      const report = reportOf(f);
      if (!report) return;
      paint(large, f, chosen, report);
      label.textContent = chosen + 1 + '/' + SOUNDING.views + ' · ' + caption(f, chosen, report);
      thumbs.forEach(({button, sheet}, k) => {
        paint(sheet, f, k, report);
        button.setAttribute('aria-pressed', String(k === chosen));
      });
    }
  };
  album.paint();
}
function thumb(k: number, run: () => void): {button: HTMLButtonElement; sheet: HTMLCanvasElement} {
  const button = document.createElement('button'),
    sheet = newSheet();
  button.type = 'button';
  button.className = 'surveyThumb';
  button.setAttribute('aria-label', '観測写真 ' + (k + 1));
  button.onclick = run;
  button.append(sheet);
  return {button, sheet};
}
const reportOf = (f: Flight): SoundingReport | null => (heard?.flight === f ? heard.report : null);
/** The pictures of a flight in a row, for its card; null where none came home. */
export function surveyRow(f: Flight): HTMLElement | null {
  const report = reportOf(f);
  if (!report || !surveyOf(f)?.pictures.length || (!report.viewsHome && !report.sending)) return null;
  const row = document.createElement('div');
  row.className = 'surveyRow';
  for (let k = 0; k < SOUNDING.views; k++) {
    const {button, sheet} = thumb(k, () => openAlbum(f, k));
    paint(sheet, f, k, report);
    button.disabled = !linesOf(k, report);
    row.append(button);
  }
  return row;
}
function makeDock(parent: HTMLElement): NonNullable<typeof dock> {
  const box = document.createElement('button'),
    sheet = newSheet(),
    label = document.createElement('span');
  box.type = 'button';
  box.id = 'surveyDock';
  box.title = '届いた写真を大きく見ます';
  box.append(sheet, label);
  parent.append(box);
  return (dock = {box, sheet, label, shown: ''});
}
/** Keeps the small picture up to date; a few times a second. `covered`: the card of the flight is open. */
export function updateSurveyDock(f: Flight | null, parent: HTMLElement, covered: boolean): void {
  if (!f) {
    if (dock) dock.box.hidden = true;
    if (heard) {
      heard = album = null;
      forgetSurvey();
    }
    return;
  }
  const s = soundingOf(f);
  if (s) heard = {flight: f, report: soundingReport(s)};
  const report = reportOf(f),
    wanted = !!report && report.viewsTaken > 0 && !covered && (f.landed || f.crashed);
  if (!report || !wanted) {
    if (dock && !dock.box.hidden) dock.box.hidden = true;
  } else {
    const d = dock ?? makeDock(parent),
      index = Math.min(report.viewsHome, SOUNDING.views - 1),
      text = index + 1 + '/' + SOUNDING.views + ' · ' + caption(f, index, report),
      key = [text, linesOf(index, report), surveyOf(f)?.pictures.length].join();
    if (d.box.hidden) d.box.hidden = false;
    // On a phone it hangs under the stages, whose list has no fixed height.
    if (document.body.classList.contains('touch')) {
      const under = document.getElementById('stageDock')?.getBoundingClientRect().bottom ?? 0,
        top = under > 0 ? Math.round(under) + 8 + 'px' : '';
      if (d.box.style.getPropertyValue('--under-stages') !== top)
        d.box.style.setProperty('--under-stages', top);
    }
    if (d.shown !== key) {
      d.shown = key;
      paint(d.sheet, f, index, report);
      d.label.textContent = text;
      d.box.onclick = () => openAlbum(f, index);
    }
  }
  if (album && !album.body.isConnected) album = null;
  const key = report && [report.viewsHome, linesOf(report.viewsHome, report), f.crashed].join();
  if (album && key && album.shown !== key) {
    album.shown = key;
    album.paint();
  }
}
