import type {Shaped} from './shape.js';
import {nodes, type PartType, spec} from './catalog.js';

export type AttachmentProfile =
  | {
      mode: 'stack';
      shape: 'circle';
      diameter: number;
    }
  | {mode: 'stack'; shape: 'rectangle'; width: number; height: number}
  /** A superellipse (shape.ts Section). */
  | {mode: 'stack'; shape: 'section'; width: number; height: number; round: number};

/** Author-declared interface, not an estimate from the mesh envelope. */
export function attachmentProfile(part: Shaped, node: number): AttachmentProfile | null {
  if (!Number.isInteger(node) || !nodes(part)[node]) throw Error('接続点の番号が不正です');
  if (node !== 0 && node !== 1) return null;
  const {shape} = spec(part);
  if (shape?.kind === 'body' || shape?.kind === 'shell') {
    const end = node ? 'rear' : 'front';
    if (shape.kind === 'body' && shape.caps?.[end]) return null;
    // (Lane B: at its inner joint a shell takes an engine of any size.)
    if (
      shape.kind === 'shell' &&
      (shape.form === 'fairing' || end === (shape.form === 'skirt' ? 'rear' : 'front'))
    )
      return null;
    const {w, h, n} = shape[end];
    return w === h && n === 2
      ? {mode: 'stack', shape: 'circle', diameter: w}
      : {mode: 'stack', shape: 'section', width: w, height: h, round: n};
  }
  const rectangle = spec(part).stackRectangles?.[node];
  if (rectangle) return {mode: 'stack', shape: 'rectangle', width: rectangle[0], height: rectangle[1]};
  const diameters = spec(part).stackDiameters;
  if (!diameters) return null;
  const diameter = diameters[node];
  return diameter === null ? null : {mode: 'stack', shape: 'circle', diameter};
}

/** Size compatibility only: pose, occupancy and fuel connectivity are separate checks.
 * Unknown is deliberately not a rejection of legacy or surface attachments.
 */
export function attachmentFit(
  parent: Shaped,
  parentNode: number,
  own: Shaped,
  ownNode: number
): 'matched' | 'different-size' | 'different-shape' | 'unspecified' {
  const a = attachmentProfile(parent, parentNode),
    b = attachmentProfile(own, ownNode);
  if (!a || !b) return 'unspecified';
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-6;
  if (a.shape === 'circle' && b.shape === 'circle')
    return close(a.diameter, b.diameter) ? 'matched' : 'different-size';
  if (a.shape === 'rectangle' && b.shape === 'rectangle')
    return close(a.width, b.width) && close(a.height, b.height) ? 'matched' : 'different-size';
  if (a.shape === 'section' && b.shape === 'section')
    return !close(a.round, b.round)
      ? 'different-shape'
      : close(a.width, b.width) && close(a.height, b.height)
        ? 'matched'
        : 'different-size';
  return 'different-shape';
}
