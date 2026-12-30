// The craft as they left the hall. What a part looks like, its material, its lettering and fittings, the skin that runs on into
// its neighbour, comes from the whole craft it was built into; stages go, craft dock, and a flight is loaded in which only the
// last of it is left. So every craft that takes off is remembered whole, by the names of its parts, and a save carries what is
// gone of it. It only tells how things look: nothing here is flown, and what is no craft in a save is passed over.
import type {FlightPart} from './core.js';
import {readLivery} from './livery-plan.js';
import {FLOWN} from './marks.js';
import {saveText} from './paint-save.js';

export interface Built {
  /** All its parts in their order, where they were; clean, in the paint they left in. */
  readonly parts: readonly FlightPart[];
  readonly byId: ReadonlyMap<string, FlightPart>;
}
/** What of a part its look depends on; the stage it fires in and its switches do not count. */
const LOOKS = [
  'id',
  'type',
  'p',
  'r',
  'parent',
  'attachment',
  'shape',
  'symmetryGroup',
  'symmetryFrame',
  'referenceDirection',
  'paint'
] as const;
type Seen = Pick<FlightPart, (typeof LOOKS)[number]>;
const clean = (paint: string | undefined): string | undefined => paint?.replace(FLOWN, '') || undefined;
/** A part where it stood in its own craft, whatever docking has done with it since (docking.ts paintPose). */
function seen(part: FlightPart): Seen {
  const {paintPose} = part,
    kept = paintPose?.length === 6 ? paintPose : [...part.p, ...part.r],
    [x, y, z, a, b, c] = kept,
    own: Seen = {
      ...{id: part.id, type: part.type, p: [x, y, z], r: [a, b, c], parent: part.parent, shape: part.shape}
    };
  if (part.attachment) own.attachment = part.attachment;
  if (part.symmetryGroup !== undefined) own.symmetryGroup = part.symmetryGroup;
  if (part.symmetryFrame) own.symmetryFrame = part.symmetryFrame;
  if (part.referenceDirection !== undefined) own.referenceDirection = part.referenceDirection;
  const paint = clean(part.paint);
  if (paint) own.paint = paint;
  return own;
}
/** In one order, whatever way it was made. */
const text = (p: Seen): string => JSON.stringify(LOOKS.map(key => p[key] ?? null));

const known = new Map<string, Built>(),
  /** Parts remembered at most: the craft that were flown first go first. */
  MOST = 8000;
/** Remembers a craft that takes off, whole. */
export function rememberBuilt(parts: readonly FlightPart[]): void {
  const own = parts.map((p): FlightPart => structuredClone({...seen(p), stage: 0})),
    built: Built = {parts: own, byId: new Map(own.map(p => [p.id, p]))};
  for (const p of own) {
    known.delete(p.id);
    known.set(p.id, built);
  }
  for (const id of known.keys()) {
    if (known.size <= MOST) break;
    known.delete(id);
  }
}
/** The craft a part was built into; undefined where nobody knows. */
export const builtOf = (id: string): Built | undefined => known.get(id);

/** One craft in a save: the parts that are still about by their names, the others as they were; `paint`: what most of them wear. */
export interface SavedBuilt {
  paint?: string;
  parts: (string | Partial<Seen>)[];
}
/** Characters all of them may take in a save: rather an upper stage in new paint than a flight that cannot be saved. */
const ROOM = 400000;
/** What a save of these vessels has to carry so that all of them look the same again. */
export function savedBuilts(vessels: readonly (readonly FlightPart[])[]): SavedBuilt[] {
  const about = new Map(vessels.flat().map(p => [p.id, p])),
    whole = new Set(
      vessels.flatMap(parts => {
        const built = known.get(parts[0]?.id ?? '');
        return built &&
          built.parts.length === parts.length &&
          built.parts.every((p, i) => parts[i].id === p.id && text(seen(parts[i])) === text(p))
          ? [built]
          : [];
      })
    ),
    saved: SavedBuilt[] = [];
  let room = ROOM;
  for (const built of new Set([...about.keys()].flatMap(id => known.get(id) ?? []))) {
    // (A craft that flies as it was built tells it by itself.)
    if (whole.has(built)) continue;
    const {paint} = built.parts[0],
      one: SavedBuilt = {
        ...(paint && {paint}),
        parts: built.parts.map(p => {
          const now = about.get(p.id);
          if (now && text(seen(now)) === text(p)) return p.id;
          const {paint: own, ...rest} = seen(p);
          return own === paint ? rest : {...rest, paint: own ?? ''};
        })
      };
    room -= saveText(one).length;
    if (room < 0) break;
    saved.push(structuredClone(one));
  }
  return saved;
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/**
 * Remembers the craft of a loaded save: `vessels` as they fly, `saved` what it carried for them, unchecked; `check` is the game's
 * own test of a craft, given as JSON. Who is remembered already stays as he is. A craft nobody tells of counts as whole as it stands, if it
 * wears what it took off in.
 */
export function restoreBuilts(
  saved: readonly unknown[],
  vessels: readonly (readonly FlightPart[])[],
  check: (parts: string) => readonly FlightPart[]
): void {
  const about = new Map(vessels.flat().map(p => [p.id, p])),
    unknown = () => vessels.some(parts => parts.some(p => !known.has(p.id)));
  if (!unknown()) return;
  for (const one of saved.slice(0, 200)) {
    if (!isObject(one) || !Array.isArray(one.parts) || one.parts.length > 400) continue;
    try {
      const parts = one.parts.map((entry: unknown) => {
        const now = typeof entry === 'string' ? about.get(entry) : undefined;
        if (now) return {...seen(now), stage: 0};
        if (!isObject(entry)) throw Error('part');
        const {paint = one.paint, ...rest} = entry;
        return {...rest, stage: 0, ...(paint ? {paint} : {})};
      });
      const craft = check(JSON.stringify(parts));
      if (craft.some(p => about.has(p.id) && !known.has(p.id))) rememberBuilt(craft);
    } catch {
      // No craft: whatever stands of it is dressed by itself.
    }
  }
  for (const parts of vessels)
    if (parts.every(p => !known.has(p.id) && readLivery(p.paint)?.frame)) rememberBuilt(parts);
}
/** For tests: what a page that is loaded anew knows. */
export function forgetBuilts(): void {
  known.clear();
}
