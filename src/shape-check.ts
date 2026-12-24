// Shapes in a craft from outside (a file, a save, another page): each on a part of the type it belongs to, and the
// control surfaces what their wings' cuts make them. core.ts validateCraft calls both. Throws what to tell the player.
import {spec} from './catalog.js';
import {assertShape, fitsWing, type PartShape} from './shape.js';
import {SHAPED_PARTS, isShapedType} from './shape-spec.js';

/** A part as it comes in: its shape is checked here before anything reads it. */
export interface ShapedRecord {
  id: string;
  type: string;
  parent?: string | null;
  shape: PartShape | undefined;
}
export function validateShape(p: ShapedRecord): void {
  if (!isShapedType(p.type)) {
    if (p.shape !== undefined) throw Error('この部品は形を変えられません。');
    return;
  }
  if (p.shape === undefined) throw Error('部品の形がありません。');
  assertShape(p.shape);
  if (p.shape.kind !== SHAPED_PARTS[p.type].kind) throw Error('部品の種類と形が合いません。');
}
/**
 * A control surface on a shaped wing is one of that wing's cuts, each made once. (A surface that has broken off, or
 * whose wing has, stands on its own.) Call after validateShape and with every parent known.
 */
export function validateCuts(parts: readonly ShapedRecord[]): void {
  const byId = new Map(parts.map(p => [p.id, p])),
    made = new Set<string>();
  for (const p of parts) {
    if (p.shape?.kind !== 'cut' || !p.parent) continue;
    const wing = byId.get(p.parent);
    // Any other parent is a mount like any part's.
    if (!wing || spec(wing).shape?.kind !== 'wing' || wing.shape?.kind !== 'wing') continue;
    const key = p.parent + ' ' + p.shape.key;
    if (!fitsWing(wing.shape, p.shape) || made.has(key)) throw Error('動翼が主翼の切り欠きと合いません。');
    made.add(key);
  }
}
