import {foldedBox, isFolded} from './solar-wings.js';
import type {Shaped} from './shape.js';
import {cargoShellBoxes, hasCargoBay, type CargoBox} from './cargo-geometry.js';
import * as T from 'three';
import {spec, type PartDefinition} from './catalog.js';
import type {AeroPart} from './aero.js';
import {partRotation} from './part-frame.js';
import {gearRetracted} from './landing-gear.js';
import physics, {sharedPhysics} from './physics.js';
import {bodySkin} from './shape-skin.js';
await physics.init();
// D = 1/2 rho v² Cd A. Bounding-box face quadrature approximates exposed
// projected area; this is a game model, not measured Cd or CFD. Compressibility
// (engine/src/mach.rs) scales each face's coefficient with the Mach number along
// its normal: bluff faces with the stagnation pressure, faired ends with a
// transonic wave-drag hump on their wave drag basis (axialWaveDrag), discs on their
// forebody share. Below Mach 0.6 the coefficients are those at rest. Wings have
// their own lift/drag and are excluded.
//
// - Ends of a part's axis: its axial drag coefficients on the end's true
//   cross-section (π/4 of the box face on a round part).
// - Sides: a round part's sides take crossflow drag (CROSSFLOW_DRAG·sin²α on the planform,
//   across its axis against the wind's component across it: Allen and Perkins, sin³α
//   along the wind); a box's sides take BLUFF_FACE_DRAG on each face the same way, along
//   the face's normal.
// - Body lift: besides that viscous crossflow, a slender body of revolution gains the
//   potential normal force sin 2α·cos(α/2) on the cross-section it gains along the wind,
//   at its nose, and gives it back at a faired tail (engine/src/body_drag.rs). The normal
//   forces act at their parts' centres, so a fuselage feels its destabilising moment.
//
// Two terms carry what the faces facing the wind miss on a streamlined body:
// - Base drag: a blunt end of a part's axis facing aft into open air (rays downstream
//   from the end's own diameter leave the craft) pays BASE_DRAG on its area, with its
//   own Mach curve (mach.rs base), except the exhaust end of an engine that is firing,
//   whose plume fills the dead air behind it, and an air-breathing jet's exhaust,
//   which passes air even at idle. Faired and disc ends have none (a disc's 1.1
//   already holds its base suction).
// - Skin friction: SKIN_FRICTION on the wetted area, the box faces not inside another
//   box, times π/4 on round parts (a circle's perimeter and area against its box's).
//   It does not depend on the wind direction or the Mach number.
export const MIN_BODY_DRAG_FORCE = 1e-4; // Newtons; upper bound, not a speed cutoff.
export interface BodyDragPart extends AeroPart {
  id: string;
  parent?: string | null;
  cargoOpen?: boolean;
}
export interface BodyDragBox extends Shaped {
  id: string;
  center: T.Vector3;
  half: T.Vector3;
  rotation: T.Quaternion;
  axes: T.Vector3[];
}
export interface BodyAerodynamics {
  dispose(): void;
  /** Engines firing now (thrust by part id, as engineBurn returns): their exhaust ends lose base drag. */
  burning(thrust: ReadonlyMap<string, number>): void;
  /** Of a capsule behind its open heat shield: what turns that to the wind; null for every other craft. */
  shield: ShieldRest | null;
  /** Wetted area (m²) carrying skin friction. */
  wettedArea: number;
  /** Upper bound of the drag area below MACH_DRAG_ONSET; MACH_DRAG_MAX times it bounds any Mach. */
  maxCdArea: number;
  /** Drag area (Cd·A, m²) along the wind for wind along `direction` (vessel axes) at free-stream Mach `mach`. */
  dragArea(direction: T.Vector3, mach: number): number;
  /**
   * The whole body force for wind along `direction` (the vessel's motion through the air, vessel axes) at
   * free-stream Mach `mach`, in Cd·A (m²) along the force: the drag and the body lift (engine/src/body_drag.rs),
   * `normal` is the part of it that acts at the parts (the body's normal forces) and `moment` (m³) their
   * moment about the vessel origin; the rest (the ends, the bases, the skin friction) acts along the wind
   * through the centre of mass. Times the dynamic pressure they are newtons and N·m.
   */
  forceArea(direction: T.Vector3, mach: number): {force: T.Vector3; moment: T.Vector3; normal: T.Vector3};
}
export interface BodyDragResult {
  force: T.Vector3;
  /** Drag area along the wind (m²). */
  cdArea: number;
  /** Moment (N·m, world axes) of the body force about the centre of mass given to bodyDrag. */
  moment: T.Vector3;
}
/** Drag coefficient of a bluff box face, on the face area. */
export const BLUFF_FACE_DRAG = 0.4;
/**
 * Crossflow drag coefficient of a body of revolution, on its planform (diameter times length):
 * Allen and Perkins' viscous crossflow, a circular cylinder's drag across its axis. The sides of a
 * body at angle of attack α feel the crossflow's dynamic pressure, sin²α of the free stream's.
 */
export const CROSSFLOW_DRAG = 0.7;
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
 * Subsonic drag coefficients of a part's +Y and -Y faces, on the end's true cross-section (the circle
 * of a round part). A disc is a round plate (Cd 1.1 on its circle) either way; a streamlined nose is
 * faired on +Y only; a part may declare both.
 */
export function axialDragCoefficients(
  d: Pick<PartDefinition, 'bodyDragShape' | 'streamlinedNose' | 'axialDrag'>
): [number, number] {
  if (d.bodyDragShape === 'disc-y') return [1.1, 1.1];
  if (d.axialDrag) return [d.axialDrag[0], d.axialDrag[1]];
  return [d.streamlinedNose ? 0.15 : BLUFF_FACE_DRAG, BLUFF_FACE_DRAG];
}
/** Wave drag bases of a part's +Y and -Y faces (mach.rs face): axialWaveDrag, else axialDragCoefficients. */
export function waveDragBases(
  d: Pick<PartDefinition, 'bodyDragShape' | 'streamlinedNose' | 'axialDrag' | 'axialWaveDrag'>
): [number, number] {
  if (d.bodyDragShape !== 'disc-y' && d.axialWaveDrag) return [d.axialWaveDrag[0], d.axialWaveDrag[1]];
  return axialDragCoefficients(d);
}
/**
 * Whether a part is a slender body of revolution with potential lift (body_drag.rs): round, and not a
 * disc (a heat shield is no slender body).
 */
export function slenderBody(d: PartDefinition): boolean {
  return round(d) && d.bodyDragShape !== 'disc-y';
}
/**
 * Share of a part's box that its cross-section fills, which its ends' areas and its wetted surface are taken at:
 * π/4 for a round part.
 */
const sectionFill = (d: PartDefinition): number => d.ends?.share ?? (round(d) ? Math.PI / 4 : 1);
/** Whether a part is a body of revolution about its axis (its box overstates its surface by 4/π). */
export function round(d: PartDefinition): boolean {
  // A shaped body's sides feel the wind as a round body's do, whatever its section.
  // (A hold is reckoned as the plates it is made of, half a fairing as its box.)
  if (d.shape)
    return !d.cargoBay && (d.shape.kind === 'body' || (d.shape.kind === 'shell' && !d.surfaceCentred));
  return !!(d.stackDiameters || d.surfaceRound || d.skinProfile || d.bodyDragShape === 'disc-y');
}
/**
 * Base drag coefficients of a part's +Y and -Y ends when they face aft, on the box face: blunt ends
 * only, BASE_DRAG on the end's own circle where its stack diameter is known (an adapter's narrow
 * end), on the box's inscribed circle for another round part, or on the box face.
 */
export function baseDragCoefficients(d: PartDefinition): [number, number] {
  if (d.ends) return [...d.ends.base];
  if (d.bodyDragShape === 'disc-y') return [0, 0];
  // An air-breathing jet passes air through its exhaust end even when it gives no thrust (idle or
  // windmilling): there is no dead air behind it.
  const flowThrough = flowThroughExhaust(d);
  const [front, rear] = axialDragCoefficients(d),
    face = d.size[0] * d.size[2],
    end = (coefficient: number, diameter: number | null | undefined): number => {
      if (coefficient < BLUFF_FACE_DRAG) return 0;
      if (diameter) return (BASE_DRAG * (Math.PI / 4) * diameter * diameter) / face;
      return round(d) ? (Math.PI / 4) * BASE_DRAG : BASE_DRAG;
    };
  return [end(front, d.stackDiameters?.[0]), flowThrough ? 0 : end(rear, d.stackDiameters?.[1])];
}
/** Whether a part's -Y end is the exhaust of an air-breathing jet (not a propeller's nacelle). */
export function flowThroughExhaust(d: PartDefinition): boolean {
  return (
    !!d.thrust &&
    d.oxidizerSource === 'atmosphere' &&
    d.thrustMedium === 'air' &&
    !d.dragBox &&
    d.stackDiameters?.[1] === null
  );
}
/**
 * Share of the box face's side spanned by each end's own diameter, where its base is sampled: a
 * narrow end (an adapter's) has its base only behind its own disc.
 */
export function baseSpans(d: PartDefinition): [number, number] {
  if (d.ends) return [...d.ends.span];
  const side = Math.min(d.size[0], d.size[2]),
    span = (diameter: number | null | undefined) => (diameter ? Math.min(1, diameter / side) : 1);
  return [span(d.stackDiameters?.[0]), span(d.stackDiameters?.[1])];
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
        area += ((4 * box.half[u] * box.half[v] * open) / 16) * skinShare(spec(box), axis, side);
      }
    total += area * sectionFill(spec(box));
  });
  return total;
}
/** What makes a blunt craft behind an open heat shield hang on the wind shield first (shieldFirst()). */
export interface ShieldRest {
  /** The way the shield looks (vessel axes, unit). */
  normal: T.Vector3;
  /** How far (m) nearer to the shield than the parts say the weight of such a craft lies. */
  lever: number;
  /** Damping of its swinging: area times diameter squared (m⁴); times density and speed, halved, N·m per rad/s. */
  damping: number;
  /** Rows of the rings the shield stands in: hoops round its rim, no slender bodies of their own. */
  rings: ReadonlySet<string>;
}
/** A capsule's weight lies low, near its shield, a quarter of the diameter under the middle of its hull. */
const LOW_WEIGHT = 0.25;
/** Damping moment of the swing, on the shield's area and the square of its diameter: more than a wind tunnel would give, so
 * that a capsule left alone has settled when the air gets thick. */
const SWING = 4;
/** Longer than this many diameters, or wider than this many radii, a craft is no capsule behind its shield. */
const CAPSULE_LENGTH = 2.5,
  CAPSULE_WIDTH = 1.35;
/**
 * The rest of a capsule in the wind. Heat shields are blunt, and the craft behind them are packed heavy side down, so
 * that they turn the shield to the wind by themselves, as Mercury, Soyuz and Apollo did. The parts here carry their mass in
 * the middle of their boxes, which left a pod with a cover on its nose heavier above than below: it tumbled. The
 * drag is therefore taken to pull at a point that much behind the mass. Only for a commanded craft that is all shadow
 * of an open shield: with a stage under the shield, with wings, or longer or wider than a capsule nothing is added.
 */
export function shieldFirst(
  parts: readonly BodyDragPart[],
  boxes: readonly BodyDragBox[]
): ShieldRest | null {
  if (!parts.some(p => spec(p).control) || parts.some(p => spec(p).wing)) return null;
  let best: ShieldRest | null = null,
    widest = 0;
  for (const p of parts) {
    const {ablator, shieldRadius = 0, shieldNormal} = spec(p);
    if (!ablator || !shieldNormal || shieldRadius <= widest) continue;
    const normal = new T.Vector3(...shieldNormal).applyQuaternion(partRotation(p)),
      at = new T.Vector3(...p.p),
      // A decoupler's ring round the rim, once nothing hangs on it any more.
      rings = new Set(
        parts
          .filter(q => q.parent === p.id && spec(q).shroudSupport && !parts.some(r => r.parent === q.id))
          .map(q => q.id)
      ),
      fits = boxes.every(b => {
        if (b.id === p.id || rings.has(b.id)) return true;
        for (let i = 0; i < 8; i++) {
          const corner = b.center.clone().sub(at);
          b.axes.forEach((axis, k) =>
            corner.addScaledVector(axis, (i & (1 << k) ? 1 : -1) * b.half.getComponent(k))
          );
          const ahead = corner.dot(normal),
            // (The corners of a round part's box stand outside it.)
            aside = corner.addScaledVector(normal, -ahead).length() / (round(spec(b)) ? Math.SQRT2 : 1);
          if (
            ahead > 0.05 ||
            -ahead > CAPSULE_LENGTH * 2 * shieldRadius ||
            aside > CAPSULE_WIDTH * shieldRadius
          )
            return false;
        }
        return true;
      });
    if (!fits) continue;
    widest = shieldRadius;
    const across = 2 * shieldRadius;
    best = {
      normal,
      lever: LOW_WEIGHT * across,
      damping: SWING * Math.PI * shieldRadius ** 2 * across ** 2,
      rings
    };
  }
  return best;
}
/** Skin over box face: a shaped body's sides taper within its box, and a capped end has no face of its own. */
function skinShare({ends}: PartDefinition, axis: number, side: number): number {
  if (!ends) return 1;
  return axis === 1 ? ends.face[side > 0 ? 0 : 1] : ends.skin / ends.share;
}
/**
 * The ends' coefficients of a shaped body in its place. Its flat end face is usually joined to the next part and
 * only the slender ring of skin round it meets the wind, but the engine exposes the ends of boxes: what shows of
 * the box's face round the neighbour would pay for the face too, a false step at every shoulder. So the drag of the ring
 * and of what is open of the flat face is laid on the part of the box's face that shows.
 */
function joinedEnds(
  box: BodyDragBox,
  boxes: readonly BodyDragBox[],
  bare: readonly [number, number]
): [number, number] {
  const {ends} = spec(box);
  if (!ends || box.shape?.kind !== 'body') return [bare[0], bare[1]];
  const skin = bodySkin(box.shape),
    others = boxes.filter(b => b !== box),
    covered = (half: [number, number], middle: [number, number], y: number): number => {
      let inside = 0;
      for (let i = 0; i < 16; i++) {
        const point = new T.Vector3(
          middle[0] + half[0] * (((i % 4) + 0.5) / 2 - 1),
          y,
          middle[1] + half[1] * ((Math.floor(i / 4) + 0.5) / 2 - 1)
        )
          .applyQuaternion(box.rotation)
          .add(box.center);
        if (
          others.some(b =>
            b.axes.every((axis, k) => {
              const at = point.clone().sub(b.center).dot(axis);
              return Math.abs(at) <= b.half.getComponent(k);
            })
          )
        )
          inside++;
      }
      return inside / 16;
    };
  const end = (i: 0 | 1): number => {
    const face = ends.face[i];
    if (!face) return bare[i];
    const section = skin.end(i ? 'rear' : 'front'),
      y = (i ? -1 : 1) * (box.half.y + 0.01),
      joined = covered([section.w / 2, section.h / 2], [section.x, section.z], y);
    if (!joined) return bare[i];
    const shows = 1 - covered([box.half.x, box.half.z], [0, 0], y),
      drag = BLUFF_FACE_DRAG * face * (1 - joined) + ends.ring[i] * (1 - face);
    return Math.min(BLUFF_FACE_DRAG, drag / Math.max(shows, 1 / 16));
  };
  return [end(0), end(1)];
}
export function bodyDragBoxes(parts: BodyDragPart[], gearDeployed = true): BodyDragBox[] {
  return parts
    .filter(p => !spec(p).wing && !gearRetracted(p, gearDeployed))
    .flatMap((p): BodyDragBox[] => {
      const d = spec(p),
        rotation = partRotation(p),
        pieces: CargoBox[] = hasCargoBay(d)
          ? cargoShellBoxes(d, p.cargoOpen)
          : [
              isFolded(p)
                ? foldedBox(p.type)
                : {center: d.dragBox?.center ?? [0, 0, 0], size: d.dragBox?.size ?? d.size}
            ];
      return pieces.map(piece => {
        const q = rotation
          .clone()
          .multiply(new T.Quaternion().setFromEuler(new T.Euler(...(piece.rotation || [0, 0, 0]))));
        return {
          id: p.id,
          type: p.type,
          shape: p.shape,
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
  const boxes = bodyDragBoxes(parts, gearDeployed),
    shield = shieldFirst(parts, boxes);

  const wetted = wettedArea(boxes),
    friction = SKIN_FRICTION * wetted;
  // Faces at their bluff or disc coefficient, both ends at the peak base drag, a slender body's
  // potential lift on both ends (sin 2α·cos(α/2) stays below 1), and the friction.
  const maxCdArea =
    boxes.reduce(
      (sum, b) =>
        sum +
        4 *
          (b.half.x * b.half.y + b.half.y * b.half.z + b.half.z * b.half.x) *
          (spec(b).bodyDragShape === 'disc-y' ? 1.1 : Math.max(BLUFF_FACE_DRAG, CROSSFLOW_DRAG)) +
        8 * b.half.x * b.half.z * (BASE_DRAG * BASE_DRAG_MAX + (slenderBody(spec(b)) ? 1 : 0)),
      0
    ) + friction;
  const wasm = sharedPhysics();
  if (!wasm) throw Error('胴体抵抗の物理エンジンが未初期化です');
  const id = wasm.drag_create(boxes.length);
  try {
    const stride = 29;
    const rows = new Float64Array(wasm.memory.buffer, wasm.drag_rows(id), boxes.length * stride);
    boxes.forEach((box, i) => {
      const j = i * stride,
        d = spec(box);
      box.center.toArray(rows, j);
      box.half.toArray(rows, j + 3);
      box.axes.forEach((axis, k) => axis.toArray(rows, j + 6 + 3 * k));
      const [front, rear] = joinedEnds(box, boxes, axialDragCoefficients(d)),
        disc = d.bodyDragShape === 'disc-y';
      [rows[j + 15], rows[j + 16]] = [front, rear];
      [rows[j + 17], rows[j + 18]] = [faceKind(front, disc), faceKind(rear, disc)];
      [rows[j + 19], rows[j + 20]] = baseDragCoefficients(d);
      rows[j + 21] = 0;
      rows[j + 22] = round(d) ? CROSSFLOW_DRAG : 0;
      [rows[j + 23], rows[j + 24]] = baseSpans(d);
      rows[j + 25] = sectionFill(d);
      [rows[j + 26], rows[j + 27]] = joinedEnds(box, boxes, waveDragBases(d));
      rows[j + 28] = slenderBody(d) && !shield?.rings.has(box.id) ? 1 : 0;
    });
    // Rows of the parts that can fire out of their -Y end.
    const engines = boxes.flatMap((box, i) => (spec(box).thrust ? [{id: box.id, row: i * stride + 21}] : []));
    const model: BodyAerodynamics = {
      maxCdArea,
      shield,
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
      forceArea(direction, mach) {
        wasm.drag_area(id, direction.x, direction.y, direction.z, mach);
        const out = new Float64Array(wasm.memory.buffer, wasm.drag_result(id), 9),
          force = new T.Vector3().fromArray(out, 0),
          moment = new T.Vector3().fromArray(out, 3),
          normal = new T.Vector3().fromArray(out, 6);
        // Skin friction along the wind, through the centre of mass.
        const length = direction.length();
        if (length > 1e-6) force.addScaledVector(direction, -friction / length);
        return {force, moment, normal};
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
/** The moment (m³, vessel axes, about `com`) of the wind on a capsule behind its open shield; `local`: its motion. */
function capsuleMoment(
  model: BodyAerodynamics,
  {normal: shield, lever, damping}: ShieldRest,
  local: T.Vector3,
  mach: number,
  com: T.Vector3,
  /** The wind's force and moment on it as it stands. */
  now: {force: T.Vector3; about: T.Vector3},
  turning: {omega: T.Vector3; dt: number} | undefined,
  orientation: T.Quaternion
): T.Vector3 {
  const speed = local.length(),
    swing = turning ? turning.omega.clone().applyQuaternion(orientation.clone().invert()) : new T.Vector3(),
    rate = swing.length(),
    // (As the craft turns one way the wind turns the other way about it.)
    ahead = local.clone();
  let {force, about} = now;
  if (turning && rate > 1e-9) {
    ahead.applyAxisAngle(swing.clone().divideScalar(rate), -Math.min(0.5, 0.5 * rate * turning.dt));
    const then = model.forceArea(ahead, mach);
    force = then.force;
    about = then.moment.sub(com.clone().cross(then.normal));
  }
  // The drag pulls behind the mass: a turn from the shield's normal to the way it flies.
  about.addScaledVector(shield.clone().cross(ahead), (-force.dot(ahead) / speed / speed) * lever);
  swing.addScaledVector(shield, -swing.dot(shield));
  return about.addScaledVector(swing, -damping / speed);
}
/**
 * `soundSpeed` (m/s) is that of the air the vessel flies through (planet.ts atmosphere()). Call the
 * model's `burning` first when engines fire. The moment is about `com` (vessel axes; the vessel origin
 * when absent), in world axes. `turning`: a capsule behind its shield swings, and is damped; the moment on it is that
 * of the attitude half a step on, for by the one at its beginning every swing would grow a little.
 */
export function bodyDrag(
  model: BodyAerodynamics,
  orientation: T.Quaternion,
  velocity: T.Vector3,
  density: number,
  soundSpeed: number,
  com: T.Vector3 = new T.Vector3(),
  turning?: {omega: T.Vector3; dt: number}
): BodyDragResult {
  const speed = velocity.length();
  if (speed < 1e-8 || density <= 0) return {force: new T.Vector3(), cdArea: 0, moment: new T.Vector3()};
  const mach = speed / soundSpeed;
  // Near rest the wind direction is numerical noise, invalidating the directional
  // cache every step. Skip quadrature only when even fully exposed drag is tiny.
  if (
    0.5 * density * speed * speed * model.maxCdArea * (mach > MACH_DRAG_ONSET ? MACH_DRAG_MAX : 1) <
    MIN_BODY_DRAG_FORCE
  )
    return {force: new T.Vector3(), cdArea: 0, moment: new T.Vector3()};
  const local = velocity.clone().applyQuaternion(orientation.clone().invert()),
    q = 0.5 * density * speed * speed,
    {force, moment, normal} = model.forceArea(local, mach),
    // About the centre of mass: the normal forces' moment about the origin less theirs through the
    // centre; the drag along the wind acts through the centre and turns nothing.
    about = moment.sub(com.clone().cross(normal)),
    cdArea = -force.dot(local) / speed;
  if (model.shield)
    about.copy(capsuleMoment(model, model.shield, local, mach, com, {force, about}, turning, orientation));
  return {
    force: force.multiplyScalar(q).applyQuaternion(orientation),
    cdArea,
    moment: about.multiplyScalar(q).applyQuaternion(orientation)
  };
}
