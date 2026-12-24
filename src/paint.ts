// What a part's `paint` may hold, and painting parts. Pure data (no three.js, no DOM). A part wears a livery as a
// code (livery-plan.ts); no code, or one this build does not know (the ids of the old colour schemes), is the
// design that suits its craft.
import {liveryCode, readLivery, type Livery} from './livery-plan.js';
import {readFlown} from './flown.js';
import {liveryIn, overLivery, readMarks} from './marks.js';

/** What a livery may paint a surface as; surfaces without a role (bare metal, glass, rubber) are never painted. */
export type PaintRole = 'body' | 'accent' | 'trim' | 'foil';
/** A paint a save may carry: short text. Whether this build can read it is a separate matter. */
export const isPaintId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value !== '' &&
  value.length <= 1260 &&
  readMarks(value) !== null &&
  (!value.startsWith('^') || readFlown(value) !== null) &&
  liveryIs(liveryIn(value));
const liveryIs = (code: string | undefined): boolean =>
  code === undefined || (code.length <= 420 && (/^[a-z0-9-]{1,24}$/.test(code) || readLivery(code) !== null));
/** The parts with the whole craft in one livery; parts with paint of their own keep it. Returns copies. */
export function paintCraft<P extends {paint?: string}>(parts: readonly P[], livery: Livery): P[] {
  const paint = liveryCode(livery);
  return parts.map(p => (readLivery(p.paint)?.own ? p : {...p, paint: overLivery(paint, p.paint)}));
}
/** The parts with `ids` in a livery of their own; null gives them back to the craft's. Returns copies. */
export function paintParts<P extends {id: string; paint?: string}>(
  parts: readonly P[],
  ids: ReadonlySet<string>,
  livery: Livery | null
): P[] {
  // Back to the craft's: what a neighbour without paint of its own wears.
  const common = liveryIn(parts.find(p => readLivery(p.paint)?.own === false)?.paint);
  return parts.map(p => {
    if (!ids.has(p.id)) return p;
    const copy = {...p},
      paint = overLivery(livery ? liveryCode(livery, true) : common, p.paint);
    if (paint === undefined) delete copy.paint;
    else copy.paint = paint;
    return copy;
  });
}
