// The player's side of automatic time warp (auto-warp.ts): one setting, remembered across sessions, shown
// as a checkbox next to the warp control and in each autopilot window, and the note that the player
// changed the warp by hand. No import-time side effects.
import {storageKey} from './app-id.js';
import {autoWarpIdle, decideAutoWarp, type AutoWarpInput, type AutoWarpMemory} from './auto-warp.js';

const KEY = storageKey('auto-warp');
let enabled: boolean | null = null,
  memory: AutoWarpMemory = autoWarpIdle(),
  manual = false;
const boxes = new Set<HTMLInputElement>();
/** The setting: off until the player ticks it. */
export function autoWarpEnabled(): boolean {
  if (enabled === null) {
    enabled = false;
    try {
      enabled = localStorage.getItem(KEY) === '1';
    } catch {}
  }
  return enabled;
}
export function setAutoWarp(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {}
  // Ticking it again takes the warp back from a change by hand.
  memory = {...memory, suspended: false};
  for (const box of boxes) if (box.isConnected) box.checked = on;
  for (const box of boxes) if (!box.isConnected) boxes.delete(box);
}
/** A checkbox for the one shared setting; every copy follows the others. */
export function autoWarpToggle(root: Document): HTMLLabelElement {
  const label = root.createElement('label'),
    box = root.createElement('input');
  label.className = 'autoWarp';
  label.title =
    '自動運転が待つだけの間（噴射・遠点までの慣性飛行、降下）は時間倍率を自動で上げ、手前で1倍へ戻します';
  box.type = 'checkbox';
  box.checked = autoWarpEnabled();
  box.onchange = () => {
    setAutoWarp(box.checked);
    box.blur();
  };
  boxes.add(box);
  label.append(box, '自動で時間加速');
  return label;
}
/** Puts the checkbox after the warp control and listens for changes of the warp by hand. */
export function mountAutoWarp(root: Document): void {
  const warp = root.querySelector('#warp'),
    home = warp?.closest('label');
  if (!warp || !home) throw Error('画面要素が見つかりません: #warp');
  const toggle = autoWarpToggle(root);
  toggle.id = 'autoWarpToggle';
  home.after(toggle);
  // The list, its stepper and the warp keys all report a change by the player as this event; the game
  // sets the value without one.
  warp.addEventListener('change', () => {
    manual = true;
  });
}
/** One frame of the controller: the warp to select and the status text (null: leave as it is). */
export function stepAutoWarp(input: Omit<AutoWarpInput, 'enabled' | 'manual'>): {
  warp: number | null;
  status: string | null;
} {
  const decision = decideAutoWarp(memory, {...input, enabled: autoWarpEnabled(), manual});
  manual = false;
  memory = decision.memory;
  return decision;
}
