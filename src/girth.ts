// The thickness of a whole body at once: both its ends, and the sections between them. What is joined to it goes along where
// it is made for that (a nose, a skirt, an adapter); a tank as long as itself keeps its own size, and the step between the two
// is closed by an adapter or by making the rest of the row as thick. Pure.
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {reshape, type ReshapeOptions} from './reshape.js';
import {STANDARD_DIAMETERS, closedEnd, limitBody, limitShell, withEnd, type StackShape} from './shape-fit.js';
import {neighbourAt, sameSection} from './shape-neighbours.js';
import type {BodyEnd, PartShape, Section} from './shape.js';

const ENDS = ['front', 'rear'] as const,
  stacks = (s: PartShape | undefined): s is StackShape => s?.kind === 'body' || s?.kind === 'shell',
  far = (end: BodyEnd): BodyEnd => (end === 'front' ? 'rear' : 'front'),
  straight = (s: StackShape): boolean => sameSection(s.front, s.rear);
/** A body `k` times as thick all along; a rounded tip keeps its form, so it grows longer by as much. */
export function withGirth(shape: StackShape, k: number): StackShape {
  const scale = (s: Section): Section => ({...s, w: s.w * k, h: s.h * k}),
    ends = {front: scale(shape.front), rear: scale(shape.rear)};
  if (shape.kind === 'shell') {
    const {nose} = shape;
    return limitShell({
      ...shape,
      ...ends,
      ...(nose && {nose: {...nose, length: nose.length * k}, length: shape.length + nose.length * (k - 1)})
    });
  }
  const {caps, shift, sections} = shape,
    grown = (caps?.front?.length ?? 0) + (caps?.rear?.length ?? 0),
    cap = (end: BodyEnd) => {
      const c = caps?.[end];
      return c && {[end]: {...c, length: c.length * k, droop: c.droop * k}};
    };
  return limitBody({
    ...shape,
    ...ends,
    length: shape.length + grown * (k - 1),
    ...(caps && {caps: {...cap('front'), ...cap('rear')}}),
    ...(shift && {shift: [shift[0] * k, shift[1] * k] as const}),
    ...(sections && {
      sections: sections.map(s => ({
        ...s,
        ...scale(s),
        ...(s.shift && {shift: [s.shift[0] * k, s.shift[1] * k] as const})
      }))
    })
  });
}
/** Factors that bring an end of the body to a size worth having: a neighbour's, or one of the catalogue. */
export function girthMarks(
  parts: readonly FlightPart[],
  p: FlightPart,
  shape: StackShape
): {k: number; label: string}[] {
  return ENDS.flatMap(end => {
    if (shape.kind === 'body' && shape.caps?.[end]) return [];
    const {w} = shape[end],
      next = neighbourAt(parts, p, end)?.section;
    return [
      ...(next && !sameSection(next, shape[end]) ? [{k: next.w / w, label: '隣と同じ'}] : []),
      ...STANDARD_DIAMETERS.map(d => ({k: d / w, label: 'Ø' + d}))
    ];
  });
}
const said = (p: FlightPart, end: BodyEnd) => p.shape?.kind === 'body' && p.shape.joint?.[end] === 'free';
/** The shapes of the neighbours that go along with a body whose whole girth changes (reshape.ts `also`). */
export function girthFollowers(
  parts: readonly FlightPart[],
  id: string,
  shape: StackShape
): {id: string; shape: StackShape}[] {
  const p = parts.find(q => q.id === id);
  if (!p || !stacks(p.shape)) return [];
  const own = p.shape;
  return ENDS.flatMap(end => {
    const next = neighbourAt(parts, p, end),
      theirs = next?.part.shape;
    if (!next || !stacks(theirs) || said(p, end) || said(next.part, next.end)) return [];
    if (!sameSection(next.section, own[end]) || sameSection(own[end], shape[end])) return [];
    const whole = theirs.kind === 'body' ? !!theirs.caps : theirs.form === 'skirt' && straight(theirs);
    if (whole) return [{id: next.part.id, shape: withGirth(theirs, shape[end].w / own[end].w)}];
    // A tank stays a tank: it does not become a funnel for the sake of its neighbour.
    if (theirs.kind === 'body' && straight(theirs) && theirs.length > 0.9 * theirs.front.w) return [];
    return [{id: next.part.id, shape: withEnd(theirs, next.end, shape[end])}];
  });
}
/** Ends of a body where a step has come up that was not there `before`. */
export function newSteps(
  before: readonly FlightPart[],
  parts: readonly FlightPart[],
  id: string
): {end: BodyEnd; next: string; even: boolean}[] {
  const was = before.find(q => q.id === id),
    p = parts.find(q => q.id === id);
  if (!was || !p || !stacks(p.shape) || !stacks(was.shape)) return [];
  const own = p.shape,
    old = was.shape;
  return ENDS.flatMap(end => {
    if (closedEnd(p, end === 'front' ? 0 : 1)) return [];
    const now = neighbourAt(parts, p, end),
      then = neighbourAt(before, was, end);
    if (!now?.section || now.part.id !== then?.part.id || sameSection(now.section, own[end])) return [];
    // (A rocket engine stands on the flat foot of its stage as it is.)
    if (spec(now.part).thrustMedium === 'independent') return [];
    return sameSection(then.section, old[end])
      ? [{end, next: now.part.id, even: stacks(now.part.shape)}]
      : [];
  });
}
/** The rest of a row beyond an end made as thick as the body itself, as far as its bodies were of one piece. */
export function evenOut(
  parts: readonly FlightPart[],
  id: string,
  end: BodyEnd,
  options: Pick<ReshapeOptions, 'linked' | 'makeId'> = {}
): FlightPart[] {
  const p = parts.find(q => q.id === id),
    first = p && neighbourAt(parts, p, end);
  if (!stacks(p?.shape) || !first || !stacks(first.part.shape) || !first.section)
    throw Error('となりの部品は太さを変えられません');
  const k = p.shape[end].w / first.section.w,
    made: {id: string; shape: StackShape}[] = [];
  let at: FlightPart | null = first.part,
    into: BodyEnd = first.end;
  while (at && stacks(at.shape) && !made.some(m => m.id === at?.id)) {
    made.push({id: at.id, shape: withGirth(at.shape, k)});
    const out: BodyEnd = far(into),
      beyond = neighbourAt(parts, at, out);
    if (!beyond || !stacks(beyond.part.shape) || !sameSection(beyond.section, at.shape[out])) break;
    at = beyond.part;
    into = beyond.end;
  }
  const [start, ...also] = made;
  return reshape(parts, start.id, start.shape, {...options, also, hold: first.end});
}
