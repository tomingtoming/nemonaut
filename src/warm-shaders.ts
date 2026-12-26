// The programs of the hall and of a flight are made in idle moments at the space center, before either is entered
// (shader-gate.ts says how).
import * as T from 'three';
import {state} from './app-state.js';
import {poolGroup, syncPools, trialPool} from './craft-batch.js';
import {farWorlds, worldStands, worldsAhead} from './flight-world.js';
import {hostLinks, linkAhead, type LinkJob} from './link-ahead.js';
import {transitPending} from './transition-veil.js';
import {liveryMaterial} from './livery.js';
import {openingCraft} from './craft-ahead.js';
import {sceneCore} from './scene.js';
import {isPlume} from './engine-plume.js';
import {flamePool} from './flight-lighting.js';
import {LitAs, drawnSoon, shadersPending, warmJob, withPasses} from './shader-gate.js';
import {BUILD} from './livery-look.js';
import {SkinMaterial} from './skin-material.js';

let made: T.Object3D[] | null = null;
/**
 * A pool of the skin that the craft of the bay has, for a hall that is empty yet. What is on the stand brings its own programs, and
 * what only some craft have (the skin of another kind, bays for the gear) is linked when such a craft is opened, behind the gate:
 * a phone stands still for an eighth of a second with every link, and most games never see most of them.
 */
function typicalPools(): readonly T.Object3D[] {
  if (made) return made;
  const skin = liveryMaterial('skin').clone();
  if (skin instanceof SkinMaterial) skin.madeFor = state.bayMode === 'sph' ? BUILD.jet : BUILD.rocket;
  return (made = [trialPool(new T.Mesh(new T.BoxGeometry(1, 1, 1)), skin)]);
}
/** The programs of the hall and of a flight, made one by one before either is entered. */
export function warmShaders() {
  const {pipeline, renderer, camera, scene, bay, testWorld, craftRoot, sun, ambient} = sceneCore();
  syncPools(scene, craftRoot, camera);
  hostLinks({
    programs: () => renderer.info.programs?.length ?? 0,
    busy: () => transitPending() || shadersPending() || openingCraft() || (!!state.flight && state.atCenter),
    aloft: () => !!state.flight
  });
  if (state.atCenter && !state.flight)
    linkAhead(
      warmJob(pipeline, renderer, camera, () => ({objects: [bay, poolGroup(), ...typicalPools()], scene})),
      // (Lane D: the hall is entered long before a flight.)
      {first: true}
    );
  linkAhead(
    warmJob(pipeline, renderer, camera, () => {
      // (Built in idle moments: app.ts.)
      if (!worldStands()) return null;
      const lights: T.Light[] = [sun, ambient, new T.PointLight('#ffffff', 0, 0, 2)];
      for (const child of testWorld.children)
        child.traverseVisible(o => {
          if (o instanceof T.Light) lights.push(o);
        });
      const {flightScenery} = state;
      return {
        // (Other worlds are not drawn at a departure: linkWorlds() below.)
        objects: [...testWorld.children.filter(o => !isFar(o)), poolGroup(), ...typicalPools()],
        scene: new LitAs(lights, flightScenery?.airFog ?? null, scene.environment)
      };
    })
  );
  linkAhead(linkWorlds(), {aloft: true});
  drawnSoon(() => {
    if (!state.flight) return [];
    const fire: T.Object3D[] = [flamePool()];
    craftRoot.traverse(o => {
      if (isPlume(o)) fire.push(o);
    });
    return fire;
  });
  // (The clouds are marched in a pass of their own.)
  withPasses(() => (state.flight ? state.flightScenery?.clouds?.ahead(renderer) : undefined));
}
const isFar = (o: T.Object3D): boolean => farWorlds().includes(o);
/**
 * The globe of the planet as it is seen from high up, and the grounds of the other worlds: never drawn at a departure, needed later
 * with no veil before them. Made during the flight, one by one, a while before a craft that nears them needs them, when the player's
 * hands are off and the engines are out.
 */
function linkWorlds(): LinkJob {
  const made = new Set<T.Object3D>();
  return () => {
    const {flight} = state;
    if (!flight || flight.throttle > 0) return 'wait';
    const {pipeline, camera, scene} = sceneCore(),
      next = worldsAhead(camera.position).find(o => !made.has(o));
    if (!next) return 'wait';
    made.add(next);
    return {large: true, begin: () => pipeline.compileAsync(next, camera, scene)};
  };
}
