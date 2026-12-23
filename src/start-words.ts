// The button that starts the automatic burn, by the words it has at this moment, for every text that sends the
// player to it: one plan or several, before its time or late, begun and stopped, the form of a new plan open
// over it. The buttons themselves are in chain-panel.ts and map-planner.ts, and their words follow the same rules.
import {burnFlying} from './autopilot-status.js';
import type {Flight} from './core.js';
import {chainOf, planNumber} from './maneuver-chain.js';
import {maneuverOverdue, maneuverUntouched} from './maneuver-node.js';
import {nodeTiming} from './node-timing.js';
/** Its words; '' while there is nothing to burn. `forming`: the planner's form is open. */
export function startLabel(f: Flight, forming = false): string {
  const node = f.maneuver && !f.maneuver.complete ? f.maneuver : null,
    {later} = chainOf(f),
    untouched = !!node && maneuverUntouched(node);
  if (!node && !later.length) return '';
  // The list with its buttons stands over several plans, and over the form also over one.
  if (planNumber(f).total > 1 || later.length || forming) {
    const late = untouched && !node.onAlignment && node.universalTime < f.universalTime,
      alone = (f.maneuver ? 1 : 0) + later.length < 2;
    return late
      ? alone
        ? '今すぐ噴射'
        : '今すぐ噴射して続ける'
      : alone
        ? '次のマニューバを実行'
        : 'すべて実行';
  }
  if (!node) return '';
  if (!untouched) return '残りを噴射';
  const ignition = node.onAlignment ? null : nodeTiming(f)?.ignitionIn;
  return maneuverOverdue(node, f.universalTime) || (ignition ?? 0) < 0 ? '今すぐ噴射' : '実行開始';
}
/** The next step has its plan: what is left is to burn it, or it is being burnt. */
export function plannedWords(f: Flight, forming = false): string {
  if (burnFlying()) return '自動噴射を実行中です。止めるときは「停止」';
  const label = startLabel(f, forming);
  return label && 'マニューバはできています。「マニューバ」の「' + label + '」で自動噴射します';
}
