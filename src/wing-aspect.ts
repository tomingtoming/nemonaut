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
import {PARTS, type PartVector} from './catalog.js';
import {partRotation} from './part-frame.js';
/** The part fields the grouping reads (a catalog Part satisfies it). */
export interface AspectPart {
  id: string;
  type: string;
  p: PartVector;
  r: PartVector;
  parent?: string | null;
}
/** Bounds on a surface's aspect ratio: a sliver or a lone strip stays a plausible wing. */
export const ASPECT_LIMITS: readonly [number, number] = [0.5, 24];
const limit = (aspect: number): number => Math.min(ASPECT_LIMITS[1], Math.max(ASPECT_LIMITS[0], aspect));
/** Aspect ratio of one wing part on its own, as a half wing: 2·span²/area. */
export function panelAspect(type: string): number {
  const d = PARTS[type];
  if (!d.wing) throw Error('翼面積のない部品です');
  return limit((2 * d.size[0] ** 2) / d.wing);
}
/** Aspect ratio by part id for every wing part of a craft. */
export function wingAspects(parts: readonly AspectPart[]): Map<string, number> {
  const wings = parts.filter(p => PARTS[p.type].wing),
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
  const aspects = new Map<string, number>();
  for (const [top, group] of groups) {
    const span = frame.get(top)?.span;
    if (!span) continue;
    let low = Infinity,
      high = -Infinity,
      area = 0;
    for (const p of group) {
      const d = PARTS[p.type],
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
/** Bounds on a section's thickness-to-chord ratio: a thin supersonic section to a thick subsonic one. */
export const THICKNESS_LIMITS: readonly [number, number] = [0.04, 0.12];
/** Share of the section chord a hinged control surface takes behind the surface it hangs on. */
const HINGED_CHORD_SHARE = 0.25;
/**
 * Thickness-to-chord ratio of a wing part's section, for its transonic wave drag: the thickness of
 * its box over its chord. A hinged control surface (a part with a `bodyMount`) is the aft quarter
 * of the section it hangs on, so its thickness counts against four times its own chord.
 */
export function wingThickness(type: string): number {
  const d = PARTS[type];
  if (!d.wing) throw Error('翼面積のない部品です');
  const chord = d.bodyMount ? d.size[1] / HINGED_CHORD_SHARE : d.size[1];
  return Math.min(THICKNESS_LIMITS[1], Math.max(THICKNESS_LIMITS[0], d.size[2] / chord));
}
