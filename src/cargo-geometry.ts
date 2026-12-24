import type {Bay, BodyShape, PartShape} from './shape.js';
import {bodySkin} from './shape-skin.js';
// Local Y is the fuselage axis; local +Z is the cargo opening.
export interface CargoBox {
  center: number[];
  size: number[];
  rotation?: number[];
  /** Its share of the part's mass beside the other boxes'; absent, its volume. */
  weight?: number;
}
export interface CargoBayDefinition {
  /** A shaped hold: its walls follow its skin and only the part under its doors opens. */
  shape?: PartShape;
  size: readonly number[];
  cargoBay: {wall: number};
  massCenter?: readonly number[];
}
/** Narrows a catalogue definition to one with a cargo bay (the check the callers already make). */
export function hasCargoBay<D extends {cargoBay?: {wall: number}}>(
  d: D
): d is D & {cargoBay: {wall: number}} {
  return !!d.cargoBay;
}
export function cargoShellBoxes(d: CargoBayDefinition, open = false): CargoBox[] {
  if (d.shape?.kind === 'body' && d.shape.bay)
    return shapedHoldBoxes(d.shape, d.shape.bay, d.cargoBay.wall, open);
  const [w, l, h] = d.size,
    t = d.cargoBay.wall,
    r = w / 2 - t / 2,
    N = 24,
    boxes: CargoBox[] = [];
  for (let i = 0; i < N; i++) {
    const theta = ((i + 0.5) * 2 * Math.PI) / N,
      x = r * Math.sin(theta),
      z = r * Math.cos(theta),
      side = Math.sign(x);
    boxes.push({
      center: [x + (open && z > 0 ? (side * w) / 2 : 0), 0, z],
      size: [2 * r * Math.tan(Math.PI / N), l, t],
      rotation: [0, theta, 0]
    });
  }
  boxes.push({center: [0, 0, -2.38], size: [3, 9.2, 0.16]});
  return boxes;
}
/** How far (rad) a shaped hold's doors swing out. */
export const DOOR_SWING = 2.2;
/** Panels round a shaped hold: ahead of, beside and behind the doors, the doors themselves, and the floor. */
function shapedHoldBoxes(shape: BodyShape, bay: Bay, t: number, open: boolean): CargoBox[] {
  const skin = bodySkin(shape),
    N = 20,
    boxes: CargoBox[] = [],
    stretches = [0, bay.from, bay.to, 1];
  for (let k = 0; k < 3; k++) {
    const from = (stretches[k] - 0.5) * shape.length,
      to = (stretches[k + 1] - 0.5) * shape.length,
      y = (from + to) / 2,
      s = skin.at(y);
    for (let i = 0; i < N; i++) {
      const a = ((i + 0.5) * 2 * Math.PI) / N,
        p = skin.point(y, a),
        q = skin.point(y, (i * 2 * Math.PI) / N),
        r = skin.point(y, ((i + 1) * 2 * Math.PI) / N),
        turn = Math.atan2(q.z - r.z, r.x - q.x),
        round = a > Math.PI ? a - 2 * Math.PI : a,
        door = k === 1 && Math.abs(round) < bay.half,
        inward = [Math.sin(turn), Math.cos(turn)],
        center: [number, number, number] = [p.x - (inward[0] * t) / 2, y, p.z - (inward[1] * t) / 2],
        size = [Math.hypot(r.x - q.x, r.z - q.z), to - from, t];
      // Open, the doors' plates stand beside the hold as the stock bay's do: the centre of mass keeps its
      // height, which a swing would change (they are drawn swung out).
      if (door && open) center[0] += Math.sign(round) * 0.5 * s.w;
      boxes.push({center, size, rotation: [0, turn, 0]});
    }
    if (k === 1)
      boxes.push({center: [s.x, 0, s.z - 0.4 * s.h], size: [0.58 * s.w, shape.length * 0.96, 0.04]});
  }
  return boxes;
}
export function cargoMassCenter(d: CargoBayDefinition): number[] {
  const result = [0, 0, 0];
  let total = 0;
  for (const b of cargoShellBoxes(d)) {
    const v = b.size.reduce((a, b) => a * b, 1);
    total += v;
    b.center.forEach((n, i) => (result[i] += n * v));
  }
  return result.map(n => n / total);
}
export function cargoCollisionBoxes(d: CargoBayDefinition, open = false): CargoBox[] {
  return cargoShellBoxes(d, open).map(b => ({
    ...b,
    center: b.center.map((n, i) => n - (d.massCenter?.[i] || 0))
  }));
}
export function syncCargoVisual(
  visual: import('three').Object3D,
  p: {cargoOpen?: boolean},
  d: {cargoBay?: unknown; size: readonly number[]}
): void {
  if (!d.cargoBay) return;
  for (const [name, side] of [
    ['CargoDoorLeft', -1],
    ['CargoDoorRight', 1]
  ] as const) {
    const door = visual.getObjectByName(name);
    if (!door) continue;
    // A shaped hold's doors swing about their sills (part-visuals.ts hangs them there); the stock ones slide.
    if (door.userData.swings) door.rotation.y = p.cargoOpen ? side * DOOR_SWING : 0;
    else door.position.x = side * (p.cargoOpen ? d.size[0] / 2 : 0);
  }
}
