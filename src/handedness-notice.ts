// A/D of a rocket, J/L of the RCS and the sides of the navball were the wrong way round until 2026-12, and a
// rocket stood on the launch pad with W, not D, toward the east (pad-orientation.ts). Who has
// flown before is told once, at the first flight after the update; a newcomer learns them right from the start
// and is not told. Mounted by app.ts. No import-time side effects.
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {QUICK_SAVE_KEY} from './game-storage.js';
import {onInstrumentTick} from './instrument-tick.js';
export const TOLD_KEY = storageKey('handedness-told');
/** What a browser that has seen a flight keeps, besides the game itself. */
const FLIGHT_TRACES = [
  storageKey('vesselControlsFlights'),
  storageKey('vesselControlsCollapsed'),
  storageKey('flight-milestones'),
  QUICK_SAVE_KEY
];
type Read = Pick<Storage, 'getItem'>;
/** Read before the first flight of this visit leaves a trace of its own. */
export const hasFlightTraces = (storage: Read): boolean =>
  FLIGHT_TRACES.some(key => storage.getItem(key) !== null);
/**
 * Whether to tell now, and marks it as done either way: a newcomer's second flight is not an update to him.
 * `flown`: traces of earlier flights; `departures`: those of the world so far, the present one included.
 */
export function tellOnce(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  {flown, departures, resumed}: {flown: boolean; departures: number; resumed: boolean}
): boolean {
  if (storage.getItem(TOLD_KEY) !== null) return false;
  storage.setItem(TOLD_KEY, '1');
  return flown || departures > 1 || resumed;
}
export function mountHandednessNotice(hud: HTMLElement, body: HTMLElement = document.body): void {
  let flown = false,
    done = false,
    box: HTMLElement | null = null;
  try {
    flown = hasFlightTraces(localStorage);
  } catch {}
  const show = () => {
    const touch = body.classList.contains('touch'),
      line = document.createElement('b'),
      more = document.createElement('small'),
      close = document.createElement('button');
    box = document.createElement('div');
    box.id = 'handednessNotice';
    box.setAttribute('role', 'status');
    line.textContent = touch
      ? '左右の操作を直しました：← が左、→ が右。これから出発するロケットは → で東へ'
      : '左右の操作を直しました：A が左、D が右。これから出発するロケットは D で東へ';
    more.textContent = touch
      ? '東へは、これまでの ↑ に代わって → です。ロケットの姿勢・「RCS並進」・ナビボールの左右も、これまでと逆です。飛行機は同じです'
      : '東へは、これまでの W に代わって D です。ロケットの A/D・RCS並進の J/L・ナビボールの左右も、これまでと逆です。飛行機の A/D は同じです';
    close.textContent = 'わかった';
    close.onclick = () => {
      box?.remove();
      close.blur();
    };
    box.append(line, more, close);
    hud.append(box);
  };
  onInstrumentTick(() => {
    const f = state.flight;
    if (done || !f) return;
    done = true;
    try {
      if (
        tellOnce(localStorage, {
          flown,
          departures: state.parkedWorld?.history?.length ?? 0,
          resumed: f.time > 60
        })
      )
        show();
    } catch {
      // Without a storage nothing tells who has flown before, and it would come up at every visit.
    }
  });
}
