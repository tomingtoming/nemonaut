import * as T from 'three';
import {PARTS, type Part} from './catalog.js';
import {paintModel} from './part-materials.js';
export interface EngineShroudSpec {
  engineId: string;
  supportId: string;
  diameter: number;
  height: number;
}

// Covers are derived from actual axial connections, never saved as extra parts.
// Looking at both ends of an edge also supports a craft built from the bottom up.
export function engineShrouds(parts: readonly Part[]): EngineShroudSpec[] {
  const byId = new Map<string | null, Part>(parts.map(p => [p.id, p])),
    adjacent = new Map<string | null, Part[]>(parts.map(p => [p.id, []]));
  const linksOf = (id: string | null): Part[] => {
    const links = adjacent.get(id);
    if (!links) throw Error('部品の接続一覧が見つかりません');
    return links;
  };
  for (const p of parts) {
    const parent = byId.get(p.parent);
    if (parent) {
      linksOf(p.id).push(parent);
      linksOf(p.parent).push(p);
    }
  }
  const result: EngineShroudSpec[] = [];
  for (const p of parts) {
    const d = PARTS[p.type];
    if (!d.thrust || d.thrustMedium !== 'independent') continue;
    const q = new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
      down = new T.Vector3(0, -1, 0).applyQuaternion(q);
    const bottom = new T.Vector3(...p.p).addScaledVector(down, d.size[1] / 2);
    for (const support of linksOf(p.id)) {
      const s = PARTS[support.type];
      if (!s.shroudSupport) continue;
      const sq = new T.Quaternion().setFromEuler(new T.Euler(...support.r));
      const matched = [1, -1].some(sign => {
        const normal = new T.Vector3(0, sign, 0).applyQuaternion(sq);
        const point = new T.Vector3(...support.p).addScaledVector(normal, s.size[1] / 2);
        return normal.dot(down) < -0.999 && point.distanceTo(bottom) < 0.065;
      });
      if (matched) {
        result.push({engineId: p.id, supportId: support.id, diameter: d.size[0], height: d.size[1]});
        break;
      }
    }
  }
  return result;
}

const covered = new WeakMap<readonly Part[], {count: number; ids: ReadonlySet<string>}>();
/**
 * Ids of the engines under a cover, by the same connectivity as the drawn covers. Kept per parts list
 * and recomputed when its length changes (staging, fracture and docking all change it).
 */
export function shroudedEngines(parts: readonly Part[]): ReadonlySet<string> {
  const known = covered.get(parts);
  if (known && known.count === parts.length) return known.ids;
  const ids = new Set(engineShrouds(parts).map(s => s.engineId));
  covered.set(parts, {count: parts.length, ids});
  return ids;
}

/** Shows a cover on each engine in `objects` that has one; `shrouds` is engineShrouds(parts) when the caller kept it. */
export function syncEngineShrouds(
  parts: readonly Part[],
  objects: ReadonlyMap<string, T.Object3D>,
  source: T.Object3D | null | undefined,
  shrouds: readonly EngineShroudSpec[] = engineShrouds(parts)
): void {
  if (!source) return;
  const specs = new Map<string, EngineShroudSpec>(shrouds.map(s => [s.engineId, s])),
    paints = new Map<string, string | undefined>(parts.map(p => [p.id, p.paint]));
  for (const [id, object] of objects) {
    const spec = specs.get(id);
    let cover: T.Object3D | undefined = object.userData.engineShroud;
    // The cover is the top of the stage the engine stands on: it wears that part's paint, and is made
    // again when that changes (its meshes hold the scheme's shared materials, nothing of their own).
    const paint = spec ? paints.get(spec.supportId) : undefined;
    if (spec && cover && cover.userData.paint !== paint) {
      cover.removeFromParent();
      cover = undefined;
    }
    if (spec && !cover) {
      cover = source.clone(true);
      paintModel(cover, paint);
      cover.userData.paint = paint;
      cover.name = 'Automatic engine shroud';
      cover.traverse(o => {
        if ('isMesh' in o && o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          o.userData.sharedAsset = true;
        }
      });
      object.add(cover);
      object.userData.engineShroud = cover;
    }
    if (cover) {
      cover.visible = !!spec;
      if (spec) {
        cover.scale.set(spec.diameter, spec.height, spec.diameter);
        cover.userData.supportId = spec.supportId;
      }
    }
  }
}

/**
 * The nozzle deflection to draw. Under a cover the bell stays centred: swung, it would pass through the
 * cover and into the part below. The flight locks its gimbal by the same connectivity (core.ts), so this
 * only bridges the frame in which a cover appears or goes.
 */
export function drawnGimbal<G extends {x: number; z: number}>(object: T.Object3D, gimbal: G | undefined) {
  const cover: unknown = object.userData.engineShroud;
  return cover instanceof T.Object3D && cover.visible ? undefined : gimbal;
}
