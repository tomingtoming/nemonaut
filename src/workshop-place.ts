// Workshop placement: placing a part or a branch with its ghost,
// attachment-node markers and symmetry copies, picking under the pointer, and the canvas pointer handlers.
// app.ts calls wirePlacement at the original place. Calls up into app.ts through app-hooks. The raycaster
// and pointer vector are plain values; no import-time side effects.
import * as T from 'three';
import {paintClick, painting, newPartPaint} from './workshop-paint.js';
import {attachmentSizeLabel, attachmentMismatch} from './attachment-label.js';
import {attachmentFit} from './attachment-profile.js';
import {PARTS, nodes, nodePoint, nodeAxis, type PartType, type PartAttachment} from './catalog.js';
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
  turnStep,
  type SkinBody,
  type SnapMark
} from './smart-snap.js';
import {hideGuides, showGuides} from './placement-guide.js';
import {handOnView, keepInView, lookAtPart} from './workshop-view.js';
import {assemblyInterferences} from './assembly-interference.js';
import {assetBounds} from './asset-loader.js';
import {symmetryCopies, symmetricParts, type SymmetryAxisMode} from './symmetry-placement.js';
import {placementStages} from './stage-defaults.js';
import {nodePlacementRotation} from './placement-poses.js';
import {bodyTarget} from './surface-mount.js';
import type {FlightPart} from './core.js';
import {extractBranch, placeBranch, type PartBranch} from './assembly-branch.js';
import {
  linkedBranch,
  moveLinkedBranch,
  placeSymmetricBranch,
  symmetricBranchParts
} from './symmetric-branch.js';
import {branchModel, disposeGhost, ghostOf, partModels} from './part-ghost.js';
import {hitAside} from './workshop-aside.js';
import {descendants} from './core.js';
import {normalizeSymmetry} from './symmetry.js';
import {state} from './app-state.js';
import {freeView} from './workshop-free-view.js';
import {idleWork} from './idle-work.js';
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
import {cloneModel} from './part-visuals.js';
import {snapshot, checkpoint} from './workshop-undo.js';
import {partById, clearInterferenceHighlight} from './workshop-panels.js';
import {bayRotation} from './bay-pose.js';
import {TouchPlacementTaps, wireTouchGizmoSize} from './touch-placement.js';
const raycaster = new T.Raycaster(),
  mouse = new T.Vector2(),
  touchTaps = new TouchPlacementTaps();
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
 * Compiles in the background (idle-work.ts) the programs each part needs when it is first carried and
 * first placed in the workshop, one part a turn. Without it the first frame that shows a new kind of
 * material waits for its programs to link: a stop of 0.1 to 0.4 s in the middle of a drag.
 */
export function warmPlacement(): void {
  if (warmingPlacement) return;
  const types = Object.keys(PARTS);
  warmingPlacement = idleWork(() => {
    // Compiled for the workshop's lights: only while that is what the view shows.
    if (state.flight || state.atCenter) return false;
    const {scene, camera, pipeline} = sceneCore(),
      batch = new T.Group();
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
      const type = types.shift();
      if (!type) return true;
      const ghost = ghostOf(cloneModel(type));
      warmKept.push(ghost);
      batch.add(cloneModel(type), ghost);
    }
    void pipeline.compileAsync(batch, camera, scene);
    return types.length === 0;
  });
}
/** The toolbar's symmetry-axis choice: around the vessel's axis or around the part attached to. */
const symmetryAxis = (): SymmetryAxisMode =>
  $('#symmetryAxis', 'button').dataset.axis === 'parent' ? 'parent' : 'vessel';
/** The placement hint: click on the desktop, tap on touch. The Esc keycap is part of the hint box (index.html). */
function placementHint(subject: string) {
  const {metrics} = freeView();
  if (metrics) $('#viewport', 'section').style.setProperty('--under-metrics', metrics + 8 + 'px');
  placementLabel().textContent = touchUi()
    ? subject + ' · 取付位置をタップ'
    : subject + ' · 取付位置をクリック ';
}
function placementSubject() {
  if (state.branchDraft) {
    const root = partById(state.branchDraft.parts, state.branchDraft.rootId),
      more = state.branchDraft.parts.length - 1;
    return PARTS[root.type].name + (more ? ' と付いている ' + more + ' 部品' : '');
  }
  if (!state.placing) throw Error('配置中の部品がありません');
  return PARTS[state.placing].name;
}
function clearTouchPreview() {
  touchTaps.reset();
  delete $('#placement', 'div').dataset.touchPreview;
}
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
    for (const [index, n] of nodes(p.type).entries()) {
      if (!nodeAvailable(used, p.id, index)) continue;
      const end = isStackEnd(p, index);
      // Only what the carried part can stand on: the ends of a stack, and the free face of a separator.
      if (
        end
          ? !ends || stackHold(held, p, index) === 'none' || isSkinRing(p)
          : !ends || !isSeat(p) || facesParent(p, index)
      )
        continue;
      const m = new T.Mesh(new T.SphereGeometry(0.1, 12, 8), nodeMarkerMaterial());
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
  const mode = $('#symmetry', 'select').value,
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
  if (!state.placing) throw Error('配置中の部品がありません');
  const poses = symmetryCopies(state.parts, pose, mode, state.bayMode, state.placing, symmetryAxis());
  for (
    let extra = placementCopies.children.at(-1);
    placementCopies.children.length > poses.length - 1 && extra;
    extra = placementCopies.children.at(-1)
  )
    placementCopies.remove(extra);
  while (placementCopies.children.length < poses.length - 1) placementCopies.add(shape.clone(true));
  for (let i = 1; i < poses.length; i++) {
    const copy = placementCopies.children[i - 1];
    copy.position.copy(poses[i].pos);
    copy.quaternion.copy(poses[i].q);
    copy.visible = true;
  }
}
function setFreeHand(on: boolean) {
  freeHand = on;
  $('#placementFree', 'button').setAttribute('aria-pressed', String(on));
}
export function cancelPlacement() {
  const {placementCopies} = selectionOverlays();
  // Copies of a single part share the ghost's materials; those of a sub-assembly have their own.
  if (state.branchDraft) for (const copy of [...placementCopies.children]) disposeGhost(copy);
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
  setFreeHand(false);
  hideGuides();
  showClash(null);
  state.movingBranch = null;
  state.branchDraft = null;
  $('#symmetry', 'select').disabled = false;
  state.placing = null;
  state.pendingPose = null;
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
export function beginPlacement(type: PartType, branch: PartBranch | null = null, moving = false) {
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
  state.branchDraft = branch;
  $('#symmetry', 'select').disabled = moving;
  gizmo.detach();
  state.placing = type;
  state.ghost = ghostOf(branch ? branchModel(branch) : cloneModel(type));
  scene.add(state.ghost);
  state.ghost.visible = false;
  $('#placement', 'div').hidden = false;
  placementHint(placementSubject());
  $$('.partcard', 'button').forEach(b => b.classList.toggle('active', !branch && b.dataset.type === type));
  showNodes();
}
/** Takes a part of the craft into the hand with everything on it, or a copy of them. */
export function pickUp(id: string, copy: boolean): void {
  try {
    const branch = extractBranch(state.parts, id);
    if (!copy && !partById(state.parts, id).parent)
      throw Error('最初の部品は、ほかの部品を支えているため動かせません');
    beginPlacement(partById(state.parts, id).type, branch, !copy);
  } catch (e) {
    notify(errorMessage(e));
  }
}
/** Takes a sub-assembly that is on no craft: from the shelf, or a piece laid aside (`aside` its number). */
export function carryBranch(branch: PartBranch, aside = -1): void {
  beginPlacement(partById(branch.parts, branch.rootId).type, branch);
  heldAside = aside;
}
/** What is in the hand as a sub-assembly of its own; null for a part from the catalogue. */
export const carriedBranch = (): PartBranch | null => state.branchDraft;
/** Delete with something in the hand: a part taken off the craft or picked up from the side is gone. */
export function discardCarried(): boolean {
  if (!state.placing) return false;
  const {movingBranch} = state,
    aside = heldAside;
  if (movingBranch || aside >= 0) {
    cancelPlacement();
    checkpoint();
    if (movingBranch) state.parts = normalizeSymmetry(state.parts.filter(p => !movingBranch.ids.has(p.id)));
    else state.aside = state.aside.filter((_, i) => i !== aside);
    for (const p of state.parts)
      if (p.dockPartner !== undefined && !state.parts.some(q => q.id === p.dockPartner)) delete p.dockPartner;
    state.selected = null;
    hooks.rebuild();
    notify('部品を片づけました（Ctrl+Z で戻せます）');
  } else cancelPlacement();
  return true;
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
    from = heldAside;
  cancelPlacement();
  checkpoint();
  if (moved) state.parts = normalizeSymmetry(state.parts.filter(p => !moved.ids.has(p.id)));
  if (from >= 0) state.aside = state.aside.filter((_, i) => i !== from);
  state.aside = [...state.aside, {rootId: laid.rootId, parts: laid.parts}];
  state.selected = null;
  hooks.rebuild();
  notify(
    'わきに置きました（重さ・出発・保存には入りません）' +
      (others ? ' · 対称の残り ' + others + ' 部品は外しました' : '')
  );
}
export function pointer(e: {clientX: number; clientY: number}) {
  const {canvas, camera} = sceneCore();
  const r = canvas.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, (-(e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
}
/** The nearest part under the pointer; `outside` skips faces seen from behind (the inside of a hollow part). */
export function hitPart(outside = false) {
  const hits = raycaster.intersectObjects(
    [...objects.values()].filter(o => !state.movingBranch?.ids.has(o.userData.partId)),
    true
  );
  for (const h of hits) {
    if (
      outside &&
      h.face &&
      h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(raycaster.ray.direction) > 0
    )
      continue;
    let o: T.Object3D | null = h.object;
    while (o && !o.userData.partId) o = o.parent;
    if (o) return {...h, id: o.userData.partId, root: o};
  }
  return null;
}
type GhostTone = 'fits' | 'mismatch' | 'refused';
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
/** The horizontal bay's up axis, along which running gear hangs; a rocket in the vertical bay has none. */
const bayVertical = () => (state.bayMode === 'sph' ? new T.Vector3(0, 1, 0) : undefined);
/** Why the carried part cannot go where the pointer is: said in the hint, and again when the player clicks. */
let refusal = '';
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
}
/** Free height (m) under the first part of a new craft: a tank and an engine fit in the vertical bay. */
const FIRST_HEIGHT = {vab: 3.5, sph: 1.5};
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
  held: Pick<FlightPart, 'type'>,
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
    for (const [index, n] of nodes(part.type).entries()) {
      if (!isStackEnd(part, index) || !nodeAvailable(used, part.id, index)) continue;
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
        reach = PARTS[held.type].size[1] * (hit && hit.id !== part.id ? 0.4 : 0.9),
        own = nodes(held.type).findIndex(
          (m, i) => isStackEnd(held, i) && Math.sign(m[4]) === -Math.sign(n[4])
        );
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
        matched: own >= 0 && attachmentFit(part.type, index, held.type, own) === 'matched',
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
  if (mode !== 'node' || parentNode === undefined || !isStackEnd(target, parentNode)) return 'side';
  const normal = new T.Vector3(...nodeAxis(nodes(target.type)[parentNode])).applyEuler(
    new T.Euler(...target.r)
  );
  if (Math.abs(normal.y) > 0.7) return normal.y > 0 ? 'top' : 'bottom';
  if (Math.abs(normal.z) > 0.7) return normal.z > 0 ? 'front' : 'back';
  return 'end';
}
/** Whether a part placed by the shown pose stands in others than the one it is attached to: those others. */
function overlapping(created: readonly FlightPart[]): FlightPart[] {
  const ids = new Set(created.map(p => p.id)),
    parents = new Set(created.map(p => p.parent)),
    rest = state.parts.filter(p => !ids.has(p.id) && !state.movingBranch?.ids.has(p.id)),
    {pairs} = assemblyInterferences([...rest, ...created], assetBounds, {
      tolerance: 0.05,
      limit: 1000,
      focus: ids,
      core: true
    }),
    met = new Map<string, number>();
  for (const {a, b, depth} of pairs) {
    const other = ids.has(a) ? b : a;
    if (!parents.has(other)) met.set(other, Math.max(met.get(other) ?? 0, depth));
  }
  return [...met].sort((a, b) => b[1] - a[1]).flatMap(([id]) => rest.find(p => p.id === id) ?? []);
}
/** 「中型タンク」 or 「中型タンク ほか2」: what the part stands in, for the hint and the message. */
const overlapWords = (met: readonly FlightPart[]): string =>
  met.length
    ? ' · ⚠ ' +
      PARTS[met[0].type].name +
      (met.length > 1 ? ' ほか' + (met.length - 1) : '') +
      ' と重なっています'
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
const turned = new T.Quaternion();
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
function heldPart(): Pick<FlightPart, 'type'> {
  if (state.branchDraft) return partById(state.branchDraft.parts, state.branchDraft.rootId);
  if (!state.placing) throw Error('配置中の部品がありません');
  return {type: state.placing};
}
const skinBody = (p: FlightPart): SkinBody => {
  const root = partObject(p.id);
  root.updateWorldMatrix(true, false);
  return {part: p, position: root.position, rotation: root.quaternion};
};
/** A side separator made of a ring that lies in a skin: a body put on it lies alongside. */
const isSkinRing = (p: FlightPart): boolean =>
  !!PARTS[p.type].decoupler && !!PARTS[p.type].stackDiameters && p.attachment?.mode === 'surface';
type Hit = NonNullable<ReturnType<typeof hitPart>>;
interface Placed {
  pos: T.Vector3;
  q: T.Quaternion;
  parent: string;
  attachment: PartAttachment;
  marks?: SnapMark[];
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
/** The carried part on the skin under a hit; `snaps` off puts it exactly where the pointer is. */
function onSkin(held: Pick<FlightPart, 'type'>, hit: Hit, snaps: boolean): Placed {
  const parent = partById(state.parts, hit.id),
    body = skinBody(parent),
    reach = ATTRACT * pixel(hit.point),
    ringed = isSkinRing(parent),
    contact =
      ringed || !snaps
        ? {point: hit.point.clone(), normal: hitNormal(hit)}
        : skinContact(held, body, {point: hit.point, normal: hitNormal(hit)}, raycaster.ray.direction),
    target = bodyTarget(
      {definition: PARTS[parent.type], position: body.position, rotation: body.rotation},
      contact.point,
      contact.normal
    );
  let marks: SnapMark[] = [],
    pose = skinPose(held, body, target, bayVertical());
  if (snaps && !ringed) {
    const snapped = snapSkin(body, target, reach, state.bayMode, p => {
      const cast = new T.Raycaster(p.point.clone().addScaledVector(p.normal, 0.5), p.normal.clone().negate()),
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
  turnAbout(target.point, pose);
  return {...pose, parent: hit.id, attachment: {mode: 'surface'}, marks};
}
/** A control surface on the trailing edge of the wing under the pointer, or of one just before it. */
function onEdge(held: Pick<FlightPart, 'type'>, at: Aim, hit: Hit | null): Placed | null {
  let best: {wing: FlightPart; x: number; away: number} | null = null;
  const wings = state.parts.filter(p => carriesHinges(p) && !state.movingBranch?.ids.has(p.id)),
    on = wings.find(p => p.id === hit?.id);
  if (on && hit) best = {wing: on, x: partObject(on.id).worldToLocal(hit.point.clone()).x, away: 0};
  else
    for (const wing of wings) {
      const root = partObject(wing.id),
        [span, chord] = PARTS[wing.type].size;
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
    chord = PARTS[wing.type].size[1],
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
        from: point.clone().addScaledVector(across, -PARTS[held.type].size[0] / 2),
        to: point.clone().addScaledVector(across, PARTS[held.type].size[0] / 2)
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
  held: Pick<FlightPart, 'type'>,
  at: Aim,
  used: ReturnType<typeof occupiedNodes>,
  hit: Hit | null,
  /** Only with the pointer right on the separator or the pylon. */
  touching: boolean
): {id: string; index: number} | null {
  const seated = seatOf(held) === 'ends' || PARTS[held.type].placementNode !== undefined || isHinged(held);
  if (!seated) return null;
  let best: {id: string; index: number} | null = null,
    least = Infinity;
  for (const p of state.parts) {
    if (state.movingBranch?.ids.has(p.id) || !PARTS[p.type].attachmentNodes) continue;
    const root = partObject(p.id),
      // Of a separator or a pylon the whole body means its free face.
      whole = isSeat(p) && hit?.id === p.id;
    if (touching && !whole) continue;
    root.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(p.type).entries()) {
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
/** The carried part joined to one node of a part: by its own node that faces it, else standing on the point. */
function onNode(held: Pick<FlightPart, 'type'>, {id, index}: {id: string; index: number}): Placed {
  const root = partObject(id),
    target = partById(state.parts, id),
    draft = state.branchDraft,
    internal = draft ? occupiedNodes(draft.parts) : new Map<string, string[]>(),
    n = nodes(target.type)[index];
  root.updateWorldMatrix(true, false);
  const point = root.localToWorld(new T.Vector3(...nodePoint(n))),
    normal = new T.Vector3(...nodeAxis(n)).transformDirection(root.matrixWorld),
    q = nodePlacementRotation(held.type, normal, root.quaternion).premultiply(turned),
    anchor = new T.Vector3();
  let ownNode = -1,
    score = -Infinity;
  for (const [own, m] of nodes(held.type).entries()) {
    if (draft && !nodeAvailable(internal, draft.rootId, own)) continue;
    const value = new T.Vector3(...nodeAxis(m)).applyQuaternion(q).dot(normal.clone().negate());
    if (value > score + 1e-9) {
      score = value;
      ownNode = own;
      anchor.fromArray(m);
    }
  }
  return {
    pos: point.sub(anchor.applyQuaternion(q)),
    q,
    parent: id,
    attachment: score < 1 - 1e-6 ? {mode: 'surface'} : {mode: 'node', parentNode: index, ownNode}
  };
}
/** Where the carried part goes for a pointer over the craft; null: nowhere here. */
function placeOn(held: Pick<FlightPart, 'type'>, at: Aim, free: boolean): Placed | null {
  const used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id))),
    seat = seatOf(held);
  if (free) {
    const hit = hitSkin(at);
    return hit && onSkin(held, hit, false);
  }
  const hit = hitPart();
  if (PARTS[held.type].surfaceCentred) {
    if (!hit) return null;
    // A fairing half goes on the end face of the part under the payload, whatever stands on its node:
    // the nearer end of the part hit, facing the side of the axis that was hit.
    const parent = partById(state.parts, hit.id),
      body = skinBody(parent),
      axis = new T.Vector3(0, 1, 0).applyQuaternion(body.rotation),
      end = Math.sign(hit.point.clone().sub(body.position).dot(axis)) || 1,
      pose = skinPose(held, body, {point: hit.point, normal: axis.multiplyScalar(end)}, bayVertical());
    return {...pose, parent: hit.id, attachment: {mode: 'surface'}};
  }
  const edge = isHinged(held) ? onEdge(held, at, hit) : null;
  if (edge) return edge;
  const node =
    seatUnderPointer(held, at, used, hit, true) ??
    endUnderPointer(at, held, used, hit, false) ??
    seatUnderPointer(held, at, used, hit, false) ??
    endUnderPointer(at, held, used, hit, true);
  if (node) return onNode(held, node);
  const under = hit && partById(state.parts, hit.id);
  if (seat === 'ends') return under && hit && isSkinRing(under) ? onSkin(held, hit, true) : null;
  const skin = hitSkin(at);
  if (!skin) return null;
  const parent = partById(state.parts, skin.id);
  // Frames join frames face to face, in one grid.
  if (PARTS[held.type].stackRectangles && PARTS[parent.type].stackRectangles) {
    const normal = hitNormal(skin).applyQuaternion(partObject(skin.id).quaternion.clone().invert()),
      side = nodes(parent.type)
        .map((n, index) => ({index, facing: new T.Vector3(...nodeAxis(n)).dot(normal)}))
        .filter(({index}) => nodeAvailable(used, parent.id, index))
        .sort((a, b) => b.facing - a.facing)[0];
    if (side && side.facing > 0.7) return onNode(held, {id: parent.id, index: side.index});
  }
  return onSkin(held, skin, true);
}
/** Where a part that hangs on nothing is: over the turntable (the first), or on the floor under the pointer. */
function placeLoose(held: Pick<FlightPart, 'type'>, q: T.Quaternion): T.Vector3 | null {
  const size = new T.Vector3(...PARTS[held.type].size).applyQuaternion(q),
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
function posePlacement(e: Aim) {
  if (!state.placing) return;
  const shape = state.ghost;
  if (!shape) throw Error('配置中の部品がありません');
  aim = {clientX: e.clientX, clientY: e.clientY, altKey: e.altKey};
  pointer(e);
  const held = heldPart(),
    draft = state.branchDraft,
    free = e.altKey || freeHand,
    craft = state.parts.some(p => !state.movingBranch?.ids.has(p.id)),
    placed = craft ? placeOn(held, e, free) : null;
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
      if (carrying && !hitPart() && at) {
        // Dragged clear of the craft: letting go lays it down here.
        refusePlacement('ここで放すと、わきに置きます', at);
        tintGhost(shape, 'fits');
        return;
      }
      refusePlacement(
        !hitPart()
          ? 'ここには付きません · 機体に近づけてください'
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
  shape.position.copy(pos);
  shape.quaternion.copy(q);
  shape.visible = true;
  refusal = '';
  state.pendingPose = {pos, q, parent, attachment};
  showGuides(placed?.marks ?? [], e);
  const target = state.parts.find(p => p.id === parent),
    joint =
      target &&
      attachment.mode === 'node' &&
      attachment.parentNode !== undefined &&
      attachment.ownNode !== undefined
        ? ([target.type, attachment.parentNode, held.type, attachment.ownNode] as const)
        : null,
    sizeLabel = joint ? attachmentSizeLabel(...joint) : '',
    mismatch = !!joint && attachmentMismatch(...joint),
    met = overlapping(posedParts(state.pendingPose));
  tintGhost(shape, met.length ? 'refused' : mismatch ? 'mismatch' : 'fits');
  showClash(met[0] ?? null);
  placementHint(
    placementSubject() +
      ' · ' +
      placementWhere(state.pendingPose) +
      (sizeLabel ? ' · ' + (mismatch ? '⚠ ' : '') + sizeLabel : '') +
      overlapWords(met)
  );
}
/** The carried parts as the shown pose stands them, for comparing with the craft. */
function posedParts(pose: NonNullable<typeof state.pendingPose>): FlightPart[] {
  const e = new T.Euler().setFromQuaternion(pose.q),
    held = heldPart(),
    root: FlightPart = {
      id: '·held',
      type: held.type,
      p: pose.pos.toArray(),
      r: [e.x, e.y, e.z],
      parent: pose.parent,
      stage: 0
    };
  if (!state.branchDraft) return [root];
  const {rootId, parts} = placeBranch([], state.branchDraft, {position: root.p, rotation: root.r});
  return parts.map(p => (p.id === rootId ? {...p, parent: pose.parent} : p));
}
/** Turns the carried part by one step of a key (smart-snap.ts); returns whether there was one to turn. */
export function turnPlacement(code: string, fine: boolean): boolean {
  if (!state.placing || !isTurnKey(code)) return false;
  turned.premultiply(turnStep(heldPart(), code, fine)).normalize();
  if (aim) posePlacement(aim);
  return true;
}
/** Alt went down or up under a pointer that stands still. */
export function freePlacement(altKey: boolean): void {
  if (state.placing && aim && aim.altKey !== altKey) posePlacement({...aim, altKey});
}
/** Where the shown pose puts the part, for the hint. */
function placementWhere(pose: NonNullable<typeof state.pendingPose>): string {
  if (!state.parts.length) return '最初の部品';
  const where = attachedWhere(pose);
  return where ? WHERE[where][0] : '機体から離して置きます';
}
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
        subject = placementSubject(),
        pose = state.pendingPose,
        where = attachedWhere(pose),
        met = overlapping(posedParts(pose)),
        before = new Set(state.parts.map(p => p.id)),
        rotation = new T.Euler().setFromQuaternion(pose.q),
        result = moved
          ? moveLinkedBranch(
              state.parts,
              moved.id,
              {
                position: pose.pos.toArray(),
                rotation: [rotation.x, rotation.y, rotation.z],
                parent: pose.parent,
                attachment: pose.attachment
              },
              moved.linked
            )
          : placeSymmetricBranch(
              state.parts,
              state.branchDraft,
              pose,
              $('#symmetry', 'select').value,
              state.bayMode,
              symmetryAxis()
            ),
        again = keep && !moved && aside < 0;
      checkpoint();
      state.parts = result.parts;
      if (aside >= 0) state.aside = state.aside.filter((_, i) => i !== aside);
      state.selected = result.rootId;
      if (!again) cancelPlacement();
      hooks.rebuild();
      if (again) showNodes();
      showClash(met[0] ?? null);
      keepInView(moved ? [result.rootId] : result.parts.filter(p => !before.has(p.id)).map(p => p.id));
      notify(
        subject +
          (!before.size ? ' を置きました' : where ? WHERE[where][1] : ' を離して置きました') +
          ('alone' in result && result.alone ? ' · 対称の組からは外れました' : '') +
          overlapWords(met)
      );
    } catch (e) {
      notify(errorMessage(e));
    }
    return;
  }
  const type = state.placing;
  if (!type) throw Error('配置中の部品がありません');
  let created;
  try {
    created = symmetricParts(
      state.parts,
      type,
      state.pendingPose,
      $('#symmetry', 'select').value,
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
      attachmentMismatch(target.type, parentNode, type, ownNode)
        ? ' · ⚠ 太さが違います（' + attachmentSizeLabel(target.type, parentNode, type, ownNode) + '）'
        : '',
    met = overlapping(created);
  const paint = newPartPaint();
  if (paint) for (const p of created) p.paint = paint;
  checkpoint();
  // Engines, separators and parachutes get a stage that flies (stage-defaults.ts), not stage 0 for all.
  const stages = placementStages(state.parts, created);
  for (const [i, p] of stages.parts.entries()) state.parts[i].stage = p.stage;
  created = stages.created;
  state.parts.push(...created);
  state.selected = created[0].id;
  hooks.rebuild();
  if (keep && !first) showNodes();
  // The hand is empty again, and the hint with it; Shift keeps the part for the next place.
  else cancelPlacement();
  showClash(met[0] ?? null);
  notify(
    PARTS[type].name +
      ' ×' +
      created.length +
      (first ? ' を置きました' : where ? WHERE[where][1] : ' を離して置きました') +
      size +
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
/** Pixels a press moves before it takes the part along. */
const GRIP = 6;
/** The part or the piece laid aside under the pointer, whichever is in front. */
function hitThing(): {part: string} | {aside: number} | null {
  const part = hitPart(),
    aside = hitAside(raycaster);
  if (aside && (!part || aside.distance < part.distance)) return {aside: aside.index};
  return part ? {part: part.id} : null;
}
/** The first part of the craft stays where it is: a drag on it turns the view, Alt+drag copies the craft. */
const isCraftRoot = (thing: ReturnType<typeof hitThing>): boolean =>
  !!thing && 'part' in thing && !partById(state.parts, thing.part).parent;
function startCarrying(e: PointerEvent) {
  if (!grip) return;
  if ('aside' in grip) {
    const branch = state.aside[grip.aside];
    if (!branch) return;
    if (gripCopies) carryBranch(branch);
    else carryBranch(branch, grip.aside);
  } else pickUp(grip.part, gripCopies);
  grip = null;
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
      painting()
    )
      return;
    pointer(e);
    const thing = hitThing();
    if (isCraftRoot(thing) && !e.altKey) return;
    grip = thing;
    gripCopies = copyAlt = e.altKey;
  });
  // A left drag that starts on empty space turns the view (scene.ts asks as the button goes down).
  setEmptyPressTest(e => {
    if (e.pointerType === 'touch' || state.atCenter) return false;
    pointer(e);
    return workshopEmptyPress({
      button: e.button,
      placing: !!state.placing,
      onGizmo: !!gizmo.axis || gizmo.dragging,
      onPart: (thing => !!thing && (e.altKey || !isCraftRoot(thing)))(hitThing())
    });
  });
  wireTouchGizmoSize(gizmo);
  // A finger drag rotates the camera; on touch the ghost moves by taps only (touchPlace).
  canvas.addEventListener('pointermove', e => {
    if (state.flight || e.pointerType === 'touch') return;
    if (
      grip &&
      e.buttons & 1 &&
      state.pointerDown &&
      Math.hypot(e.clientX - state.pointerDown.x, e.clientY - state.pointerDown.y) >= GRIP
    )
      startCarrying(e);
    if (!e.altKey) copyAlt = false;
    posePlacement(handAim(e));
  });
  canvas.addEventListener('pointercancel', () => {
    grip = null;
    if (carrying) cancelPlacement();
  });
  canvas.addEventListener('pointerup', e => {
    grip = null;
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
      posePlacement(handAim(e));
      place(e.shiftKey);
    } else {
      pointer(e);
      const thing = hitThing();
      if (thing && 'aside' in thing && !painting()) {
        // A piece laid aside: one click takes it into the hand.
        carryBranch(state.aside[thing.aside], thing.aside);
        return;
      }
      const hit = hitPart()?.id ?? null;
      if (!paintClick(hit)) hooks.select(hit);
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
