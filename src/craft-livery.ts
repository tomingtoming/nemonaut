// What the parts of a craft wear: its livery, measured and laid out on it as it stands, or frozen as it took off.
// Pure (vector maths of three.js only).
import {rememberBuilt} from './as-built.js';
import {marksOf, overLivery} from './marks.js';
import type {Part} from './catalog.js';
import {USUAL_WEAR, lettersOf, liveryCode, readLivery, type Livery, type LiveryFrame} from './livery-plan.js';
import {lettered, liveryScheme} from './livery-schemes.js';
import {builtLivery, likeCraft} from './skin-stuff.js';
import {craftLivery, measureCraft, unpainted} from './livery-frame.js';
import {CraftSurfaces, layingMarks, layoutMarks, type Terrain} from './livery-layout.js';
import {fitting, layoutDetails, windowsAhead, type CraftDetails} from './livery-details.js';
import type {DetailStyle, SkinDetailPatch} from './skin-details.js';

/**
 * What was found out about the last few craft, by what they are made of: a craft is laid out once, not again when it
 * is drawn anew, painted, undone, or taken to the runway, where its parts get new names.
 */
interface Known {
  /** Goes by the parts' names, and holds for a craft with the same ones. */
  ids: string;
  terrain: Terrain;
  marks: Map<string, LiveryFrame>;
  /** The fittings of each part, in the order of the parts. */
  details: Map<string, (readonly SkinDetailPatch[] | undefined)[]>;
}
const known = new Map<string, Known>();
const ownStuff = (p: Part) => {
  const own = readLivery(p.paint);
  return own?.own ? [own.livery.scheme, own.livery.stuff] : 0;
};
/** Keeps what `make` gives under `key`, and the last `most` of them. */
function kept<V>(store: Map<string, V>, key: string, most: number, make: () => V): V {
  const value = store.get(key) ?? make();
  store.delete(key);
  store.set(key, value);
  for (const oldest of store.keys()) {
    if (store.size <= most) break;
    store.delete(oldest);
  }
  return value;
}
function about(parts: readonly Part[]): Known {
  const at = new Map(parts.map((p, i) => [p.id, i])),
    ids = parts.map(p => p.id).join(' '),
    craft = kept(
      known,
      JSON.stringify(
        parts.map(p => [
          p.type,
          p.p,
          p.r,
          at.get(p.parent ?? '') ?? -1,
          p.attachment?.mode,
          p.shape,
          marksOf(p),
          // (What it is made of decides whether one letters on it.)
          ownStuff(p)
        ])
      ),
      6,
      (): Known => ({ids, terrain: {taken: new Map()}, marks: new Map(), details: new Map()})
    );
  if (craft.ids !== ids) Object.assign(craft, {ids, terrain: {taken: new Map()}});
  return craft;
}
const surfaces = (parts: readonly Part[], livery: Livery, {terrain}: Known) =>
  new CraftSurfaces(parts, livery, (terrain.measured ??= measureCraft(parts)), terrain);
/** Lane D: the skins of a craft with what is known of them already. */
export const surfacesOf = (parts: readonly Part[], livery: Livery): CraftSurfaces =>
  surfaces(parts, livery, about(parts));
/** What the places of marks and fittings depend on: all of a livery but its wear. */
const layoutKey = (livery: Livery, frame: LiveryFrame | null = null): string =>
  liveryCode({...livery, wear: USUAL_WEAR}, false, frame);
/** The frame of a craft with the marks of a livery in their places. */
export function laidOut(parts: readonly Part[], livery: Livery): LiveryFrame {
  const craft = about(parts);
  return kept(craft.marks, layoutKey(livery), 8, () => {
    const hull = surfaces(parts, livery, craft);
    return {...hull.measured.frame, marks: layoutMarks(hull)};
  });
}
/** What a skin carries goes with the way it is built: the kind of craft its design is made for. */
export function detailStyle({scheme}: Livery): DetailStyle {
  const {kind} = liveryScheme(scheme);
  return kind === 'jet' || kind === 'transport' ? 'aircraft' : kind;
}
/**
 * Its frame with the marks of what it looked like before, while the new ones have not been laid out; else null. (Lane D: with
 * its own marks where those are known and only its fittings are not: an edit had come between the two.)
 */
export function provisional(parts: readonly Part[], livery: Livery, before: LiveryFrame): LiveryFrame | null {
  const craft = about(parts),
    known = craft.marks.get(layoutKey(livery));
  if (known) return craft.details.has(detailStyle(livery) + layoutKey(livery, known)) ? null : {...known};
  return {...(craft.terrain.measured ??= measureCraft(parts)).frame, marks: before.marks};
}
/** Lays a craft out a step at a time and remembers it, so that laidOut() and fitted() have it at hand. */
export function* layingOut(
  parts: readonly Part[],
  livery: Livery,
  style: DetailStyle
): Generator<void, void> {
  const craft = about(parts),
    hull = surfaces(parts, livery, craft);
  yield;
  const marks = yield* layingMarks(hull),
    frame = {...hull.measured.frame, marks};
  kept(craft.marks, layoutKey(livery), 8, () => frame);
  const details = yield* fitting(hull, marks, style);
  kept(craft.details, style + layoutKey(livery, frame), 8, () => parts.map(p => details.get(p.id)));
}
/** Lane D: what a craft wears as it stands, found a step at a time; craftDress() and fitted() then have it at hand. */
export function* dressing(parts: readonly Part[], craftName: string): Generator<void, CraftDress> {
  const measured = (all: readonly Part[]): LiveryFrame =>
      (about(all).terrain.measured ??= measureCraft(all)).frame,
    {livery} = craftDress(parts, true, craftName, measured);
  yield;
  yield* layingOut(parts, livery, detailStyle(livery));
  return craftDress(parts, true, craftName);
}
/** The few fittings a ship has on low (lane B): nothing has to be laid out for them. */
export const fewFittings = (parts: readonly Part[], livery: Livery): CraftDetails =>
  windowsAhead(surfaces(parts, livery, about(parts)));
/** The fittings of a craft in a livery whose marks have been laid out. */
export function fitted(
  parts: readonly Part[],
  {livery, frame}: CraftDress,
  style: DetailStyle
): CraftDetails {
  const craft = about(parts),
    lists = kept(craft.details, style + layoutKey(livery, frame), 8, () => {
      const details = layoutDetails(surfaces(parts, livery, craft), frame.marks ?? [], style);
      return parts.map(p => details.get(p.id));
    });
  return new Map(
    parts.flatMap((p, i): [string, readonly SkinDetailPatch[]][] => {
      const list = lists[i];
      return list ? [[p.id, list]] : [];
    })
  );
}
/**
 * What each part of a craft wears: the code of its livery and the frame it hangs in. `measured`: a craft in the
 * workshop, measured as it stands; in flight the frame that was frozen at take-off counts.
 */
export interface CraftDress {
  livery: Livery;
  frame: LiveryFrame;
  of(p: {paint?: string}): {livery: Livery; frame: LiveryFrame};
}
export function craftDress(
  parts: readonly Part[],
  measured: boolean,
  craftName = '',
  layOut: (parts: readonly Part[], livery: Livery) => LiveryFrame = laidOut
): CraftDress {
  const common = craftLivery(parts),
    letters = lettersOf(craftName),
    named = (l: Livery): Livery => lettered(l, letters),
    livery = builtLivery(named(common?.livery ?? unpainted(parts)), parts),
    // (The craft's own before that of a ship within it, whose paint comes first where it was built first.)
    own =
      (!measured && (common?.frame ?? parts.map(p => readLivery(p.paint)?.frame).find(f => f))) ||
      layOut(parts, livery);
  return {
    livery,
    frame: own,
    of(p) {
      const worn = readLivery(p.paint);
      return {
        livery: worn && (worn.own || !measured) ? likeCraft(named(worn.livery), livery) : livery,
        // Lane F: a part of a ship within the craft may bring the frame of that ship along with paint of its own.
        frame: ((!measured || worn?.own) && worn?.frame) || own
      };
    }
  };
}
/** The parts of a craft that takes off: every one carries its livery and the frame, whatever becomes of it, and the whole is remembered (as-built.ts). */
export function frozenLivery<P extends Part>(parts: readonly P[], craftName: string): P[] {
  if (!parts.length) return [];
  const dress = craftDress(parts, true, craftName);
  const frozen = parts.map(p => {
    const {livery, frame} = dress.of(p);
    return {
      ...p,
      paint: overLivery(liveryCode(livery, readLivery(p.paint)?.own ?? false, frame), p.paint)
    };
  });
  rememberBuilt(frozen);
  return frozen;
}
