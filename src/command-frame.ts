import {Euler, Quaternion, Vector3} from 'three';
import type {Part, PartCatalog, PartDefinition} from './catalog.js';
import {isShapedType, shapedSpec} from './shape-spec.js';

type Commander = Pick<Part, 'shape'> & Partial<Pick<Part, 'id' | 'parent' | 'p' | 'r'>> & {type: string};
/** The catalogue has no entry for a part with its own shape; of those a closed cabin commands. */
const definition = (p: Commander, catalog: PartCatalog): PartDefinition | undefined =>
  p.shape && isShapedType(p.type) ? shapedSpec(p.type, p.shape) : catalog[p.type];
/**
 * Whether something of its stack stands on an end of a core: a round part fastened to it in line, the same way up or upside
 * down. (Only what is fastened to the core itself: docking another craft must not turn the instruments.)
 */
function inStack(core: Commander, parts: readonly Commander[], catalog: PartCatalog): boolean {
  if (!core.id || !core.p || !core.r) return false;
  const at = new Vector3(...core.p),
    axis = new Vector3(0, 1, 0).applyEuler(new Euler(...core.r));
  return parts.some(q => {
    const d = definition(q, catalog);
    if (
      !q.p ||
      !q.r ||
      (q.parent !== core.id && q.id !== core.parent) ||
      !(d?.stackDiameters || d?.surfaceRound)
    )
      return false;
    const off = new Vector3(...q.p).sub(at),
      along = off.dot(axis);
    return (
      Math.abs(along) > 0.05 &&
      off.addScaledVector(axis, -along).length() < 0.05 &&
      Math.abs(new Vector3(0, 1, 0).applyEuler(new Euler(...q.r)).dot(axis)) > 0.99
    );
  });
}
/**
 * Whether a craft that only a plain probe core commands flies along that core's axis: with a rocket engine; else behind
 * a heat shield, which has to meet the air end on, or as a satellite with its stack on the core. What drives, swims or
 * flies level does not, nor a core alone, which looks ahead in either hall. (Before, an entry probe without an engine
 * turned its side to the wind, and one that let its engine go changed its axes in flight.)
 */
function standsOnEnd(parts: readonly Commander[], catalog: PartCatalog): boolean {
  const definitions = parts.flatMap(p => definition(p, catalog) ?? []),
    has = (test: (d: PartDefinition) => unknown) => definitions.some(test);
  if (has(d => d.thrust && d.thrustMedium === 'independent')) return true;
  if (has(d => d.wheel || (d.thrust && d.thrustMedium !== 'independent'))) return false;
  if (has(d => d.ablator)) return true;
  const core = parts.find(p => definition(p, catalog)?.commandFrame === 'legacy-auto');
  return !has(d => d.wing) && !!core && inStack(core, parts, catalog);
}
/**
 * An aircraft that electricity pulls: mostly one that a probe or a pod made for rockets commands, on a world without oxygen,
 * and with a rocket for its take-off at times. It flies level all the same.
 */
const isElectricAircraft = (parts: readonly Commander[], catalog: PartCatalog): boolean =>
  parts.some(p => definition(p, catalog)?.motor) && parts.some(p => definition(p, catalog)?.wing);
export function usesAxialControls(parts: readonly Commander[], catalog: PartCatalog): boolean {
  if (isElectricAircraft(parts, catalog)) return false;
  const definitions = parts.flatMap(p => definition(p, catalog) ?? []);
  // Preserve the existing priority when several command parts share a vessel.
  return (
    definitions.some(d => d.commandFrame === 'axial') ||
    (definitions.some(d => d.commandFrame === 'legacy-auto') &&
      !definitions.some(d => d.commandFrame === 'forward') &&
      standsOnEnd(parts, catalog))
  );
}

export function instrumentForward(axial: boolean, rotation: Quaternion): Vector3 {
  return new Vector3(0, axial ? 1 : 0, axial ? 0 : 1).applyQuaternion(rotation);
}

export const referenceDirections = ['正面', '逆向き', '右向き', '左向き'];
export function selectReference(parts: Part[], id: string, direction: number, catalog: PartCatalog) {
  const part = parts.find(p => p.id === id);
  if (
    !part ||
    !definition(part, catalog)?.commandFrame ||
    !Number.isInteger(direction) ||
    direction < -1 ||
    direction > 3
  )
    return;
  if (direction === -1) {
    delete part.referenceDirection;
    return;
  }
  for (const p of parts) delete p.referenceDirection;
  part.referenceDirection = direction;
}

/** Rotate the historic assembly control axes into the mounted instrument frame. */
export function instrumentRotation(parts: Part[], axial: boolean, catalog: PartCatalog) {
  const primary =
    parts.find(p => p.referenceDirection !== undefined && definition(p, catalog)?.commandFrame) ??
    parts.find(p => definition(p, catalog)?.commandFrame === (axial ? 'axial' : 'forward')) ??
    parts.find(p => definition(p, catalog)?.commandFrame);
  const rotation = new Quaternion();
  if (!primary) return rotation;
  rotation.setFromEuler(new Euler(...primary.r));
  const frame = definition(primary, catalog)?.commandFrame;
  // (Such an aircraft carries its probe lying in its body as a rule, as a cockpit would.)
  const lies =
    frame !== 'forward' &&
    isElectricAircraft(parts, catalog) &&
    Math.abs(new Vector3(0, 1, 0).applyQuaternion(rotation).y) < 0.7;
  if (frame === 'forward' || lies) {
    // The standard cockpit mounting has local +Y toward the nose and local -X to starboard.
    rotation.multiply(new Quaternion().setFromEuler(new Euler(Math.PI / 2, Math.PI, 0)).invert());
    if (axial) rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
  } else if (frame === 'axial' && !axial) {
    rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2));
  }
  const angle = [0, Math.PI, Math.PI / 2, -Math.PI / 2][primary.referenceDirection ?? 0];
  if (angle)
    rotation.multiply(
      new Quaternion().setFromAxisAngle(axial ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0), angle)
    );
  return rotation;
}
