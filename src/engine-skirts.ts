// Whether a rocket engine is drawn with its own skirt. The hero engines carry a short skirt of the stage's
// diameter with the closed base plate under it (node EngineSkirt), so that a single engine ends its stage. An
// engine that stands in a cluster, under a wider body or inside a base skirt has no use for it: it is drawn
// bare, on the columns that reach up from its boot, brackets and feed lines to the mating plane.
import * as T from 'three';
import {attachmentProfile} from './attachment-profile.js';
import {nodes, spec, type Part} from './catalog.js';

/** How far (share of the diameter) a neighbour's section may differ and still carry on the engine's skirt. */
const SAME = 0.08,
  TOUCH = 0.07;

/**
 * True when the engine's upper face stands on a neighbour's end of (about) its own diameter. `enclosed` holds the
 * ids of engines a shell or base skirt stands round: those are bare whatever they hang from.
 */
export function wearsSkirt(engine: Part, parts: readonly Part[], enclosed?: ReadonlySet<string>): boolean {
  const own = spec(engine).stackDiameters?.[0];
  if (!own || enclosed?.has(engine.id)) return false;
  const place = (p: Part, node: number) =>
      new T.Vector3(...nodes(p)[node].slice(0, 3)).applyEuler(new T.Euler(...p.r)).add(new T.Vector3(...p.p)),
    top = place(engine, 0),
    neighbours = parts.filter(p => p.id === engine.parent || p.parent === engine.id);
  // Alone, or the root of a craft built from the engine up: nothing that would take the skirt's place.
  if (!neighbours.length) return true;
  return neighbours.some(p =>
    [0, 1].some(node => {
      if (!nodes(p)[node]) return false;
      const face = attachmentProfile(p, node);
      if (!face || place(p, node).distanceTo(top) > TOUCH) return false;
      const width = face.shape === 'circle' ? face.diameter : Math.min(face.width, face.height);
      return Math.abs(width - own) <= SAME * own;
    })
  );
}
/** Shows or hides the skirt of every engine of a craft; `objectOf` gives a part's object. */
export function fitEngineSkirts(
  parts: readonly Part[],
  objectOf: (id: string) => T.Object3D | undefined,
  enclosed?: ReadonlySet<string>
) {
  for (const p of parts) {
    if (spec(p).thrustMedium !== 'independent') continue;
    const skirt = objectOf(p.id)?.getObjectByName('EngineSkirt');
    if (skirt) skirt.visible = wearsSkirt(p, parts, enclosed);
  }
}
