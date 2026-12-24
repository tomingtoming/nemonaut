// The skirt that belongs round an engine narrower than the stage it stands under: worked out ready to be put in
// between, the engine and all that hangs from it moved down onto its plate. Pure; engine-cover-offer.ts shows it.
import * as T from 'three';
import {nodePoint, nodes, spec, type Part} from './catalog.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {closedEnd, sectionAt} from './shape-fit.js';
import {normalizeShape, type Section, type ShellShape} from './shape.js';
import {transformSymmetryFrames} from './symmetry.js';

/** An engine as wide as this share of the stage ends it by itself. */
const FILLS = 0.86;
export interface EngineCover {
  parts: Part[];
  /** The new skirts, one under each stage of a symmetric set. */
  skirts: Part[];
}
const head = (engine: Part): T.Vector3 => partPointToVessel(engine, nodePoint(nodes(engine)[0]));
/** How far (m) an engine's head is from the rear face of its stage; far off when it does not look straight back. */
function offEnd(stage: Part, engine: Part): number {
  const node = nodes(stage)[1],
    top = nodes(engine)[0];
  if (!node || !top || node[4] > -0.9) return Infinity;
  const down = new T.Vector3(0, -1, 0).applyQuaternion(partRotation(stage));
  if (new T.Vector3(0, -1, 0).applyQuaternion(partRotation(engine)).dot(down) < 0.99) return Infinity;
  return Math.abs(
    head(engine)
      .sub(partPointToVessel(stage, nodePoint(node)))
      .dot(down)
  );
}
/** The rear end of a part that an engine stands under, open and wider than it. */
function stageOver(parts: readonly Part[], engine: Part): {stage: Part; end: Section} | null {
  const d = spec(engine),
    stage = parts.find(p => p.id === engine.parent);
  if (!stage || !d.thrust || d.thrustMedium !== 'independent') return null;
  if (
    offEnd(stage, engine) > 0.05 ||
    spec(stage).thrust ||
    stage.shape?.kind === 'shell' ||
    closedEnd(stage, 1)
  )
    return null;
  const end = sectionAt(stage, 1),
    wide = d.stackDiameters?.[0] ?? Math.min(d.size[0], d.size[2]);
  if (!end || wide > FILLS * Math.min(end.w, end.h)) return null;
  // Wrapped already, by the ring to the next stage.
  return parts.some(p => p.parent === engine.id && p.shape?.kind === 'shell') ? null : {stage, end};
}
/** Straight behind a wide engine, drawn in towards a narrow one; half of the engine looks out of it. */
function skirtFor(end: Section, wide: number, tall: number): ShellShape {
  const share = T.MathUtils.clamp((1.4 * wide) / Math.min(end.w, end.h), 0.72, 1),
    depth = Math.round(20 * Math.min(0.5 * tall, 0.6 * end.w)) / 20,
    neck = Math.max(0.1, Math.round(20 * 0.12 * end.w) / 20);
  const shape = normalizeShape({
    kind: 'shell',
    form: 'skirt',
    length: neck + depth,
    front: {...end},
    rear: {w: end.w * share, h: end.h * share, n: end.n},
    inset: depth
  });
  if (shape.kind !== 'shell') throw Error('Not a shell');
  return shape;
}
/** The craft with a skirt round this engine and its symmetric fellows; null where none belongs. */
export function coverEngine(parts: readonly Part[], id: string, newId: () => string): EngineCover | null {
  const engine = parts.find(p => p.id === id);
  if (!engine || !stageOver(parts, engine)) return null;
  const alike = parts.filter(
      p => p === engine || (engine.symmetryGroup !== undefined && p.symmetryGroup === engine.symmetryGroup)
    ),
    group = newId(),
    skirts: Part[] = [];
  let made = [...parts];
  for (const each of alike) {
    const found = stageOver(parts, each);
    if (!found || skirts.some(s => s.parent === found.stage.id)) continue;
    const {stage, end} = found,
      // What else stands on that end: the rest of a cluster.
      under = partPointToVessel(stage, nodePoint(nodes(stage)[1])),
      down = new T.Vector3(0, -1, 0).applyQuaternion(partRotation(stage)),
      cluster = parts.filter(p => p.parent === stage.id && spec(p).thrust && offEnd(stage, p) < 0.05),
      wide = Math.max(
        ...cluster.map(p => {
          const from = head(p).sub(under);
          return 2 * from.addScaledVector(down, -from.dot(down)).length() + spec(p).size[0];
        })
      ),
      shape = skirtFor(end, wide, Math.min(...cluster.map(p => spec(p).size[1]))),
      drop = down.clone().multiplyScalar(shape.length - shape.inset),
      moved = new Set(cluster.map(p => p.id));
    for (let grown = -1; grown !== moved.size;) {
      grown = moved.size;
      for (const p of parts) if (p.parent !== null && moved.has(p.parent)) moved.add(p.id);
    }
    const skirt: Part = {
      id: newId(),
      type: 'shapedShell',
      p: under.addScaledVector(down, shape.length / 2).toArray(),
      r: [...stage.r],
      parent: stage.id,
      stage: stage.stage,
      attachment: {mode: 'node', parentNode: 1, ownNode: 0},
      shape,
      ...(stage.paint !== undefined && {paint: stage.paint}),
      ...(stage.symmetryGroup !== undefined &&
        stage.symmetryFrame && {symmetryGroup: group, symmetryFrame: [...stage.symmetryFrame]})
    };
    skirts.push(skirt);
    made = made.flatMap(p => {
      if (!moved.has(p.id)) return [p];
      const next = {...p, p: new T.Vector3(...p.p).add(drop).toArray()};
      if (p.symmetryFrame) {
        next.symmetryFrame = [...p.symmetryFrame];
        transformSymmetryFrames([next], new T.Matrix4().makeTranslation(drop));
      }
      if (cluster.some(c => c.id === p.id)) next.parent = skirt.id;
      return [next];
    });
    made.splice(
      made.findIndex(p => moved.has(p.id)),
      0,
      skirt
    );
  }
  return skirts.length ? {parts: made, skirts} : null;
}
