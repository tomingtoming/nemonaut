// Which level of its detail each mesh of a craft is drawn at, in the picture and in the shadows. Written by
// detail-levels.ts once a frame, read by craft-batch.ts.
import type * as T from 'three';

export interface DrawnLevel {
  /** Another geometry in place of the mesh's own; undefined: its own; null: nothing. */
  shown?: T.BufferGeometry | null;
  shadow?: T.BufferGeometry | null;
  /** It is bent now: no pool draws that, it draws itself (engine-flex.ts). */
  bent?: boolean;
  /** The mesh is hidden behind a more detailed one, and casts the shadow of both. */
  standsIn?: boolean;
}
export const drawnLevels = new WeakMap<T.Mesh, DrawnLevel>();
