import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as T from 'three';
import {PARTS, spec, nodes, nodePoint, nodeAxis, preset} from '../dist/catalog.js';
import {occupiedNodes, nodeAvailable} from '../dist/attachment-nodes.js';
import {isStackEnd, stackHold} from '../dist/node-pick.js';
import {isSeat, isTurnKey, seatOf} from '../dist/smart-snap.js';
import {closedEnd} from '../dist/shape-fit.js';
import {partName} from '../dist/shape-names.js';
import {symmetryCopies, symmetricParts} from '../dist/symmetry-placement.js';
import {TouchPlacementTaps} from '../dist/touch-placement.js';
import {placementStages} from '../dist/stage-defaults.js';
// A built module as a script: drop its imports and exports (dist is esbuild output from src/*.ts).
const script = url =>
  readFileSync(url, 'utf8')
    .replace(/^import\b[\s\S]*?from\s*['"][^'"]*['"];?[ \t]*\r?\n/gm, '')
    .replace(/^export\s*\{[\s\S]*?\};?\s*$/gm, '')
    .replace(/^export (?=function|class|const|let|async)/gm, '');

/** workshop-place.js with the scene, the DOM and the app state as doubles; the catalogue is the real one. */
function placement(state) {
  const objects = new Map(),
    markers = new T.Group(),
    placementCopies = new T.Group();
  for (const p of state.parts) {
    const o = new T.Object3D();
    o.position.fromArray(p.p);
    o.rotation.set(...p.r);
    objects.set(p.id, o);
  }
  const canvas = {getBoundingClientRect: () => ({left: 0, top: 0, width: 1600, height: 900})},
    elements = {
      '#placementFree': {setAttribute: () => {}},
      '#symmetry': {value: '1'},
      '#symmetryAxis': {dataset: {axis: 'vessel'}},
      '#placement': {firstChild: {textContent: ''}, dataset: {}, hidden: false, classList: {toggle: () => {}}}
    };
  const context = vm.createContext({
    T,
    PARTS,
    spec,
    nodes,
    nodePoint,
    nodeAxis,
    occupiedNodes,
    nodeAvailable,
    isStackEnd,
    stackHold,
    closedEnd,
    partName,
    partById: (list, id) => list.find(p => p.id === id) ?? assert.fail('no part ' + id),
    isSeat,
    isTurnKey,
    seatOf,
    hideGuides: () => {},
    showGuides: () => {},
    symmetryCopies,
    symmetricParts,
    placementStages,
    TouchPlacementTaps,
    state,
    objects,
    document: {body: {classList: {contains: () => false}}},
    $: sel => elements[sel] ?? assert.fail('unexpected element ' + sel),
    $$: () => [],
    disposeMaterial: () => {},
    recentView: () => ({metrics: 0}),
    requestAnimationFrame: () => 0,
    sceneCore: () => ({markers, camera: new T.PerspectiveCamera(), canvas}),
    selectionOverlays: () => ({placementCopies, clash: {visible: false}}),
    partObject: id => objects.get(id) ?? assert.fail('no object for ' + id)
  });
  vm.runInContext(script(new URL('../dist/workshop-place.js', import.meta.url)), context);
  return {context, markers, placementCopies};
}
/** The free stack ends of a craft that the carried part can stand on. */
const freeEnds = (parts, held) => {
  const used = occupiedNodes(parts);
  return parts.reduce(
    (n, p) =>
      n +
      nodes(p.type).filter(
        (_, i) => isStackEnd(p, i) && nodeAvailable(used, p.id, i) && stackHold(held, p, i) !== 'none'
      ).length,
    0
  );
};

test('A rebuild while placing drops a shown pose whose attach target was deleted', () => {
  // Free placement on the floor attaches to the selected part; Delete removes it while the placement goes on.
  const craft = preset('rocket'),
    deleted = craft.at(-1),
    ghost = new T.Object3D();
  const state = {
    parts: craft.filter(p => p !== deleted),
    placing: craft[1].type,
    branchDraft: null,
    movingBranch: null,
    bayMode: 'vab',
    ghost,
    pendingPose: {
      pos: new T.Vector3(1, 0, 1),
      q: new T.Quaternion(),
      parent: deleted.id,
      attachment: {mode: 'free'}
    }
  };
  const {context, markers, placementCopies} = placement(state);
  // Markers drawn for the craft before the delete.
  for (let i = 0; i < 9; i++) markers.add(new T.Mesh(new T.SphereGeometry(0.1), new T.MeshBasicMaterial()));
  ghost.visible = true;
  context.refreshPlacement();
  assert.equal(state.pendingPose, null, 'a click or a commit tap must not attach to the deleted part');
  assert.equal(ghost.visible, false);
  assert.equal(placementCopies.visible, false);
  assert.equal(
    markers.children.length,
    freeEnds(state.parts, craft[1]),
    'node markers are those of the craft now'
  );
});

test('A rebuild while placing keeps a pose on a part that still exists and redraws the markers', () => {
  const craft = preset('rocket'),
    ghost = new T.Object3D(),
    pose = {pos: new T.Vector3(), q: new T.Quaternion(), parent: craft[0].id, attachment: {mode: 'free'}};
  const state = {
    parts: craft,
    placing: craft[1].type,
    branchDraft: null,
    movingBranch: null,
    bayMode: 'vab',
    ghost,
    pendingPose: pose
  };
  const {context, markers} = placement(state);
  ghost.visible = true;
  context.refreshPlacement();
  assert.equal(state.pendingPose, pose);
  assert.equal(ghost.visible, true);
  assert.equal(markers.children.length, freeEnds(craft, craft[1]));
  // A branch being moved stays hidden in the rebuilt objects (the rebuild made them visible).
  state.movingBranch = {id: craft[1].id, ids: new Set([craft[1].id]), before: '', parent: craft[0].id};
  context.refreshPlacement();
  assert.equal(context.objects.get(craft[1].id).visible, false);
  assert.equal(context.objects.get(craft[0].id).visible, true);
  state.movingBranch = null;
  // Without a placement it does nothing.
  state.placing = null;
  markers.clear();
  context.refreshPlacement();
  assert.equal(markers.children.length, 0);
});

test('at the side of a tank a booster snaps without a key, an engine does not, a tank only where no end is near', () => {
  const craft = preset('rocket'),
    tank = craft.find(p => spec(p).fuel && spec(p).stackDiameters && !spec(p).thrust),
    {context} = placement({
      parts: craft,
      placing: null,
      branchDraft: null,
      movingBranch: null,
      bayMode: 'vab'
    }),
    solid = Object.keys(PARTS).find(t => PARTS[t].solidMotor && !PARTS[t].hidden && !PARTS[t].decoupler),
    engine = Object.keys(PARTS).find(
      t => PARTS[t].thrust && !PARTS[t].solidMotor && PARTS[t].thrustMedium === 'independent'
    ),
    object = context.objects.get(tank.id),
    hit = normal => ({id: tank.id, object, face: {normal}, point: new T.Vector3(...tank.p)});
  object.updateMatrixWorld(true);
  const wall = hit(new T.Vector3(1, 0, 0)),
    top = hit(new T.Vector3(0, 1, 0));
  assert.equal(context.sideways({type: solid}, wall), 'gladly');
  assert.equal(context.sideways({type: solid}, top), null, 'an end face is not a side');
  assert.equal(context.sideways({type: solid}, null), null);
  assert.equal(context.sideways({type: engine}, wall), null);
  assert.equal(context.sideways({type: 'decoupler'}, wall), null);
  assert.equal(context.sideways(tank, wall), 'rather');
});
