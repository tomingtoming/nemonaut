// Marks a player puts on a part by hand: a number, a name, words of their own, the flag, a roundel, a stripe, a
// warning sign. They belong to the part, in its own measures: they move, copy, stage and are saved with it. They
// travel in the part's `paint`, before the code of its livery: `*mark&mark*livery`. Pure data (three.js for the
// shapes only, no DOM); files are untrusted: whatever is not a mark of this build is refused.
import {coverRoom} from './skin-cover.js';
import {bodySkin, shellSkin, wingSkin, type BodySkin} from './shape-skin.js';
import type {PartShape, WingShape} from './shape.js';

export const MARK_KINDS = ['number', 'name', 'text', 'flag', 'roundel', 'stripe', 'warning'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
export interface Mark {
  kind: MarkKind;
  /** What it says; '' for a number or a name: the craft's own. */
  text: string;
  /**
   * Its middle. On a body: height along Y (m) and direction round it (radians from the top line toward +X). On a wing:
   * share of the span and of the chord. On a cover: height along Y and metres across from its middle line.
   */
  at: readonly [number, number];
  /** On a wing: its upper side (1) or its lower one (-1); on a fin one or the other. */
  side: 1 | -1;
  /** Direction it reads in, from +Y toward +X round the part or along the span (radians). */
  turn: number;
  /** Height of the letters, of the flag, or the width of a stripe (m). */
  size: number;
  /** Length of a stripe over its width. */
  long: number;
  /** 0 to 2 the livery's colours, 3 white, 4 black. */
  ink: number;
}
export const MOST_MARKS_ON_PART = 8,
  MARK_TEXT_LENGTH = 12,
  MARK_SIZE = [0.05, 4] as const,
  MARK_LONG = [1, 40] as const,
  MARK_INKS = 5;
const TAU = 2 * Math.PI,
  within = (v: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, v)),
  /** An angle from -pi to pi. */
  round = (a: number) => a - TAU * Math.floor((a + Math.PI) / TAU);
/** What a mark may say: one line, no control characters, at most twelve characters as a reader counts them. */
export function cleanMarkText(text: string): string {
  return Array.from(text.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' '))
    .slice(0, MARK_TEXT_LENGTH)
    .join('')
    .trimStart();
}
const PACK: Record<string, string> = {'%': '%25', '&': '%26', '*': '%2A', '|': '%7C'},
  pack = (text: string) => text.replace(/[%&*|]/g, c => PACK[c]),
  unpack = (text: string) =>
    text.replace(/%(25|26|2A|7C)/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
  MARK =
    /^([0-6])\.(-?\d{1,6})\.(-?\d{1,6})\.([01])\.(-?\d{1,4})\.(\d{1,4})\.(\d{1,3})\.([0-4])\.([^&*|\p{C}]{0,36})$/u;
function markCode(m: Mark): string {
  return [
    MARK_KINDS.indexOf(m.kind),
    Math.round(m.at[0] * 1000),
    Math.round(m.at[1] * 1000),
    m.side > 0 ? 1 : 0,
    Math.round((round(m.turn) * 180) / Math.PI),
    Math.round(m.size * 1000),
    Math.round(m.long * 10),
    m.ink,
    pack(cleanMarkText(m.text).trimEnd())
  ].join('.');
}
function readMark(code: string): Mark | null {
  const m = MARK.exec(code);
  if (!m) return null;
  const [kind, a, b, side, turn, size, long, ink] = m.slice(1, 9).map(Number),
    text = cleanMarkText(unpack(m[9]));
  if (
    size < MARK_SIZE[0] * 1000 ||
    size > MARK_SIZE[1] * 1000 ||
    long < MARK_LONG[0] * 10 ||
    long > MARK_LONG[1] * 10 ||
    Math.abs(turn) > 180
  )
    return null;
  return {
    kind: MARK_KINDS[kind],
    text,
    at: [a / 1000, b / 1000],
    side: side ? 1 : -1,
    turn: (turn * Math.PI) / 180,
    size: size / 1000,
    long: long / 10,
    ink
  };
}
/** What a part has been through in flight (flown.ts) stands before everything else, the marks before the livery. */
export const FLOWN = /^\^[^*^]*\^/,
  MARKS = /^\*[^*]*\*/;
/** Splits a part's `paint` into its marks (as written) and its livery; null for one that is not whole. */
function split(whole: string): {flown: string; marks: string; livery: string} | null {
  const flown = FLOWN.exec(whole)?.[0] ?? '',
    paint = whole.slice(flown.length);
  if (!paint.startsWith('*')) return {flown, marks: '', livery: paint};
  const end = paint.indexOf('*', 1);
  return end < 0 ? null : {flown, marks: paint.slice(1, end), livery: paint.slice(end + 1)};
}
const known = new Map<string, readonly Mark[] | null>();
/** The marks in a part's paint; null when they are not marks of this build. */
export function readMarks(paint: string | undefined): readonly Mark[] | null {
  const parts = paint ? split(paint) : null;
  if (!paint) return [];
  if (!parts) return null;
  if (!parts.marks) return paint.slice(parts.flown.length).startsWith('*') ? null : [];
  let marks = known.get(parts.marks);
  if (marks === undefined) {
    const codes = parts.marks.split('&'),
      read = codes.length > MOST_MARKS_ON_PART ? [] : codes.flatMap(code => readMark(code) ?? []);
    marks = read.length === codes.length ? read : null;
    if (known.size > 256) known.clear();
    known.set(parts.marks, marks);
  }
  return marks;
}
export const marksOf = (p: {paint?: string}): readonly Mark[] => readMarks(p.paint) ?? [];
/** The livery in a part's paint, without its marks; undefined when it wears none of its own. */
export function liveryIn(paint: string | undefined): string | undefined {
  return (paint && split(paint)?.livery) || undefined;
}
/** The same paint with other marks; undefined when nothing is left of it. */
export function paintWith(paint: string | undefined, marks: readonly Mark[]): string | undefined {
  const livery = liveryIn(paint) ?? '',
    flown = (paint && split(paint)?.flown) || '';
  return (
    flown +
      (marks.length ? '*' + marks.slice(0, MOST_MARKS_ON_PART).map(markCode).join('&') + '*' : '') +
      livery || undefined
  );
}
/** The same marks over another livery. */
export const overLivery = (livery: string | undefined, paint: string | undefined): string | undefined =>
  paintWith(livery, readMarks(paint) ?? []);

// ---- where a mark can be
/** The round skin a mark can lie on; null for a wing and for what has no skin of its own. */
export function roundSkin(shape: PartShape | undefined): BodySkin | null {
  return shape?.kind === 'body'
    ? bodySkin(shape)
    : shape?.kind === 'shell' && shape.form !== 'fairing'
      ? shellSkin(shape)
      : null;
}
export const takesMarks = (shape: PartShape | undefined): boolean =>
  !!roundSkin(shape) || shape?.kind === 'wing' || shape?.kind === 'cover';
/** The aft edge a mark on a wing may reach at a share of the span: ahead of what moves there. */
export function hingeAt(shape: WingShape, s: number): number {
  return Math.min(1, ...shape.cuts.filter(c => s > c.from - 0.01 && s < c.to + 0.01).map(c => 1 - c.chord));
}
/** Width over height of a mark; `aspect` that of its words. */
export function markAspect(m: Mark, aspect: number): number {
  return m.kind === 'stripe'
    ? m.long
    : m.kind === 'roundel'
      ? 1
      : m.kind === 'warning' || m.kind === 'flag'
        ? 1.15
        : aspect;
}
/** Directions of a mark on the part: along its reading line and up its letters, as (across, along Y) in the plane of the skin. */
export function markAxes(m: Mark, outward: 1 | -1 = 1) {
  const c = Math.cos(m.turn),
    s = Math.sin(m.turn);
  // Seen from outside up stands a quarter turn to the left of the reading direction. `outward`: 1 where across, along
  // Y and out are right-handed.
  return {read: [s, c] as const, up: [-c * outward, s * outward] as const};
}
/** The turn at which a mark stands upright for whoever sees it from outside; `up` the craft's up as (across, along Y). */
export function uprightTurn(up: readonly [number, number], outward: 1 | -1 = 1): number {
  // up = (-c, s) * outward
  return Math.atan2(up[1] * outward, -up[0] * outward);
}
/**
 * Whether a mark lies whole on its part: over no end, no edge and nothing that moves. On a body it may go no farther
 * round than can be seen at once.
 */
export function markFits(m: Mark, shape: PartShape | undefined, aspect: number): boolean {
  if (!shape) return false;
  const skin = roundSkin(shape),
    wide = (markAspect(m, aspect) * m.size) / 2,
    tall = m.size / 2;
  if (skin && shape.kind !== 'wing' && shape.kind !== 'cut') {
    const {read, up} = markAxes(m),
      along = Math.abs(read[1]) * wide + Math.abs(up[1]) * tall,
      across = Math.abs(read[0]) * wide + Math.abs(up[0]) * tall,
      [y, theta] = m.at,
      margin = 0.015;
    if (Math.abs(y) + along > shape.length / 2 - margin) return false;
    // A stripe may run all round, letters only as far as one can see.
    const most = m.kind === 'stripe' ? 1 : 0.4;
    for (const at of [y - along, y, y + along]) {
      const {w, h} = skin.at(at);
      if (2 * across > most * (Math.PI / 2) * (w + h)) return false;
    }
    // Not over the edge of a cap that closes to a point.
    const middle = skin.at(y);
    return [y - along, y + along].every(at => {
      const s = skin.at(at);
      return Math.min(s.w, s.h) > 0.45 * Math.min(middle.w, middle.h) && Number.isFinite(theta);
    });
  }
  if (shape.kind === 'cover') {
    // (Lane E: `at` on a cover is height along Y and metres across from its middle line.)
    const {read, up} = markAxes(m),
      along = Math.abs(read[1]) * wide + Math.abs(up[1]) * tall,
      across = Math.abs(read[0]) * wide + Math.abs(up[0]) * tall,
      [y, s] = m.at;
    return [-1, 0, 1].every(t => Math.abs(s) + across < coverRoom(shape, y + t * along));
  }
  if (shape.kind !== 'wing') return false;
  const wing = wingSkin(shape),
    {read, up} = markAxes(m, outwardOf(shape, m.side)),
    middle = wing.point(m.at[0], m.at[1]);
  for (const u of [-1, 0, 1])
    for (const v of [-1, 0, 1]) {
      const p = middle.clone();
      p.x += u * wide * read[0] + v * tall * up[0];
      p.y += u * wide * read[1] + v * tall * up[1];
      const {s, x} = wing.locate(p);
      if (s < 0.01 || s > 0.99 || x < 0.03 || x > hingeAt(shape, s) - 0.02) return false;
    }
  return true;
}
/** Whether span, along Y and the outward normal of a wing's side are right-handed. */
export const outwardOf = (shape: WingShape, side: 1 | -1): 1 | -1 => (shape.hand * side > 0 ? 1 : -1);
/**
 * The same mark on the other side: of a body across its top line, of a fin through the panel, or on the part that
 * mirrors this one. It keeps its height and reads as it should.
 */
export function mirrorMark(m: Mark, shape: PartShape | undefined, to: 'same part' | 'mirrored part'): Mark {
  const turn = Math.PI - m.turn;
  if (shape?.kind === 'wing') {
    // In the plane of the panel nothing moves; seen from its other side the line reads the other way.
    return {...m, turn: round(m.turn + Math.PI), side: to === 'same part' ? (m.side > 0 ? -1 : 1) : m.side};
  }
  return {...m, at: [m.at[0], round(-m.at[1])], turn: round(turn)};
}
/** A mark within the limits of the saves. */
export function boundMark(m: Mark): Mark {
  return {
    ...m,
    text: cleanMarkText(m.text),
    turn: round(m.turn),
    size: within(m.size, MARK_SIZE),
    long: within(m.long, MARK_LONG)
  };
}
