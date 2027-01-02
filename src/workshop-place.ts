// Workshop placement: placing a part or a branch with its ghost,
// attachment-node markers and symmetry copies, picking under the pointer, and the canvas pointer handlers.
// app.ts calls wirePlacement at the original place. Calls up into app.ts through app-hooks. The raycaster
// and pointer vector are plain values; no import-time side effects.
import {beginCraftDrag, cancelCraftDrag, draggingCraft, endCraftDrag, stepCraftDrag} from './craft-drag.js';
import {isRudderFin, lies, middleOf} from './middle-fin.js';
import {steerByFront, steerTurned, wheelsAhead} from './wheel-steer.js';
import * as T from 'three';
import {setText} from './dom.js';
import {aimSymmetry, lendToCopy, syncSymmetryBar} from './symmetry-field.js';
import {symmetrySet} from './symmetry-number.js';
import {paintClick, painting} from './workshop-paint.js';
import {hitPart, pointer, raycaster} from './workshop-pick.js';
import {attachmentSizeLabel, attachmentMismatch} from './attachment-label.js';
import {attachmentFit} from './attachment-profile.js';
import {
  PARTS,
  spec,
  withShape,
  nodes,
  nodePoint,
  nodeAxis,
  type PartType,
  type PartAttachment
} from './catalog.js';
import {partName} from './shape-names.js';
import {occupiedNodes, nodeAvailable, nodePose} from './attachment-nodes.js';
import {
  endInward,
  endRadius,
  isStackEnd,
  nearestEnd,
  pickEnd,
  stackHold,
  type EndOffer
} from './node-pick.js';
import {
  carriesHinges,
  isHinged,
  isSeat,
  isTurnKey,
  seatOf,
  skinContact,
  skinPose,
  snapLength,
  snapSkin,
  trailingEdge,
  turnOf,
  turnStep,
  turnedWords,
  type SkinBody,
  type SkinPoint,
  type SnapMark,
  standing
} from './smart-snap.js';
import {hideGuides, showGuides} from './placement-guide.js';
import {hintSpot, type HintBox} from './hint-place.js';
import {secondViewPlace} from './second-view.js';
import {followHand, handOnView, keepInView, lookAtPart} from './workshop-view.js';
import {assemblyInterferences} from './assembly-interference.js';
import {assetBounds, modelHere, modelsHere} from './asset-loader.js';
import {
  onSymmetryAxis,
  symmetryCopies,
  symmetricParts,
  type PlacedPart,
  type SymmetryAxisMode
} from './symmetry-placement.js';
import {placementStages} from './stage-defaults.js';
import {asBefore, homeNamed, homeOf, hungFrom, stackNeighbours, type Home} from './craft-apart.js';
import {canExchange, exchange, exchangeWords, kindOf, type Exchanged} from './craft-exchange.js';
import {renamedByHand, restage, restageWords} from './craft-restage.js';
import {dipFloor} from './workshop-bay.js';
import {nodePlacementRotation} from './placement-poses.js';
import {bodyTarget, definitionMount} from './surface-mount.js';
import {chooseStation, stationWay, stationsOf} from './stations.js';
import {partPointToVessel, vesselPointToPart} from './part-frame.js';
import {bodySkin, wingSkin} from './shape-skin.js';
import type {FlightPart} from './core.js';
import {extractBranch, placeBranch, type PartBranch} from './assembly-branch.js';
import {
  linkedBranch,
  moveLinkedBranch,
  placeSymmetricBranch,
  symmetricBranchParts
} from './symmetric-branch.js';
import {branchModel, carriedModel, disposeGhost, ghostOf, partModels} from './part-ghost.js';
import {hitAside, lowerAside} from './workshop-aside.js';
import {onShapeHandle} from './shape-handles.js';
import {descendants} from './core.js';
import {normalizeSymmetry} from './symmetry.js';
import {state} from './app-state.js';
import {recentView} from './workshop-free-view.js';
import {linkAhead} from './link-ahead.js';
import {PartOutline} from './part-outline.js';
import {hooks} from './app-hooks.js';
import {$, $$, disposeMaterial, notify, errorMessage} from './ui-common.js';
import {
  sceneCore,
  selectionOverlays,
  editorMarkers,
  objects,
  partObject,
  setEmptyPressTest
} from './scene.js';
import {workshopEmptyPress, workshopClick} from './camera-up.js';
import {cloneModel, layCover} from './part-visuals.js';
import {shapeKey, type PartShape, type Section, type Shaped, type ShellShape} from './shape.js';
import {gearStrip, zoneOf} from './gear-strip.js';
import {groundOf, tooShort, type GearZone} from './gear-zone.js';
import {closedEnd, fitBody, fitShell, sectionAt, withEnd, wrapEngine} from './shape-fit.js';
import {neighbourAt, sameSection} from './shape-neighbours.js';
import {
  closeJoint,
  goesBetween,
  insertBetween,
  jointOnParent,
  openJoint,
  poseOnJoint,
  shapeBetween,
  sidesOf,
  type StackJoint
} from './insert-between.js';
import {beginSlide, cancelSlide, endSlide, sliding, stepSlide} from './workshop-slide.js';
import {outlining} from './outline-handles.js';
import {completeShapes, reshape, uprightShape} from './reshape.js';
import {snapshot, checkpoint} from './workshop-undo.js';
import {partById, clearInterferenceHighlight} from './workshop-panels.js';
import {bayRotation} from './bay-pose.js';
import {TouchPlacementTaps, wireTouchGizmoSize} from './touch-placement.js';
const touchTaps = new TouchPlacementTaps();
function placementLabel() {
  const label = $('#placement', 'div').firstChild;
  if (!label) throw Error('画面要素が見つかりません: #placement の文言');
  return label;
}
const touchUi = () => document.body.classList.contains('touch');
// Ghosts and a node marker that are never drawn or disposed: their materials keep the programs of every
// kind of ghost material and of the markers alive, so that a ghost or a marker made later (new materials
// each time, disposed after the placement) finds them compiled.
const warmKept: T.Object3D[] = [];
let warmingPlacement = false;
/**
 * Compiles in the background (idle-work.ts) the programs each part needs when it is first carried in the
 * workshop, one part a turn. Without it the first frame that shows a new kind of
 * material waits for its programs to link: a stop of 0.1 to 0.4 s in the middle of a drag.
 */
export function warmPlacement(): void {
  if (warmingPlacement) return;
  const types = Object.keys(PARTS);
  warmingPlacement = true;
  // (One mesh at a time: each may need a program of its own.)
  const meshes: T.Object3D[] = [];
  linkAhead(() => {
    // Compiled for the workshop's lights: only while that is what the view shows.
    if (state.flight || state.atCenter) return 'wait';
    const {scene, camera, pipeline} = sceneCore(),
      batch = new T.Group(),
      mesh = meshes.pop();
    if (mesh) return {begin: () => pipeline.compileAsync(mesh, camera, scene)};
    if (!warmKept.length) {
      // The overlays of a placement, hidden until the first part is picked: node markers, the outlines of
      // the selected and the hovered part, the symmetry copies.
      const ball = new T.SphereGeometry(0.085, 12, 8),
        marker = new T.Mesh(ball, nodeMarkerMaterial()),
        {highlight, partHover} = selectionOverlays();
      warmKept.push(marker);
      batch.add(marker);
      for (const outline of [highlight, partHover])
        if (outline instanceof PartOutline) batch.add(outline.sample(ball));
    } else {
      if (!types.length) return 'done';
      const at = types.findIndex(modelHere),
        [type] = at < 0 ? [] : types.splice(at, 1);
      // (The others are on their way: asset-loader.ts.)
      if (!type) return 'wait';
      const ghost = ghostOf(cloneModel(type));
      warmKept.push(ghost);
      // (The part itself, once placed, is drawn from the pools of the craft: craft-batch.ts.)
      batch.add(ghost);
    }
    batch.traverse(o => {
      if (o instanceof T.Mesh || o instanceof T.Line) meshes.push(o.children.length ? o.clone(false) : o);
    });
    return {begin: () => Promise.resolve()};
  });
}
/** The part in the hand stands on an end of the stack that the copies would go round. */
let centred = false;
/** How many copies: the toolbar's choice; the halves of a fairing always come as two, face to face. */
const symmetryMode = (): string =>
  // (One thing that was taken off goes back as one; so does what stands on an end in the middle, also tilted.)
  (heldAside >= 0 && !state.aside[heldAside]?.set) || centred
    ? '1'
    : state.placingShape?.kind === 'shell' && state.placingShape.form === 'fairing' && !state.branchDraft
      ? '2'
      : $('#symmetry', 'select').value;
/** The toolbar's symmetry-axis choice: around the vessel's axis or around the part attached to. */
const symmetryAxis = (): SymmetryAxisMode =>
  $('#symmetryAxis', 'button').dataset.axis === 'parent' ? 'parent' : 'vessel';
/** The placement hint: click on the desktop, tap on touch. The Esc keycap is part of the hint box (index.html). */
function placementHint(subject: string) {
  const {metrics} = recentView();
  if (metrics) $('#placement', 'div').style.setProperty('--under-metrics', metrics + 8 + 'px');
  placementLabel().textContent = touchUi()
    ? subject + ' · 取付位置をタップ'
    : subject + ' · 取付位置をクリック ';
  clearHint(metrics + 8);
}
/** The hint stands under the figures, or over the tool bar when a free end or the pointer is where it would be. */
function clearHint(top: number) {
  hintTop = top;
  if (hintAsked) return;
  // (Measured once, just before the picture: every measure after a new text lays the whole page out.)
  hintAsked = true;
  requestAnimationFrame(() => {
    hintAsked = false;
    if (state.placing) settleHint(hintTop);
  });
}
let hintTop = 0,
  hintAsked = false;
/** What the hint does not lie on, nor under. The second view keeps its place while it is not shown. */
const BESIDE_HINT =
  '#library,#toolbar,#buildSteps,#asideBar,#stageDock,#panelDock button,.viewactions,#viewport>.metrics,#paintPanel,.floatingWindow';
let besideHint: HintBox[] = [],
  besideAt = -Infinity;
/** Finds the hint a row of its own (hint-place.ts); a phone's stands where its layout puts it. */
function settleHint(top: number) {
  if (touchUi()) return;
  const hint = $('#placement', 'div'),
    {canvas, markers} = sceneCore(),
    view = canvas.getBoundingClientRect(),
    now = performance.now();
  if (now - besideAt > 250) {
    besideAt = now;
    besideHint = [...document.querySelectorAll<HTMLElement>(BESIDE_HINT)]
      .map(e => e.getBoundingClientRect())
      .filter(r => r.width && r.height);
    const second = secondViewPlace();
    if (second) besideHint.push(second);
  }
  Object.assign(hint.style, {left: '0', width: 'max-content', maxWidth: 'none', transform: 'none'});
  const wide = hint.offsetWidth + 1,
    line = hint.offsetHeight,
    left = Math.max(view.left, $('#library', 'aside').getBoundingClientRect().right) + 8,
    edge = $('#stageDock', 'div').getBoundingClientRect(),
    right = (edge.width ? edge.left : view.right) - 8,
    tools = $('#toolbar', 'div').getBoundingClientRect().top - 8,
    steps = (document.getElementById('buildSteps')?.getBoundingClientRect().top || tools) - 8,
    points = markers.children.map(m => onScreen(m.position)).filter(() => vector.z < 1);
  if (aim) points.push({x: aim.clientX, y: aim.clientY});
  const rows = (high: number): HintBox[] =>
    [view.top + top, tools - high, steps - high].map(y => ({left, right, top: y, bottom: y + high}));
  let high = line,
    spot = hintSpot(rows(high), besideHint, points, wide);
  for (let lines = 2; lines < 4 && spot && spot.width * (lines - 1) < wide; lines++) {
    high = line * lines;
    spot = hintSpot(rows(high), besideHint, points, wide) ?? spot;
  }
  if (!spot) {
    // Nowhere is there room: the place the style sheet gives it.
    Object.assign(hint.style, {left: '', width: '', maxWidth: '', transform: '', top: ''});
    return;
  }
  hint.style.left = spot.left - view.left + 'px';
  hint.style.width = spot.width + 'px';
  // (By its real height: it stands on the bar, not a line over it.)
  hint.style.top = rows(hint.offsetHeight)[spot.row].top - view.top + 'px';
}
/** Where the pointer holds a part, for the view that slides along with it (workshop-view.ts). */
const heldAt = (): {x: number; y: number} | null =>
  state.placing && aim && !touchUi() && sceneCore().canvas.matches(':hover')
    ? {x: aim.clientX, y: aim.clientY}
    : null;
/** The view has moved under a pointer that stands still. */
export function placeAgain(): void {
  if (state.placing && aim) posePlacement(aim);
}
function placementSubject() {
  if (state.branchDraft) {
    const root = partById(state.branchDraft.parts, state.branchDraft.rootId),
      more = state.branchDraft.parts.length - 1;
    return partName(root) + (more ? ' と付いている ' + more + ' 部品' : '');
  }
  if (!state.placing) throw Error('配置中の部品がありません');
  return partName(heldPart());
}
function clearTouchPreview() {
  touchTaps.reset();
  delete $('#placement', 'div').dataset.touchPreview;
}
/** The radius (m) of a node's dot, and how near (px) to its middle a press is one on the dot. */
const DOT = 0.1,
  DOT_PRESS = 10;
/** The dot of a node the carried part can stand on. */
const nodeMarkerMaterial = () =>
  new T.MeshBasicMaterial({
    color: '#8ff2ea',
    transparent: true,
    opacity: 0.95,
    depthTest: false
  });
function disposeMarkers() {
  const {markers} = sceneCore();
  for (const c of markers.children) {
    if (c instanceof T.Mesh) {
      c.geometry.dispose();
      disposeMaterial(c.material);
    }
  }
  markers.clear();
}
export function showNodes() {
  const {markers} = sceneCore();
  disposeMarkers();
  if (!state.placing) return;
  const held = heldPart(),
    ends = seatOf(held) !== 'skin';
  const used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id)));
  for (const p of state.parts) {
    if (state.movingBranch?.ids.has(p.id)) continue;
    const o = partObject(p.id);
    o.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(p).entries()) {
      if (!nodeAvailable(used, p.id, index) || closedEnd(p, index)) continue;
      const end = isStackEnd(p, index);
      // Only what the carried part can stand on: the ends of a stack, and the free face of a separator.
      if (
        end
          ? !ends || stackHold(held, p, index) === 'none' || isSkinRing(p)
          : !ends || !isSeat(p) || facesParent(p, index)
      )
        continue;
      const m = new T.Mesh(new T.SphereGeometry(DOT, 12, 8), nodeMarkerMaterial());
      m.position.copy(o.localToWorld(new T.Vector3(...nodePoint(n))));
      markers.add(m);
    }
  }
}
/**
 * After a rebuild during a placement (a part deleted or moved from the inspector while placing): the node
 * markers are redrawn from the new craft, a branch being moved stays hidden, and a shown pose whose attach
 * target is gone is dropped, so that a click or a commit tap cannot attach the part to a part that no
 * longer exists.
 */
export function refreshPlacement() {
  if (!state.placing) return;
  // The rebuilt objects of a branch being moved are hidden again, as beginPlacement hid the old ones.
  if (state.movingBranch)
    for (const id of state.movingBranch.ids) {
      const o = objects.get(id);
      if (o) o.visible = false;
    }
  renewGhost();
  showNodes();
  const parent = state.pendingPose?.parent;
  if (parent && !state.parts.some(p => p.id === parent)) {
    state.pendingPose = null;
    if (state.ghost) state.ghost.visible = false;
    updatePlacementCopies();
    clearTouchPreview();
    placementHint(placementSubject());
  }
}
/** The counterparts of a part being moved: each at its old place, carried by the same change mirrored. */
let followers: {mapping: T.Matrix4; ghost: T.Group}[] = [];
/** The pose the copies of a carried sub-assembly were last drawn for. */
let copiesDrawn = '';
export function updatePlacementCopies() {
  const {placementCopies} = selectionOverlays(),
    shape = state.ghost,
    pose = state.pendingPose;
  if (!shape || !shape.visible || !pose) {
    placementCopies.visible = false;
    return;
  }
  placementCopies.visible = true;
  if (swapping) {
    placementCopies.visible = false;
    return;
  }
  if (state.movingBranch) {
    if (!followers.length) return;
    const p = partById(state.parts, state.movingBranch.id),
      one = new T.Vector3(1, 1, 1),
      delta = new T.Matrix4()
        .compose(pose.pos, pose.q, one)
        .multiply(
          new T.Matrix4()
            .compose(new T.Vector3(...p.p), new T.Quaternion().setFromEuler(new T.Euler(...p.r)), one)
            .invert()
        );
    for (const {mapping, ghost} of followers) {
      ghost.matrix.copy(mapping).multiply(delta).multiply(mapping.clone().invert());
      ghost.matrixWorldNeedsUpdate = true;
    }
    return;
  }
  const mode = symmetryMode(),
    key = [mode, symmetryAxis(), pose.parent, ...pose.pos.toArray(), ...pose.q.toArray()].join();
  if (state.branchDraft) {
    if (key === copiesDrawn) return;
    copiesDrawn = key;
    const copies = symmetricBranchParts(
      state.parts,
      state.branchDraft,
      pose,
      mode,
      state.bayMode,
      symmetryAxis()
    ).slice(1);
    while (placementCopies.children.length > copies.length)
      disposeGhost(placementCopies.children[placementCopies.children.length - 1]);
    for (const [i, copy] of copies.entries()) {
      const group = placementCopies.children[i] ?? ghostOf(partModels(copy.parts));
      if (!group.parent) placementCopies.add(group);
      for (const [j, p] of copy.parts.entries()) {
        group.children[j].position.fromArray(p.p);
        group.children[j].rotation.set(...p.r);
      }
    }
    return;
  }
  const held = heldPart(),
    poses = symmetryCopies(state.parts, pose, mode, state.bayMode, held, symmetryAxis()).slice(1),
    // A shaped part's copies may be mirrored in shape: models of their own, made anew when the shape changes.
    worn = held.shape ? poses.map(p => (p.shape ? shapeKey(p.shape) : '')).join('|') : '';
  if (worn !== copiesDrawn) for (const copy of [...placementCopies.children]) dropCopy(copy);
  copiesDrawn = worn;
  while (placementCopies.children.length > poses.length)
    dropCopy(placementCopies.children[placementCopies.children.length - 1]);
  for (const [i, copy] of poses.entries()) {
    let model = placementCopies.children[i];
    if (!model) {
      model = held.shape ? heldGhost({type: held.type, shape: copy.shape}) : shape.clone(true);
      placementCopies.add(model);
    }
    model.position.copy(copy.pos);
    model.quaternion.copy(copy.q);
    lie(model, {type: held.type, shape: copy.shape}, copy.pos, copy.q, copy.parent ?? pose.parent);
    model.visible = true;
  }
}
/** A cover in the hand takes the curve of the hull it is held to (lane E). */
function lie(ghost: T.Object3D, own: PlacedPart, at: T.Vector3, q: T.Quaternion, parent: string | null) {
  if (own.shape?.kind !== 'cover') return;
  const {x, y, z} = new T.Euler().setFromQuaternion(q);
  layCover(ghost, {...own, id: '·held', p: at.toArray(), r: [x, y, z], parent, stage: 0}, state.parts);
}
/** Takes a copy off the view: a shaped part's has materials of its own, a stock part's shares the ghost's. */
function dropCopy(copy: T.Object3D) {
  if (state.branchDraft || state.placingShape) disposeGhost(copy);
  else copy.removeFromParent();
}
function setFreeHand(on: boolean) {
  freeHand = on;
  $('#placementFree', 'button').setAttribute('aria-pressed', String(on));
}
export function cancelPlacement() {
  cancelSlide();
  makeRoom(null);
  between = swapping = null;
  centred = false;
  lowerAside(dipFloor(null));
  // Put back unplaced: the craft hangs from its first part again.
  const {movingBranch} = state;
  if (movingBranch?.was && state.parts === movingBranch.turned) state.parts = movingBranch.was;
  const {placementCopies} = selectionOverlays();
  for (const copy of [...placementCopies.children]) dropCopy(copy);
  placementCopies.clear();
  followers = [];
  copiesDrawn = '';
  setCarrying(false);
  heldAside = -1;
  placementCopies.visible = false;
  if (state.movingBranch)
    for (const id of state.movingBranch.ids) {
      const obj = objects.get(id);
      if (obj) obj.visible = true;
    }
  refusal = '';
  aim = null;
  turned.identity();
  turnedBy.fill(0);
  setFreeHand(false);
  hideGuides();
  showClash(null);
  state.movingBranch = null;
  state.branchDraft = null;
  $('#symmetry', 'select').disabled = false;
  state.placing = null;
  state.placingShape = undefined;
  state.pendingPose = null;
  showCount(null);
  syncSymmetryBar();
  if (state.ghost) {
    disposeGhost(state.ghost);
    state.ghost = null;
  }
  disposeMarkers();
  clearTouchPreview();
  $('#placement', 'div').hidden = true;
  $$('.partcard', 'button').forEach(b => b.classList.remove('active'));
}
/** The carried thing is dragged: it goes down where the button is let go. */
let carrying = false;
function setCarrying(on: boolean) {
  carrying = on;
  document.body.classList.toggle('carrying', on);
}
/** Which piece laid aside is in the hand (-1: none). */
let heldAside = -1;
export const asideInHand = (): number => heldAside;
/** The shape the part in the hand was taken with, before it was made to fit what it is held to. */
let chosenShape: PartShape | undefined;
/** The shaped body that closes in on the part when it is put down. */
let hostShape: Placed['host'] | null = null;
/** A single part as it is carried: a wing with the control surfaces cut from it. */
function heldGhost({type, shape}: PlacedPart): T.Object3D {
  // The first wing makes an aircraft of what was a rocket to the paint shop, whose fins are red: as a ghost that would
  // look like a refusal, so it is shown unpainted.
  if (state.bayMode === 'sph' && shape?.kind === 'wing' && !state.parts.some(p => p.shape?.kind === 'wing')) {
    const plain: FlightPart = {id: '·held', type, p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0, shape};
    return ghostOf(partModels(completeShapes([plain]), undefined, null));
  }
  if (shape?.kind !== 'wing' || !shape.cuts.length) return ghostOf(carriedModel({type, shape}));
  const alone: FlightPart = {id: '·held', type, p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0, shape};
  return ghostOf(partModels(completeShapes([alone])));
}
/** Gives the part in the hand the shape it takes where it is held; returns its ghost. */
function wear(shape: PartShape | undefined): T.Object3D {
  const {ghost, placing, placingShape} = state;
  if (!ghost || !placing) throw Error('配置中の部品がありません');
  if (shape === placingShape || !shape || (placingShape && shapeKey(shape) === shapeKey(placingShape)))
    return ghost;
  state.placingShape = shape;
  const fresh = heldGhost({type: placing, shape});
  sceneCore().scene.add(fresh);
  disposeGhost(ghost);
  state.ghost = fresh;
  return fresh;
}
/** What is in the hand as it is shown there. */
const ghostInHand = (): T.Object3D => {
  const {branchDraft, placing, placingShape} = state;
  if (!placing) throw Error('配置中の部品がありません');
  return branchDraft ? ghostOf(branchModel(branchDraft)) : heldGhost({type: placing, shape: placingShape});
};
/** Whether something in the hand was shown without its model, which was still on its way. */
let bare = false;
const inHand = (): readonly PlacedPart[] =>
  state.branchDraft?.parts ?? (state.placing ? [{type: state.placing, shape: state.placingShape}] : []);
/** The models have come: what is in the hand is shown with them, where it is held. */
function renewGhost() {
  const {ghost} = state;
  if (!bare || !ghost || !modelsHere(inHand())) return;
  bare = false;
  const fresh = ghostInHand();
  fresh.position.copy(ghost.position);
  fresh.quaternion.copy(ghost.quaternion);
  fresh.visible = ghost.visible;
  sceneCore().scene.add(fresh);
  disposeGhost(ghost);
  state.ghost = fresh;
  if (!state.movingBranch)
    for (const copy of [...selectionOverlays().placementCopies.children]) dropCopy(copy);
  copiesDrawn = '';
  updatePlacementCopies();
}
/** Puts a part into the hand: a new one of a type (and shape), or a sub-assembly by its root. */
export function beginPlacement(
  {type, shape}: PlacedPart,
  branch: PartBranch | null = null,
  moving = false,
  /** The catalogue card it was taken from (shape-cards.ts); a stock part's is its type. */
  card: string = type
) {
  const {scene} = sceneCore();
  const {gizmo} = editorMarkers();
  const {highlight, placementCopies} = selectionOverlays();
  if (state.flight) return;
  clearInterferenceHighlight();
  cancelPlacement();
  if (moving) {
    if (!branch) throw Error('動かす部品がありません');
    const {members, ids} = linkedBranch(state.parts, branch.rootId, state.linkSymmetry);
    state.movingBranch = {
      id: branch.rootId,
      ids,
      before: snapshot(),
      parent: partById(state.parts, branch.rootId).parent || null,
      linked: members.length > 1
    };
    for (const id of ids) partObject(id).visible = false;
    highlight.visible = false;
    followers = members.slice(1).map(({id, mapping}) => {
      const own = descendants(state.parts, id),
        ghost = ghostOf(partModels(state.parts.filter(p => own.has(p.id))));
      ghost.matrixAutoUpdate = false;
      placementCopies.add(ghost);
      return {mapping, ghost};
    });
  }
  aimSymmetry(null);
  state.branchDraft = branch;
  $('#symmetry', 'select').disabled = moving;
  gizmo.detach();
  state.placing = type;
  state.placingShape = chosenShape = shape;
  state.ghost = ghostInHand();
  bare = !modelsHere(inHand());
  scene.add(state.ghost);
  state.ghost.visible = false;
  $('#placement', 'div').hidden = false;
  placementHint(placementSubject() + (!branch && zoneOf({type, shape}) ? ' · 車輪は緑の所へ' : ''));
  $$('.partcard', 'button').forEach(b =>
    b.classList.toggle('active', !branch && (b.dataset.card ?? b.dataset.type) === card)
  );
  syncSymmetryBar();
  $('#symmetry', 'select').disabled = moving;
  showNodes();
}
/** Whether the first part of a craft can come off: it stands on another by an end. */
const comesOff = (id: string): boolean => stackNeighbours(state.parts, id).length > 0;
/** The craft hung from the largest part of what its first part stands on. */
function withoutFirst(parts: readonly FlightPart[], id: string): FlightPart[] {
  const next = stackNeighbours(parts, id)
      .map(n => ({id: n.id, size: descendants(parts, n.id).size}))
      .sort((a, b) => b.size - a.size)[0],
    turned = next && hungFrom(parts, next.id);
  if (!turned) throw Error('ほかの部品が付いていないので、外すものがありません');
  return turned;
}
/** Takes a part of the craft into the hand with everything on it, or a copy of them. */
export function pickUp(id: string, copy: boolean): void {
  try {
    const set = copy ? symmetrySet(state.parts, id, state.bayMode) : null,
      was = state.parts,
      turned = !copy && !partById(was, id).parent ? withoutFirst(was, id) : null;
    // The first part of a craft comes off as any other: meanwhile the rest hangs from its neighbour.
    const branch = extractBranch(turned ?? was, id),
      {type, shape} = partById(was, id);
    if (turned) {
      cancelPlacement();
      state.parts = turned;
    }
    beginPlacement({type, shape}, branch, !copy);
    if (turned && state.movingBranch) Object.assign(state.movingBranch, {was, turned});
    if (copy) lendToCopy(set);
    // It hangs on the pointer at once, wherever that is.
    if (hovered) posePlacement({...hovered, altKey: false});
  } catch (e) {
    notify(errorMessage(e));
  }
}
/** Takes a sub-assembly that is on no craft: from the shelf, or a piece laid aside (`aside` its number). */
export function carryBranch(branch: PartBranch, aside = -1): void {
  const {type, shape} = partById(branch.parts, branch.rootId);
  beginPlacement({type, shape}, branch);
  heldAside = aside;
  // (What lay aside goes back once, whatever is set for the next part.)
  if (aside < 0) return;
  // A whole set goes on as that number again.
  const set = state.aside[aside]?.set ?? null;
  lendToCopy(set);
  $('#symmetry', 'select').disabled = !set;
}
/** What is in the hand as a sub-assembly of its own; null for a part from the catalogue. */
export const carriedBranch = (): PartBranch | null => state.branchDraft;
/** Delete with something in the hand: a part taken off the craft or picked up from the side is gone. */
export function discardCarried(): boolean {
  if (!state.placing) return false;
  const {movingBranch, parts} = state,
    aside = heldAside;
  if (movingBranch || aside >= 0) {
    cancelPlacement();
    checkpoint();
    if (movingBranch)
      state.parts = normalizeSymmetry(structuredClone(parts.filter(p => !movingBranch.ids.has(p.id))));
    else state.aside = state.aside.filter((_, i) => i !== aside);
    for (const p of state.parts)
      if (p.dockPartner !== undefined && !state.parts.some(q => q.id === p.dockPartner)) delete p.dockPartner;
    state.selected = null;
    hooks.rebuild();
    notify('部品を片づけました（Ctrl+Z で戻せます）');
  } else cancelPlacement();
  return true;
}
/** Where the part in the hand hung; the first part of the craft is still what the craft hangs from. */
function homeHere(parts: readonly FlightPart[], id: string): Home | null {
  const home = homeOf(parts, id),
    was = state.movingBranch?.was;
  return home && was ? {...home, root: id, order: was.map(p => p.id)} : home;
}
/** Lays what is in the hand down in the hall, off the craft. */
function layAside() {
  const branch = state.branchDraft,
    shape = state.ghost,
    moved = state.movingBranch;
  if (!branch || !shape?.visible) return;
  const e = new T.Euler().setFromQuaternion(shape.quaternion),
    low = new T.Box3().setFromObject(shape).min.y,
    at = shape.position.clone();
  at.y += Math.max(0, state.workshopFloor + 0.2 - low);
  const laid = placeBranch([], branch, {position: at.toArray(), rotation: [e.x, e.y, e.z]}),
    others = moved ? moved.ids.size - branch.parts.length : 0,
    from = heldAside,
    {parts} = state,
    lay = moved ? undefined : state.aside[from],
    home = moved ? homeHere(parts, moved.id) : lay?.home,
    names = new Map(branch.parts.map((p, i) => [p.id, laid.parts[i].id]));
  cancelPlacement();
  checkpoint();
  if (moved) state.parts = normalizeSymmetry(structuredClone(parts.filter(p => !moved.ids.has(p.id))));
  if (from >= 0) state.aside = state.aside.filter((_, i) => i !== from);
  renamedByHand(names);
  // (It knows the way back, but for a set that was taken apart by it.)
  state.aside = [
    ...state.aside,
    {
      rootId: laid.rootId,
      parts: laid.parts,
      ...(home && !others && {home: homeNamed(home, names)}),
      ...(lay?.set && {set: lay.set, others: lay.others})
    }
  ];
  state.selected = null;
  hooks.rebuild();
  notify(
    'わきに置きました（重さ・出発・保存には入りません）' +
      (others ? ' · 対称の残り ' + others + ' 部品は外しました' : home ? ' · 「もどす」で同じ所へ' : '')
  );
}
type GhostTone = 'fits' | 'mismatch' | 'refused';
/** Orange: it goes on, but something is odd (another size, it stands in a neighbour). Red: it cannot go there. */
const GHOST_TINTS = {mismatch: new T.Color('#ff9a2e'), refused: new T.Color('#ff4a3d')};
/** Tints the ghost amber while its joint joins two different declared profiles, red where it cannot go. */
function tintGhost(ghost: T.Object3D, tone: GhostTone) {
  if ((ghost.userData.tone ?? 'fits') === tone) return;
  ghost.userData.tone = tone;
  const tint = tone === 'fits' ? GHOST_TINTS.mismatch : GHOST_TINTS[tone],
    off = tone === 'fits';
  ghost.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!(m instanceof T.MeshStandardMaterial)) continue;
      const base: unknown = m.userData.ghostColor;
      if (!(base instanceof T.Color)) m.userData.ghostColor = m.color.clone();
      const color = m.userData.ghostColor;
      if (color instanceof T.Color) m.color.copy(color).lerp(tint, off ? 0 : 0.75);
      m.emissive.copy(tint).multiplyScalar(off ? 0 : 0.35);
    }
  });
}
/** Draws the ghost and its copies over everything, or as they stand among the parts. */
function seeThrough(ghost: T.Object3D, on: boolean) {
  for (const root of [ghost, selectionOverlays().placementCopies])
    root.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      o.renderOrder = on ? 19 : 0;
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        if (m instanceof T.Material) m.depthTest = !on;
    });
}
/** Whether a part on a skin stands on the side of its body that is turned away from the viewer. */
function facesAway(placed: Placed | null, q: T.Quaternion): boolean {
  if (placed?.attachment.mode !== 'surface' || !placed.marks?.some(m => m.faint)) return false;
  const {camera} = sceneCore(),
    mount = definitionMount(spec(heldPart())),
    into = mount.normal.applyQuaternion(q);
  return into.dot(placed.pos.clone().sub(camera.position)) < 0;
}
/** The horizontal bay's up axis, along which running gear hangs; a rocket in the vertical bay has none. */
const bayVertical = () => (state.bayMode === 'sph' ? new T.Vector3(0, 1, 0) : undefined);
/** Why the carried part cannot go where the pointer is: said in the hint, and again when the player clicks. */
let refusal = '';
/** Beside the pointer: how many parts a click will add. */
let countTag: HTMLElement | null = null;
function showCount(pose: typeof state.pendingPose): void {
  const text =
    pose && aim && !touchUi()
      ? [state.movingBranch ? '' : countWords(pose), turnedWords(turnedBy)].filter(Boolean).join('　')
      : '';
  if (!text) {
    if (countTag) countTag.hidden = true;
    return;
  }
  if (!countTag) {
    countTag = document.createElement('div');
    countTag.id = 'handCount';
    sceneCore().viewport.append(countTag);
  }
  setText(countTag, text);
  countTag.hidden = false;
  const r = sceneCore().viewport.getBoundingClientRect(),
    x = (aim?.clientX ?? 0) - r.left,
    y = (aim?.clientY ?? 0) - r.top,
    left = x + 22 + countTag.offsetWidth < r.width ? x + 22 : x - 22 - countTag.offsetWidth;
  countTag.style.transform = 'translate(' + left + 'px,' + Math.max(4, y - 34) + 'px)';
}
/** 「2部品 × 3組 → ＋6部品」; '' where one part comes of it. */
function countWords(pose: NonNullable<typeof state.pendingPose>): string {
  // (One that takes another's place adds nothing.)
  if (swapping) return '';
  let sets = 1;
  if (!between)
    try {
      sets = symmetryCopies(
        state.parts,
        pose,
        symmetryMode(),
        state.bayMode,
        heldPart(),
        symmetryAxis()
      ).length;
    } catch {
      return '';
    }
  const each = state.branchDraft?.parts.length ?? ownParts(heldPart());
  if (each * sets < 2) return '';
  return sets > 1 ? each + '部品 × ' + sets + '組 → ＋' + each * sets + '部品' : '＋' + each + '部品';
}
/** A wing brings the control surfaces cut from it. */
const ownParts = ({shape}: PlacedPart): number => 1 + (shape?.kind === 'wing' ? shape.cuts.length : 0);
/** No place here: the ghost follows the pointer in red (or hides), and nothing will be attached. */
function refusePlacement(message: string, at: T.Vector3 | null = null) {
  state.pendingPose = null;
  refusal = message;
  const shape = state.ghost;
  if (!shape) throw Error('配置中の部品がありません');
  shape.visible = !!at;
  if (at) {
    shape.position.copy(at);
    tintGhost(shape, 'refused');
  }
  showClash(null);
  updatePlacementCopies();
  placementLabel().textContent = touchUi() ? message : message + ' ';
  clearHint(recentView().metrics + 8);
}
/** Free height (m) under the first part of a new craft: a tank and an engine fit in the vertical bay. */
export const FIRST_HEIGHT = {vab: 5, sph: 1.5};
const vector = new T.Vector3();
/** A point of the scene in the pixels of the canvas, as the pointer events count them. */
function onScreen(v: T.Vector3): {x: number; y: number} {
  const {canvas, camera} = sceneCore(),
    r = canvas.getBoundingClientRect(),
    q = vector.copy(v).project(camera);
  return {x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height};
}
/** The free stack end under the pointer that the carried part can stand on, of any part of the craft. */
function endUnderPointer(
  e: {clientX: number; clientY: number},
  held: Shaped,
  used: ReturnType<typeof occupiedNodes>,
  hit: ReturnType<typeof hitPart>,
  /** Also an end some way off, for a part that goes nowhere else. */
  far: boolean
): {id: string; index: number} | null {
  const {camera} = sceneCore(),
    right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
    offers: (EndOffer & {id: string; index: number})[] = [],
    p = {x: e.clientX, y: e.clientY};
  for (const part of state.parts) {
    if (state.movingBranch?.ids.has(part.id) || isSkinRing(part)) continue;
    const root = partObject(part.id);
    root.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(part).entries()) {
      if (!isStackEnd(part, index) || closedEnd(part, index) || !nodeAvailable(used, part.id, index))
        continue;
      const point = root.localToWorld(new T.Vector3(...nodePoint(n))),
        dot = onScreen(point);
      if (vector.z > 1) continue; // behind the viewer
      const hold = stackHold(held, part, index);
      if (hold === 'none') continue;
      const normal = new T.Vector3(...nodeAxis(n)).transformDirection(root.matrixWorld),
        radius = endRadius(part, index),
        facing = normal.dot(camera.position.clone().sub(point).normalize()),
        rim = onScreen(point.clone().addScaledVector(right, radius)),
        // Another part stands in front of this end by more than the end's own depth.
        covered =
          !!hit &&
          hit.id !== part.id &&
          hit.distance < camera.position.distanceTo(point) - 1.6 * radius - endInward(hold, part),
        // Over another part's body only the near half of the carried part's place counts.
        reach = spec(held).size[1] * (hit && hit.id !== part.id ? 0.4 : 0.9),
        own = nodes(held).findIndex((m, i) => isStackEnd(held, i) && Math.sign(m[4]) === -Math.sign(n[4]));
      offers.push({
        ...dot,
        inward: onScreen(point.clone().addScaledVector(normal, -endInward(hold, part))),
        outward: onScreen(point.clone().addScaledVector(normal, reach)),
        radius: Math.hypot(rim.x - dot.x, rim.y - dot.y),
        open: Math.abs(facing),
        away: facing < 0,
        covered,
        body:
          hit?.id === part.id ? point.clone().sub(hit.point).dot(normal) / endInward(hold, part) : undefined,
        matched: own >= 0 && attachmentFit(part, index, held, own) === 'matched',
        id: part.id,
        index
      });
    }
  }
  return far ? (seatOf(held) === 'ends' ? nearestEnd(offers, p, END_ATTRACT) : null) : pickEnd(offers, p);
}
/** Where a part goes on its parent, in the words of the bay: before the click, and after it. */
const WHERE = {
  top: ['上に付きます', ' を上に取り付けました'],
  bottom: ['下に付きます', ' を下に取り付けました'],
  front: ['前に付きます', ' を前に取り付けました'],
  back: ['うしろに付きます', ' をうしろに取り付けました'],
  end: ['端に付きます', ' を端に取り付けました'],
  side: ['側面に付きます', ' を側面に取り付けました']
} as const;
function attachedWhere(pose: NonNullable<typeof state.pendingPose>): keyof typeof WHERE | null {
  const target = state.parts.find(p => p.id === pose.parent),
    {mode, parentNode} = pose.attachment;
  if (!target || mode === 'free') return null;
  // A fairing stands on the end face without a node.
  const around = !!state.placing && !!spec(heldPart()).surfaceCentred;
  if (!around && (mode !== 'node' || parentNode === undefined || !isStackEnd(target, parentNode))) {
    // On a deck it stands on top, under a belly or a thrust plate it hangs below.
    const d = spec(heldPart());
    if (mode === 'surface' && centred) return 'end';
    if (mode === 'surface' && seatOf(heldPart()) === 'ends') {
      // Alongside, or one of a ring of engines under the end.
      const {y} = vesselPointToPart(target, pose.pos);
      if (Math.abs(y) < spec(target).size[1] / 2 + 0.01) return 'side';
    }
    const out =
      d.thrustMedium === 'independent'
        ? new T.Vector3(0, -1, 0).applyQuaternion(pose.q)
        : definitionMount(d).normal.applyQuaternion(pose.q).negate();
    return mode === 'surface' && Math.abs(out.y) > 0.8 ? (out.y > 0 ? 'top' : 'bottom') : 'side';
  }
  const normal =
    around || parentNode === undefined
      ? new T.Vector3(0, 1, 0).applyQuaternion(pose.q)
      : new T.Vector3(...nodeAxis(nodes(target)[parentNode])).applyEuler(new T.Euler(...target.r));
  if (Math.abs(normal.y) > 0.7) return normal.y > 0 ? 'top' : 'bottom';
  if (Math.abs(normal.z) > 0.7) return normal.z > 0 ? 'front' : 'back';
  return 'end';
}
/** A wing that only runs through a trunk or a pod beside its root, out to a tip in the open: that is how they join. */
function runsThrough(a: FlightPart | undefined, b: FlightPart | undefined): boolean {
  const [wing, body] = a?.shape?.kind === 'wing' ? [a, b] : [b, a];
  if (wing?.shape?.kind !== 'wing' || body?.shape?.kind !== 'body') return false;
  const tip = partPointToVessel(wing, wingSkin(wing.shape).point(1, 0.5).toArray());
  return bodySkin(body.shape).implicit(vesselPointToPart(body, tip)) > 0;
}
/** Whether a part placed by the shown pose stands in others than the one it is attached to: those others. */
function overlapping(created: readonly FlightPart[]): FlightPart[] {
  // (Between two others nothing is stood in: they make room.)
  if (between) return [];
  const ids = new Set(created.map(p => p.id)),
    parents = new Set(created.map(p => p.parent)),
    here = (p: FlightPart) => !!p.shape || modelHere(p.type),
    rest = state.parts.filter(p => !ids.has(p.id) && !state.movingBranch?.ids.has(p.id) && here(p)),
    {pairs} = assemblyInterferences([...rest, ...created.filter(here)], assetBounds, {
      tolerance: 0.05,
      limit: 1000,
      focus: ids,
      core: true
    }),
    met = new Map<string, number>();
  for (const {a, b, depth} of pairs) {
    const other = ids.has(a) ? b : a;
    const [one, two] = [a, b].map(id => [...rest, ...created].find(p => p.id === id));
    if (!parents.has(other) && !runsThrough(one, two)) met.set(other, Math.max(met.get(other) ?? 0, depth));
  }
  return [...met].sort((a, b) => b[1] - a[1]).flatMap(([id]) => rest.find(p => p.id === id) ?? []);
}
/** 「中型タンク」 or 「中型タンク ほか2」: what the part stands in, for the hint and the message. */
const overlapWords = (met: readonly FlightPart[]): string =>
  met.length
    ? ' · ⚠ ' + partName(met[0]) + (met.length > 1 ? ' ほか' + (met.length - 1) : '') + ' と重なっています'
    : '';
/** Outlines the part that is stood in, in red; null puts the outline away. */
function showClash(part: FlightPart | null) {
  const {clash} = selectionOverlays(),
    object = part && objects.get(part.id);
  clash.visible = !!object;
  if (object) clash.setFromObject(object);
}
/** A pointer over the scene, with what is held on the keyboard. */
interface Aim {
  clientX: number;
  clientY: number;
  altKey: boolean;
}
let aim: Aim | null = null,
  /** 「自由に置く」 of the touch bar: Alt for a finger. */
  freeHand = false;
/** How far the player has turned the carried part from the way it goes on by itself. */
const turned = new T.Quaternion(),
  /** The same in degrees about the hall's axes, as the keys have added it up. */
  turnedBy = [0, 0, 0];
/** Pixels within which a plane, an angle or an end attracts; and a control surface the edge of a wing. */
const ATTRACT = 10,
  EDGE_ATTRACT = 34,
  /** An end-only part goes to the nearest end within this many pixels of the pointer. */
  END_ATTRACT = 60,
  SEAT_ATTRACT = 26;
/** Metres of the scene that one pixel covers at a point. */
function pixel(at: T.Vector3): number {
  const {camera, canvas} = sceneCore();
  return (
    (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(at)) /
    Math.max(1, canvas.clientHeight)
  );
}
/** The part whose joint the carried thing hangs by: the picked type, or the root of the carried branch. */
function heldPart(): PlacedPart {
  if (state.branchDraft) return partById(state.branchDraft.parts, state.branchDraft.rootId);
  if (!state.placing) throw Error('配置中の部品がありません');
  return {type: state.placing, shape: state.placingShape};
}
const skinBody = (p: FlightPart): SkinBody => {
  const root = partObject(p.id);
  root.updateWorldMatrix(true, false);
  return {part: p, position: root.position, rotation: root.quaternion};
};
/** A side separator made of a ring that lies in a skin: a body put on it lies alongside. */
const isSkinRing = (p: FlightPart): boolean =>
  !!spec(p).decoupler && !!spec(p).stackDiameters && p.attachment?.mode === 'surface';
type Hit = NonNullable<ReturnType<typeof hitPart>>;
interface Placed {
  pos: T.Vector3;
  q: T.Quaternion;
  parent: string;
  attachment: PartAttachment;
  marks?: SnapMark[];
  /** The shape it takes there: a body the section it joins, a wing its upper side up. */
  shape?: PartShape;
  /** The shaped body it joins closes in on it: that part and its new shape. */
  host?: {id: string; shape: PartShape};
  /** It goes into this joint, and what hangs there moves on. */
  between?: StackJoint;
  /** It takes the place of this part. */
  swap?: Swap;
  /** It stands on an end of the stack, here, whichever way it is tilted. */
  end?: T.Vector3;
}
interface Swap {
  old: FlightPart;
  made: Exchanged;
}
/** A pose turned by the player about the point it touches. */
function turnAbout(at: T.Vector3, pose: {pos: T.Vector3; q: T.Quaternion}) {
  pose.pos.sub(at).applyQuaternion(turned).add(at);
  pose.q.premultiply(turned);
}
/** The outward normal of a hit in the scene (the interpolated one: a flat facet would skew the part). */
function hitNormal(hit: Hit): T.Vector3 {
  const local = hit.normal ?? hit.face?.normal;
  if (!local) throw Error('取付面の向きが分かりません');
  return local.clone().transformDirection(hit.object.matrixWorld);
}
/** Pixels beside a silhouette that still mean the body. */
const NEAR_SKIN = 12;
/** The body under the pointer, or, just beside a silhouette, the one a few pixels away. */
function hitSkin(at: Aim): Hit | null {
  const direct = hitPart(true);
  if (direct) return direct;
  for (const [dx, dy] of [
    [NEAR_SKIN, 0],
    [-NEAR_SKIN, 0],
    [0, NEAR_SKIN],
    [0, -NEAR_SKIN]
  ]) {
    pointer({clientX: at.clientX + dx, clientY: at.clientY + dy});
    const near = hitPart(true);
    if (near) return near;
  }
  pointer(at);
  return null;
}
/** A wheel put on in the aircraft's hall rolls straight along it, however the skin or the strut above it is turned. */
function rollStraight(held: Shaped, at: T.Vector3, pose: {pos: T.Vector3; q: T.Quaternion}) {
  if (state.bayMode !== 'sph' || !spec(held).wheel || spec(held).arm) return;
  const way = new T.Vector3(0, 0, 1).applyQuaternion(pose.q);
  let angle = Math.atan2(way.x, way.z);
  if (Math.abs(angle) > Math.PI / 2) angle -= Math.sign(angle) * Math.PI;
  if (Math.hypot(way.x, way.z) < 0.5 || Math.abs(angle) > Math.PI / 5) return;
  const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -angle);
  pose.pos.sub(at).applyQuaternion(turn).add(at);
  pose.q.premultiply(turn);
}
/** How deep a body mounted on a side stands in the hull, as a share of its smallest side. */
const SUNK = 0.16;
/** One tail fin over the back or under the belly of a lying body belongs on its middle; a pair stands where it is held. */
function onMiddle(held: Shaped, hit: Hit): Hit | null {
  const parent = partById(state.parts, hit.id),
    {y} = hitNormal(hit);
  if (
    state.bayMode !== 'sph' ||
    !isRudderFin(held) ||
    $('#symmetry', 'select').value !== '1' ||
    Math.abs(y) < 0.3 ||
    !lies(parent)
  )
    return null;
  const at = middleOf(hit.root, parent.p[0], hit.point.z, y < 0);
  return at && {...hit, point: at.point};
}
/** Pixels within which the places where a part belongs attract it, and a pair merges on the centre line. */
const STATION_ATTRACT = 25,
  MERGE = 10,
  /** A body narrower than this (m) is a strut or a boom, not a hull. */
  HULL = 0.55;
/** The place round a body where the carried part belongs, for a pointer on that body; null where it has none. */
function atStation(held: Shaped, hit: Hit, body: SkinBody): (SkinPoint & {marks: SnapMark[]}) | null {
  const d = spec(body.part);
  if (d.wing || Math.min(d.size[0], d.size[2]) < HULL) return null;
  const own = new T.Vector3(0, 1, 0).applyQuaternion(body.rotation),
    // (The parts of a ship's hull lie without being turned.)
    axis = state.bayMode === 'sph' && Math.abs(own.y) > 0.5 ? new T.Vector3(0, 0, 1) : own,
    stations = stationsOf(held, Math.abs(axis.y) < 0.5);
  if (!stations) return null;
  const middle = body.position.clone().addScaledVector(axis, hit.point.clone().sub(body.position).dot(axis)),
    out = hit.point.clone().sub(middle),
    radius = Math.max(0.05, out.length()),
    degrees = (px: number) => T.MathUtils.radToDeg((px * pixel(hit.point)) / radius),
    station = chooseStation(stations, out, axis, degrees(STATION_ATTRACT), degrees(MERGE));
  if (!station) return null;
  const skinAt = (angle: number): SkinPoint | null => {
      const way = stationWay(angle, axis),
        // A millimetre beside the line: right on it runs an edge between two triangles, which a ray can miss.
        beside = axis.clone().cross(way).multiplyScalar(1e-3),
        far = d.size[0] + d.size[1] + d.size[2],
        met = new T.Raycaster(
          middle.clone().addScaledVector(way, far).add(beside),
          way.clone().negate()
        ).intersectObject(hit.root, true)[0],
        local = met?.normal ?? met?.face?.normal;
      if (!met || !local) return null;
      const normal = local.clone().transformDirection(met.object.matrixWorld);
      // On the centre line the skin looks straight up or down.
      if (angle % 180 === 0) normal.projectOnPlane(axis.clone().cross(way)).normalize();
      return {point: met.point.sub(beside), normal};
    },
    place = skinAt(station.angle);
  if (!place) return null;
  const marks: SnapMark[] = [],
    half = d.size[1] / 2 + 0.6;
  marks.push({
    label: station.label,
    from: place.point.clone().addScaledVector(axis, -half),
    to: place.point.clone().addScaledVector(axis, half)
  });
  // The other places, as short marks, and a dotted line from the pointer when the part goes somewhere else.
  for (const other of stations.places) {
    const there = other === station ? null : skinAt(other.angle);
    if (there)
      marks.push({
        label: '',
        faint: true,
        from: there.point.clone().addScaledVector(axis, -0.3),
        to: there.point.clone().addScaledVector(axis, 0.3)
      });
  }
  const drop = hit.point.distanceTo(place.point),
    dots = Math.min(16, Math.floor(drop / 0.12));
  if (drop > 0.3)
    for (let i = 0; i < dots; i++)
      marks.push({
        label: '',
        faint: true,
        from: hit.point.clone().lerp(place.point, i / dots),
        to: hit.point.clone().lerp(place.point, (i + 0.5) / dots)
      });
  return {...place, marks};
}
/** How much deeper (m) a leg may go in; pixels from which the strip where a wheel may stand (gear-zone.ts) draws the
 * hand to it, and its best place. */
const DEEPER = 0.65,
  STRIP = 90,
  BEST = 16;
/** What stands over a place in the strip, for a wheel to hang from. */
function overZone(held: Shaped, zone: GearZone, aimed: number, along: number): Hit | null {
  // A nose wheel is one, on the middle.
  const x = zone.role === 'nose' ? 0 : aimed;
  const side = x < -0.02 ? -1 : 1,
    // (A leg made for the body stays there, beside its middle.)
    pair = zone.aside && !held.type.endsWith('Body'),
    places: [number, number][] = [];
  // Out to where the wing gives it a hold, along the strip from the place that is meant.
  if (pair)
    for (const out of [0, 0.25, 0.5])
      for (const by of [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5]) {
        const there = along + by;
        if (there >= zone.rear && there <= zone.front)
          places.push([side * (Math.max(Math.abs(x), zone.aside) + out), there]);
      }
  // Under a body that is narrower than that: as wide as it gives a hold.
  for (const share of [1, 0.9, 0.8, 0.7, 0.5]) places.push([x * share, along]);
  places.push([side * 0.2, along]);
  for (const [across, there] of places) {
    const met = hitPart(
        true,
        new T.Raycaster(new T.Vector3(across + 1e-4, zone.ground - 5, there), new T.Vector3(0, 1, 0))
      ),
      part = met && partById(state.parts, met.id);
    if (met && part && part.shape?.kind !== 'cut' && !spec(part).thrust) return met;
  }
  return null;
}
/** The place inside the strip that is nearest to the pointer: on the wing where a pair stands wide enough, or on the body. */
function intoZone(held: Shaped, zone: GearZone, hit: Hit): Hit {
  const px = pixel(hit.point),
    {x, y, z} = hit.point,
    along = Math.abs(z - zone.best) < BEST * px ? zone.best : T.MathUtils.clamp(z, zone.rear, zone.front);
  if (Math.abs(along - z) > STRIP * px) return hit;
  const met = overZone(held, zone, x, along);
  return met && Math.abs(met.point.y - y) < 3 ? met : hit;
}
/** The strip itself pointed at, beside the craft: what is over that place. */
function onStrip(held: Shaped): Hit | null {
  const zone = zoneOf(held, state.movingBranch?.ids),
    strip = zone && gearStrip(),
    met = strip?.visible
      ? raycaster.intersectObject(strip, true).find(h => h.object instanceof T.Mesh)
      : undefined;
  if (!zone || !met) return null;
  const {x, z} = met.point;
  return overZone(
    held,
    zone,
    // As near to the body as it stands safely: the legs are the shorter for it.
    Math.sign(x) * zone.aside,
    Math.abs(z - zone.best) < BEST * pixel(met.point)
      ? zone.best
      : T.MathUtils.clamp(z, zone.rear, zone.front)
  );
}
/** The carried part on the skin under a hit; `snaps` off puts it exactly where the pointer is. */
function onSkin(held: Shaped, pointed: Hit, snaps: boolean): Placed {
  const zone = snaps ? zoneOf(held, state.movingBranch?.ids) : null,
    middle = snaps ? onMiddle(held, pointed) : null,
    hit = zone ? intoZone(held, zone, pointed) : (middle ?? pointed);
  const parent = partById(state.parts, hit.id),
    body = skinBody(parent),
    // A fin with a rudder belongs on the centre line: twin fins stand clearly off it.
    reach = ATTRACT * pixel(hit.point) * (isRudderFin(held) ? 3.5 : 1),
    ringed = isSkinRing(parent),
    // (Main gear in its strip stands as wide as it must, not at the usual place under the belly.)
    station = snaps && !ringed && !(zone?.aside && hit !== pointed) ? atStation(held, hit, body) : null,
    contact = station
      ? {point: station.point, normal: station.normal}
      : ringed || !snaps
        ? {point: hit.point.clone(), normal: hitNormal(hit)}
        : skinContact(held, body, {point: hit.point, normal: hitNormal(hit)}, raycaster.ray.direction),
    target = bodyTarget(
      {definition: spec(parent), position: body.position, rotation: body.rotation},
      contact.point,
      contact.normal
    );
  let marks: SnapMark[] = [],
    // (With Alt a tail fin stands square to the skin where it is held; the bay would lay it flat.)
    pose = skinPose(held, body, target, !snaps && isRudderFin(held) ? undefined : bayVertical());
  if (snaps && !ringed) {
    const snapped = station
      ? {point: target.point, normal: target.normal, marks: station.marks}
      : snapSkin(body, target, reach, state.bayMode, p => {
          const cast = new T.Raycaster(
              p.point.clone().addScaledVector(p.normal, 0.5),
              p.normal.clone().negate()
            ),
            met = cast.intersectObject(hit.root, true)[0],
            local = met?.normal ?? met?.face?.normal;
          return met && local && met.distance < 1
            ? {point: met.point, normal: local.clone().transformDirection(met.object.matrixWorld)}
            : null;
        });
    target.point = snapped.point;
    target.normal = snapped.normal;
    marks = snapped.marks;
    pose = skinPose(held, body, target, bayVertical());
    const axis = new T.Vector3(0, 1, 0).applyQuaternion(body.rotation),
      level = Math.abs(target.normal.dot(axis)) < 0.5 ? snapLength(body, held, pose, reach) : null;
    if (level) {
      target.point = target.point.clone().addScaledVector(axis, level.shift);
      pose = skinPose(held, body, target, bayVertical());
      const across = new T.Vector3().crossVectors(axis, target.normal).normalize();
      marks = [
        ...marks,
        {
          label: level.label,
          from: target.point.clone().addScaledVector(across, -1.2),
          to: target.point.clone().addScaledVector(across, 1.2)
        }
      ];
    }
  }
  if (middle) {
    target.point.x = parent.p[0];
    target.normal.setX(0).normalize();
    pose = skinPose(held, body, target);
  }
  const stand =
    isRudderFin(held) && snaps && !middle
      ? standing(target.normal, new T.Vector3(0, 1, 0).applyQuaternion(body.rotation), !!spec(parent).wing)
      : null;
  if (stand) {
    // Square to the skin first: the bay would lay any wing level there.
    pose = skinPose(held, body, target);
    pose.pos.sub(target.point).applyQuaternion(stand).add(target.point);
    pose.q.premultiply(stand);
  }
  // A trunk or a pod sinks into the hull a little, so that the two grow together (skin-weld.ts).
  if (
    snaps &&
    held.shape?.kind === 'body' &&
    held.shape.use !== 'tank' &&
    spec(parent).shape?.kind === 'body'
  ) {
    const {front, rear} = held.shape;
    pose.pos.addScaledVector(target.normal, -SUNK * Math.min(front.w, front.h, rear.w, rear.h));
  }
  if (snaps) rollStraight(held, target.point, pose);
  // All wheels on one ground: a leg that is too long goes as much deeper into the craft.
  const ground = zone && groundOf(state.parts.filter(p => !state.movingBranch?.ids.has(p.id)));
  if (ground !== null && target.normal.y < -0.5) {
    const deeper = ground - (pose.pos.y - Math.min(spec(held).size[1], spec(held).size[2]) / 2);
    if (deeper > 0.005 && deeper < DEEPER) pose.pos.y += deeper;
  }
  turnAbout(target.point, pose);
  // A cambered wing's upper side looks up; on a fin, which has none, it does not matter.
  const shape =
    held.shape &&
    uprightShape(
      held.shape,
      pose.q,
      Math.abs(target.normal.y) > 0.7 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)
    );
  return {...pose, parent: hit.id, attachment: {mode: 'surface'}, marks, shape};
}
/** A control surface on the trailing edge of the wing under the pointer, or of one just before it. */
function onEdge(held: Shaped, at: Aim, hit: Hit | null): Placed | null {
  let best: {wing: FlightPart; x: number; away: number} | null = null;
  const wings = state.parts.filter(p => carriesHinges(p) && !state.movingBranch?.ids.has(p.id)),
    on = wings.find(p => p.id === hit?.id);
  if (on && hit) best = {wing: on, x: partObject(on.id).worldToLocal(hit.point.clone()).x, away: 0};
  else
    for (const wing of wings) {
      const root = partObject(wing.id),
        [span, chord] = spec(wing).size;
      root.updateWorldMatrix(true, false);
      const [a, b] = [-span / 2, span / 2].map(x =>
          onScreen(root.localToWorld(new T.Vector3(x, -chord / 2, 0)))
        ),
        dx = b.x - a.x,
        dy = b.y - a.y,
        t = T.MathUtils.clamp(
          ((at.clientX - a.x) * dx + (at.clientY - a.y) * dy) / Math.max(1, dx * dx + dy * dy),
          0,
          1
        ),
        away = Math.hypot(a.x + dx * t - at.clientX, a.y + dy * t - at.clientY);
      if (away < Math.min(EDGE_ATTRACT, best?.away ?? Infinity)) best = {wing, x: (t - 0.5) * span, away};
    }
  if (!best) return null;
  const {wing} = best,
    root = partObject(wing.id),
    body = skinBody(wing),
    chord = spec(wing).size[1],
    edge = trailingEdge(wing, held, best.x, ATTRACT * pixel(root.position)),
    start = root.localToWorld(new T.Vector3(edge.x, -chord / 2 - 0.5, 0)),
    ahead = new T.Vector3(0, 1, 0).applyQuaternion(body.rotation),
    met = new T.Raycaster(start, ahead).intersectObject(root, true)[0],
    point = met && met.distance < chord ? met.point : root.localToWorld(new T.Vector3(edge.x, -chord / 2, 0)),
    pose = skinPose(held, body, {point, normal: ahead.clone().negate()}, bayVertical());
  turnAbout(point, pose);
  const across = new T.Vector3(1, 0, 0).applyQuaternion(body.rotation);
  return {
    ...pose,
    parent: wing.id,
    attachment: {mode: 'surface'},
    marks: [
      {
        label: edge.label,
        from: point.clone().addScaledVector(across, -spec(held).size[0] / 2),
        to: point.clone().addScaledVector(across, spec(held).size[0] / 2)
      }
    ]
  };
}
/** Whether a node looks at the part its own part stands on: the core side of a separator is no seat. */
function facesParent(p: FlightPart, index: number): boolean {
  const parent = state.parts.find(q => q.id === p.parent);
  if (!parent) return false;
  const {position, normal} = nodePose(p, index);
  return normal.dot(new T.Vector3(...parent.p).sub(position)) > 0;
}
/** The free seat under the pointer that is no stack end: a side separator's outer face, a pylon's foot. */
function seatUnderPointer(
  held: Shaped,
  at: Aim,
  used: ReturnType<typeof occupiedNodes>,
  hit: Hit | null,
  /** Only with the pointer right on the separator or the pylon. */
  touching: boolean
): {id: string; index: number} | null {
  const seated = seatOf(held) === 'ends' || spec(held).placementNode !== undefined || isHinged(held);
  if (!seated) return null;
  let best: {id: string; index: number} | null = null,
    least = Infinity;
  for (const p of state.parts) {
    if (state.movingBranch?.ids.has(p.id) || !spec(p).attachmentNodes) continue;
    const root = partObject(p.id),
      // Of a separator or a pylon the whole body means its free face.
      whole = isSeat(p) && hit?.id === p.id;
    if (touching && !whole) continue;
    root.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(p).entries()) {
      if (isStackEnd(p, index) || !nodeAvailable(used, p.id, index)) continue;
      if (isSeat(p) && facesParent(p, index)) continue;
      const dot = onScreen(root.localToWorld(new T.Vector3(...nodePoint(n))));
      if (vector.z > 1) continue;
      const away = Math.hypot(dot.x - at.clientX, dot.y - at.clientY);
      if (away < least && (whole || away <= (isSeat(p) ? END_ATTRACT : SEAT_ATTRACT))) {
        least = away;
        best = {id: p.id, index};
      }
    }
  }
  return best;
}
/** The own node that faces a joint in a rotation, and how squarely (1: exactly). */
function facingNode(held: Shaped, q: T.Quaternion, normal: T.Vector3): {own: number; score: number} {
  const draft = state.branchDraft,
    internal = draft ? occupiedNodes(draft.parts) : new Map<string, string[]>();
  let own = -1,
    score = -Infinity;
  for (const [i, m] of nodes(held).entries()) {
    if (draft && !nodeAvailable(internal, draft.rootId, i)) continue;
    const value = -new T.Vector3(...nodeAxis(m)).applyQuaternion(q).dot(normal);
    if (value > score + 1e-9) {
      score = value;
      own = i;
    }
  }
  return {own, score};
}
/**
 * A shaped body's free end runs out to what is put on it: a jet, a ring, a cabin of another width. A rocket engine
 * stands on the flat base of its stage as it is, and what is far narrower or wider too.
 */
function closesOn(target: FlightPart, index: number, held: Shaped, own: number): PartShape | null {
  const {shape} = target,
    d = spec(held),
    end = index === 0 ? 'front' : 'rear';
  if (shape?.kind !== 'body' || held.shape || index > 1 || own > 1 || shape.caps?.[end]) return null;
  if (d.thrust && d.thrustMedium !== 'air') return null;
  const section = sectionAt(held, own),
    ratio = section && Math.sqrt((section.w * section.h) / (shape[end].w * shape[end].h));
  if (!section || !ratio || ratio < 0.6 || ratio > 1.5 || sameSection(section, shape[end])) return null;
  return withEnd(shape, end, section);
}
/**
 * A shell as it goes on an end: under an engine an interstage wraps it, up to the stage above; elsewhere it takes the
 * section it meets.
 */
function shellFor(shape: ShellShape, target: FlightPart, index: number, own: number): ShellShape {
  const above =
    shape.form === 'interstage' && own === 0 && spec(target).thrust
      ? neighbourAt(state.parts, target, index === 0 ? 'rear' : 'front')
      : null;
  if (above?.section) return wrapEngine(shape, above.section, spec(target).size[1]);
  const section = sectionAt(target, index);
  return section ? fitShell(shape, own === 0 ? 'front' : 'rear', section) : shape;
}
/** Half a turn that swaps a body's ends and leaves its top up. */
const END_FOR_END = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI);
/**
 * The carried part joined to one node of a part: by its own node that faces it, else standing on the point. A
 * shaped body turns its open end to the joint and takes the section there.
 */
function onNode(held: Shaped, {id, index}: {id: string; index: number}): Placed {
  const root = partObject(id),
    target = partById(state.parts, id),
    n = nodes(target)[index];
  root.updateWorldMatrix(true, false);
  const point = root.localToWorld(new T.Vector3(...nodePoint(n))),
    normal = new T.Vector3(...nodeAxis(n)).transformDirection(root.matrixWorld),
    q = nodePlacementRotation(held, normal, root.quaternion),
    // A fin put on the tip of a wing is a winglet.
    stand =
      isRudderFin(held) && spec(target).wing
        ? standing(normal, new T.Vector3(0, 1, 0).applyQuaternion(root.quaternion), true)
        : null;
  if (stand) q.premultiply(stand);
  // (A wheel on the foot of a strut too.)
  const straight = {pos: point.clone(), q};
  rollStraight(held, point, straight);
  q.premultiply(turned);
  let {own, score} = facingNode(held, q, normal),
    worn: Shaped = held;
  if (held.shape?.kind === 'body' && !state.branchDraft && own < 2) {
    if (closedEnd(held, own) && !closedEnd(held, 1 - own)) {
      q.multiply(END_FOR_END);
      ({own, score} = facingNode(held, q, normal));
    }
    const section = sectionAt(target, index);
    if (section && !closedEnd(held, own))
      worn = {type: held.type, shape: fitBody(held.shape, own === 0 ? 'front' : 'rear', section)};
  }
  if (held.shape?.kind === 'shell' && !state.branchDraft && own < 2)
    worn = {type: held.type, shape: shellFor(held.shape, target, index, own)};
  const anchor = new T.Vector3(...nodePoint(nodes(worn)[own])),
    host = closesOn(target, index, worn, own);
  return {
    ...(host && {host: {id, shape: host}}),
    ...(isStackEnd(target, index) && {end: point.clone()}),
    pos: point.sub(anchor.applyQuaternion(q)),
    q,
    parent: id,
    attachment: score < 1 - 1e-6 ? {mode: 'surface'} : {mode: 'node', parentNode: index, ownNode: own},
    ...(worn.shape && {shape: worn.shape})
  };
}
/** A cluster's engine is at most this wide against the end it stands on, and the middle one is meant within a share. */
const CLUSTER = {wide: 0.48, middle: 0.35, turn: Math.PI / 12};
/**
 * A rocket engine beside the middle of a wide end: one of a cluster. It takes its place round the middle, as far out as
 * the wall lets it, at every fifteenth degree; symmetry makes the ring of it.
 */
function inCluster(held: Shaped, used: ReturnType<typeof occupiedNodes>, hit: Hit | null): Placed | null {
  const d = spec(held),
    wide = d.stackDiameters?.[0] ?? null;
  if (d.thrustMedium !== 'independent' || wide === null) return null;
  // (A booster held to the side of a tank is meant for the side.)
  if (d.solidMotor && hit && onSide(hit)) return null;
  let best: {part: FlightPart; index: number; point: T.Vector3; share: number; reach: number} | null = null;
  for (const part of state.parts) {
    if (state.movingBranch?.ids.has(part.id) || spec(part).thrust) continue;
    const index = nodes(part).findIndex((n, i) => isStackEnd(part, i) && n[4] < 0),
      section = index >= 0 && !closedEnd(part, index) ? (sectionAt(part, index) ?? plateOf(part)) : null;
    if (!section || wide > CLUSTER.wide * Math.min(section.w, section.h)) continue;
    // The end carries something else than engines: a ring, a tank.
    const below = state.parts.find(
      q => q.parent === part.id && q.attachment?.mode === 'node' && q.attachment.parentNode === index
    );
    if (below ? !spec(below).thrust : !nodeAvailable(used, part.id, index)) continue;
    const {position, normal} = nodePose(part, index),
      met = raycaster.ray.intersectPlane(
        new T.Plane().setFromNormalAndCoplanarPoint(normal, position),
        new T.Vector3()
      );
    if (!met) continue;
    // Another part hides this end: the engine would vanish behind it (an upper stage's inside its interstage).
    if (
      hit &&
      hit.id !== part.id &&
      hit.id !== below?.id &&
      partById(state.parts, hit.id).parent !== part.id &&
      hit.distance < raycaster.ray.origin.distanceTo(met) - 0.1
    )
      continue;
    const radius = Math.min(section.w, section.h) / 2,
      share = met.distanceTo(position) / radius;
    if (share > 1.3 || (!below && share < CLUSTER.middle) || share >= (best?.share ?? Infinity)) continue;
    const inner = below ? (spec(below).stackDiameters?.[0] ?? 0) / 2 + wide / 2 : 0,
      outer = 0.97 * radius - 0.54 * wide;
    best = {part, index, point: met, share, reach: Math.max(outer, Math.min(inner, radius))};
  }
  if (!best) return null;
  const {part, index, point, reach} = best,
    {position, normal} = nodePose(part, index),
    body = skinBody(part),
    ahead = new T.Vector3(1, 0, 0).applyQuaternion(body.rotation),
    across = normal.clone().cross(ahead),
    way = point.sub(position),
    angle = Math.round(Math.atan2(way.dot(across), way.dot(ahead)) / CLUSTER.turn) * CLUSTER.turn,
    at = position
      .clone()
      .addScaledVector(ahead, reach * Math.cos(angle))
      .addScaledVector(across, reach * Math.sin(angle)),
    q = nodePlacementRotation(held, normal, body.rotation).premultiply(turned),
    {own} = facingNode(held, q, normal);
  return {
    pos: at.sub(new T.Vector3(...nodePoint(nodes(held)[own])).applyQuaternion(q)),
    q,
    parent: part.id,
    attachment: {mode: 'surface'}
  };
}
/** The plate inside a skirt, as wide as its rear end. */
const plateOf = ({shape}: Shaped): Section | null => (shape?.kind === 'shell' ? shape.rear : null);
/** Whether the pointer is on the dot that marks an end (showNodes), or right beside it. */
function onDot({id, index}: {id: string; index: number}, at: Aim): boolean {
  const {position} = nodePose(partById(state.parts, id), index),
    seen = onScreen(position);
  return Math.hypot(seen.x - at.clientX, seen.y - at.clientY) <= Math.max(DOT_PRESS, DOT / pixel(position));
}
/** Pixels from a joint's middle, and from the line round it, within which the carried part goes in between; more once it is there. */
const JOINT = {dot: 22, hidden: 10, rim: 9, stay: 2.2};
/** The joint of two parts of the stack that the pointer means, for a part with two open ends. */
function jointUnderPointer(held: Shaped, at: Aim, hit: Hit | null): StackJoint | null {
  const {camera} = sceneCore(),
    right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
    // (A part that may as well stand on the skin has to be aimed at the joint itself.)
    rim = seatOf(held) === 'ends' ? JOINT.rim : 0;
  const draft = state.branchDraft,
    inside = draft && occupiedNodes(draft.parts);
  // A sub-assembly whose far end is taken by a part of its own has no end for what comes after it.
  if (draft && inside && [0, 1].some(i => !nodeAvailable(inside, draft.rootId, i))) return null;
  let best: StackJoint | null = null,
    least = Infinity;
  for (const child of state.parts) {
    if (state.movingBranch?.ids.has(child.id)) continue;
    const joint = jointOnParent(state.parts, child),
      parent = joint && state.parts.find(p => p.id === joint.parent);
    if (!joint || !parent || state.movingBranch?.ids.has(parent.id)) continue;
    if (!goesBetween(held, parent, joint.parentNode)) continue;
    const {position} = nodePose(parent, joint.parentNode),
      middle = onScreen(position);
    if (vector.z > 1) continue;
    const radius = endRadius(parent, joint.parentNode),
      edge = onScreen(position.clone().addScaledVector(right, radius)),
      wide = Math.hypot(edge.x - middle.x, edge.y - middle.y),
      stays = between?.child === joint.child ? JOINT.stay : 1,
      along = new T.Vector3(0, 1, 0).applyQuaternion(partObject(parent.id).quaternion),
      up = onScreen(position.clone().addScaledVector(along, 0.1)),
      long = Math.hypot(up.x - middle.x, up.y - middle.y) || 1,
      by = {x: at.clientX - middle.x, y: at.clientY - middle.y},
      // How far from the plane of the joint, and across it, on the screen.
      off = Math.abs((by.x * (up.x - middle.x) + by.y * (up.y - middle.y)) / long),
      away = Math.hypot(by.x, by.y);
    if (away > JOINT.dot * stays && !(off < rim * stays && away < wide + 6)) continue;
    // Behind another part it is not meant, but for its very middle (as with the dots of free ends).
    if (
      away > JOINT.hidden &&
      hit &&
      hit.id !== parent.id &&
      hit.id !== child.id &&
      hit.distance < camera.position.distanceTo(position) - 1.6 * radius
    )
      continue;
    if (off + 0.2 * away < least) {
      least = off + 0.2 * away;
      best = joint;
    }
  }
  return best;
}
/** The carried part in a joint: on the parent's end, with the sections of both sides where its shape leads from one to the other. */
function intoJoint(held: Shaped, joint: StackJoint): Placed {
  const parent = partById(state.parts, joint.parent),
    [on, to] = sidesOf(state.parts, joint),
    {normal, position} = nodePose(parent, joint.parentNode),
    q = nodePlacementRotation(held, normal, partObject(parent.id).quaternion).premultiply(turned),
    {own} = facingNode(held, q, normal),
    shape = state.branchDraft ? held.shape : shapeBetween(held.shape, own, on, to),
    worn: Shaped = {type: held.type, shape},
    across = new T.Vector3(1, 0, 0).applyQuaternion(sceneCore().camera.quaternion),
    radius = endRadius(parent, joint.parentNode) + 0.5;
  return {
    pos: poseOnJoint(state.parts, joint, worn, own, q),
    q,
    parent: joint.parent,
    attachment: {mode: 'node', parentNode: joint.parentNode, ownNode: own},
    ...(shape && {shape}),
    between: joint,
    marks: [
      {
        label: 'あいだに入れる',
        from: position.clone().addScaledVector(across, -radius),
        to: position.clone().addScaledVector(across, radius)
      }
    ]
  };
}
/** Where the carried part, or what it pushes down, would stand in the floor, the floor gives way until the hand is empty. */
function lowerFloor(pose: NonNullable<typeof state.pendingPose>) {
  const low = (p: Shaped & {r: number[]}, y: number) =>
      y -
      new T.Vector3(...spec(p).size)
        .toArray()
        .reduce(
          (sum, size, i) =>
            sum +
            Math.abs(
              new T.Vector3().setComponent(i, size / 2).applyEuler(new T.Euler(p.r[0], p.r[1], p.r[2])).y
            ),
          0
        ),
    foot = Math.min(
      ...posedParts(pose).map(p => low(p, p.p[1])),
      ...(parted.length || swapping
        ? state.parts.map(p => low(p, objects.get(p.id)?.position.y ?? Infinity))
        : [])
    );
  lowerAside(dipFloor(foot));
}
/** The joint the shown pose goes into, and the objects that have made room for it. */
let between: StackJoint | null = null,
  parted: readonly string[] = [];
/** Shows what hangs in the joint moved on by the length of the carried part, or everything back in its place. */
function makeRoom(pose: {pos: T.Vector3; q: T.Quaternion} | null) {
  for (const id of parted) {
    const p = state.parts.find(q => q.id === id);
    if (p) objects.get(id)?.position.fromArray(p.p);
  }
  parted = [];
  const child = between && state.parts.find(p => p.id === between?.child),
    parent = between && state.parts.find(p => p.id === between?.parent);
  if (!between || !child || !parent || !pose) return;
  const held = heldPart(),
    out = nodePose(parent, between.parentNode).normal,
    long = Math.abs(
      new T.Vector3(...nodePoint(nodes(held)[0]))
        .sub(new T.Vector3(...nodePoint(nodes(held)[1])))
        .applyQuaternion(pose.q)
        .dot(out)
    );
  parted = [...descendants(state.parts, child.id)];
  for (const id of parted) objects.get(id)?.position.addScaledVector(out, long);
}
/** Whether a hit is on the side of a body of the stack, not on its end. */
function onSide(hit: Hit): boolean {
  const part = partById(state.parts, hit.id),
    d = spec(part);
  if (d.wing || d.thrust || d.decoupler || (part.shape && part.shape.kind !== 'body')) return false;
  if (!d.stackDiameters && !part.shape) return false;
  const axis = new T.Vector3(0, 1, 0).applyQuaternion(partObject(part.id).quaternion);
  return Math.abs(hitNormal(hit).dot(axis)) < 0.6;
}
/**
 * How an end-mounted part takes to a side: a booster or a jet is meant for it as soon as the pointer is there and not
 * near an end; a tank or a nose only where no end is near at all; an engine, a ring, a pod never (Alt still puts them).
 */
function sideways(held: Shaped, hit: Hit | null): 'gladly' | 'rather' | null {
  if (!hit || seatOf(held) !== 'ends') return null;
  const d = spec(held),
    parent = partById(state.parts, hit.id),
    jet = !!d.thrust && d.thrustMedium !== 'independent';
  if (jet && spec(parent).wing && parent.shape?.kind === 'wing') return 'gladly';
  if (!onSide(hit)) return null;
  if (d.solidMotor || jet) return 'gladly';
  return !d.decoupler && !d.thrust && !d.heatShield && !d.control && held.shape?.kind !== 'shell'
    ? 'rather'
    : null;
}
/** The kinds that are exchanged by being held over one of their own; the others from the part's window. */
const SWAPS: ReadonlySet<string> = new Set([
  'rocket',
  'solid',
  'jet',
  'separator',
  'shield',
  'port',
  'chute',
  'command'
]);
let swapFound: {parts: readonly FlightPart[]; key: string; swap: Swap | null} | null = null;
/** The carried part in the place of one of its kind that is pointed at. */
function overItsKind(held: Shaped, id: string | undefined): Placed | null {
  if (id === undefined || state.branchDraft || !state.placing) return null;
  const old = partById(state.parts, id),
    kind = kindOf(old),
    taken: PlacedPart = {type: state.placing, shape: held.shape};
  if (!kind || !(SWAPS.has(kind) || kind === 'body') || !canExchange(old, taken)) return null;
  const key = [old.id, taken.type, taken.shape ? shapeKey(taken.shape) : '', state.linkSymmetry].join();
  if (swapFound?.parts !== state.parts || swapFound.key !== key) {
    let swap: Swap | null = null;
    try {
      swap = {old, made: exchange(state.parts, old.id, taken, {linked: state.linkSymmetry})};
    } catch {}
    swapFound = {parts: state.parts, key, swap};
  }
  const {swap} = swapFound,
    now = swap?.made.parts.find(p => p.id === old.id);
  if (!swap || !now) return null;
  return {
    pos: new T.Vector3(...now.p),
    q: new T.Quaternion().setFromEuler(new T.Euler(...now.r)),
    parent: old.parent ?? old.id,
    attachment: now.attachment ?? {mode: 'free'},
    ...(now.shape && {shape: now.shape}),
    swap
  };
}
/** What the carried part is taking the place of, and the objects that have moved for it. */
let swapping: Swap | null = null,
  shifted = false;
/** Shows the craft closed up round the exchanged part, or as it is. */
function showSwap(swap: Swap | null) {
  if (!swap && !shifted) return;
  shifted = !!swap;
  for (const p of swap?.made.parts ?? state.parts) {
    const o = objects.get(p.id);
    if (!o) continue;
    o.position.fromArray(p.p);
    o.visible = p.id !== swap?.old.id && !state.movingBranch?.ids.has(p.id);
  }
}
/** Where the carried part goes for a pointer over the craft; null: nowhere here. */
/** The place that has been marked for what is in the hand (first-build.ts), and the way out of the skin there. */
let marked: {at: T.Vector3; out: T.Vector3} | null = null;
export function markPlace(place: typeof marked): void {
  marked = place;
}
/** Pixels from the mark within which it is what is meant, also where the craft itself hides the place. */
const MARKED = 34;
function onMark(held: Shaped, at: Aim): Placed | null {
  if (!marked) return null;
  const s = onScreen(marked.at);
  if (Math.hypot(s.x - at.clientX, s.y - at.clientY) > MARKED) return null;
  // (A joint that stood open a moment ago has closed, but not yet for a ray.)
  sceneCore().craftRoot.updateMatrixWorld(true);
  // A wheel goes to the best place of its strip, whatever wing lies before it in the picture.
  const zone = zoneOf(held, state.movingBranch?.ids);
  if (zone) {
    const over = overZone(held, zone, marked.at.x, zone.best);
    return over && onSkin(held, over, true);
  }
  // The skin is asked from right before the place, not from where one looks.
  // (A hair beside it: the models have a seam along the middle of the back and the belly.)
  // Where a nose is already narrow at that height, a little higher or lower on it.
  for (const by of [0, 0.15, 0.3, 0.45, -0.15, -0.3]) {
    raycaster.set(
      marked.at
        .clone()
        .addScaledVector(marked.out, 3)
        .add(new T.Vector3(1e-3, 1e-3 + (marked.out.y ? 0 : by), 1e-3)),
      marked.out.clone().negate()
    );
    const hit = hitPart(true);
    if (hit) return onSkin(held, hit, true);
  }
  return null;
}
function placeOn(held: Shaped, at: Aim, free: boolean): Placed | null {
  const used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id))),
    seat = seatOf(held);
  if (free) {
    const hit = hitSkin(at);
    return hit && onSkin(held, hit, false);
  }
  const mark = onMark(held, at);
  if (mark) return mark;
  const hit = hitPart(),
    // (A wheel aimed at the green strip in the air under the wing is meant for what is over it.)
    meant = hit ? null : onStrip(held);
  if (meant) return onSkin(held, {...meant}, true);
  if (spec(held).surfaceCentred) {
    if (!hit) return null;
    // A fairing half goes on the end face of the part under the payload, whatever stands on its node:
    // the nearer end of the part hit, facing the side of the axis that was hit.
    const parent = partById(state.parts, hit.id),
      body = skinBody(parent),
      axis = new T.Vector3(0, 1, 0).applyQuaternion(body.rotation),
      end = Math.sign(hit.point.clone().sub(body.position).dot(axis)) || 1,
      // The halves of a shaped fairing part to the left and the right of the hall.
      point =
        held.shape && Math.abs(axis.x) < 0.5
          ? body.position
              .clone()
              .addScaledVector(axis, hit.point.clone().sub(body.position).dot(axis))
              .add(new T.Vector3(hit.point.x < body.position.x ? -0.5 : 0.5, 0, 0))
          : hit.point,
      section = sectionAt(parent, end > 0 ? 0 : 1),
      shape = held.shape?.kind === 'shell' && section ? fitShell(held.shape, 'rear', section) : held.shape,
      pose = skinPose(
        {type: held.type, shape},
        body,
        {point, normal: axis.multiplyScalar(end)},
        bayVertical()
      );
    return {...pose, parent: hit.id, attachment: {mode: 'surface'}, ...(shape && {shape})};
  }
  const edge = isHinged(held) ? onEdge(held, at, hit) : null;
  if (edge) return edge;
  // A dot that is clicked is meant, whatever else could be here.
  const dot = endUnderPointer(at, held, used, hit, false);
  if (dot && onDot(dot, at)) return onNode(held, dot);
  const own = hit && kindOf(partById(state.parts, hit.id)),
    swap = own && SWAPS.has(own) ? overItsKind(held, hit.id) : null;
  if (swap) return swap;
  // (A booster at the wall of a tank is not meant to go in between.)
  const joint = spec(held).solidMotor && hit && onSide(hit) ? null : jointUnderPointer(held, at, hit);
  if (joint) {
    // A ring held to a ring's own joint takes its place: no two rings let go of each other.
    const ring =
      kindOf(held) === 'separator' &&
      [joint.child, joint.parent].find(id => kindOf(partById(state.parts, id)) === 'separator');
    return (ring && overItsKind(held, ring)) || intoJoint(held, joint);
  }
  const engine = state.branchDraft ? null : inCluster(held, used, hit);
  if (engine) return engine;
  const node =
    seatUnderPointer(held, at, used, hit, true) ??
    endUnderPointer(at, held, used, hit, false) ??
    seatUnderPointer(held, at, used, hit, false);
  if (node) return onNode(held, node);
  // Clear of the ends: a hull that is to hold something else, a booster at a tank's side.
  const refit = overItsKind(held, hit?.id);
  if (refit) return refit;
  const side = sideways(held, hit);
  if (hit && side === 'gladly') return onSkin(held, hit, true);
  const far = endUnderPointer(at, held, used, hit, true);
  if (far) return onNode(held, far);
  if (hit && side) return onSkin(held, hit, true);
  const under = hit && partById(state.parts, hit.id);
  if (seat === 'ends') return under && hit && isSkinRing(under) ? onSkin(held, hit, true) : null;
  const skin = hitSkin(at);
  if (!skin) return null;
  const parent = partById(state.parts, skin.id);
  // Frames join frames face to face, in one grid.
  if (spec(held).stackRectangles && spec(parent).stackRectangles) {
    const normal = hitNormal(skin).applyQuaternion(partObject(skin.id).quaternion.clone().invert()),
      side = nodes(parent)
        .map((n, index) => ({index, facing: new T.Vector3(...nodeAxis(n)).dot(normal)}))
        .filter(({index}) => nodeAvailable(used, parent.id, index))
        .sort((a, b) => b.facing - a.facing)[0];
    if (side && side.facing > 0.7) return onNode(held, {id: parent.id, index: side.index});
  }
  return onSkin(held, skin, true);
}
/** Where a part that hangs on nothing is: over the turntable (the first), or on the floor under the pointer. */
function placeLoose(held: Shaped, q: T.Quaternion): T.Vector3 | null {
  const size = new T.Vector3(...spec(held).size).applyQuaternion(q),
    pos = new T.Vector3();
  if (!state.parts.length && !state.branchDraft) {
    // The first part hangs over the middle of the floor, with room below for the rest of the craft.
    pos.y =
      state.workshopFloor +
      Math.abs(size.y) / 2 +
      (state.bayMode === 'sph' ? FIRST_HEIGHT.sph : FIRST_HEIGHT.vab);
    return pos;
  }
  if (!state.parts.length && state.ghost) {
    // A sub-assembly put into the empty hall stands over the middle of it too.
    state.ghost.position.set(0, 0, 0);
    state.ghost.quaternion.copy(q);
    state.ghost.updateMatrixWorld(true);
    pos.y = state.workshopFloor + 0.8 - new T.Box3().setFromObject(state.ghost).min.y;
    return pos;
  }
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -state.workshopFloor);
  if (!raycaster.ray.intersectPlane(plane, pos)) return null;
  pos.y = state.workshopFloor + Math.abs(size.y) / 2;
  if ($('#snap', 'input').checked) pos.divideScalar(0.25).round().multiplyScalar(0.25);
  const shape = state.ghost;
  if (state.branchDraft && shape) {
    shape.position.set(0, 0, 0);
    shape.quaternion.copy(q);
    shape.updateMatrixWorld(true);
    pos.y = state.workshopFloor - new T.Box3().setFromObject(shape).min.y;
  }
  return pos;
}
/**
 * With the mirror on, a part right beside the middle would stand half in its own twin: it goes to the middle, where it
 * is one (symmetry-placement.ts leaves the twin out there).
 */
function toMiddle(held: Shaped, {attachment}: Placed, pos: T.Vector3, q: T.Quaternion) {
  if (symmetryMode() !== 'mirror' || symmetryAxis() !== 'vessel' || attachment.mode !== 'surface') return;
  const [w, h, d] = spec(held).size,
    across = [w, h, d].reduce(
      (sum, size, i) => sum + Math.abs(new T.Vector3().setComponent(i, size).applyQuaternion(q).x),
      0
    ),
    // Leaning to a side it is one of a pair.
    level = [0, 1, 2].every(i => {
      const x = Math.abs(new T.Vector3().setComponent(i, 1).applyQuaternion(q).x);
      return x < 0.09 || x > 0.996;
    });
  if (level && Math.abs(pos.x) < 0.3 * across) pos.x = 0;
}
/** Whether the wheel in the hand is so short, where it is held, that the craft would lie on its belly. */
const onBelly = (held: Shaped, pos: T.Vector3): boolean =>
  !!zoneOf(held, state.movingBranch?.ids) &&
  tooShort(
    state.parts.filter(p => !state.movingBranch?.ids.has(p.id)),
    pos.y - Math.min(spec(held).size[1], spec(held).size[2]) / 2
  );
/** Where the hand and the camera were when the pose that is shown was found. */
let posed = '';
const poseKey = (e: Aim): string => {
    const {camera} = sceneCore();
    return JSON.stringify([
      e.clientX,
      e.clientY,
      e.altKey,
      freeHand,
      state.parts.length,
      turned.toArray(),
      camera.position.toArray(),
      camera.quaternion.toArray(),
      camera.zoom,
      camera.view?.offsetX,
      camera.view?.offsetY
    ]);
  },
  posedAt = (e: Aim): boolean => !!state.pendingPose && posed === poseKey(e);
function posePlacement(e: Aim) {
  if (!state.placing) return;
  aim = {clientX: e.clientX, clientY: e.clientY, altKey: e.altKey};
  showCount(null);
  posed = poseKey(e);
  makeRoom(null);
  showSwap(null);
  pointer(e);
  const draft = state.branchDraft,
    // Asked with the shape it was taken with; what it wears depends on where it is held.
    held = draft ? heldPart() : {type: state.placing, shape: chosenShape},
    free = e.altKey || freeHand,
    craft = state.parts.some(p => !state.movingBranch?.ids.has(p.id)),
    placed = craft ? placeOn(held, e, free) : null,
    // (The last joint is remembered up to here: it lets go less easily than it takes.)
    into = placed?.between ?? null,
    mode = $('#symmetry', 'select').value,
    shape = draft ? wear(undefined) : wear(placed?.shape ?? chosenShape);
  between = into;
  centred = mode !== '1' && !!placed?.end && onSymmetryAxis(placed.end, mode, state.bayMode);
  swapping = placed?.swap ?? null;
  let pos: T.Vector3, q: T.Quaternion, parent: string | null, attachment: PartAttachment;
  if (placed) ({pos, q, parent, attachment} = placed);
  else {
    q = draft
      ? new T.Quaternion().setFromEuler(new T.Euler(...partById(draft.parts, draft.rootId).r))
      : bayRotation(held, state.bayMode);
    q.premultiply(turned);
    if (craft && !free) {
      // Nothing of the craft here: the part would hang in the air. It follows the pointer, and stays in hand.
      const {camera, controls} = sceneCore(),
        facing = new T.Plane().setFromNormalAndCoplanarPoint(
          camera.getWorldDirection(new T.Vector3()),
          controls.target
        );
      pointer(e);
      const at = raycaster.ray.intersectPlane(facing, new T.Vector3());
      shape.quaternion.copy(q);
      hideGuides();
      if ((carrying || (draft && !touchUi())) && !hitPart() && at) {
        // Clear of the craft: letting go, or a click with a branch in the hand, lays it down here.
        refusePlacement(
          carrying ? 'ここで放すと、わきに置きます' : 'ここをクリックすると、わきに置きます',
          at
        );
        tintGhost(shape, 'fits');
        return;
      }
      refusePlacement(
        !hitPart()
          ? zoneOf(held, state.movingBranch?.ids)
            ? '車輪は緑の所へ · 緑の中をクリックすると、その上の機体に付きます'
            : 'ここには付きません · 機体に近づけてください'
          : touchUi()
            ? 'この部品は端に付きます · 光る丸をタップ（「自由に置く」なら側面にも）'
            : 'この部品は端に付きます · 光る丸に近づけてください（Alt なら側面にも）',
        at
      );
      return;
    }
    const loose = placeLoose(held, q);
    if (!loose) return;
    pos = loose;
    attachment = {mode: 'free'};
    parent = !craft
      ? null
      : state.movingBranch
        ? state.movingBranch.parent
        : state.selected || state.parts[0]?.id || null;
  }
  if (placed && !free && !swapping) toMiddle(held, placed, pos, q);
  shape.position.copy(pos);
  shape.quaternion.copy(q);
  shape.visible = true;
  if (!draft) lie(shape, {type: state.placing, shape: state.placingShape}, pos, q, parent);
  // What goes on the far side of the hull shows through it.
  seeThrough(shape, facesAway(placed, q));
  refusal = '';
  state.pendingPose = {pos, q, parent, attachment};
  hostShape = placed?.host ?? null;
  makeRoom(state.pendingPose);
  showSwap(swapping);
  if (placed) lowerFloor(state.pendingPose);
  showGuides(placed?.marks ?? [], e);
  const target = state.parts.find(p => p.id === parent),
    joint =
      target &&
      attachment.mode === 'node' &&
      attachment.parentNode !== undefined &&
      attachment.ownNode !== undefined
        ? ([target, attachment.parentNode, heldPart(), attachment.ownNode] as const)
        : null,
    sizeLabel = joint ? attachmentSizeLabel(...joint) : '',
    mismatch = swapping ? !!swapping.made.size : !!joint && !hostShape && attachmentMismatch(...joint),
    met = swapping ? [] : overlapping(posedParts(state.pendingPose));
  tintGhost(shape, met.length || mismatch ? 'mismatch' : 'fits');
  showClash(met[0] ?? null);
  placementHint(
    placementSubject() +
      ' · ' +
      placementWhere(state.pendingPose) +
      (onBelly(held, pos) ? ' · ⚠ この脚では腹が地面につきます。もっと長い脚を' : '') +
      (merged(state.pendingPose) ? ' · 中央に1つ' : '') +
      (swapping?.made.size
        ? ' · ⚠ ' + swapping.made.size
        : sizeLabel
          ? ' · ' + (mismatch ? '⚠ ' : '') + sizeLabel
          : '') +
      overlapWords(met)
  );
  showCount(state.pendingPose);
}
/** Whether symmetry is on and the pose stands where its copies fall together: one part comes of it. */
function merged(pose: NonNullable<typeof state.pendingPose>): boolean {
  const mode = symmetryMode();
  if (centred) return !state.branchDraft && !swapping;
  return (
    !state.branchDraft &&
    !swapping &&
    mode !== '1' &&
    symmetryCopies(state.parts, pose, mode, state.bayMode, heldPart(), symmetryAxis()).length === 1
  );
}
/** The carried parts as the shown pose stands them, for comparing with the craft. */
function posedParts(pose: NonNullable<typeof state.pendingPose>): FlightPart[] {
  const e = new T.Euler().setFromQuaternion(pose.q),
    held = heldPart(),
    root: FlightPart = withShape({
      id: '·held',
      type: held.type,
      p: pose.pos.toArray(),
      r: [e.x, e.y, e.z],
      parent: pose.parent,
      stage: 0,
      shape: held.shape
    });
  if (!state.branchDraft) return [root];
  const {rootId, parts} = placeBranch([], state.branchDraft, {position: root.p, rotation: root.r});
  return parts.map(p => (p.id === rootId ? {...p, parent: pose.parent} : p));
}
/** Turns the carried part by one step of a key (smart-snap.ts); returns whether there was one to turn. */
export function turnPlacement(code: string, fine: boolean): boolean {
  if (!state.placing || !isTurnKey(code)) return false;
  turned.premultiply(turnStep(heldPart(), code, fine)).normalize();
  const {axis, degrees} = turnOf(heldPart(), code, fine);
  turnedBy[axis] += degrees;
  if (aim) posePlacement(aim);
  return true;
}
/** The part in the hand as it was taken, before it was turned. */
export function straightenPlacement(): boolean {
  if (!state.placing) return false;
  turned.identity();
  turnedBy.fill(0);
  if (aim) posePlacement(aim);
  return true;
}
/** Alt went down or up under a pointer that stands still. */
export function freePlacement(altKey: boolean): void {
  // (The Alt of an Alt+click that took a copy is still down.)
  if (altKey && copyAlt) return;
  copyAlt = false;
  if (state.placing && aim && aim.altKey !== altKey) posePlacement({...aim, altKey});
}
/** 「下段の中型タンク」の側面 ×2: what a booster will hang on, and how many of them. */
function sideName(target: FlightPart, pose: NonNullable<typeof state.pendingPose>): string {
  const count = symmetryCopies(
      state.parts,
      pose,
      state.movingBranch ? '1' : symmetryMode(),
      state.bayMode,
      heldPart(),
      symmetryAxis()
    ).length,
    // Which stage of the stack: by the rings between it and either end.
    rings = state.parts.filter(p => spec(p).decoupler && !isSeat(p) && p.attachment?.mode === 'node'),
    way = new T.Vector3(0, 1, 0).applyEuler(new T.Euler(...target.r)),
    [above, below] = [1, -1].map(
      to => rings.filter(r => to * new T.Vector3(...r.p).sub(new T.Vector3(...target.p)).dot(way) > 0).length
    ),
    tier = above + below === 0 ? '' : below === 0 ? '下段の' : above === 0 ? '上段の' : '中段の';
  return (
    '「' +
    tier +
    partName(target) +
    (target.shape?.kind === 'wing' ? '」' : '」の側面') +
    (count > 1 ? ' ×' + count : '')
  );
}
/** Where the shown pose puts the part, for the hint. */
function placementWhere(pose: NonNullable<typeof state.pendingPose>): string {
  if (!state.parts.length) return '最初の部品';
  if (between) return 'あいだに入り、その先が動きます';
  if (swapping) {
    const {old, made} = swapping;
    return '「' + partName(old) + '」と入れ替え' + (made.ids.length > 1 ? ' ×' + made.ids.length : '');
  }
  const where = attachedWhere(pose),
    target = state.parts.find(p => p.id === pose.parent);
  if (where === 'side' && target && seatOf(heldPart()) === 'ends')
    return sideName(target, pose) + 'に付きます';
  return where ? WHERE[where][0] : '機体から離して置きます';
}
const BETWEEN = ' をあいだに入れました';
/** Puts the carried part where it is shown; `keep` leaves another one of it in the hand. */
function place(keep = false) {
  if (!state.pendingPose) {
    if (refusal) notify(refusal);
    return;
  }
  if (state.branchDraft) {
    try {
      if (state.movingBranch && snapshot() !== state.movingBranch.before)
        throw Error('設計が変更されています。Escで取消してからやり直してください');
      const moved = state.movingBranch,
        aside = heldAside,
        home = state.aside[heldAside]?.home,
        subject = placementSubject(),
        pose = state.pendingPose,
        where = attachedWhere(pose),
        met = overlapping(posedParts(pose)),
        before = new Set(state.parts.map(p => p.id)),
        rotation = new T.Euler().setFromQuaternion(pose.q),
        joint = between,
        // Into a joint: it is opened, and closed again round what has been put there.
        craft = joint ? openJoint(state.parts, joint) : state.parts,
        put = moved
          ? moveLinkedBranch(
              craft,
              moved.id,
              {
                position: pose.pos.toArray(),
                rotation: [rotation.x, rotation.y, rotation.z],
                parent: pose.parent,
                attachment: pose.attachment
              },
              moved.linked && !joint
            )
          : placeSymmetricBranch(
              craft,
              state.branchDraft,
              pose,
              joint ? '1' : symmetryMode(),
              state.bayMode,
              symmetryAxis()
            ),
        result = joint ? {...put, parts: closeJoint(put.parts, joint, put.rootId)} : put,
        again = keep && !moved && aside < 0,
        each = state.branchDraft.parts.length,
        sets = moved ? 1 : Math.round(('count' in put ? put.count : each) / each),
        // (The parts of a copy stand behind the others, in the order they were taken in.)
        names = new Map(
          moved ? [] : state.branchDraft.parts.map((p, i) => [p.id, result.parts[craft.length + i].id])
        ),
        hung = moved?.was
          ? asBefore(
              result.parts,
              moved.id,
              moved.was.map(p => p.id)
            )
          : home
            ? asBefore(result.parts, homeNamed(home, names).root, homeNamed(home, names).order)
            : result.parts,
        {parts: staged, moved: later} = restage(hung, [state.parts, state.branchDraft.parts], names);
      renamedByHand(names);
      if (moved?.was) state.parts = moved.was;
      checkpoint();
      state.parts = staged;
      if (aside >= 0) state.aside = state.aside.filter((_, i) => i !== aside);
      state.selected = result.rootId;
      aimSymmetry(result.rootId);
      if (!again) cancelPlacement();
      hooks.rebuild();
      if (again) showNodes();
      showClash(met[0] ?? null);
      keepInView(moved ? [result.rootId] : result.parts.filter(p => !before.has(p.id)).map(p => p.id));
      notify(
        subject +
          (joint
            ? BETWEEN
            : !before.size
              ? ' を置きました'
              : where
                ? WHERE[where][1]
                : ' を離して置きました') +
          (sets > 1 ? ' · ' + each + '部品 × ' + sets + '組で ＋' + each * sets + '部品' : '') +
          ('alone' in result && result.alone ? ' · 対称の組からは外れました' : '') +
          restageWords(later) +
          overlapWords(met)
      );
    } catch (e) {
      notify(errorMessage(e));
    }
    return;
  }
  const held = heldPart();
  if (swapping) {
    const {old, made} = swapping,
      taken: PlacedPart = {type: held.type, shape: made.parts.find(p => p.id === old.id)?.shape};
    checkpoint();
    state.parts = made.parts;
    state.selected = old.id;
    swapping = null;
    shifted = false;
    hooks.rebuild();
    if (keep) showNodes();
    else cancelPlacement();
    notify(exchangeWords(old, taken, made.ids.length, made.size));
    keepInView(made.ids);
    return;
  }
  if (between && state.pendingPose.attachment.ownNode !== undefined) {
    try {
      const {pos, q, attachment} = state.pendingPose,
        made = insertBetween(
          state.parts,
          between,
          {...held, pos, q, own: attachment.ownNode ?? 0},
          {linked: state.linkSymmetry}
        );
      checkpoint();
      // (Its stage is found as for any other part that is put on.)
      const added = made.parts.filter(p => made.ids.includes(p.id)),
        stages = placementStages(
          made.parts.filter(p => !made.ids.includes(p.id)),
          added
        ),
        stage = new Map([...stages.parts, ...stages.created].map(p => [p.id, p.stage]));
      state.parts = made.parts.map(p => ({...p, stage: stage.get(p.id) ?? p.stage}));
      state.selected = made.ids[0];
      hooks.rebuild();
      if (keep) {
        between = null;
        showNodes();
      } else cancelPlacement();
      notify(partName(held) + ' ×' + made.ids.length + BETWEEN);
      keepInView(made.ids);
    } catch (e) {
      notify(errorMessage(e));
    }
    return;
  }
  let created;
  try {
    created = symmetricParts(
      state.parts,
      held,
      state.pendingPose,
      symmetryMode(),
      state.bayMode,
      symmetryAxis()
    );
  } catch (e) {
    notify(errorMessage(e));
    return;
  }
  const first = !state.parts.length,
    where = attachedWhere(state.pendingPose),
    target = state.parts.find(p => p.id === state.pendingPose?.parent),
    {parentNode, ownNode} = state.pendingPose.attachment,
    size =
      target &&
      parentNode !== undefined &&
      ownNode !== undefined &&
      !hostShape &&
      attachmentMismatch(target, parentNode, held, ownNode)
        ? ' · ⚠ 太さが違います（' + attachmentSizeLabel(target, parentNode, held, ownNode) + '）'
        : '',
    met = overlapping(created);
  checkpoint();
  // Engines, separators and parachutes get a stage that flies (stage-defaults.ts), not stage 0 for all.
  const stages = placementStages(state.parts, created);
  for (const [i, p] of stages.parts.entries()) state.parts[i].stage = p.stage;
  created = stages.created;
  state.parts.push(...created);
  if (hostShape) state.parts = reshape(state.parts, hostShape.id, hostShape.shape);
  const fresh = new Set(created.map(p => p.id));
  state.parts = [...wheelsAhead(state.parts)];
  state.parts =
    steerTurned(
      state.parts,
      state.parts.filter(p => !fresh.has(p.id))
    ) ?? state.parts;
  // (Lane U: with steered wheels in front those behind roll straight, wheel-steer.ts.)
  const steered = steerByFront(
    state.parts,
    created.map(p => p.id)
  );
  if (steered) state.parts = steered;
  state.selected = created[0].id;
  aimSymmetry(created[0].id);
  hooks.rebuild();
  if (keep && !first) showNodes();
  // The hand is empty again, and the hint with it; Shift keeps the part for the next place.
  else cancelPlacement();
  showClash(met[0] ?? null);
  notify(
    partName(held) +
      ' ×' +
      created.length +
      (first
        ? ' を置きました' + (state.bayMode === 'vab' ? ' · 下にも積めます' : '')
        : where
          ? WHERE[where][1]
          : ' を離して置きました') +
      size +
      (steered ? ' · うしろの車輪の操舵は切りました（前輪だけで曲がる）' : '') +
      overlapWords(met)
  );
  keepInView(created.map(p => p.id));
}
/** The attach target of the shown pose for the touch taps: undefined without a pose, null without a node. */
function placementTarget() {
  const pose = state.pendingPose;
  if (!pose) return undefined;
  return pose.attachment.mode === 'node' ? pose.parent + ':' + pose.attachment.parentNode : null;
}
/** A tap while placing on touch: the first tap previews the ghost there, a second tap on it commits. */
function touchPlace(e: PointerEvent) {
  const {camera} = sceneCore();
  camera.updateMatrixWorld();
  const at = {clientX: e.clientX, clientY: e.clientY, altKey: false},
    placement = $('#placement', 'div'),
    action = touchTaps.tap(e.clientX, e.clientY, camera.matrixWorld.elements, () => {
      posePlacement(at);
      return placementTarget();
    });
  delete placement.dataset.touchPreview;
  if (action === 'preview') {
    placement.dataset.touchPreview = state.pendingPose?.attachment.mode ?? '';
    placementLabel().textContent = placementSubject() + ' · もう一度タップで確定';
  } else if (action === 'commit') {
    place();
  }
}
/** What the button went down on, until it is dragged off its place or let go. */
let grip: {part: string} | {aside: number} | null = null,
  gripCopies = false;
/** A control surface is moved with the wing it is cut from. */
function gripped(thing: ReturnType<typeof hitThing>): ReturnType<typeof hitThing> {
  if (!thing || !('part' in thing)) return thing;
  const p = partById(state.parts, thing.part),
    wing = p.shape?.kind === 'cut' ? state.parts.find(q => q.id === p.parent) : undefined;
  return wing?.shape?.kind === 'wing' ? {part: wing.id} : thing;
}
/** Pixels a press moves before it takes the part along. */
const GRIP = 6;
/** The part or the piece laid aside under the pointer, whichever is in front. */
function hitThing(): {part: string} | {aside: number} | null {
  const part = hitPart(),
    aside = hitAside(raycaster);
  if (aside && (!part || aside.distance < part.distance)) return {aside: aside.index};
  return part ? {part: part.id} : null;
}
/** The first part on an empty floor, over its middle, without a hand that carries it there. */
export function placeFirst(part: PlacedPart, card: string): void {
  if (state.flight || state.parts.length) return;
  beginPlacement({type: part.type, shape: part.shape}, null, false, card);
  const r = sceneCore().canvas.getBoundingClientRect();
  posePlacement({clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, altKey: false});
  place();
}
/** A first part that stands on nothing: a drag on it moves the whole craft, Alt+drag copies it. */
const isCraftRoot = (thing: ReturnType<typeof hitThing>): boolean =>
  !!thing && 'part' in thing && !partById(state.parts, thing.part).parent && !comesOff(thing.part);
function startCarrying(e: PointerEvent) {
  if (!grip) return;
  if ('aside' in grip) {
    const branch = state.aside[grip.aside];
    if (!branch) return;
    if (gripCopies) carryBranch(branch);
    else carryBranch(branch, grip.aside);
  } else {
    const {part} = grip,
      from = state.pointerDown;
    if (!gripCopies && gripAt && isCraftRoot(grip)) {
      beginCraftDrag(gripAt);
      grip = null;
      hooks.select(part);
      sceneCore().canvas.setPointerCapture(e.pointerId);
      stepCraftDrag(e);
      return;
    }
    if (!gripCopies && from && gripAt && beginSlide(part, from, gripAt)) {
      grip = null;
      hooks.select(part);
      sceneCore().canvas.setPointerCapture(e.pointerId);
      slideOn(e);
      return;
    }
    pickUp(part, gripCopies);
  }
  grip = null;
  if (!state.placing) return;
  setCarrying(true);
  sceneCore().canvas.setPointerCapture(e.pointerId);
}
/** Where on the part the button went down. */
let gripAt: T.Vector3 | null = null;
/** The part slides on; gone too far from where it can stand, it comes off into the hand. */
function slideOn(e: PointerEvent) {
  const id = state.selected;
  if (stepSlide(e) === 'on' || !id) return;
  cancelSlide();
  pickUp(id, false);
  if (!state.placing) return;
  setCarrying(true);
  sceneCore().canvas.setPointerCapture(e.pointerId);
}
/** The button is let go with something in the hand. */
function stopCarrying(e: PointerEvent) {
  const branch = state.branchDraft;
  if (branch && document.elementFromPoint(e.clientX, e.clientY)?.closest('#library')) {
    cancelPlacement();
    hooks.shelve(branch);
    return;
  }
  posePlacement(handAim(e));
  const over = !!hitPart();
  setCarrying(false);
  if (state.pendingPose) {
    place();
    if (state.placing) cancelPlacement();
  } else if (over) {
    const why = refusal;
    cancelPlacement();
    if (why) notify(why + ' · 元の場所に戻しました');
  } else layAside();
}
/** Where the mouse stands over the hall, with nothing in the hand too. */
let hovered: Aim | null = null;
/** The Alt that copies, held on from the press, is not the Alt that frees the hand. */
let copyAlt = false;
const handAim = (e: PointerEvent): Aim => ({
  clientX: e.clientX,
  clientY: e.clientY,
  altKey: e.altKey && !copyAlt
});
/**
 * Drags something out of a panel into the hall: `begin` puts it into the hand as the pointer leaves the
 * panel, and it goes down where the button is let go. With a mouse only: a finger scrolls the panel.
 */
export function dragOut(card: HTMLElement, begin: () => void): void {
  card.addEventListener('dragstart', e => e.preventDefault());
  card.addEventListener('pointerdown', down => {
    if (down.button !== 0 || down.pointerType === 'touch') return;
    const panel = card.closest('#library');
    let out = false;
    const move = (e: PointerEvent) => {
        if (!out && document.elementFromPoint(e.clientX, e.clientY)?.closest('#library') !== panel) {
          out = true;
          begin();
        }
        if (out) posePlacement(handAim(e));
      },
      up = (e: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (!out || !state.placing) return;
        if (document.elementFromPoint(e.clientX, e.clientY)?.closest('#library')) {
          cancelPlacement();
          return;
        }
        posePlacement(handAim(e));
        if (state.pendingPose) place(e.shiftKey);
        else if (state.branchDraft && !hitPart()) layAside();
      };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}
export function wirePlacement() {
  followHand({at: heldAt, again: placeAgain});
  const {canvas} = sceneCore();
  const {gizmo} = editorMarkers();
  canvas.addEventListener('pointerdown', e => {
    state.pointerDown = {x: e.clientX, y: e.clientY, button: e.button, wasGizmo: !!gizmo.axis};
    grip = null;
    copyAlt = false;
    if (
      e.button !== 0 ||
      e.pointerType === 'touch' ||
      state.flight ||
      state.placing ||
      gizmo.axis ||
      painting() ||
      // The outline is pulled by its marks: a press beside them takes nothing off the craft.
      outlining()
    )
      return;
    pointer(e);
    const thing = gripped(hitThing());
    gripAt = hitPart()?.point.clone() ?? null;
    grip = thing;
    gripCopies = copyAlt = e.altKey;
  });
  // A left drag that starts on empty space turns the view (scene.ts asks as the button goes down).
  setEmptyPressTest(e => {
    if (e.pointerType === 'touch' || state.atCenter || onShapeHandle(e)) return false;
    pointer(e);
    return workshopEmptyPress({
      button: e.button,
      placing: !!state.placing,
      onGizmo: !!gizmo.axis || gizmo.dragging,
      onPart: !!hitThing()
    });
  });
  wireTouchGizmoSize(gizmo);
  // A finger drag rotates the camera; on touch the ghost moves by taps only (touchPlace).
  canvas.addEventListener('pointerleave', () => (hovered = null));
  canvas.addEventListener('pointermove', e => {
    if (state.flight || e.pointerType === 'touch') return;
    hovered = {clientX: e.clientX, clientY: e.clientY, altKey: false};
    if (
      grip &&
      e.buttons & 1 &&
      state.pointerDown &&
      Math.hypot(e.clientX - state.pointerDown.x, e.clientY - state.pointerDown.y) >= GRIP
    )
      startCarrying(e);
    if (!e.altKey) copyAlt = false;
    if (draggingCraft()) {
      stepCraftDrag(e);
      return;
    }
    if (sliding()) {
      slideOn(e);
      if (sliding()) return;
    }
    posePlacement(handAim(e));
  });
  canvas.addEventListener('pointercancel', () => {
    grip = null;
    cancelSlide();
    cancelCraftDrag();
    if (carrying) cancelPlacement();
  });
  canvas.addEventListener('pointerup', e => {
    grip = null;
    if (draggingCraft() && e.button === 0) {
      endCraftDrag();
      return;
    }
    if (sliding() && e.button === 0) {
      endSlide();
      return;
    }
    if (carrying && e.button === 0) {
      stopCarrying(e);
      return;
    }
    if (
      !state.pointerDown ||
      state.pointerDown.button !== 0 ||
      !workshopClick(e.clientX - state.pointerDown.x, e.clientY - state.pointerDown.y) ||
      state.pointerDown.wasGizmo ||
      gizmo.dragging ||
      state.flight
    )
      return;
    if (state.placing) {
      if (e.pointerType === 'touch') {
        touchPlace(e);
        return;
      }
      // (Where it was shown a moment ago is where it goes: not all of it is asked again.)
      if (!posedAt(handAim(e))) posePlacement(handAim(e));
      pointer(e);
      if (!state.pendingPose && state.branchDraft && !hitPart()) layAside();
      else place(e.shiftKey);
    } else {
      pointer(e);
      const thing = hitThing(),
        copied = e.altKey && !painting() && !outlining() ? gripped(thing) : null;
      if (copied) {
        // As in KSP: Alt and a click take a copy into the hand, with all that is on it.
        if ('aside' in copied) carryBranch(state.aside[copied.aside]);
        else pickUp(copied.part, true);
        copyAlt = true;
        posePlacement(handAim(e));
        return;
      }
      if (thing && 'aside' in thing && !painting()) {
        // A piece laid aside: one click takes it into the hand.
        carryBranch(state.aside[thing.aside], thing.aside);
        return;
      }
      const hit = hitPart()?.id ?? null;
      if (paintClick(hit)) return;
      // While the outline is drawn a click beside its marks does not end it by the way: another body is taken instead, or nothing.
      if (outlining() && state.parts.find(p => p.id === hit)?.shape?.kind !== 'body') return;
      aimSymmetry(hit);
      hooks.select(hit);
    }
  });
  canvas.addEventListener('dblclick', e => {
    if (state.flight || state.atCenter || state.placing || gizmo.axis) return;
    pointer(e);
    const hit = hitPart();
    if (hit) lookAtPart(hit.id);
  });
  // Turning, panning or pinching: a move of the view that is under way stops for the hand.
  canvas.addEventListener('pointermove', e => {
    if (
      e.buttons &&
      state.pointerDown &&
      !workshopClick(e.clientX - state.pointerDown.x, e.clientY - state.pointerDown.y)
    )
      handOnView();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  $('#placementFree', 'button').onclick = () => {
    setFreeHand(!freeHand);
    if (aim) posePlacement(aim);
  };
}
