// The words for what a probe measures and sends home from the air of another planet (sounding.ts).
import {satelliteById, type Satellite} from './bodies.js';
import {named} from './body-names.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import type {Alert} from './flight-prompt.js';
import {bodyAir} from './planet.js';
import {SOUNDING, soundedAir, soundingReport, type Sounding, type SoundingReport} from './sounding.js';
/** What a working probe aboard has measured in the air the craft is in; null without one. */
export function soundingOf(f: Flight): Sounding | null {
  const air = soundedAir(f.pos, f.universalTime);
  if (!air || f.crashed) return null;
  for (const p of f.parts) {
    const s = spec(p).surfaceObservation ? f.observations.get(p.id)?.sounding : undefined;
    if (s?.bodyId === air.body.id && !f.thermal.get(p.id)?.failed) return s;
  }
  return null;
}
/** The air about the craft: 「2.95 bar · 478 K」. */
export function airText(f: Flight): string {
  const at = soundedAir(f.pos, f.universalTime);
  if (!at) return '';
  const {pressure, temperature} = bodyAir(at.body, Math.max(0, at.height)),
    bar = pressure / 1e5;
  return bar.toFixed(bar < 0.1 ? 3 : 2) + ' bar · ' + temperature.toFixed(0) + ' K';
}
/** What has come home since the last look; null for nothing worth a word. */
export function soundingNews(
  before: SoundingReport | null,
  now: SoundingReport,
  planet: Satellite
): string | null {
  const views = before?.viewsHome ?? 0;
  if (now.viewsHome > views)
    return now.viewsHome >= SOUNDING.views
      ? named('モナカの写真が8枚すべて届きました！ ひとまわりの景色です', planet)
      : views === 0
        ? named('モナカの地上から、最初の写真が届きました！', planet)
        : null;
  return before ? null : named('モナカの空気の観測を始めました。気圧と気温を測って、母星へ送ります', planet);
}
/** The chip in flight, unless the goal line says it (`said`): the air on the way down, on the ground the view that is being sent. */
export function soundingAlert(f: Flight, said: boolean): Alert | null {
  const s = soundingOf(f);
  if (!s) return null;
  const r = soundingReport(s),
    title =
      '観測装置がひとりで測って、母星へ送っています。届いた空気の記録 ' + r.readingsHome + '/' + r.readings;
  if (said) return null;
  // (Short: a wider chip has no room beside those of a practice flight.)
  if (!f.landed) return {level: 'info', text: '気圧 ' + airText(f).split(' · ')[0], title};
  return r.viewsHome >= SOUNDING.views
    ? null
    : {level: 'info', text: '写真を送信中 ' + r.viewsHome + '/' + SOUNDING.views, title};
}
/** The lines in the window of the probe. */
export function soundingLines(f: Flight, id: string): string[] {
  const s = f.observations.get(id)?.sounding,
    planet = satelliteById(s?.bodyId);
  if (!s || !planet) return [];
  const r = soundingReport(s),
    air = airText(f);
  return [
    ...(air ? ['まわりの空気 ' + air] : []),
    named('モナカの観測', planet) +
      '\n届いた空気の記録 ' +
      r.readingsHome +
      '/' +
      r.readings +
      '\n届いた写真 ' +
      r.viewsHome +
      '/' +
      SOUNDING.views +
      (r.sending > 0 ? '（送信中 ' + Math.floor(r.sending * 100) + '%）' : '')
  ];
}
