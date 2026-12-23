// How near to zero the Δv left on a plan must come before the burn is cut: the player's choice, kept for the
// plans made afterwards (as MechJeb keeps its tolerance). It ends the automatic burn and the automatic cut-off
// of a hand-flown one alike. Kept per browser; without storage for as long as the page is open.
import {storageKey} from './app-id.js';
const KEY = storageKey('burn-precision');
export type BurnPrecision = 0.5 | 0.05;
let now: BurnPrecision | null = null;
export function burnPrecision(): BurnPrecision {
  if (now === null) {
    now = 0.5;
    try {
      if (globalThis.localStorage?.getItem(KEY) === '0.05') now = 0.05;
    } catch {}
  }
  return now;
}
export function keepBurnPrecision(value: number): BurnPrecision {
  now = value === 0.05 ? 0.05 : 0.5;
  try {
    globalThis.localStorage?.setItem(KEY, String(now));
  } catch {}
  return now;
}
export const PRECISIONS: readonly (readonly [value: string, name: string])[] = [
  ['0.5', '±0.5 m/s（通常）'],
  ['0.05', '±0.05 m/s（精密）']
];
export const PRECISION_NAME = '噴射を止める精度',
  PRECISION_TIP =
    '残りΔvがこれより小さくなったら噴射を止めます。自動噴射にも、手動で噴射するときの自動停止にも効きます。次に作るマニューバにも使います';
