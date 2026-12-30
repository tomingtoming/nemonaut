import {MOON, WORLDS} from './bodies.js';
import {moonStart} from './flight-environments.js';
import {named} from './body-names.js';
import {deliverySite} from './delivery-sites.js';
import {element} from './dom.js';
export type DepartureMode = 'surface' | 'practice';
export interface HistoryLabelEvent {
  type: string;
  siteId?: unknown;
  moonEventIds?: readonly unknown[];
  orbitEventIds?: unknown;
  orbit?: {periapsis: number; apoapsis: number};
  bodyId?: string;
  environment?: string;
}
const environments: Readonly<Record<string, readonly [DepartureMode, string]>> = {
  ...Object.fromEntries(
    WORLDS.flatMap((moon): [string, readonly [DepartureMode, string]][] => [
      [moonStart(moon, 'orbit'), ['practice', moon.name + ' ' + moon.guide.start / 1000 + ' km円軌道']],
      [moonStart(moon, 'surface'), ['practice', named('モナカの地表', moon)]]
    ])
  ),
  land: ['surface', '発射台 / 地上'],
  runway: ['surface', '滑走路'],
  water: ['surface', '海面'],
  drop: ['practice', '高度1 km降下'],
  entry: ['practice', '高度45 km再突入'],
  orbit: ['practice', '母星80 km円軌道'],
  'moon-orbit': ['practice', 'モナカの20 km円軌道'],
  transfer: ['practice', 'モナカ遷移用の母星80 km軌道']
};
const ACTION_LABELS: Readonly<Record<string, string | undefined>> = {
  recover: '回収',
  terminate: '片づけた',
  glow: '何か光るものが、機体にくっついています'
};
export function departureMode(environment: string): {mode: DepartureMode; label: string} {
  if (!Object.hasOwn(environments, environment)) throw Error('出発環境が不正です');
  const [mode, label] = environments[environment];
  return {mode, label};
}
/** `history`: where the arrivals a return names are looked up, for the name of the moon it comes from. */
export function historyActionLabel(
  event: HistoryLabelEvent,
  history: readonly {id: string; bodyId?: string}[] = []
): string | undefined {
  if (event.type === 'flight-ascent') return '着陸課題 · 対地100 mを通過';
  if (event.type === 'flight-touchdown') return '着陸課題 · 接地点を記録';
  if (event.type === 'precision-landing')
    return (deliverySite(event.siteId)?.name ?? '観測点') + 'に精密着陸';
  if (event.type === 'survey') return (deliverySite(event.siteId)?.name ?? '観測点') + 'の昼夜観測を完了';
  if (event.type === 'delivery') return (deliverySite(event.siteId)?.name ?? '観測点') + 'に観測機を設置';
  if (event.type === 'recover' && event.moonEventIds?.length) {
    const ids = event.moonEventIds,
      arrivals = history.filter(e => ids.includes(e.id));
    return named('モナカ探査から母星へ帰還・回収', arrivals.at(-1)?.bodyId);
  }
  if (event.type === 'moon-arrival') return named('モナカの重力圏に到達', event.bodyId);
  if (event.type === 'moon-landing') return named('モナカに着陸', event.bodyId);
  if (event.type === 'recover' && event.orbitEventIds) return '母星軌道から帰還・回収';
  if (event.type === 'orbit') {
    const o = event.orbit;
    if (!o) throw Error('軌道投入の記録に軌道がありません');
    return (
      '母星軌道投入 · 近点 ' +
      (o.periapsis / 1000).toFixed(1) +
      ' km / 遠点 ' +
      (o.apoapsis / 1000).toFixed(1) +
      ' km'
    );
  }
  if (event.type !== 'launch') return ACTION_LABELS[event.type];
  if (event.environment === undefined) return '出発（開始条件の記録なし）';
  const {mode, label} = departureMode(event.environment);
  return (mode === 'practice' ? '練習配置' : '出発') + ' · ' + label;
}
/** The practice starts at the further moons, beside those at the first one in the workshop's list. */
export function addMoonStarts(select: HTMLSelectElement): void {
  for (const place of ['surface', 'orbit'] as const) {
    let after = [...select.options].find(o => o.value === moonStart(MOON, place));
    for (const moon of WORLDS) {
      const value = moonStart(moon, place);
      if (moon === MOON || !after || [...select.options].some(o => o.value === value)) continue;
      const option = new Option(
        place === 'surface'
          ? named('モナカ離陸試験 / 四脚で待機', moon)
          : named('モナカ周回試験 / 高度', moon) + moon.guide.start / 1000 + ' km円軌道',
        value
      );
      after.after(option);
      after = option;
    }
  }
}
export function updateDepartureButton(root: ParentNode, environment: string): void {
  const {mode, label} = departureMode(environment),
    button = element(root, '#launch', 'button');
  const place = root.querySelector<HTMLSelectElement>('select#startPlace');
  if (place) place.value = environment;
  root.querySelector('#targetPracticeControl')?.toggleAttribute('hidden', environment !== 'orbit');
  button.textContent = mode === 'practice' ? '練習配置へ ↗' : '出発 ↗';
  button.title = label + (mode === 'practice' ? 'から練習を始めます' : 'から出発します');
  element(root, '#departureNotice', 'small').textContent =
    mode === 'practice'
      ? '練習です。飛行中の他の機体や記録は変わりません。組立棟か宇宙センターへ戻ると終わります。'
      : 'ここから出発します。飛行中の他の機体も、そのまま残ります。';
}
