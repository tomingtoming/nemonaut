// The programs of the hall and of a flight are made in idle moments at the space center, before either is entered
// (shader-gate.ts says how).
import * as T from 'three';
import {state} from './app-state.js';
import {poolGroup, syncPools, trialPool} from './craft-batch.js';
import {CraftPool} from './craft-pool.js';
import {buildTestWorldStep} from './flight-world.js';
import {idleWork} from './idle-work.js';
import {liveryMaterial} from './livery.js';
import {PartMaterial} from './part-materials.js';
import {sceneCore} from './scene.js';
import {LitAs, warmJob} from './shader-gate.js';
import {BUILD} from './livery-look.js';
import {SkinMaterial} from './skin-material.js';
import {openedMaterial} from './skin-openings.js';

let made: T.Object3D[] | null = null;
/** One pool of every material that craft in general are made of: the first craft of the game is built of few of them. */
function typicalPools(): readonly T.Object3D[] {
  if (made) return made;
  const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1)),
    skin = liveryMaterial('skin'),
    // The skin of a rocket and of an aircraft, this one also over one bay of a landing gear and over two, and what hangs
    // in a bay.
    winged = skin.clone(),
    materials = [skin, winged],
    seen = new Set<string>();
  if (winged instanceof SkinMaterial) winged.madeFor = BUILD.jet;
  materials.push(openedMaterial(winged, 1), openedMaterial(winged, 2));
  for (const pool of poolGroup().children) {
    if (!(pool instanceof CraftPool) || !(pool.material instanceof PartMaterial)) continue;
    const program = pool.material.customProgramCacheKey();
    if (!seen.has(program)) materials.push(openedMaterial(pool.material, 1));
    seen.add(program);
  }
  return (made = materials.map(material => trialPool(mesh, material)));
}
/** The programs of the hall and of a flight, made one by one before either is entered. */
export function warmShaders() {
  const {pipeline, renderer, camera, scene, bay, testWorld, craftRoot, sun, ambient} = sceneCore();
  syncPools(scene, craftRoot, camera);
  if (state.atCenter && !state.flight)
    idleWork(
      warmJob(pipeline, renderer, camera, () => ({objects: [bay, poolGroup(), ...typicalPools()], scene})),
      // (Lane D: the hall is entered long before a flight.)
      true
    );
  idleWork(
    warmJob(pipeline, renderer, camera, () => {
      if (!buildTestWorldStep(state.universalTime)) return null;
      const lights: T.Light[] = [sun, ambient, new T.PointLight('#ffffff', 0, 0, 2)];
      for (const child of testWorld.children)
        child.traverseVisible(o => {
          if (o instanceof T.Light) lights.push(o);
        });
      const {flightScenery} = state;
      return {
        objects: [...testWorld.children, poolGroup(), ...typicalPools()],
        scene: new LitAs(lights, flightScenery?.airFog ?? null, scene.environment)
      };
    })
  );
}
