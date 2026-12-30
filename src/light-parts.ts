// The moving pieces of the parts that push with light: the wheels of the drive, which turn as it burns, and the grains behind the
// windows of their tank, which stand as high as it is full. Drawn only. No import-time side effects.
import * as T from 'three';

interface Pieces {
  wheels: T.Object3D[];
  grains: T.Object3D | null;
  /** rad/s, and the flight's time it was last turned at. */
  speed: number;
  time: number | null;
}
const fitted = new WeakMap<T.Object3D, Pieces>();
/** At full thrust half a turn a second (catalog.ts: what that burns), gathered and lost in about a second. */
export const WHEEL_SPEED = Math.PI;
const LAG = 0.8;

/** Finds the pieces of a part's model, if it has any; the tank is shown filled to `fill` (0 to 1). */
export function fitLightParts(o: T.Object3D, visual: T.Object3D, fill: number): void {
  const wheels: T.Object3D[] = [];
  visual.traverse(node => {
    if (/^Wheel\d+$/.test(node.name)) wheels.push(node);
  });
  const grains = visual.getObjectByName('Grains') ?? null;
  if (!wheels.length && !grains) return;
  // (No two alike.)
  for (const [i, wheel] of wheels.entries()) wheel.rotation.y = i * 2.4;
  fitted.set(o, {wheels, grains, speed: 0, time: null});
  showGrains(o, fill);
}
/** How high the grains stand behind their windows (0 to 1). */
export function showGrains(o: T.Object3D | undefined, fill: number): void {
  const grains = o && fitted.get(o)?.grains;
  if (!grains) return;
  grains.visible = fill > 0.001;
  grains.scale.y = T.MathUtils.clamp(fill, 0.02, 1);
}
/**
 * One frame of a flight: `power` is the share of its thrust the drive gives (0 to 1), `fill` how full the tank is; both 0 on
 * a wreck, where the wheels run down and the light goes out.
 */
export function updateLightParts(o: T.Object3D | undefined, time: number, power: number, fill: number): void {
  const pieces = o && fitted.get(o);
  if (!pieces) return;
  showGrains(o, fill);
  if (!pieces.wheels.length) return;
  const dt = pieces.time === null ? 0 : T.MathUtils.clamp(time - pieces.time, 0, 0.1),
    target = WHEEL_SPEED * T.MathUtils.clamp(power, 0, 1);
  pieces.time = time;
  pieces.speed = target + (pieces.speed - target) * Math.exp(-dt / LAG);
  if (pieces.speed < 1e-3) return;
  for (const wheel of pieces.wheels)
    wheel.rotation.y = (wheel.rotation.y + pieces.speed * dt) % (2 * Math.PI);
}
/** The speed of the wheels (rad/s) of a part, for checks; null where there are none. */
export const wheelSpeed = (o: T.Object3D): number | null => {
  const pieces = fitted.get(o);
  return pieces?.wheels.length ? pieces.speed : null;
};
