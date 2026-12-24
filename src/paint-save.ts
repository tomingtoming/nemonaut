// Saves that the build before this one can open. While the game runs all of a part's paint is one text (marks.ts,
// livery-plan.ts); an older build refuses a text it does not know, and with it the whole save. So whatever is written
// out keeps in `paint` only what that build reads, and carries the rest beside it in `paintMore`, a field that older
// builds pass over and keep. Every text that holds parts is written with saveText() and read with readSave().
// Pure; the texts are untrusted: a rest that does not fit is left out, the part stays.
import {isPaintId} from './paint.js';
import {FLOWN, MARKS} from './marks.js';

/** The livery's code up to its finish, how worn it is and what it is made of (livery-plan.ts). */
const WORN = /^(!?L1\|[a-z]{1,16}\|[0-9a-f]{18}\|[0-3]n?u?e?)((?:w\d{1,3})?(?:s[0-9a-d])?)\|/,
  FINISH = /^(!?L1\|[a-z]{1,16}\|[0-9a-f]{18}\|[0-3]n?u?e?)\|/,
  MORE = /^(\^[^*^]*\^)?(\*[^*]*\*)?((?:w\d{1,3})?(?:s[0-9a-d])?)$/;
/** A paint in two: what builds since the liveries came can read ('' for nothing), and the rest. */
export function dividePaint(paint: string): {paint: string; more: string} {
  const flown = FLOWN.exec(paint)?.[0] ?? '',
    after = paint.slice(flown.length),
    marks = MARKS.exec(after)?.[0] ?? '',
    livery = after.slice(marks.length),
    worn = WORN.exec(livery);
  return {
    paint: livery.replace(WORN, '$1|'),
    more: flown + marks + (worn?.[2] ?? '')
  };
}
/** The paint put together again; without a rest that is not one, or does not go with it. */
export function joinPaint(paint: string | undefined, more: unknown): string | undefined {
  if (typeof more !== 'string' || !more || more.length > 1200) return paint;
  const m = MORE.exec(more);
  if (!m) return paint;
  const [, flown = '', marks = '', wear] = m,
    livery = wear ? (paint ?? '').replace(FINISH, `$1${wear}|`) : (paint ?? ''),
    whole = flown + marks + livery;
  return isPaintId(whole) ? whole : paint;
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
function divided(_key: string, value: unknown): unknown {
  if (!isObject(value) || typeof value.paint !== 'string' || typeof value.type !== 'string') return value;
  const {paint, more} = dividePaint(value.paint);
  if (!more) return value;
  const {paint: _whole, paintMore: _old, ...part} = value;
  return {...part, ...(paint && {paint}), paintMore: more};
}
function joined(key: string, value: unknown): unknown {
  // A "__proto__" key in the text is dropped, never assigned.
  if (key === '__proto__') return undefined;
  if (!isObject(value) || !Object.hasOwn(value, 'paintMore')) return value;
  const {paintMore, ...part} = value,
    paint = joinPaint(typeof part.paint === 'string' ? part.paint : undefined, paintMore);
  return paint === undefined ? part : {...part, paint};
}
/** JSON of anything that holds parts, for a store or a file. */
export const saveText = (value: unknown, space?: number): string => JSON.stringify(value, divided, space);
// JSON.parse gives `any`, as everywhere a stored text is read; the caller names what it is checked as.
export const readSave = (text: string) => JSON.parse(text, joined);
