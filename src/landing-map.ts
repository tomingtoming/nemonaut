// The automatic landing on the orbit map: the marks of its target and of the predicted touchdown, and the
// press on a body's ground that sets the target (MechJeb's "Pick target on map"). flight-map.ts draws the
// marks and reports the press; rocket-landing-panel.ts owns both. No DOM.
import type {SurfacePoint} from './surface-point.js';
export interface GroundMark {
  key: string;
  point: SurfacePoint;
  label: string;
  color: string;
}
let marks: () => readonly GroundMark[] = () => [],
  picking: ((point: SurfacePoint | null) => void) | null = null;
export function registerGroundMarks(source: typeof marks): void {
  marks = source;
}
export const groundMarks = (): readonly GroundMark[] => marks();
/** The next press on the ground answers `done`; null gives it up. */
export function pickGround(done: ((point: SurfacePoint | null) => void) | null): void {
  const before = picking;
  picking = done;
  if (before && before !== done) before(null);
}
export const pickingGround = (): boolean => picking !== null;
export function groundPicked(point: SurfacePoint): void {
  const done = picking;
  picking = null;
  done?.(point);
}
