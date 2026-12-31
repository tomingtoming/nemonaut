// Solar wings that fold: the panels lie on each other flat against the hull until the wing is opened. The state is a
// setting of the part (`solarOpen`; absent: open, as every craft made before wings folded). Folded, a wing gives no
// power, and its mass, its collider and its drag are those of the pack at its root. Opening it in flight keeps the
// craft's momentum, as gear and cargo doors do. The air does not break an open wing: windWarning() says so instead
// of doing it. The measures are those of the models (generate_hero_fittings.py solar()). Pure: no DOM.
import type {PartShape} from './shape.js';
import * as T from 'three';
import {angularMomentum, angularVelocity} from './angular-momentum.js';
import {PARTS, type PartVector} from './catalog.js';

export interface SolarPart {
  type: string;
  solarOpen?: boolean;
  /** A wing with cells on its upper side (shape-spec.ts). */
  shape?: PartShape;
}
/** Seconds for a wing to open or fold on screen. */
export const SOLAR_TRAVEL_TIME = 6;
/** Dynamic pressure (Pa) above which an open wing would not stand the wind: 40 m/s at sea level. */
export const SOLAR_PRESSURE_LIMIT = 1000;

/** Whether this part type is a wing that folds. */
export const foldsUp = (type: string): boolean => (PARTS[type]?.solarPanels ?? 0) > 0;
/** Whether this wing is folded now. */
export const isFolded = (p: SolarPart): boolean => p.solarOpen === false && foldsUp(p.type);

export interface WingMeasures {
  /** Hinge at the root (x), length of the yoke, of one panel, and how far apart folded panels lie. */
  root: number;
  yoke: number;
  span: number;
  step: number;
}
export function wingMeasures(type: string): WingMeasures {
  const {size, solarPanels} = PARTS[type];
  if (!solarPanels) throw Error('折りたためない部品です: ' + type);
  const [length, , thick] = size,
    span = length / (solarPanels + 0.5);
  return {
    root: Math.min(thick * 0.42, 0.05) - length / 2,
    yoke: span / 2,
    span,
    step: 0.55 * thick
  };
}
/** The box of a folded wing in the part's own axes: flat on the hull, about the root. */
export function foldedBox(type: string): {center: PartVector; size: PartVector} {
  const {size, solarPanels = 0} = PARTS[type],
    {root, span, step} = wingMeasures(type),
    depth = root + size[0] / 2 + solarPanels * step + 0.35 * size[2];
  return {center: [(depth - size[0]) / 2, 0, 0], size: [depth, size[1], span + 2 * step]};
}
/** The angles (rad, about Y) of the yoke and of each panel against the one before it; `open` 0 … 1. */
export function wingAngles(type: string, open: number): {yoke: number; panels: number[]} {
  const count = PARTS[type].solarPanels ?? 0,
    // All hinges together: yoke and panels stand as a zigzag, no piece of which ever turns back into the hull.
    folded = 1 - T.MathUtils.smoothstep(open, 0, 1);
  return {
    yoke: (folded * Math.PI) / 2,
    panels: Array.from({length: count}, (_, i) => (i % 2 ? 1 : -1) * Math.PI * folded)
  };
}

/**
 * The way the cells of a panel look (craft axes turned by `q`). An open wing turns about its own boom, its local X, as
 * near to the sun as that takes it, from whichever side the sun shines; a panel fixed on a deck looks along its Z, and a
 * wing with cells the way its upper side does. A
 * function of attitude and sun alone: nothing is kept, so it holds under warp and for craft nobody looks at.
 */
export function panelNormal(p: SolarPart & {r: PartVector}, q: T.Quaternion, sun: T.Vector3): T.Vector3 {
  const turn = q.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r))),
    own = new T.Vector3(0, 0, p.shape?.kind === 'wing' ? p.shape.hand : 1).applyQuaternion(turn);
  if (!foldsUp(p.type) || isFolded(p)) return own;
  const boom = new T.Vector3(1, 0, 0).applyQuaternion(turn),
    toward = sun.clone().addScaledVector(boom, -boom.dot(sun));
  return toward.lengthSq() > 1e-8 ? toward.normalize() : own;
}
/** The angle (rad, about the boom) at which an open wing then stands. */
export function trackAngle(p: SolarPart & {r: PartVector}, q: T.Quaternion, sun: T.Vector3): number {
  const turn = q
      .clone()
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r)))
      .invert(),
    n = panelNormal(p, q, sun).applyQuaternion(turn);
  return Math.atan2(-n.y, n.z);
}
/** The vessel fields that opening a wing reads and changes. */
export interface SolarVessel {
  parts: readonly (SolarPart & {id: string})[];
  body: Parameters<typeof angularMomentum>[0];
  q: T.Quaternion;
  omega: T.Vector3;
  pos: T.Vector3;
  stats: {com: T.Vector3};
  buildColliders(): void;
  vesselStats(): SolarVessel['stats'];
}
/** Opens or folds these wings of a vessel; whether anything moved. */
export function setSolarWings<V extends SolarVessel>(
  v: V & {vesselStats(): V['stats']},
  open: boolean,
  ids: ReadonlySet<string> | null = null
): boolean {
  const moved = v.parts.filter(
    p => foldsUp(p.type) && isFolded(p) === open && (ids === null || ids.has(p.id))
  );
  if (!moved.length) return false;
  const momentum = angularMomentum(v.body, v.q, v.omega),
    before = v.vesselStats().com;
  for (const p of moved) p.solarOpen = open;
  v.buildColliders();
  v.stats = v.vesselStats();
  // The craft gives way to the mass that moves: its centre of mass stays where it is.
  v.pos.add(before.clone().sub(v.stats.com).applyQuaternion(v.q));
  v.omega.copy(angularVelocity(v.body, v.q, momentum));
  return true;
}
/** What the wings of a craft are: null without any that fold. */
export function wingsState(parts: readonly SolarPart[]): 'open' | 'folded' | 'mixed' | null {
  const wings = parts.filter(p => foldsUp(p.type)),
    folded = wings.filter(isFolded).length;
  return !wings.length ? null : !folded ? 'open' : folded === wings.length ? 'folded' : 'mixed';
}
/** Whether open wings stand in too strong a wind: `pressure` is the dynamic pressure (Pa). */
export const windTooStrong = (parts: readonly SolarPart[], pressure: number): boolean =>
  pressure > SOLAR_PRESSURE_LIMIT && parts.some(p => foldsUp(p.type) && !isFolded(p));
