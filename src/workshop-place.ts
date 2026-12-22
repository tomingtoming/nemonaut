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
const nodeMarkerMaterial = () =>
  new T.MeshBasicMaterial({color: '#8ff2ea', transparent: true, opacity: 0.9, depthTest: false});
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
      const m = new T.Mesh(new T.SphereGeometry(0.085, 12, 8), nodeMarkerMaterial());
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
const MISMATCH_TINT = new T.Color('#ff9a2e');
/** Tints the ghost amber while its joint joins two different declared profiles. */
function tintGhost(ghost: T.Object3D, mismatch: boolean) {
  if (ghost.userData.mismatch === mismatch) return;
  ghost.userData.mismatch = mismatch;
  ghost.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!(m instanceof T.MeshStandardMaterial)) continue;
      const base: unknown = m.userData.ghostColor;
      if (!(base instanceof T.Color)) m.userData.ghostColor = m.color.clone();
      const color = m.userData.ghostColor;
      if (color instanceof T.Color) m.color.copy(color).lerp(MISMATCH_TINT, mismatch ? 0.75 : 0);
      m.emissive.copy(MISMATCH_TINT).multiplyScalar(mismatch ? 0.35 : 0);
    }
  });
}
/** The horizontal bay's up axis, along which running gear hangs; a rocket in the vertical bay has none. */
const bayVertical = () => (state.bayMode === 'sph' ? new T.Vector3(0, 1, 0) : undefined);
function surfaceParent(type: string, root: T.Object3D): SurfaceParent {
  return {type, position: root.position, rotation: root.quaternion};
}
function rejectNodePlacement(message: string) {
  state.pendingPose = null;
  if (!state.ghost) throw Error('配置中の部品がありません');
  state.ghost.visible = false;
  placementLabel().textContent = touchUi() ? message : message + ' ';
}
function posePlacement(e: PointerEvent) {
  if (!state.placing) return;
  const shape = state.ghost;
  if (!shape) throw Error('配置中の部品がありません');
  pointer(e);
  const kind = $('#attach', 'select').value,
    hit = hitPart(kind === 'surface');
  if (state.movingBranch && !hit && (kind === 'node' || kind === 'surface')) {
    state.pendingPose = null;
    shape.visible = false;
    return;
  }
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
  } else if (hit && kind === 'node') {
    const used = occupiedNodes(state.parts.filter(p => !state.movingBranch?.ids.has(p.id))),
      target = partById(state.parts, hit.id),
      internal = state.branchDraft ? occupiedNodes(state.branchDraft.parts) : new Map(),
      placing = state.placing,
      rootId = state.branchDraft?.rootId;
    hit.root.updateWorldMatrix(true, false);
    /** The pose on one free node of the target: the own node that faces it, or null when none does. */
    const onNode = (index: number) => {
      const n = nodes(target.type)[index],
        point = hit.root.localToWorld(new T.Vector3(...nodePoint(n))),
        normal = new T.Vector3(...nodeAxis(n)).transformDirection(hit.root.matrixWorld),
        rotation = nodePlacementRotation(placing, normal, hit.root.quaternion),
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
        distance: point.distanceTo(hit.point)
      };
    };
    const free = nodes(target.type)
      .map((_, index) => index)
      .filter(index => nodeAvailable(used, hit.id, index))
      .map(onNode)
      .sort((a, b) => a.distance - b.distance);
    if (!free.length) {
      rejectNodePlacement('この部品の接続点はすべて使用済みです');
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
        surfaceParent(target.type, hit.root),
        best.point,
        best.normal,
        bayVertical()
      );
      q.copy(pose.q);
      pos.copy(pose.pos);
      attachment = {mode: 'surface'};
    } else {
      if (best.ownNode < 0) {
        rejectNodePlacement('取出した枝の取付側に空いた接続点がありません');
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
  tintGhost(shape, mismatch);
  placementHint(
    placementSubject() +
      ' · ' +
      attachmentModeLabel(attachment.mode) +
      (sizeLabel ? ' · ' + (mismatch ? '⚠ ' : '') + sizeLabel : '')
  );
}
function place() {
  if (!state.pendingPose) return;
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
  notify(`${PARTS[type].name} ×${created.length} を取り付けました`);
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
