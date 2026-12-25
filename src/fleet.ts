import type {Shaped} from './shape.js';
import {spec} from './catalog.js';
/** A vessel tree node: the separated vessels still flown alongside it. */
export interface FleetNode<V> {
  detached: V[];
}
/** The vessel fields canControl reads. */
export interface ControllableVessel {
  crashed?: boolean;
  parts: readonly Shaped[];
}
export function fleet<V extends FleetNode<V>>(root: V): V[] {
  return [root, ...root.detached.flatMap(fleet)];
}
/** Why a vessel cannot be piloted (selectVessel's refusal, also shown where the switch is offered). */
export const CONTROL_REFUSAL = '制御装置のない機体・損傷した機体は操縦できません';
export function canControl(vessel: ControllableVessel): boolean {
  return !vessel.crashed && vessel.parts.some(p => spec(p).control);
}
/** Someone sits in it: it has a cabin, cockpit or bridge, not only a probe core, and is not a wreck. */
export function crewed(vessel: ControllableVessel): boolean {
  return !vessel.crashed && vessel.parts.some(p => spec(p).control && p.type !== 'probe' && !spec(p).vault);
}
export function selectVessel<V extends FleetNode<V> & ControllableVessel>(root: V, target: V): V {
  const vessels = fleet(root);
  if (!vessels.includes(target)) throw Error('現在の飛行に含まれない機体です');
  if (!canControl(target)) throw Error(CONTROL_REFUSAL);
  if (root === target) return root;
  for (const vessel of vessels) vessel.detached = [];
  target.detached = vessels.filter(v => v !== target);
  return target;
}
