// Aspect ratio of each lifting surface, for its induced drag. A surface is the group of wing parts
// joined to one another whose spans run the same way and lie in one plane: a wing built of two
// panels with its flap and aileron is one surface. Its span is the extent of the group along the
// span, its area the sum of the parts' areas.
//
// Every surface counts as a half wing: the body it stands on (or its mirrored twin beyond the body)
// reflects it, as for a fin on a fuselage, so the aspect ratio is 2·b²/S. A single surface built
// across the centreline of a craft is credited twice its aspect ratio by this rule; the catalogue's
// wings are side panels.
import * as T from 'three';
import type {Shaped} from './shape.js';
import {spec, type PartVector} from './catalog.js';
import {partRotation, partPointToVessel} from './part-frame.js';
/** The part fields the grouping reads (a catalog Part satisfies it). */
export interface AspectPart extends Shaped {
  id: string;
  p: PartVector;
  r: PartVector;
  parent?: string | null;
}
/** Bounds on a surface's aspect ratio: a sliver or a lone strip stays a plausible wing. */
export const ASPECT_LIMITS: readonly [number, number] = [0.5, 24];
const limit = (aspect: number): number => Math.min(ASPECT_LIMITS[1], Math.max(ASPECT_LIMITS[0], aspect));
/** Aspect ratio of one wing part on its own, as a half wing: 2·span²/area. */
export function panelAspect(part: Shaped): number {
  const d = spec(part);
  if (!d.wing) throw Error('翼面積のない部品です');
  return limit((2 * d.size[0] ** 2) / d.wing);
}
/** The lifting surfaces of a craft: groups of wing parts, each keyed by its first part's id. */
function surfaceGroups(parts: readonly AspectPart[]): {
  groups: Map<string, AspectPart[]>;
  frame: Map<string, {span: T.Vector3; normal: T.Vector3}>;
} {
  const wings = parts.filter(p => spec(p).wing),
    byId = new Map<string, AspectPart>(wings.map(p => [p.id, p])),
    frame = new Map<string, {span: T.Vector3; normal: T.Vector3}>(
      wings.map(p => {
        const q = partRotation(p);
        return [
          p.id,
          {span: new T.Vector3(1, 0, 0).applyQuaternion(q), normal: new T.Vector3(0, 0, 1).applyQuaternion(q)}
        ];
      })
    ),
    root = new Map<string, string>();
  const find = (id: string): string => {
    let top = id;
    for (let next = root.get(top); next !== undefined; next = root.get(top)) top = next;
    return top;
  };
  for (const p of wings) {
    const parent = p.parent ? byId.get(p.parent) : undefined,
      own = frame.get(p.id),
      other = parent && frame.get(parent.id);
    // A few degrees of incidence or dihedral still make one surface; a fin on a wing does not.
    if (
      parent &&
      own &&
      other &&
      Math.abs(own.span.dot(other.span)) > 0.98 &&
      Math.abs(own.normal.dot(other.normal)) > 0.94
    )
      root.set(find(p.id), find(parent.id));
  }
  const groups = new Map<string, AspectPart[]>();
  for (const p of wings) {
    const top = find(p.id),
      group = groups.get(top);
    if (group) group.push(p);
    else groups.set(top, [p]);
  }
  return {groups, frame};
}
/** Aspect ratio by part id for every wing part of a craft. */
export function wingAspects(parts: readonly AspectPart[]): Map<string, number> {
  const {groups, frame} = surfaceGroups(parts);
  const aspects = new Map<string, number>();
  for (const [top, group] of groups) {
    const span = frame.get(top)?.span;
    if (!span) continue;
    let low = Infinity,
      high = -Infinity,
      area = 0;
    for (const p of group) {
      const d = spec(p),
        centre = new T.Vector3(...p.p).dot(span),
        half = d.size[0] / 2;
      low = Math.min(low, centre - half);
      high = Math.max(high, centre + half);
      area += d.wing ?? 0;
    }
    const aspect = limit((2 * (high - low) ** 2) / area);
    for (const p of group) aspects.set(p.id, aspect);
  }
  return aspects;
}
/**
 * Lift slope of a shaped wing against the game's 4.5 per radian, which is that of an unswept wing of aspect ratio
 * 5: less for a stubby or a swept one (Helmbold's and DATCOM's formula), never more. Stock wings keep the 4.5.
 */
export function liftSlopeShare(part: Shaped, aspect: number): number {
  const {sweep, shape} = spec(part);
  if (!shape || shape.kind === 'body') return 1;
  const tan = Math.tan(sweep ?? 0);
  return Math.min(1, (2 * Math.PI * aspect) / (2 + Math.sqrt(aspect ** 2 * (1 + tan ** 2) + 4)) / 4.5);
}
/** Bounds on a section's thickness-to-chord ratio: a thin supersonic section to a thick subsonic one. */
export const THICKNESS_LIMITS: readonly [number, number] = [0.04, 0.12];
/** Share of the section chord a hinged control surface takes behind the surface it hangs on. */
const HINGED_CHORD_SHARE = 0.25;
/**
 * Thickness-to-chord ratio of a wing part's section, for its transonic wave drag: the thickness of
 * its box over its chord. A hinged control surface (a part with a `bodyMount`) is the aft quarter
 * of the section it hangs on, so its thickness counts against four times its own chord.
 */
export function wingThickness(part: Shaped): number {
  const d = spec(part);
  if (!d.wing) throw Error('翼面積のない部品です');
  if (d.thicknessRatio !== undefined)
    return Math.min(THICKNESS_LIMITS[1], Math.max(THICKNESS_LIMITS[0], d.thicknessRatio));
  const chord = d.bodyMount ? d.size[1] / HINGED_CHORD_SHARE : d.size[1];
  return Math.min(THICKNESS_LIMITS[1], Math.max(THICKNESS_LIMITS[0], d.size[2] / chord));
}
/**
 * The speed of sound a section answers to: a swept wing's meets only the flow across its span, cos(sweep) of the
 * flight's, which is the same as air in which sound travels that much faster.
 */
export function sectionSound(part: Shaped, soundSpeed: number): number {
  const {sweep} = spec(part);
  return sweep ? soundSpeed / Math.cos(sweep) : soundSpeed;
}
/** A lifting surface as its wake sees it (engine/src/wing.rs wing_batch): in the craft's frame. */
export interface WingSurface {
  /** Index of the surface among the craft's surfaces; parts of one surface share it. */
  index: number;
  /**
   * The ends of its bound vortex on the line of its parts' aerodynamic centres, where its trailing
   * vortices leave (see wingSurfaces).
   */
  root: T.Vector3;
  tip: T.Vector3;
  /** Core radius (m) of its trailing vortices: half its mean chord. */
  core: number;
}
/**
 * The lifting surface of every wing part of a craft, by part id, for the downwash between them. As for
 * its aspect ratio a surface is a half wing that the body it stands on reflects: its bound vortex runs
 * from the craft's middle (the plane across its span through the craft's dry centre of mass) to its
 * outer end, as the lift of a wing is carried across the fuselage between its panels. Two such surfaces
 * meeting there from opposite sides (mirrored panels, a pair of opposite fins) are one wing: one surface
 * from tip to tip, so neither feels the other's wake. A lone fin keeps its root at the middle (its image
 * in the body). A surface whose span crosses that plane keeps its own ends.
 *
 * The trailing vortices leave where the wake of an elliptically loaded wing rolls up, π/4 of its span
 * apart about its middle, and carry the circulation that gives the wing's lift over that span (the
 * classic rolled-up horseshoe of tail downwash estimates): far behind the wing the downwash on its
 * centreline is then 0.81 of the flat-sheet 2·CL/(π·AR), and nearer it less.
 */
export function wingSurfaces(parts: readonly AspectPart[]): Map<string, WingSurface> {
  const {groups, frame} = surfaceGroups(parts),
    surfaces = new Map<string, WingSurface>(),
    middle = new T.Vector3(),
    halves: {surface: WingSurface; group: AspectPart[]; span: T.Vector3; moved: boolean}[] = [];
  let mass = 0;
  for (const p of parts) {
    const d = spec(p);
    middle.addScaledVector(partPointToVessel(p, d.massCenter || [0, 0, 0]), d.mass);
    mass += d.mass;
  }
  if (mass > 0) middle.divideScalar(mass);
  let index = 0;
  for (const [top, group] of groups) {
    const span = frame.get(top)?.span;
    if (!span) continue;
    let low = Infinity,
      high = -Infinity,
      area = 0;
    const center = new T.Vector3();
    for (const p of group) {
      const d = spec(p),
        along = new T.Vector3(...p.p).dot(span),
        half = d.size[0] / 2,
        wing = d.wing ?? 0;
      low = Math.min(low, along - half);
      high = Math.max(high, along + half);
      area += wing;
      center.addScaledVector(partPointToVessel(p, d.ac || [0, 0, 0]), wing);
    }
    if (!(area > 0) || !(high > low)) continue;
    center.divideScalar(area);
    const at = center.dot(span),
      mid = middle.dot(span),
      // The end nearer the craft's middle moves to it; the core is half the mean chord of the panels.
      [inner, outer] = mid <= low ? [mid, high] : mid >= high ? [mid, low] : [low, high],
      surface = {
        index: index++,
        root: center.clone().addScaledVector(span, inner - at),
        tip: center.clone().addScaledVector(span, outer - at),
        core: area / (high - low) / 2
      };
    halves.push({surface, group, span, moved: inner === mid});
  }
  // Pair the halves that meet at the middle from opposite sides.
  const paired = new Set<number>();
  for (const [i, a] of halves.entries()) {
    if (paired.has(i) || !a.moved) continue;
    const j = halves.findIndex(
      (b, k) =>
        k > i &&
        !paired.has(k) &&
        b.moved &&
        a.span.dot(b.span) < -0.98 &&
        a.surface.root.distanceTo(b.surface.root) < Math.max(a.surface.core, b.surface.core)
    );
    if (j < 0) continue;
    const b = halves[j];
    paired.add(i).add(j);
    const wing = {
      index: a.surface.index,
      root: b.surface.tip.clone(),
      tip: a.surface.tip.clone(),
      core: (a.surface.core + b.surface.core) / 2
    };
    a.surface = wing;
    b.surface = wing;
  }
  // Roll the wakes up: π/4 of the span about the middle of a whole wing, of a lone half from its root.
  const rolled = new Map<WingSurface, WingSurface>();
  for (const [i, {surface, moved}] of halves.entries()) {
    if (rolled.has(surface)) continue;
    const half = moved && !paired.has(i),
      center = half ? surface.root : surface.root.clone().add(surface.tip).multiplyScalar(0.5),
      reach = (end: T.Vector3) => center.clone().lerp(end, Math.PI / 4);
    rolled.set(surface, {
      ...surface,
      root: half ? surface.root.clone() : reach(surface.root),
      tip: reach(surface.tip)
    });
  }
  for (const {surface, group} of halves)
    for (const p of group) surfaces.set(p.id, rolled.get(surface) ?? surface);
  return surfaces;
}
