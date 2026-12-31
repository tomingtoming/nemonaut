// A test flight and the way back from it, as in KSP: whether the world can still be put back to what it was before the
// departure, which craft of the world belong to a departure of this visit, and what a flight has cost the design. Pure.
import {partsOf} from './gone.js';
import type {SavedWorld, WorldVessel} from './world-save.js';
import type {PracticeDesign} from './practice-session.js';
import type {FlightPart} from './core.js';
import type {AsidePiece} from './craft-apart.js';

/** The last departure of this session. */
export interface LastLaunch {
  /** The world just before it. */
  world: SavedWorld;
  /** The craft that left, and the hall it left from. */
  design: PracticeDesign & {bay?: string};
  /** What stood aside in the hall when it left. */
  aside: readonly AsidePiece[];
  /** Its parts in the flight. */
  partIds: ReadonlySet<string>;
  /** Its parts in the flight → those of the design. */
  origins: ReadonlyMap<string, string>;
  /** What the player has done to the world since that a return would undo behind his back; '' or a sentence. */
  since: string;
}
interface Vessel {
  parts: readonly {id: string}[];
  detached?: readonly Vessel[];
}
const holds = (v: Vessel, ids: ReadonlySet<string>): boolean =>
  partsOf(v).some(p => ids.has(p.id)) || !!v.detached?.some(d => holds(d, ids));
/** Whether the flight is that departure, or a piece of it is there. */
export const isTheTest = (f: Vessel | null | undefined, last: Pick<LastLaunch, 'partIds'> | null): boolean =>
  !!f && !!last && holds(f, last.partIds);
/** Why the world before the departure cannot be had back; '' when it can. */
export function revertRefusal(f: Vessel | null | undefined, last: LastLaunch | null): string {
  if (!last) return 'ページを開きなおしたので、出発の前の状態は残っていません';
  if (!isTheTest(f, last)) return 'この飛行のあとに別の機体が出発したので、もう戻せません';
  return last.since;
}
/** The craft flown in place of the test: a return would take back what is done with it. */
export function noteSince(last: LastLaunch | null, ids: readonly {id: string}[], sentence: string): void {
  if (last && !last.since && !ids.some(p => last.partIds.has(p.id))) last.since = sentence;
}
/**
 * The craft and pieces of the departures of this visit (`launches`: the parts of each) that make room for another when
 * `blockers` stand in its way: those of the same departures that are still at the place, not what flies far away or is
 * on its way round. Null when one of the blockers came otherwise: that is no old test.
 */
export function oldTests(
  vessels: readonly WorldVessel[],
  blockers: readonly string[],
  launches: readonly ReadonlySet<string>[],
  near: (v: WorldVessel) => boolean
): WorldVessel[] | null {
  const from = new Set<ReadonlySet<string>>();
  for (const id of blockers) {
    const v = vessels.find(v => v.vesselId === id),
      launch = v && launches.find(ids => holds(v, ids));
    if (!launch) return null;
    from.add(launch);
  }
  return blockers.length
    ? vessels.filter(v => blockers.includes(v.vesselId) || (near(v) && [...from].some(ids => holds(v, ids))))
    : null;
}
/** The parts of the design that the flight has lost to a failure: broken, or torn off with what they hung on. */
export function lostParts(
  f: {
    failureEvents: readonly {partId: string}[];
    detached: readonly {
      vesselName: string;
      parts: readonly {id: string}[];
      failureEvents: readonly {partId: string}[];
    }[];
  },
  origins: ReadonlyMap<string, string>
): string[] {
  const ids = [
    ...[f, ...f.detached].flatMap(v => v.failureEvents.map(e => e.partId)),
    ...f.detached.filter(v => tornOff(v.vesselName)).flatMap(v => v.parts.map(p => p.id))
  ];
  return [...new Set(ids.flatMap(id => origins.get(id) ?? []))];
}
/** A piece that broke away, by the name the break gave it (fracture.ts). */
export const tornOff = (name: string | null | undefined): boolean =>
  / \/ (?:分裂|残骸) \d+$/.test(name ?? '');

/** Beside the middle by this much (m) a part is one of the left or of the right. */
const BESIDE = 0.12;
/**
 * A part of a design in words: its side, its name, a number where there are several of them, and what it hangs on. `name`
 * says what a part is called.
 */
export function placeOfPart(
  id: string,
  parts: readonly FlightPart[],
  name: (p: FlightPart) => string
): string | null {
  const p = parts.find(q => q.id === id);
  if (!p) return null;
  // (+X is to the pilot's left, command-frame.ts.)
  const side = (q: FlightPart) => (q.p[0] > BESIDE ? '左の' : q.p[0] < -BESIDE ? '右の' : ''),
    alike = parts.filter(q => name(q) === name(p) && side(q) === side(p)),
    parent = parts.find(q => q.id === p.parent);
  return (
    side(p) +
    name(p) +
    (alike.length > 1 ? ' ' + (alike.indexOf(p) + 1) : '') +
    (parent ? '（' + name(parent) + '）' : '')
  );
}
