// The coarser levels of generated skins: which exist, how far each lies from the finest, and how to make one. Made by
// part-visuals.ts, chosen by detail-levels.ts. A mesh finds its levels by its positions, which equal parts share.
import type * as T from 'three';

type Attribute = T.BufferAttribute | T.InterleavedBufferAttribute;
export interface SkinLevels {
  /** Per level from the finest drawn at this tier: the geometry of each mesh of the skin; null: not made yet. */
  made: (readonly T.BufferGeometry[] | null)[];
  /** How far (m) each level's surface, or what it leaves out, lies from the finest one's. */
  error: readonly number[];
  make(level: number): readonly T.BufferGeometry[] | null;
}
export interface LevelOf {
  levels: SkinLevels;
  /** Which of the skin's meshes. */
  mesh: number;
}
const known = new WeakMap<Attribute, LevelOf>();
/**
 * `own`: the geometry of a skin's meshes at level `lod` of 0…2; `make` gives those of a coarser one, in the same order.
 */
export function offerLevels(
  own: readonly T.BufferGeometry[],
  [w, long, h]: readonly number[],
  lod: number,
  make: (lod: number) => readonly T.BufferGeometry[]
) {
  const count = 3 - lod,
    // Facets round a body (skin-body.ts COLUMNS), and bolts and beads the next level does without.
    wide = Math.min(Math.max(w, h), long),
    away = [0, Math.max(0.006, 0.0016 * wide), Math.max(0.02, 0.005 * wide)],
    levels: SkinLevels = {
      made: [own, ...Array.from({length: count - 1}, () => null)],
      error: away.slice(lod).map(e => e - away[lod]),
      make(level) {
        const made = make(lod + level);
        // Another number of pieces would not know its place: then the finer level serves.
        return (levels.made[level] = made.length === own.length ? made : own);
      }
    };
  for (const [mesh, g] of own.entries()) known.set(g.attributes.position, {levels, mesh});
}
export const levelsOf = (geometry: T.BufferGeometry): LevelOf | undefined =>
  known.get(geometry.attributes.position);
