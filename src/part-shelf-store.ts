// The shelf of sub-assemblies as it is stored in the browser (part-shelf.ts shows it). Pure.
import {placeBranch, type PartBranch} from './assembly-branch.js';
import {readSave} from './paint-save.js';
import {validateCraft} from './core.js';

export const SHELF_LIMIT = 40,
  MAX_SHELF_LENGTH = 1500000;
export interface ShelfItem {
  id: string;
  name: string;
  branch: PartBranch;
  picture: string;
}
/** The usable entries of a stored shelf (untrusted: another build, a hand-edited value). */
export function readShelf(raw: string | null): ShelfItem[] {
  if (!raw || raw.length > MAX_SHELF_LENGTH) return [];
  let stored: unknown;
  try {
    stored = readSave(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  const items: ShelfItem[] = [];
  for (const entry of stored.slice(0, SHELF_LIMIT)) {
    try {
      const {id, name, branch, picture} = entry,
        parts = validateCraft({version: 1, parts: branch.parts});
      if (typeof id !== 'string' || typeof name !== 'string' || typeof branch.rootId !== 'string') continue;
      // It must go down as one piece.
      placeBranch([], {rootId: branch.rootId, parts}, {position: [0, 0, 0], rotation: [0, 0, 0]});
      items.push({
        id: id.slice(0, 80),
        name: name.slice(0, 80),
        branch: {rootId: branch.rootId, parts},
        picture:
          typeof picture === 'string' && /^data:image\/(jpeg|png);base64,[\w+/=]*$/.test(picture)
            ? picture
            : ''
      });
    } catch {
      // Left out; the others are still good.
    }
  }
  return items;
}
