// Workshop placement: placing a part or a branch with its ghost,
// attachment-node markers and symmetry copies, picking under the pointer, and the canvas pointer handlers.
// app.ts calls wirePlacement at the original place. Calls up into app.ts through app-hooks. The raycaster
// and pointer vector are plain values; no import-time side effects.
import * as T from 'three';
import {paintClick, newPartPaint} from './workshop-paint.js';
import {attachmentSizeLabel, attachmentModeLabel, attachmentMismatch} from './attachment-label.js';
import {attachmentFit} from './attachment-profile.js';
import {PARTS, nodes, nodePoint, nodeAxis, type PartType, type PartAttachment} from './catalog.js';
import {occupiedNodes, nodeAvailable} from './attachment-nodes.js';
import {endInward, endRadius, isStackEnd, pickEnd, stackHold, type EndOffer} from './node-pick.js';
import {assemblyInterferences} from './assembly-interference.js';
import {assetBounds} from './asset-loader.js';
import {symmetryCopies, symmetricParts, type SymmetryAxisMode} from './symmetry-placement.js';
import {placementStages} from './stage-defaults.js';
import {
  surfaceHitPose,
  nodePlacementRotation,
  mountsBySurface,
  type SurfaceParent
} from './placement-poses.js';
import {placeBranch, moveBranch, type PartBranch} from './assembly-branch.js';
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
  setEmptyPressTest,
  frame
} from './scene.js';
import {workshopEmptyPress, workshopClick} from './camera-up.js';
import {cloneModel} from './part-visuals.js';
import {snapshot, checkpoint} from './workshop-undo.js';
import {partById, clearInterferenceHighlight} from './workshop-panels.js';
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
/** Turns a part's visual into its ghost: half transparent copies of its materials, no shadow. */
function ghostOf(visual: T.Object3D): T.Object3D {
  visual.traverse(o => {
    if (o instanceof T.Mesh) {
      const tint = (m: T.Material) => {
        m = m.clone();
        m.transparent = true;
        m.opacity = 0.5;
        m.depthWrite = false;
        return m;
      };
      o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
      o.castShadow = false;
    }
  });
  return visual;
}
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
  if (state.branchDraft) return '枝 ' + state.branchDraft.parts.length + ' 部品';
  if (!state.placing) throw Error('配置中の部品がありません');
  return PARTS[state.placing].name;
}
function clearTouchPreview() {
  touchTaps.reset();
  delete $('#placement', 'div').dataset.touchPreview;
}
/** The dot of a node: an end the carried part can stand on is large and bright, any other place small. */
const nodeMarkerMaterial = (end = true) =>
  new T.MeshBasicMaterial({
    color: '#8ff2ea',
    transparent: true,
    opacity: end ? 0.95 : 0.55,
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
  if (!state.placing || $('#attach', 'select').value !== 'node') return;
  const used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id)));
  for (const p of state.parts) {
    if (state.movingBranch?.ids.has(p.id)) continue;
    const o = partObject(p.id);
    o.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(p.type).entries()) {
      if (!nodeAvailable(used, p.id, index)) continue;
      const end = isStackEnd(p.type, index) && stackHold(state.placing, p.type, index) !== 'none',
        m = new T.Mesh(new T.SphereGeometry(end ? 0.1 : 0.055, 12, 8), nodeMarkerMaterial(end));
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
export function updatePlacementCopies() {
  const {placementCopies} = selectionOverlays();
  const shape = state.ghost;
  if (!shape || !shape.visible || !state.pendingPose || state.branchDraft) {
    placementCopies.visible = false;
    return;
  }
  if (!state.placing) throw Error('配置中の部品がありません');
  const poses = symmetryCopies(
    state.parts,
    state.pendingPose,
    $('#symmetry', 'select').value,
    state.bayMode,
    state.placing,
    symmetryAxis()
  );
  for (
    let extra = placementCopies.children.at(-1);
    placementCopies.children.length > poses.length - 1 && extra;
    extra = placementCopies.children.at(-1)
  )
    placementCopies.remove(extra);
  while (placementCopies.children.length < poses.length - 1) placementCopies.add(shape.clone(true));
  placementCopies.visible = true;
  for (let i = 1; i < poses.length; i++) {
    const copy = placementCopies.children[i - 1];
    copy.position.copy(poses[i].pos);
    copy.quaternion.copy(poses[i].q);
    copy.visible = true;
  }
}
export function cancelPlacement() {
  const {scene} = sceneCore();
  const {placementCopies} = selectionOverlays();
  placementCopies.clear();
  placementCopies.visible = false;
  if (state.movingBranch)
    for (const id of state.movingBranch.ids) {
      const obj = objects.get(id);
      if (obj) obj.visible = true;
    }
  refusal = '';
  state.movingBranch = null;
  state.branchDraft = null;
  $('#symmetry', 'select').disabled = false;
  state.placing = null;
  state.pendingPose = null;
  if (state.ghost) {
    scene.remove(state.ghost);
    state.ghost.traverse(m => {
      if (m instanceof T.Mesh) disposeMaterial(m.material);
    });
    state.ghost = null;
  }
  disposeMarkers();
  clearTouchPreview();
  $('#placement', 'div').hidden = true;
  $$('.partcard', 'button').forEach(b => b.classList.remove('active'));
}
export function beginPlacement(type: PartType, branch: PartBranch | null = null, moving = false) {
  const {scene} = sceneCore();
  const {gizmo} = editorMarkers();
  const {highlight} = selectionOverlays();
  if (state.flight) return;
  clearInterferenceHighlight();
  cancelPlacement();
  state.branchDraft = branch;
  if (moving) {
    if (!branch) throw Error('付け替える枝がありません');
    state.movingBranch = {
      id: branch.rootId,
      ids: new Set(branch.parts.map(p => p.id)),
      before: snapshot(),
      parent: partById(state.parts, branch.rootId).parent || null
    };
    for (const id of state.movingBranch.ids) partObject(id).visible = false;
    highlight.visible = false;
  }
  $('#symmetry', 'select').disabled = !!branch;
  gizmo.detach();
  state.placing = type;
  state.ghost = ghostOf(branch ? branchGhost(branch) : cloneModel(type));
  scene.add(state.ghost);
  state.ghost.visible = false;
  $('#placement', 'div').hidden = false;
  placementHint(
    moving && branch
      ? '付け替え ' + branch.parts.length + ' 部品'
      : branch
        ? '枝 ' + branch.parts.length + ' 部品（1組ずつ）'
        : PARTS[type].name
  );
  $$('.partcard', 'button').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  showNodes();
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
function surfaceParent(type: string, root: T.Object3D): SurfaceParent {
  return {type, position: root.position, rotation: root.quaternion};
}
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
  placing: PartType,
  used: ReturnType<typeof occupiedNodes>,
  hit: ReturnType<typeof hitPart>
): {id: string; index: number} | null {
  const {camera} = sceneCore(),
    right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
    offers: (EndOffer & {id: string; index: number})[] = [],
    p = {x: e.clientX, y: e.clientY};
  let side = Infinity;
  for (const part of state.parts) {
    if (state.movingBranch?.ids.has(part.id)) continue;
    const root = partObject(part.id);
    root.updateWorldMatrix(true, false);
    for (const [index, n] of nodes(part.type).entries()) {
      if (!nodeAvailable(used, part.id, index)) continue;
      const point = root.localToWorld(new T.Vector3(...nodePoint(n))),
        dot = onScreen(point);
      if (vector.z > 1) continue; // behind the viewer
      if (!isStackEnd(part.type, index)) {
        side = Math.min(side, Math.hypot(dot.x - p.x, dot.y - p.y));
        continue;
      }
      const hold = stackHold(placing, part.type, index);
      if (hold === 'none') continue;
      const normal = new T.Vector3(...nodeAxis(n)).transformDirection(root.matrixWorld),
        radius = endRadius(part.type, index),
        facing = normal.dot(camera.position.clone().sub(point).normalize()),
        rim = onScreen(point.clone().addScaledVector(right, radius)),
        // Another part stands in front of this end by more than the end's own depth.
        covered =
          !!hit &&
          hit.id !== part.id &&
          hit.distance < camera.position.distanceTo(point) - 1.6 * radius - endInward(hold, part.type),
        // Over another part's body only the near half of the carried part's place counts.
        reach = PARTS[placing].size[1] * (hit && hit.id !== part.id ? 0.4 : 0.9),
        own = nodes(placing).findIndex(
          (m, i) => isStackEnd(placing, i) && Math.sign(m[4]) === -Math.sign(n[4])
        );
      offers.push({
        ...dot,
        inward: onScreen(point.clone().addScaledVector(normal, -endInward(hold, part.type))),
        outward: onScreen(point.clone().addScaledVector(normal, reach)),
        radius: Math.hypot(rim.x - dot.x, rim.y - dot.y),
        open: Math.abs(facing),
        away: facing < 0,
        covered,
        body:
          hit?.id === part.id
            ? point.clone().sub(hit.point).dot(normal) / endInward(hold, part.type)
            : undefined,
        matched: own >= 0 && attachmentFit(part.type, index, placing, own) === 'matched',
        id: part.id,
        index
      });
    }
  }
  return pickEnd(offers, p, side);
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
  if (mode !== 'node' || parentNode === undefined || !isStackEnd(target.type, parentNode)) return 'side';
  const normal = new T.Vector3(...nodeAxis(nodes(target.type)[parentNode])).applyEuler(
    new T.Euler(...target.r)
  );
  if (Math.abs(normal.y) > 0.7) return normal.y > 0 ? 'top' : 'bottom';
  if (Math.abs(normal.z) > 0.7) return normal.z > 0 ? 'front' : 'back';
  return 'end';
}
/** Whether a part placed by the shown pose stands in another part than the one it is attached to. */
function overlapping(created: readonly (typeof state.parts)[number][]): boolean {
  const ids = new Set(created.map(p => p.id)),
    parents = new Set(created.map(p => p.parent)),
    {pairs} = assemblyInterferences([...state.parts, ...created], assetBounds, {
      tolerance: 0.05,
      limit: 1000
    });
  return pairs.some(({a, b}) => ids.has(a) !== ids.has(b) && !parents.has(ids.has(a) ? b : a));
}
function posePlacement(e: PointerEvent) {
  if (!state.placing) return;
  const shape = state.ghost;
  if (!shape) throw Error('配置中の部品がありません');
  pointer(e);
  const kind = $('#attach', 'select').value,
    used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id)));
  let hit = hitPart(kind === 'surface');
  const end = kind === 'node' ? endUnderPointer(e, state.placing, used, hit) : null;
  let pos = new T.Vector3(),
    q = new T.Quaternion(),
    parent = hit?.id ?? null,
    attachment: PartAttachment = {mode: hit && kind === 'surface' ? 'surface' : 'free'};
  const horizontal = state.bayMode === 'sph',
    draft = state.branchDraft;
  if (draft) q.setFromEuler(new T.Euler(...partById(draft.parts, draft.rootId).r));
  else if (horizontal) q.setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2);
  if (hit && kind !== 'free' && PARTS[state.placing].surfaceCentred && !draft) {
    // A fairing half goes on the end face of the part under the payload, whatever stands on its node:
    // the nearer end of the part hit, facing the side of the axis that was hit.
    hit.root.updateWorldMatrix(true, false);
    const axis = new T.Vector3(0, 1, 0).applyQuaternion(hit.root.quaternion),
      end = Math.sign(hit.point.clone().sub(hit.root.position).dot(axis)) || 1,
      pose = surfaceHitPose(
        state.placing,
        surfaceParent(partById(state.parts, hit.id).type, hit.root),
        hit.point,
        axis.multiplyScalar(end),
        bayVertical()
      );
    q.copy(pose.q);
    pos.copy(pose.pos);
    attachment = {mode: 'surface'};
  } else if (kind === 'node' && (end || hit)) {
    const targetId = end?.id ?? hit?.id ?? '',
      root = partObject(targetId),
      target = partById(state.parts, targetId),
      internal = state.branchDraft ? occupiedNodes(state.branchDraft.parts) : new Map(),
      placing = state.placing,
      rootId = state.branchDraft?.rootId;
    root.updateWorldMatrix(true, false);
    parent = targetId;
    /** The pose on one free node of the target: the own node that faces it, or null when none does. */
    const onNode = (index: number) => {
      const n = nodes(target.type)[index],
        point = root.localToWorld(new T.Vector3(...nodePoint(n))),
        normal = new T.Vector3(...nodeAxis(n)).transformDirection(root.matrixWorld),
        rotation = nodePlacementRotation(placing, normal, root.quaternion),
        anchor = new T.Vector3();
      let ownNode = -1,
        score = -Infinity;
      for (const [own, m] of nodes(placing).entries()) {
        if (rootId !== undefined && !nodeAvailable(internal, rootId, own)) continue;
        const value = new T.Vector3(...nodeAxis(m)).applyQuaternion(rotation).dot(normal.clone().negate());
        if (value > score) {
          score = value;
          ownNode = own;
          anchor.fromArray(m);
        }
      }
      return {
        index,
        point,
        normal,
        rotation,
        anchor,
        ownNode: score < 1 - 1e-6 ? -1 : ownNode,
        distance: hit ? point.distanceTo(hit.point) : 0
      };
    };
    const sides = nodes(target.type).some(
        (_, index) => !isStackEnd(target.type, index) && nodeAvailable(used, targetId, index)
      ),
      free = nodes(target.type)
        .map((_, index) => index)
        .filter(index =>
          end
            ? index === end.index
            : nodeAvailable(used, targetId, index) &&
              // Away from an end the body means its side, unless it has no other place.
              (!sides || !isStackEnd(target.type, index) || stackHold(placing, target.type, index) === 'none')
        )
        .map(onNode)
        .sort((a, b) => a.distance - b.distance);
    if (!free.length) {
      refusePlacement('この部品の接続点はすべて使用済みです', hit?.point);
      return;
    }
    // Among the nodes about as near as the nearest, one whose declared profile matches comes first.
    const reach = free[0].distance * 1.5 + 0.1,
      best =
        free.find(
          c =>
            c.distance <= reach &&
            c.ownNode >= 0 &&
            attachmentFit(target.type, c.index, placing, c.ownNode) === 'matched'
        ) ?? free[0];
    if (!PARTS[target.type].attachmentNodes && best.index > 1 && mountsBySurface(placing)) {
      // A side node is a snap point on the skin: the part mounts there as it does on the surface.
      const pose = surfaceHitPose(
        placing,
        surfaceParent(target.type, root),
        best.point,
        best.normal,
        bayVertical()
      );
      q.copy(pose.q);
      pos.copy(pose.pos);
      attachment = {mode: 'surface'};
    } else {
      if (best.ownNode < 0) {
        refusePlacement('この部品には、ここに合う接続点がありません', best.point);
        return;
      }
      q.copy(best.rotation);
      pos.copy(best.point).sub(best.anchor.applyQuaternion(q));
      attachment = {mode: 'node', parentNode: best.index, ownNode: best.ownNode};
    }
  } else if (hit && kind === 'surface') {
    // The interpolated normal already faces the ray; the flat facet normal would skew the part.
    const local = hit.normal ?? hit.face?.normal;
    if (!local) throw Error('取付面の向きが分かりません');
    const pose = surfaceHitPose(
      state.placing,
      surfaceParent(partById(state.parts, hit.id).type, hit.root),
      hit.point,
      local.clone().transformDirection(hit.object.matrixWorld),
      bayVertical()
    );
    q.copy(pose.q);
    pos.copy(pose.pos);
  } else if (kind !== 'free' && state.parts.some(p => !state.movingBranch?.ids.has(p.id))) {
    // Nothing of the craft here: the part would hang in the air. It follows the pointer, and stays in hand.
    const {camera, controls} = sceneCore(),
      facing = new T.Plane().setFromNormalAndCoplanarPoint(
        camera.getWorldDirection(new T.Vector3()),
        controls.target
      ),
      at = raycaster.ray.intersectPlane(facing, new T.Vector3());
    shape.quaternion.copy(q);
    refusePlacement(
      kind === 'node'
        ? 'ここには付きません · 青い丸（接続点）に近づけてください'
        : 'ここには付きません · 機体の表面に重ねてください',
      at
    );
    return;
  } else if (kind !== 'free') {
    // The first part hangs over the middle of the floor, with room below for the rest of the craft.
    const d = PARTS[state.placing],
      size = new T.Vector3(...d.size).applyQuaternion(q);
    pos.y = state.workshopFloor + Math.abs(size.y) / 2 + (horizontal ? FIRST_HEIGHT.sph : FIRST_HEIGHT.vab);
    parent = null;
  } else {
    const plane = new T.Plane(new T.Vector3(0, 1, 0), -state.workshopFloor);
    if (!raycaster.ray.intersectPlane(plane, pos)) return;
    pos.y =
      state.workshopFloor +
      (horizontal ? PARTS[state.placing].size[2] / 2 : PARTS[state.placing].size[1] / 2);
    parent = state.movingBranch ? state.movingBranch.parent : state.selected || state.parts[0]?.id || null;
    if ($('#snap', 'input').checked) pos.divideScalar(0.25).round().multiplyScalar(0.25);
    if (state.branchDraft) {
      shape.position.set(0, 0, 0);
      shape.quaternion.copy(q);
      shape.updateMatrixWorld(true);
      pos.y = state.workshopFloor - new T.Box3().setFromObject(shape).min.y;
    }
  }
  shape.position.copy(pos);
  shape.quaternion.copy(q);
  shape.visible = true;
  refusal = '';
  state.pendingPose = {pos, q, parent, attachment};
  const target = state.parts.find(p => p.id === parent),
    joint =
      target &&
      attachment.mode === 'node' &&
      attachment.parentNode !== undefined &&
      attachment.ownNode !== undefined
        ? ([target.type, attachment.parentNode, state.placing, attachment.ownNode] as const)
        : null,
    sizeLabel = joint ? attachmentSizeLabel(...joint) : '',
    mismatch = !!joint && attachmentMismatch(...joint);
  tintGhost(shape, mismatch ? 'mismatch' : 'fits');
  placementHint(
    placementSubject() +
      ' · ' +
      placementWhere(state.pendingPose) +
      (sizeLabel ? ' · ' + (mismatch ? '⚠ ' : '') + sizeLabel : '')
  );
}
/** Where the shown pose puts the part, for the hint. */
function placementWhere(pose: NonNullable<typeof state.pendingPose>): string {
  if (!state.parts.length) return '最初の部品';
  const where = attachedWhere(pose);
  return where ? WHERE[where][0] : attachmentModeLabel(pose.attachment.mode);
}
function place() {
  if (!state.pendingPose) {
    if (refusal) notify(refusal);
    return;
  }
  if (state.branchDraft) {
    try {
      if (state.movingBranch && snapshot() !== state.movingBranch.before)
        throw Error('設計が変更されています。Escで取消してから付け替え直してください');
      const moved = state.movingBranch,
        moving = !!moved,
        rotation = new T.Euler().setFromQuaternion(state.pendingPose.q),
        pose = {
          position: state.pendingPose.pos.toArray(),
          rotation: [rotation.x, rotation.y, rotation.z],
          parent: state.pendingPose.parent,
          attachment: state.pendingPose.attachment
        },
        result = moved
          ? moveBranch(state.parts, moved.id, pose)
          : placeBranch(state.parts, state.branchDraft, pose);
      checkpoint();
      state.parts = result.parts;
      state.selected = result.rootId;
      cancelPlacement();
      hooks.rebuild();
      notify(result.count + '部品の枝を' + (moving ? '付け替えました' : '複製しました'));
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
    clash = overlapping(created) ? ' · ⚠ 他の部品と重なっています' : '';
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
  showNodes();
  notify(
    PARTS[type].name +
      ' ×' +
      created.length +
      (first ? ' を置きました' : where ? WHERE[where][1] : ' を離して置きました') +
      size +
      clash
  );
  if (first) {
    // The first part stands: the hand is empty again, and the hint with it. A craft needs one of it.
    cancelPlacement();
    // The whole height from the floor stays in view: the next parts go below and above this one.
    const [x, y, z] = created[0].p,
      reach = Math.max(...PARTS[type].size) / 2;
    frame(
      new T.Box3(
        new T.Vector3(x - reach, state.workshopFloor, z - reach),
        new T.Vector3(x + reach, y + reach + 1.5, z + reach)
      )
    );
  }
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
  const placement = $('#placement', 'div'),
    action = touchTaps.tap(e.clientX, e.clientY, camera.matrixWorld.elements, () => {
      posePlacement(e);
      return placementTarget();
    });
  delete placement.dataset.touchPreview;
  if (action === 'preview') {
    placement.dataset.touchPreview = state.pendingPose?.attachment.mode ?? '';
    placementLabel().textContent = placementSubject() + ' · もう一度タップで確定';
  } else if (action === 'commit') {
    place();
    // Still placing (a single part): hide the ghost until the next preview tap.
    if (state.placing && state.ghost) {
      state.ghost.visible = false;
      state.pendingPose = null;
      clearTouchPreview();
      placementHint(placementSubject());
    }
  }
}
function branchGhost(branch: PartBranch) {
  const group = new T.Group(),
    preview = placeBranch([], branch, {position: [0, 0, 0], rotation: [0, 0, 0]});
  for (const p of preview.parts) {
    const model = cloneModel(p.type);
    model.position.fromArray(p.p);
    model.rotation.set(...p.r);
    group.add(model);
  }
  return group;
}
export function wirePlacement() {
  const {canvas} = sceneCore();
  const {gizmo} = editorMarkers();
  canvas.addEventListener('pointerdown', e => {
    state.pointerDown = {x: e.clientX, y: e.clientY, button: e.button, wasGizmo: !!gizmo.axis};
  });
  // A left drag that starts on empty space turns the view (scene.ts asks as the button goes down).
  setEmptyPressTest(e => {
    if (e.pointerType === 'touch' || state.atCenter) return false;
    pointer(e);
    return workshopEmptyPress({
      button: e.button,
      placing: !!state.placing,
      onGizmo: !!gizmo.axis || gizmo.dragging,
      onPart: !!hitPart()
    });
  });
  wireTouchGizmoSize(gizmo);
  // A finger drag rotates the camera; on touch the ghost moves by taps only (touchPlace).
  canvas.addEventListener('pointermove', e => {
    if (!state.flight && e.pointerType !== 'touch') posePlacement(e);
  });
  canvas.addEventListener('pointerup', e => {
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
      posePlacement(e);
      place();
    } else {
      pointer(e);
      const hit = hitPart()?.id ?? null;
      if (!paintClick(hit)) hooks.select(hit);
    }
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
}
