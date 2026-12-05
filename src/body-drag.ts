import {cargoShellBoxes, hasCargoBay, type CargoBox} from './cargo-geometry.js';
import * as T from 'three';
import {PARTS, type PartDefinition} from './catalog.js';
import {partRotation, type AeroPart} from './aero.js';
import {gearRetracted} from './landing-gear.js';
import physics, {sharedPhysics} from './physics.js';
await physics.init();
// D = 1/2 rho v² Cd A. Bounding-box face quadrature approximates exposed
// projected area; this is a game model, not measured Cd or CFD. Compressibility
// (engine/src/mach.rs) scales each face's coefficient with the Mach number along
// its normal: bluff faces with the stagnation pressure, faired ends with a
// transonic wave-drag hump, discs on their forebody share. Below Mach 0.6 the
// coefficients are those at rest. Wings have their own lift/drag and are excluded.
//
// Two terms carry what the faces facing the wind miss on a streamlined body:
// - Base drag: a blunt end of a part's axis facing aft into open air (rays downstream
//   leave the craft) pays BASE_DRAG on its box face, with its own Mach curve
//   (mach.rs base), except the exhaust end of an engine that is firing, whose plume
//   fills the dead air behind it. Faired and disc ends have none (a disc's 1.1
//   already holds its base suction).
// - Skin friction: SKIN_FRICTION on the wetted area, the box faces not inside another
//   box, times π/4 on round parts (a circle's perimeter and area against its box's).
//   It does not depend on the wind direction or the Mach number.
export const MIN_BODY_DRAG_FORCE = 1e-4; // Newtons; upper bound, not a speed cutoff.
export interface BodyDragPart extends AeroPart {
  id: string;
  cargoOpen?: boolean;
}
export interface BodyDragBox {
  id: string;
  type: string;
  center: T.Vector3;
  half: T.Vector3;
  rotation: T.Quaternion;
  axes: T.Vector3[];
}
export interface BodyAerodynamics {
  dispose(): void;
  /** Engines firing now (thrust by part id, as engineBurn returns): their exhaust ends lose base drag. */
  burning(thrust: ReadonlyMap<string, number>): void;
  /** Wetted area (m²) carrying skin friction. */
  wettedArea: number;
  /** Upper bound of the drag area below MACH_DRAG_ONSET; MACH_DRAG_MAX times it bounds any Mach. */
  maxCdArea: number;
  /** Drag area (Cd·A, m²) for wind along `direction` (vessel axes) at free-stream Mach `mach`. */
  dragArea(direction: T.Vector3, mach: number): number;
}
export interface BodyDragResult {
  force: T.Vector3;
  cdArea: number;
}
/** Drag coefficient of a bluff box face, on the face area. */
export const BLUFF_FACE_DRAG = 0.4;
/**
 * Base drag coefficient of a blunt aft end, on its area, at low speed: Hoerner (Fluid-Dynamic Drag,
 * ch. 3) gives 0.029 / sqrt(C_Df) on the base area for a cylinder with a flat base, C_Df the forebody's
 * friction drag on that area, about 0.1–0.2 for rocket and fuselage proportions.
 */
export const BASE_DRAG = 0.12;
/**
 * Skin friction drag per m² of wetted area: a turbulent flat plate's Cf 0.0025 (Schlichting's
 * 0.455 / (log10 Re)^2.58 gives 0.0030 to 0.0020 for Re 1e7 to 1.5e8, a light aircraft to a rocket in
 * the low atmosphere) times a form factor 1.2 for the supervelocities of a body of fineness about 6
 * (Hoerner 1 + 1.5/f^1.5 + 7/f³ = 1.13, Raymer 1 + 60/f³ + f/400 = 1.29).
 */
export const SKIN_FRICTION = 0.0025 * 1.2;
/** Largest factor compressibility puts on base drag (mach.rs base: 2.5 at Mach 1). */
const BASE_DRAG_MAX = 2.5;
/** Below this Mach number the drag coefficients are those at rest (engine/src/mach.rs ONSET). */
export const MACH_DRAG_ONSET = 0.6;
/**
 * Largest factor compressibility puts on a face's drag: the hypersonic stagnation pressure
 * coefficient of air, 1.8394 (bluff faces; faired faces are capped at bluff, discs reach 1.57).
 */
export const MACH_DRAG_MAX = 1.84;
/** Kind of a face for the Mach factor: 0 bluff, 1 faired (below the bluff coefficient), 2 disc. */
export function faceKind(coefficient: number, disc: boolean): number {
  return disc ? 2 : coefficient < BLUFF_FACE_DRAG ? 1 : 0;
}
/**
 * Drag coefficients of a part's +Y and -Y faces, on the area of the box face. A disc is a round plate
 * (Cd 1.1 on its circle) either way; a streamlined nose is faired on +Y only; a part may declare both.
 */
export function axialDragCoefficients(
  d: Pick<PartDefinition, 'bodyDragShape' | 'streamlinedNose' | 'axialDrag'>
): [number, number] {
  if (d.bodyDragShape === 'disc-y') return [(Math.PI / 4) * 1.1, (Math.PI / 4) * 1.1];
  if (d.axialDrag) return [d.axialDrag[0], d.axialDrag[1]];
  return [d.streamlinedNose ? 0.15 : BLUFF_FACE_DRAG, BLUFF_FACE_DRAG];
}
/** Whether a part is a body of revolution about its axis (its box overstates its surface by 4/π). */
function round(d: PartDefinition): boolean {
  return !!(d.stackDiameters || d.surfaceRound || d.skinProfile || d.bodyDragShape === 'disc-y');
}
/**
 * Base drag coefficients of a part's +Y and -Y ends when they face aft, on the box face: blunt ends
 * only, BASE_DRAG on the end's own circle where its stack diameter is known (an adapter's narrow
 * end), on the box's inscribed circle for another round part, or on the box face.
 */
export function baseDragCoefficients(d: PartDefinition): [number, number] {
  if (d.bodyDragShape === 'disc-y') return [0, 0];
  const [front, rear] = axialDragCoefficients(d),
    face = d.size[0] * d.size[2],
    end = (coefficient: number, diameter: number | null | undefined): number => {
      if (coefficient < BLUFF_FACE_DRAG) return 0;
      if (diameter) return (BASE_DRAG * (Math.PI / 4) * diameter * diameter) / face;
      return round(d) ? (Math.PI / 4) * BASE_DRAG : BASE_DRAG;
    };
  return [end(front, d.stackDiameters?.[0]), end(rear, d.stackDiameters?.[1])];
}
/**
 * Wetted area of the boxes: each face's share (of 4×4 points just outside it) not inside another box,
 * times π/4 for round parts.
 */
export function wettedArea(boxes: readonly BodyDragBox[]): number {
  const keys = ['x', 'y', 'z'] as const,
    inverse = boxes.map(b => b.rotation.clone().invert()),
    local = new T.Vector3(),
    point = new T.Vector3();
  let total = 0;
  boxes.forEach((box, index) => {
    let area = 0;
    for (let axis = 0; axis < 3; axis++)
      for (const side of [-1, 1]) {
        const key = keys[axis],
          u = keys[(axis + 1) % 3],
          v = keys[(axis + 2) % 3];
        let open = 0;
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 4; j++) {
            point.set(0, 0, 0);
            point[key] = side * (box.half[key] + 0.01);
            point[u] = box.half[u] * ((i + 0.5) / 2 - 1);
            point[v] = box.half[v] * ((j + 0.5) / 2 - 1);
            point.applyQuaternion(box.rotation).add(box.center);
            const inside = boxes.some((other, n) => {
              if (n === index) return false;
              local.copy(point).sub(other.center).applyQuaternion(inverse[n]);
              return (
                Math.abs(local.x) <= other.half.x &&
                Math.abs(local.y) <= other.half.y &&
                Math.abs(local.z) <= other.half.z
              );
            });
            if (!inside) open++;
          }
        area += (4 * box.half[u] * box.half[v] * open) / 16;
      }
    total += area * (round(PARTS[box.type]) ? Math.PI / 4 : 1);
  });
  return total;
}
export function bodyDragBoxes(parts: BodyDragPart[], gearDeployed = true): BodyDragBox[] {
  return parts
    .filter(p => !PARTS[p.type].wing && !gearRetracted(p, gearDeployed))
    .flatMap((p): BodyDragBox[] => {
      const d = PARTS[p.type],
        rotation = partRotation(p),
        pieces: CargoBox[] = hasCargoBay(d)
          ? cargoShellBoxes(d, p.cargoOpen)
          : [{center: d.dragBox?.center ?? [0, 0, 0], size: d.dragBox?.size ?? d.size}];
      return pieces.map(piece => {
        const q = rotation
          .clone()
          .multiply(new T.Quaternion().setFromEuler(new T.Euler(...(piece.rotation || [0, 0, 0]))));
        return {
          id: p.id,
          type: p.type,
          center: new T.Vector3(...piece.center).applyQuaternion(rotation).add(new T.Vector3(...p.p)),
          half: new T.Vector3(...piece.size).multiplyScalar(0.5),
          rotation: q,
          axes: [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)].map(a =>
            a.applyQuaternion(q)
          )
        };
      });
    });
}
const abandoned = new FinalizationRegistry<{wasm: NonNullable<ReturnType<typeof sharedPhysics>>; id: number}>(
  ({wasm, id}) => wasm.drag_release(id)
);

export function createBodyAerodynamics(parts: BodyDragPart[], gearDeployed = true): BodyAerodynamics {
  const boxes = bodyDragBoxes(parts, gearDeployed);

  const wetted = wettedArea(boxes),
    friction = SKIN_FRICTION * wetted;
  // Faces at their bluff or disc coefficient, both ends at the peak base drag, and the friction.
  const maxCdArea =
    boxes.reduce(
      (sum, b) =>
        sum +
        4 *
          (b.half.x * b.half.y + b.half.y * b.half.z + b.half.z * b.half.x) *
          (PARTS[b.type].bodyDragShape === 'disc-y' ? 1.1 : BLUFF_FACE_DRAG) +
        8 * b.half.x * b.half.z * BASE_DRAG * BASE_DRAG_MAX,
      0
    ) + friction;
  const wasm = sharedPhysics();
  if (!wasm) throw Error('胴体抵抗の物理エンジンが未初期化です');
  const id = wasm.drag_create(boxes.length);
  try {
    const stride = 22;
    const rows = new Float64Array(wasm.memory.buffer, wasm.drag_rows(id), boxes.length * stride);
    boxes.forEach((box, i) => {
      const j = i * stride,
        d = PARTS[box.type];
      box.center.toArray(rows, j);
      box.half.toArray(rows, j + 3);
      box.axes.forEach((axis, k) => axis.toArray(rows, j + 6 + 3 * k));
      const [front, rear] = axialDragCoefficients(d),
        disc = d.bodyDragShape === 'disc-y';
      [rows[j + 15], rows[j + 16]] = [front, rear];
      [rows[j + 17], rows[j + 18]] = [faceKind(front, disc), faceKind(rear, disc)];
      [rows[j + 19], rows[j + 20]] = baseDragCoefficients(d);
      rows[j + 21] = 0;
    });
    // Rows of the parts that can fire out of their -Y end.
    const engines = boxes.flatMap((box, i) =>
      PARTS[box.type].thrust ? [{id: box.id, row: i * stride + 21}] : []
    );
    const model: BodyAerodynamics = {
      maxCdArea,
      wettedArea: wetted,
      burning(thrust) {
        if (!engines.length) return;
        // Memory may have grown since the rows were written: take a fresh view.
        const rows = new Float64Array(wasm.memory.buffer, wasm.drag_rows(id), boxes.length * stride);
        for (const e of engines) rows[e.row] = (thrust.get(e.id) ?? 0) > 0 ? 1 : 0;
      },
      dragArea(direction, mach) {
        return wasm.drag_area(id, direction.x, direction.y, direction.z, mach) + friction;
      },
      dispose() {
        if (abandoned.unregister(model)) wasm.drag_release(id);
      }
    };
    abandoned.register(model, {wasm, id}, model);
    return model;
  } catch (error) {
    wasm.drag_release(id);
    throw error;
  }
}
/**
 * `soundSpeed` (m/s) is that of the air the vessel flies through (planet.ts atmosphere()). Call the
 * model's `burning` first when engines fire.
 */
export function bodyDrag(
  model: BodyAerodynamics,
  orientation: T.Quaternion,
  velocity: T.Vector3,
  density: number,
  soundSpeed: number
): BodyDragResult {
  const speed = velocity.length();
  if (speed < 1e-8 || density <= 0) return {force: new T.Vector3(), cdArea: 0};
  const mach = speed / soundSpeed;
  // Near rest the wind direction is numerical noise, invalidating the directional
  // cache every step. Skip quadrature only when even fully exposed drag is tiny.
  if (
    0.5 * density * speed * speed * model.maxCdArea * (mach > MACH_DRAG_ONSET ? MACH_DRAG_MAX : 1) <
    MIN_BODY_DRAG_FORCE
  )
    return {force: new T.Vector3(), cdArea: 0};
  const local = velocity.clone().applyQuaternion(orientation.clone().invert()),
    cdArea = model.dragArea(local, mach);
  return {force: velocity.clone().multiplyScalar(-0.5 * density * speed * cdArea), cdArea};
}
