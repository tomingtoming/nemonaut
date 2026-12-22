import {bodyState} from './celestial.js';
import {projectTrackingPoint} from './tracking-orbits.js';
export interface ManeuverHandle {
  id: string;
  color: string;
  label: string;
  dx: number;
  dy: number;
  sign: number;
  /** The full name, shown while the pointer is on the handle. */
  name: string;
}
const NAMES: Record<string, readonly [string, string]> = {
  planDeltaV: ['逆行', '順行'],
  planNormal: ['軌道面−', '軌道面＋'],
  planRadial: ['内向き', '外向き']
};
/**
 * Where to draw each handle (unit vectors): along its direction on screen, turned aside when two axes lie
 * closer than `apart` rad there, so that their handles do not cover each other. A drag still follows the
 * true direction (dx, dy).
 */
export function spreadHandles(
  handles: readonly ManeuverHandle[],
  apart = 0.6
): {handle: ManeuverHandle; x: number; y: number}[] {
  const axes = handles
    .filter(h => h.sign > 0)
    .map(h => ({id: h.id, angle: Math.atan2(h.dy, h.dx)}))
    .map(a => ({...a, drawn: a.angle}));
  // The difference of two lines (not arrows): -π/2..π/2.
  const between = (a: number, b: number) => {
    const d = (((b - a) % Math.PI) + Math.PI) % Math.PI;
    return d > Math.PI / 2 ? d - Math.PI : d;
  };
  for (let round = 0; round < 40; round++)
    for (let i = 0; i < axes.length; i++)
      for (let j = i + 1; j < axes.length; j++) {
        const a = axes[i],
          b = axes[j];
        if (!a || !b) continue;
        const d = between(a.drawn, b.drawn),
          lack = apart - Math.abs(d);
        if (lack <= 0) continue;
        const push = ((d < 0 ? -1 : 1) * lack) / 2;
        a.drawn -= push;
        b.drawn += push;
      }
  return handles.map(handle => {
    const drawn = axes.find(a => a.id === handle.id)?.drawn ?? Math.atan2(handle.dy, handle.dx);
    return {handle, x: Math.cos(drawn) * handle.sign, y: Math.sin(drawn) * handle.sign};
  });
}
export interface PlacedHandle {
  handle: ManeuverHandle;
  /** The centre of the handle, canvas px. */
  x: number;
  y: number;
}
/** A box a handle must not lie in or under, canvas px. */
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** Where a handle can go when its own place is covered: how far aside (rad), and how far from the node. */
const ASIDE = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.75, -1.75, 2.2, -2.2, 2.7, -2.7],
  REACHES = [1, 0.72, 1.45];
/**
 * Puts the handles of a node at (x, y) around it, `reach` px away along the directions of spreadHandles.
 * One that would be under a panel or outside the map is drawn aside, clear of the others, so that every
 * handle can be taken; a drag still follows its true direction.
 */
export function placeHandles(
  spread: readonly {handle: ManeuverHandle; x: number; y: number}[],
  x: number,
  y: number,
  {reach, radius, bounds, covered}: {reach: number; radius: number; bounds: Box; covered: readonly Box[]}
): PlacedHandle[] {
  const at = (h: {x: number; y: number}, angle: number, far: number) => ({
      x: x + (h.x * Math.cos(angle) - h.y * Math.sin(angle)) * reach * far,
      y: y + (h.x * Math.sin(angle) + h.y * Math.cos(angle)) * reach * far
    }),
    open = (p: {x: number; y: number}) =>
      p.x - radius >= bounds.left &&
      p.x + radius <= bounds.right &&
      p.y - radius >= bounds.top &&
      p.y + radius <= bounds.bottom &&
      !covered.some(
        b =>
          p.x + radius > b.left && p.x - radius < b.right && p.y + radius > b.top && p.y - radius < b.bottom
      ),
    placed: (PlacedHandle | null)[] = spread.map(h => {
      const p = at(h, 0, 1);
      return open(p) ? {handle: h.handle, ...p} : null;
    });
  for (const [i, h] of spread.entries()) {
    if (placed[i]) continue;
    const free = REACHES.flatMap(far => ASIDE.map(angle => at(h, angle, far))).find(
      p => open(p) && !placed.some(q => q && Math.hypot(q.x - p.x, q.y - p.y) < radius * 2 + 2)
    );
    placed[i] = {handle: h.handle, ...(free ?? at(h, 0, 1))};
  }
  return placed.flatMap(p => (p ? [p] : []));
}
/** Where a handle taken at `from` is while the pointer has moved by `pull`: on the line from its node. */
export function pulledHandle(
  node: {x: number; y: number},
  from: {x: number; y: number},
  pull: {x: number; y: number}
): {x: number; y: number} {
  const dx = from.x - node.x,
    dy = from.y - node.y,
    length = Math.hypot(dx, dy);
  if (!(length > 0)) return {x: from.x, y: from.y};
  const along = (pull.x * dx + pull.y * dy) / length;
  return {x: from.x + (dx / length) * along, y: from.y + (dy / length) * along};
}
export function maneuverHandles(
  preview:
    import('./maneuver.js').ManeuverPreview | import('./maneuver.js').NodeOrbitPreview | null | undefined,
  yaw: number,
  pitch: number
): ManeuverHandle[] {
  if (!preview?.burnVel) return [];
  const p = preview.burnVel
      .clone()
      .sub(bodyState(preview.orbit.body, preview.universalTime).velocity)
      .normalize(),
    n = preview.orbit.r.clone().cross(p).normalize(),
    r = p.clone().cross(n).normalize();
  if (n.lengthSq() < 0.5) return [];
  const axes: [string, import('three').Vector3, string, string][] = [
    ['planDeltaV', p, '#b5ed77', '順'],
    ['planNormal', n, '#d6a0ff', '面'],
    ['planRadial', r, '#7de6ef', '径']
  ];
  return axes.flatMap(([id, v, color, label]) => {
    const [x, y] = projectTrackingPoint(v.toArray(), yaw, pitch),
      length = Math.hypot(x, y);
    return length < 0.15
      ? []
      : [-1, 1].map(sign => ({
          id,
          color,
          label: label + (sign > 0 ? '＋' : '−'),
          dx: (x / length) * sign,
          dy: (-y / length) * sign,
          sign,
          name: NAMES[id]?.[sign > 0 ? 1 : 0] ?? label
        }));
  });
}
export function draggedComponent(
  start: number,
  dx: number,
  dy: number,
  handle: Pick<ManeuverHandle, 'dx' | 'dy' | 'sign'>,
  others: readonly number[],
  fine = false
): number {
  const max = Math.sqrt(Math.max(0, 1e8 - others.reduce((n, v) => n + v * v, 0))),
    value = start + (dx * handle.dx + dy * handle.dy) * handle.sign * (fine ? 0.1 : 1);
  return Math.max(-max, Math.min(max, value));
}
