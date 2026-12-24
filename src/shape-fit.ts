// Changing a shape by hand without ever leaving its limits (shape.ts SHAPE_LIMITS), and making a body fit what it
// joins. Pure. The sliders of the part window, the handles in the hall and placement all go through here.
import * as T from 'three';
import {attachmentProfile} from './attachment-profile.js';
import {spec} from './catalog.js';
import {
  SHAPE_LIMITS,
  normalizeShape,
  type Bay,
  type BodyEnd,
  type BodyShape,
  type CoverShape,
  type Cap,
  type Cut,
  type PartShape,
  type Section,
  type Shaped,
  type ShellShape,
  type Station,
  type WingShape
} from './shape.js';

const {section: SECTION, body: BODY, cap: CAP, barrel: BARREL, wing: WING, cut: CUT, bay: BAY} = SHAPE_LIMITS,
  within = (v: number, [low, high]: readonly [number, number]) => T.MathUtils.clamp(v, low, high);
export const other = (end: BodyEnd): BodyEnd => (end === 'front' ? 'rear' : 'front');
/** Diameters that parts of the catalogue have: ends are drawn to them. */
export const STANDARD_DIAMETERS = [0.625, 1.25, 1.875, 2.5, 3.75, 5, 6] as const;

/** A shape with two open ends that stack: a body, or a wall round something else. */
export type StackShape = BodyShape | ShellShape;
// (Half a percent inside the limit of the aspect: the canonical form rounds to millimetres.)
function limitSection({w, h, n}: Section): Section {
  const wide = within(w, SECTION.size),
    high = T.MathUtils.clamp(
      within(h, SECTION.size),
      wide / (0.995 * SECTION.aspect[1]),
      wide / (1.005 * SECTION.aspect[0])
    );
  return {w: wide, h: within(high, SECTION.size), n: within(n, SECTION.round)};
}
function limitCap(cap: Cap, base: Section): Cap {
  const across = Math.max(base.w, base.h);
  return {
    length: T.MathUtils.clamp(cap.length, CAP.length[0] * across * 1.02, CAP.length[1] * across * 0.999),
    blunt: within(cap.blunt, CAP.blunt),
    droop: T.MathUtils.clamp(cap.droop, -CAP.droop * base.h * 0.998, CAP.droop * base.h * 0.998)
  };
}
function limitBay({from, to, half}: Bay): Bay {
  const low = within(from, [BAY.margin, 1 - BAY.margin - BAY.length]);
  return {from: low, to: within(to, [low + BAY.length, 1 - BAY.margin]), half: within(half, BAY.half)};
}
/** Middle sections kept in their order, apart from one another and from the ends, and within their sizes. */
function limitStations(all: readonly Station[], front: Section, rear: Section): Station[] {
  const {count, apart} = SHAPE_LIMITS.station,
    kept = [...all].sort((a, b) => a.at - b.at).slice(0, count);
  return kept.map((s, i) => {
    const own = limitSection(s),
      [x, z] = s.shift ?? [0, 0],
      across = Math.max(front.w, rear.w, own.w) * BODY.shift * 0.998,
      upright = Math.max(front.h, rear.h, own.h) * BODY.shift * 0.998;
    return {
      ...s,
      ...own,
      // (Room for those before and behind it.)
      at: T.MathUtils.clamp(s.at, 1.05 * apart * (i + 1), 1 - 1.05 * apart * (kept.length - i)),
      shift: [T.MathUtils.clamp(x, -across, across), T.MathUtils.clamp(z, -upright, upright)]
    };
  });
}
/** Middle sections pushed apart where a pull has brought one onto the next. */
function spread(all: Station[]): Station[] {
  const {apart} = SHAPE_LIMITS.station;
  for (let i = 1; i < all.length; i++)
    if (all[i].at - all[i - 1].at < 1.05 * apart) all[i] = {...all[i], at: all[i - 1].at + 1.05 * apart};
  for (let i = all.length - 1, top = 1 - 1.05 * apart; i >= 0; i--, top -= 1.05 * apart)
    if (all[i].at > top) all[i] = {...all[i], at: top};
  return all;
}
/** One middle section changed: its size, its place along the body or beside it. */
export const withSection = (shape: BodyShape, i: number, change: Partial<Station>): BodyShape =>
  limitBody({...shape, sections: (shape.sections ?? []).map((s, k) => (k === i ? {...s, ...change} : s))});
/** Middle sections grown with the ends: `front` and `rear` say by how much each end has. */
const scaled = (
  sections: readonly Station[] | undefined,
  front: readonly [number, number],
  rear: readonly [number, number]
): Pick<BodyShape, 'sections'> =>
  sections
    ? {
        sections: sections.map(s => {
          const by = (i: 0 | 1) => rear[i] + (front[i] - rear[i]) * s.at;
          return {
            ...s,
            w: s.w * by(0),
            h: s.h * by(1),
            ...(s.shift && {shift: [s.shift[0] * by(0), s.shift[1] * by(1)] as const})
          };
        })
      }
    : {};
/** The nearest shape within the limits. What the player set last is kept; the rest gives way. */
export function limitBody(shape: BodyShape): BodyShape {
  const front = limitSection(shape.front),
    rear = limitSection(shape.rear),
    caps = {
      ...(shape.caps?.front && {front: limitCap(shape.caps.front, front)}),
      ...(shape.caps?.rear && {rear: limitCap(shape.caps.rear, rear)})
    },
    capped = (caps.front?.length ?? 0) + (caps.rear?.length ?? 0),
    least = capped ? capped + BARREL : BODY.length[0],
    [x, z] = shape.shift ?? [0, 0],
    // (A thousandth less: the canonical form rounds to millimetres.)
    sideways = Math.max(front.w, rear.w) * BODY.shift * 0.998,
    upright = Math.max(front.h, rear.h) * BODY.shift * 0.998,
    {caps: _, ...plain} = shape;
  return {
    ...plain,
    front,
    rear,
    length: T.MathUtils.clamp(shape.length, least, Math.max(least, BODY.length[1])),
    shift: [T.MathUtils.clamp(x, -sideways, sideways), T.MathUtils.clamp(z, -upright, upright)],
    ...(capped && {caps}),
    ...(shape.sections?.length && {sections: spread(limitStations(shape.sections, front, rear))}),
    ...(shape.fillet !== undefined && {fillet: within(shape.fillet, WING.fillet)}),
    ...(shape.fill !== undefined && {fill: within(shape.fill, BODY.fill)}),
    ...(shape.bay && {bay: limitBay(shape.bay)}),
    ...(shape.intake && {intake: {rake: within(shape.intake.rake, SHAPE_LIMITS.intake.rake)}})
  };
}
export function limitShell(shape: ShellShape): ShellShape {
  const rear = limitSection(shape.rear),
    wide = limitSection(shape.front),
    {nose} = shape,
    // A fairing closes round its load: never narrower than what it stands on.
    front = nose ? limitSection({w: Math.max(wide.w, rear.w), h: Math.max(wide.h, rear.h), n: wide.n}) : wide,
    tip = nose && {...limitCap(nose, front), droop: 0},
    // (A hundredth of slack: the canonical form rounds to millimetres.)
    least = tip ? tip.length + BARREL + 0.01 : BODY.length[0],
    length = T.MathUtils.clamp(shape.length, least, Math.max(least, BODY.length[1])),
    deepest = SHAPE_LIMITS.shell.inset * length - 0.002;
  return {
    ...shape,
    front,
    rear,
    length,
    inset: T.MathUtils.clamp(
      shape.inset,
      0,
      tip ? Math.min(deepest, length - tip.length - BARREL - 0.002) : deepest
    ),
    ...(tip && {nose: tip})
  };
}
export function limitWing(shape: WingShape): WingShape {
  const root = within(shape.root, WING.chord);
  return {
    ...shape,
    span: within(shape.span, WING.span),
    root,
    tip: within(
      T.MathUtils.clamp(shape.tip, root * WING.taper[0] * 1.02, root * WING.taper[1] * 0.99),
      WING.chord
    ),
    sweep: within(shape.sweep, WING.sweep),
    thick: [within(shape.thick[0], WING.thick), within(shape.thick[1], WING.thick)],
    camber: within(shape.camber, WING.camber),
    fillet: within(shape.fillet, WING.fillet),
    ...(shape.fill !== undefined && {fill: within(shape.fill, [0, 1])})
  };
}
/** A wing's cut moved or widened: kept on the wing and clear of the cuts beside it. */
export function limitCut(wing: WingShape, cut: Cut): Cut {
  const rest = wing.cuts.filter(c => c.key !== cut.key),
    middle = (cut.from + cut.to) / 2,
    low = Math.max(0, ...rest.filter(c => (c.from + c.to) / 2 < middle).map(c => c.to)),
    high = Math.min(1, ...rest.filter(c => (c.from + c.to) / 2 >= middle).map(c => c.from)),
    from = T.MathUtils.clamp(cut.from, low, Math.max(low, high - CUT.width));
  return {
    ...cut,
    from,
    to: T.MathUtils.clamp(cut.to, Math.min(high, from + CUT.width), high),
    chord: within(cut.chord, CUT.chord)
  };
}
/** A cover within its limits: tapers that would meet give way alike. */
export function limitCover(s: CoverShape): CoverShape {
  const {cover} = SHAPE_LIMITS,
    length = within(s.length, cover.length),
    front = within(s.front, [0, length]),
    rear = within(s.rear, [0, length]),
    k = Math.min(1, length / Math.max(1e-6, front + rear));
  return {
    ...s,
    length,
    width: within(s.width, cover.width),
    height: within(s.height, cover.height),
    // (Rounded down: the canonical form's millimetres must not add up to more than the whole.)
    front: k < 1 ? Math.floor(front * k * 1000) / 1000 : front,
    rear: k < 1 ? Math.floor(rear * k * 1000) / 1000 : rear
  };
}
export function limitShape(shape: PartShape): PartShape {
  if (shape.kind === 'body') return normalizeShape(limitBody(shape));
  if (shape.kind === 'shell') return normalizeShape(limitShell(shape));
  if (shape.kind === 'cover') return normalizeShape(limitCover(shape));
  return normalizeShape(shape.kind === 'wing' ? limitWing(shape) : shape);
}

/** How much a pod's wall narrows forward at its foot (m of width per m): what flows on from it goes on at that. */
export const WALLS: Readonly<Record<string, number>> = {
  capsule: -0.35,
  capsuleEarly: -0.35,
  capsuleWide: -0.35
};
/**
 * Round ends (front, rear; m) of stock parts whose interface the catalogue leaves open: what is put on them, or told to
 * go with them, takes this size.
 */
const ROUND_ENDS: Readonly<Record<string, readonly [number | null, number | null]>> = {
  capsule: [null, 1.25],
  capsuleEarly: [null, 1.25],
  capsuleWide: [null, 1.25],
  probe: [1.25, 1.25],
  cockpit: [null, 1.25],
  lightCabin: [null, 1.25],
  cockpitFighter: [null, 1.25],
  cockpitLarge: [null, 3.75],
  transportCockpit: [null, 6],
  heatShieldSmall: [1.25, 1.25],
  heatShield: [2, 2],
  heatShieldLarge: [2.5, 2.5],
  dockingPortSmall: [0.625, 0.625],
  dockingPort: [1.25, 1.25],
  cargoBay: [6, 6]
};
/** The cross-section a part offers at an end, whatever kind of part it is; null where it declares none. */
export function sectionAt(part: Shaped, node: number): Section | null {
  const profile = attachmentProfile(part, node);
  if (!profile) {
    const round = part.shape ? null : (ROUND_ENDS[part.type]?.[node] ?? null);
    return round === null ? null : {w: round, h: round, n: 2};
  }
  if (profile.shape === 'circle') return {w: profile.diameter, h: profile.diameter, n: 2};
  if (profile.shape === 'rectangle') return {w: profile.width, h: profile.height, n: SECTION.round[1]};
  return {w: profile.width, h: profile.height, n: profile.round};
}
/** Whether an end of a part is closed, so that nothing joins it. */
export function closedEnd(part: Shaped, node: number): boolean {
  const {shape} = part;
  if (shape?.kind === 'body')
    return !!shape.caps?.[node === 0 ? 'front' : 'rear'] || (node === 0 && !!shape.intake);
  // A bow of glass, a propeller, the tip of a tower: a front without a width is no place for a part.
  return !shape && node === 0 && spec(part).stackDiameters?.[0] === null;
}
/** Metres a new part's length is rounded to. */
const NEAT = 0.05;
/**
 * A body in the hand made to fit the section it is about to join by `end`: the whole of it grows or shrinks, so
 * a nose stays a nose and a tank keeps its proportions, and that end takes the section exactly.
 */
export function fitBody(shape: BodyShape, end: BodyEnd, to: Section): BodyShape {
  const own = shape[end],
    kx = to.w / own.w,
    kz = to.h / own.h,
    k = Math.sqrt(kx * kz),
    straight = Math.abs(shape.front.w - shape.rear.w) < 1e-3 && Math.abs(shape.front.h - shape.rear.h) < 1e-3,
    scale = (s: Section): Section => ({w: s.w * kx, h: s.h * kz, n: straight ? to.n : s.n}),
    caps = (c: Cap): Cap => ({...c, length: c.length * k, droop: c.droop * kz}),
    neat = (v: number) => Math.max(NEAT, Math.round(v / NEAT) * NEAT);
  return limitBody({
    ...shape,
    length: neat(shape.length * k),
    front: scale(shape.front),
    rear: scale(shape.rear),
    [end]: {...to},
    ...(shape.shift && {shift: [shape.shift[0] * kx, shape.shift[1] * kz]}),
    ...scaled(shape.sections, [kx, kz], [kx, kz]),
    ...(shape.fillet !== undefined && {fillet: shape.fillet * k}),
    ...(shape.caps && {
      caps: {
        ...(shape.caps.front && {front: caps(shape.caps.front)}),
        ...(shape.caps.rear && {rear: caps(shape.caps.rear)})
      }
    })
  });
}
/** A shell in the hand made to fit what it stands on (`rear`) or hangs under: all of it grows or shrinks with that end. */
export function fitShell(shape: ShellShape, end: BodyEnd, to: Section): ShellShape {
  const own = shape[end],
    kx = to.w / own.w,
    kz = to.h / own.h,
    k = Math.sqrt(kx * kz),
    scale = (s: Section): Section => ({w: s.w * kx, h: s.h * kz, n: to.n});
  return limitShell({
    ...shape,
    length: shape.length * k,
    inset: shape.inset * k,
    front: scale(shape.front),
    rear: scale(shape.rear),
    [end]: {...to},
    ...(shape.nose && {nose: {...shape.nose, length: shape.nose.length * k}})
  });
}
/** An interstage round the engine it hangs under: from the stage above, `tall` metres up, to a short ring below. */
export const wrapEngine = (shape: ShellShape, above: Section, tall: number): ShellShape =>
  limitShell({
    ...shape,
    front: {...above},
    rear: {...above},
    inset: tall,
    length: tall + Math.max(0.3, 0.2 * above.w)
  });
/** One end given a section: a cap that stands on it grows with it, the other end stays. */
export function withEnd<S extends StackShape>(shape: S, end: BodyEnd, section: Section): S;
export function withEnd(shape: StackShape, end: BodyEnd, section: Section): StackShape {
  if (shape.kind === 'shell') {
    const {nose} = shape,
      wide = limitShell({...shape, [end]: section}).front,
      grown = nose && {...nose, length: (nose.length * wide.w) / shape.front.w};
    return limitShell({
      ...shape,
      [end]: section,
      ...(nose && grown && {nose: grown, length: shape.length + grown.length - nose.length})
    });
  }
  const cap = shape.caps?.[end],
    k = Math.sqrt((section.w * section.h) / (shape[end].w * shape[end].h)),
    grown = cap && {...cap, length: cap.length * k, droop: cap.droop * k},
    by = [section.w / shape[end].w, section.h / shape[end].h] as const,
    still = [1, 1] as const;
  return limitBody({
    ...shape,
    [end]: section,
    ...scaled(shape.sections, end === 'front' ? by : still, end === 'rear' ? by : still),
    ...(grown && {caps: {...shape.caps, [end]: grown}, length: shape.length + grown.length - cap.length})
  });
}
/** The longest stretch of a body without a section: its middle, for a finger and for the button of the window. */
export function roomForSection(shape: BodyShape): number | null {
  const at = [0, ...(shape.sections ?? []).map(s => s.at), 1];
  if (at.length - 2 >= SHAPE_LIMITS.station.count) return null;
  let best = 0;
  for (let i = 1; i + 1 < at.length; i++) if (at[i + 1] - at[i] > at[best + 1] - at[best]) best = i;
  return at[best + 1] - at[best] > 0.1 ? (at[best] + at[best + 1]) / 2 : null;
}
