// The moving pieces of the parts that push with light: the wheels of the drive, which turn as it burns, and the grains behind the
// windows of their tank, which stand as high as it is full; and the glow in the windows of a generator, which grows with what
// it gives. Drawn only. No import-time side effects.
import * as T from 'three';

interface Pieces {
  wheels: T.Object3D[];
  grains: T.Object3D | null;
  /** The light over the grains of a generator, and how bright it is (0 to 1). */
  glow: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> | null;
  lit: number;
  /** rad/s, and the flight's time it was last turned at. */
  speed: number;
  time: number | null;
}
const fitted = new WeakMap<T.Object3D, Pieces>();
/** At full thrust half a turn a second (catalog.ts: what that burns), gathered and lost in about a second. */
export const WHEEL_SPEED = Math.PI;
const LAG = 0.8;

/** The six windows of the generator (assets-source/generate_hero_light.py). */
export const PANES = {count: 6, radius: 0.5925, wide: 0.085, tall: 0.2} as const;
/** Red light at full load, over what the grains show by themselves. */
const GLOW = [0.9, 0.012, 0.004] as const;
function panes(): T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> {
  const at: number[] = [],
    index: number[] = [];
  for (let i = 0; i < PANES.count; i++) {
    const a = (i * 2 * Math.PI) / PANES.count,
      [out, along] = [
        new T.Vector3(Math.cos(a), 0, Math.sin(a)),
        new T.Vector3(-Math.sin(a), 0, Math.cos(a))
      ];
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ]) {
      const v = out
        .clone()
        .multiplyScalar(PANES.radius)
        .addScaledVector(along, (x * PANES.wide) / 2);
      at.push(v.x, (y * PANES.tall) / 2, v.z);
    }
    index.push(...[0, 2, 1, 0, 3, 2].map(k => 4 * i + k));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  geometry.setIndex(index);
  const mesh = new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({color: 0, blending: T.AdditiveBlending, transparent: true, depthWrite: false})
  );
  mesh.name = 'Glow';
  mesh.visible = false;
  mesh.raycast = () => {};
  return mesh;
}
/** Has the windows of a generator glow for the share of its power it gives (0 to 1). */
function showGlow(pieces: Pieces, load: number): void {
  const {glow} = pieces;
  if (!glow) return;
  pieces.lit = load;
  glow.visible = load > 0.004;
  // (The eye takes a tenth of the light for a third of it: a small load is to be seen as well.)
  glow.material.color.setRGB(...GLOW).multiplyScalar(Math.sqrt(load));
}
/** How bright the windows of a part's generator are, for checks; null where there are none. */
export const glowOf = (o: T.Object3D): number | null => {
  const pieces = fitted.get(o);
  return pieces?.glow ? pieces.lit : null;
};

/** Finds the pieces of a part's model, if it has any; the tank is shown filled to `fill` (0 to 1). */
export function fitLightParts(o: T.Object3D, visual: T.Object3D, fill: number, generates = false): void {
  const wheels: T.Object3D[] = [];
  visual.traverse(node => {
    if (/^Wheel\d+$/.test(node.name)) wheels.push(node);
  });
  const grains = visual.getObjectByName('Grains') ?? null;
  if (!wheels.length && !grains) return;
  // (No two alike.)
  for (const [i, wheel] of wheels.entries()) wheel.rotation.y = i * 2.4;
  const glow = generates ? panes() : null;
  if (glow) o.add(glow);
  fitted.set(o, {wheels, grains: generates ? null : grains, glow, lit: 0, speed: 0, time: null});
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
 * a wreck, where the wheels run down and the light goes out. `load` is the share of its power a generator gives.
 */
export function updateLightParts(
  o: T.Object3D | undefined,
  time: number,
  power: number,
  fill: number,
  load = 0
): void {
  const pieces = o && fitted.get(o);
  if (!pieces) return;
  showGrains(o, fill);
  if (!pieces.wheels.length && !pieces.glow) return;
  const dt = pieces.time === null ? 0 : T.MathUtils.clamp(time - pieces.time, 0, 0.1),
    target = WHEEL_SPEED * T.MathUtils.clamp(power, 0, 1);
  pieces.time = time;
  if (pieces.glow) showGlow(pieces, load + (pieces.lit - load) * Math.exp(-dt / LAG));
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
