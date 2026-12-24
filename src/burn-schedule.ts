// All fixed maneuver nodes reserve 60 seconds for attitude and manual input.
import {Vector3} from 'three';
import {referenceBody} from './celestial.js';
import {named} from './body-names.js';
// The dedicated transfer trial retains its existing 15-second warning.
export type BurnKind = 'transfer' | 'departure' | 'capture' | 'return' | 'maneuver';
export interface PlannedBurn {
  kind: BurnKind;
  label: string;
  time: number;
  margin: number;
}
export interface PendingBurn extends PlannedBurn {
  cutoff: number;
  overdue: boolean;
}
export interface BurnScheduleVessel {
  universalTime: number;
  time: number;
  transferGuide?: {firstBurnTime: number | null; startTime: number} | null;
  maneuver?: {
    complete?: boolean;
    departure?: unknown;
    capture?: unknown;
    position?: readonly number[];
    returnPlan?: unknown;
    universalTime?: number | null;
    time: number;
  } | null;
}
/** The body a capture is burnt about: where its burn stands then. */
const bodyOfCapture = ({capture, position}: {capture?: unknown; position?: readonly number[]}) =>
  capture && typeof capture === 'object' && 'midTime' in capture && position
    ? referenceBody(new Vector3(...position), Number(capture.midTime))
    : null;
/** The moon a departure names (maneuver-node.ts); undefined for the first one. */
const moonOf = (departure: unknown): string | undefined =>
  departure && typeof departure === 'object' && 'body' in departure && typeof departure.body === 'string'
    ? departure.body
    : undefined;
export function pendingBurns(v: BurnScheduleVessel): PendingBurn[] {
  const list: PlannedBurn[] = [],
    node = v.maneuver;
  if (v.transferGuide?.firstBurnTime === null)
    list.push({kind: 'transfer', label: 'モナカ遷移練習', time: v.transferGuide.startTime, margin: 15});
  if (node && !node.complete) {
    const kind = node.departure
      ? 'departure'
      : node.capture
        ? 'capture'
        : node.returnPlan
          ? 'return'
          : 'maneuver';
    list.push({
      kind,
      label: {
        departure:
          moonOf(node.departure) === 'planet' ? '母星帰還' : named('モナカ遷移', moonOf(node.departure)),
        capture: named('モナカ捕獲', bodyOfCapture(node)),
        return: '母星帰還',
        maneuver: 'マニューバ'
      }[kind],
      time: node.universalTime ?? v.universalTime + node.time - v.time,
      margin: 60
    });
  }
  return list
    .map(b => ({...b, cutoff: b.time - b.margin, overdue: b.time < v.universalTime}))
    .sort((a, b) => a.cutoff - b.cutoff);
}
