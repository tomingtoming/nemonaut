// Where the craft starts from, beside the button that starts it: the same choice as 「開始地点」 in the 機体 panel. A ship
// is offered the sea and an aircraft the runway by themselves, until the player has chosen. No import-time side effects.
import {spec, type Part} from './catalog.js';
import {updateDepartureButton} from './departure-mode.js';
import {state} from './app-state.js';
import {$} from './ui-common.js';

/** Short words for the places of an ordinary departure; the practice places keep their own. */
const SHORT: Readonly<Record<string, string>> = {land: '発射台', runway: '滑走路', water: '海'};
/** The player's own choice, for the craft on the stand; null while it follows the craft. */
let chosen: string | null = null;
export type Ground = 'land' | 'runway' | 'water';
/** The place a craft is made for; null when it says nothing (a bare tank). */
export function placeFor(parts: readonly Pick<Part, 'type' | 'shape'>[]): Ground | null {
  const has = (test: (d: ReturnType<typeof spec>) => boolean) => parts.some(p => test(spec(p))),
    rockets = has(d => d.thrustMedium === 'independent');
  // (A capsule's float bags or a flying boat's do not make it a ship: a hull, and nothing that flies it.)
  if (has(d => d.cat === '船舶') && !rockets && !has(d => d.thrustMedium === 'air')) return 'water';
  if (has(d => !!d.wheel) && has(d => !!d.wing) && !rockets) return 'runway';
  return rockets ? 'land' : null;
}
const select = () => document.querySelector<HTMLSelectElement>('#startPlace');
function set(place: string) {
  $('#environment', 'select').value = place;
  updateDepartureButton(document, place);
}
/** The craft has changed: unless the player has chosen, its start goes with it. Practice places are never left. */
export function followStart(): void {
  if (chosen !== null || state.flight || state.atCenter) return;
  const now = $('#environment', 'select').value,
    place = Object.hasOwn(SHORT, now) ? placeFor(state.parts) : null;
  if (place && place !== now) set(place);
}
/** Another craft stands there: the choice made for the last one does not count for it. */
export function forgetStart(): void {
  chosen = null;
}
export function mountStartPlace(): void {
  if (select()) return;
  const own = document.createElement('select'),
    all = $('#environment', 'select');
  own.id = 'startPlace';
  own.title = 'どこから始めるか';
  own.setAttribute('aria-label', '開始地点');
  for (const node of all.children) {
    const copy = node.cloneNode(true);
    own.append(copy);
  }
  for (const option of own.options) {
    // Room for a word or two: what the place is, without its figures.
    option.textContent = SHORT[option.value] ?? option.textContent.split(' / ')[0];
  }
  own.value = all.value;
  own.onchange = () => {
    chosen = own.value;
    all.value = own.value;
    all.dispatchEvent(new Event('change', {bubbles: true}));
    updateDepartureButton(document, own.value);
    own.blur();
  };
  all.addEventListener('change', () => {
    chosen = all.value;
    own.value = all.value;
  });
  $('#launch', 'button').before(own);
}
