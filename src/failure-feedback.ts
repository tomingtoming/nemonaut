import {tornOff} from './test-flight.js';
import type {Shaped} from './shape.js';
import {fleet} from './fleet.js';
import {spec} from './catalog.js';
import {failureCaption, type FailureEvent} from './failure-events.js';
/** A vessel tree carrying recorded failure events (the root also carries the clock). */
export interface FailureFleet {
  detached: FailureFleet[];
  failureEvents?: readonly FailureEvent[];
  universalTime: number;
  /** Seconds since it set out. */
  time?: number;
  parts?: readonly Shaped[];
  vesselName?: string | null;
}
/** An event with whose damage it is: '' for the craft being flown. */
export interface FailureRecord extends FailureEvent {
  owner?: string;
}
/** The vessels that were in the world when the flown craft set out (or was taken over), by craft. */
const strangers = new WeakMap<FailureFleet, WeakSet<FailureFleet>>();
/** The vessels that were there when the craft was at its start: nothing of theirs is this craft's damage. */
const earlier = new WeakSet<FailureFleet>();
/** How long after the start (s) the fleet met is still that of before it. */
const AT_START = 1;
/** Marks who is there before the flight begins: wreckage of an earlier one does not belong to this craft. */
export function meetFleet(f: FailureFleet): void {
  if (strangers.has(f)) return;
  const others = fleet(f).filter(v => v !== f);
  strangers.set(f, new WeakSet(others));
  if (f.time !== undefined && f.time < AT_START) for (const v of others) earlier.add(v);
}
export const isStranger = (v: FailureFleet, f: FailureFleet): boolean => !!strangers.get(f)?.has(v);
/** What the vessel `v` of the fleet of `f` is called beside its damage. */
export const failureOwner = (v: FailureFleet, f: FailureFleet): string =>
  v === f
    ? ''
    : isStranger(v, f) || v.parts?.some(p => spec(p)?.control)
      ? 'ほかの機体'
      : tornOff(v.vesselName)
        ? 'はずれた部分'
        : '切り離した段';
/** Damage of a flight before this one: of a vessel that was there already, or from before this craft set out. */
const ofBefore = (v: FailureFleet, e: FailureEvent, f: FailureFleet): boolean =>
  v !== f &&
  ((isStranger(v, f) && earlier.has(v)) || (f.time !== undefined && e.time < f.universalTime - f.time));
export function failureHistory(f: FailureFleet | null | undefined): FailureRecord[] {
  return f
    ? [
        ...new Map(
          fleet(f)
            // The flown craft last: damage from before a separation is recorded with both.
            .reverse()
            .flatMap(v =>
              (v.failureEvents ?? [])
                .filter(e => !ofBefore(v, e, f))
                .map(e => ({...e, owner: failureOwner(v, f)}))
            )
            .map((e): [string, FailureRecord] => [e.id, e])
        ).values()
      ]
        .sort((a, b) => b.time - a.time)
        .slice(0, 64)
    : [];
}
/** `part`: which part it was, in words (test-flight.ts placeOfPart). */
export function failureDetail(e: FailureRecord, part?: string | null): string {
  return (
    `UT ${e.time.toFixed(1)} · ` +
    (e.owner ? e.owner + '：' : '') +
    `${failureCaption(e, part)} · ` +
    (e.cause === 'thermal' ? `${Math.round(e.temperature)} K` : `${e.speed.toFixed(1)} m/s`)
  );
}
// New roots include restored saves: seed silently, never replay their old events.
export class FailureAudioCursor {
  declare root: FailureFleet | null | undefined;
  declare seen: Set<string>;
  declare time: number;
  constructor() {
    this.root = null;
    this.time = 0;
    this.seen = new Set();
  }
  update(f: FailureFleet | null | undefined, paused = false): FailureEvent[] {
    const history = failureHistory(f),
      now = f?.universalTime ?? 0;
    if (f !== this.root || now < this.time) {
      this.root = f;
      this.time = now;
      this.seen = new Set(history.map(e => e.id));
      return [];
    }
    const fresh = history.filter(
      e => !this.seen.has(e.id) && e.time >= this.time && e.time <= now && now - e.time < 0.5
    );
    this.seen = new Set(history.map(e => e.id));
    this.time = now;
    return paused ? [] : fresh.slice(0, 4);
  }
}
export interface FailureLogHelp {
  /** Which part of the design an event speaks of, in words; null when that is not known. */
  place(partId: string): string | null;
  /** The way to the hall, where the broken parts are shown. */
  mend(): void;
}
/** The flown craft first, then what it has lost and dropped; in both the latest first. */
export const ownFirst = (events: readonly FailureRecord[]): FailureRecord[] => [
  ...events.filter(e => !e.owner),
  ...events.filter(e => e.owner)
];
export function mountFailureLog(
  parent: ParentNode,
  {place, mend}: FailureLogHelp = {place: () => null, mend: () => {}}
): {update(f: FailureFleet | null | undefined): void} {
  const panel = document.createElement('details'),
    summary = document.createElement('summary'),
    list = document.createElement('ol'),
    fix = document.createElement('button');
  fix.type = 'button';
  fix.textContent = '組立棟でこわれた所を見る';
  fix.onclick = mend;
  panel.id = 'failureLog';
  panel.hidden = true;
  panel.append(summary, list, fix);
  parent.append(panel);
  let key = '';
  return {
    update(f: FailureFleet | null | undefined) {
      const events = ownFirst(failureHistory(f)),
        next = events.map(e => e.id + e.owner).join('|');
      panel.hidden = !events.length;
      if (next === key) return;
      key = next;
      summary.textContent = `損傷記録 · ${events.length}`;
      list.replaceChildren(
        ...events.map((e, i) => {
          const row = document.createElement('li');
          row.textContent = failureDetail(e, place(e.partId));
          row.classList.toggle('dropped', !!e.owner);
          row.classList.toggle('first', !!e.owner && i > 0 && !events[i - 1].owner);
          return row;
        })
      );
    }
  };
}
