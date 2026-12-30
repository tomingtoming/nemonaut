import {partName} from './shape-names.js';
import * as T from 'three';
import {poseSolarWing} from './solar-wing-visual.js';
import {showGrains} from './light-parts.js';
import {isFolded} from './solar-wings.js';
import {equipmentSwitches, isEquipmentKey} from './part-settings.js';
// Workshop selection and inspector: selecting a part, the edit
// modes with the transform gizmo, the inspector with pose, stage and equipment settings (linked across a
// symmetry group), deleting a branch. app.ts calls wireSelection at the original place. Calls up into app.ts
// through app-hooks. No import-time side effects.
import {selectReference} from './command-frame.js';
import {PARTS, spec, nodes} from './catalog.js';
import {attachmentProfile} from './attachment-profile.js';
import {attachmentProfileLabel, attachmentSizeLabel} from './attachment-label.js';
import {descendants, type FlightPart} from './core.js';
import {occupiedNodes, nodeAvailable, nodeConnection, releasedAttachments} from './attachment-nodes.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {symmetryTargets, editSymmetrySetting, normalizeSymmetry, hasSymmetryGeometry} from './symmetry.js';
import {stagedByHand} from './craft-restage.js';
import {extractBranch} from './assembly-branch.js';
import {assignActionGroup} from './action-groups.js';
import {fuelNetworks} from './resources.js';
import {syncCargoVisual} from './cargo-geometry.js';
import {element, elements} from './dom.js';
import {state, type EditMode} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, $$, dataValue, notify, errorMessage} from './ui-common.js';
import {sceneCore, selectionOverlays, editorMarkers, objects, partObject} from './scene.js';
import {updateWorkshop} from './workshop-bay.js';
import {checkpoint} from './workshop-undo.js';
import {mountPose} from './part-pose.js';
import {symmetryField, syncSymmetryBar, twinOffer} from './symmetry-field.js';
import {workshopOverlays, clearInterferenceHighlight, renderAssemblyTree} from './workshop-panels.js';
import {cancelPlacement, beginPlacement, pickUp} from './workshop-place.js';
import {closeCut} from './shape-edit.js';
import {deleteLabel, goingAlong, goingSet, showGoesAlong} from './goes-along.js';
import {wirePaint} from './workshop-paint.js';
export function select(id: string | null) {
  const {gizmo} = editorMarkers();
  const {highlight, clash} = selectionOverlays();
  clearInterferenceHighlight();
  clash.visible = false;
  state.selected = id;
  const o = id === null ? undefined : objects.get(id);
  highlight.visible = !!o && !state.flight;
  if (o) {
    highlight.setFromObject(o);
    if (state.mode !== 'select' && !state.flight) gizmo.attach(o);
    else gizmo.detach();
  } else gizmo.detach();
  renderInspector();
  renderAssemblyTree();
  syncSymmetryBar();
  showGoesAlong(id);
  hooks.selected(id);
}
export function isEditMode(value: string): value is EditMode {
  return value === 'select' || value === 'translate' || value === 'rotate';
}
export function setMode(next: EditMode) {
  const {gizmo} = editorMarkers();
  state.mode = next;
  cancelPlacement();
  $$('[data-mode]', 'button').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
  if (state.mode !== 'select') gizmo.setMode(state.mode);
  select(state.selected);
}
function renderInspector() {
  const {fuelOverlay} = workshopOverlays();
  fuelOverlay.clear();
  const p = state.parts.find(p => p.id === state.selected),
    root = $('#selection', 'div');
  $('#inspector', 'aside').classList.toggle('partShown', !!p);
  if (!p) {
    root.innerHTML = '<p class="muted">機体の部品をクリックすると<br>ここで細かく変えられます。</p>';
    return;
  }
  const d = spec(p),
    group = symmetryTargets(state.parts, p.id),
    connection = nodeConnection(state.parts, p),
    usedNodes = occupiedNodes(state.parts),
    openNodes = nodes(p).filter((_, i) => nodeAvailable(usedNodes, p.id, i)).length;
  const parent = state.parts.find(part => part.id === p.parent),
    fitLabel =
      connection && parent ? attachmentSizeLabel(parent, connection.parentNode, p, connection.ownNode) : '',
    endLabels = [0, 1]
      .map(i => {
        // A part may declare fewer than two nodes (a fairing half has one).
        const profile = nodes(p)[i] ? attachmentProfile(p, i) : null;
        return profile ? (i === 0 ? '+Y' : '−Y') + ' ' + attachmentProfileLabel(profile) + ' m' : '';
      })
      .filter(Boolean)
      .join(' · ');
  root.innerHTML = `<div class="parttitle"><b>${partName(p)}</b><small>${d.code}</small></div><p class="desc">${d.desc}</p>${endLabels ? `<p class="muted" data-stack-diameters>${endLabels}</p>` : ''}<p class="muted">付けられる所：${openNodes} / ${nodes(p).length} 空き${fitLabel ? ` · つなぎ目 ${fitLabel}` : ''}</p>${group.length > 1 ? `<label class="field">対称 ${group.length} 部品を連動<input id="linkSymmetry" type="checkbox" ${state.linkSymmetry ? 'checked' : ''}></label><p class="muted">${hasSymmetryGeometry(state.parts, p.id) ? '位置・回転・作動段・装備設定を連動。子部品も追従します。' : 'この旧グループは作動段・装備設定のみ連動。位置・回転は個別です。'}</p>` : ''}${equipmentSwitches
    .filter(({capability}) => d[capability])
    .map(
      ({key, label, keys}) =>
        `<label class="field">${keys ? keys + ' ' : ''}${label}<input type="checkbox" data-operation="${key}" ${p[key] !== false ? 'checked' : ''}></label>`
    )
    .join(
      ''
    )}<label class="field">作動ステージ<select id="partStage">${Array.from({length: 10}, (_, i) => `<option value="${i}" ${p.stage === i ? 'selected' : ''}>${String(i).padStart(2, '0')}</option>`).join('')}</select></label><div class="actions"><button id="duplicate">同じ部品をもう1つ</button><button id="duplicateBranch">付いている部品ごと複製</button><button id="moveBranch">外して付けなおす</button><button id="shelveBranch">棚にしまう</button><button id="deletePart" class="danger">${deleteLabel(p.id)}</button>${goingSet(p.id).length > 1 ? '<button id="deleteOne" class="danger">この1つだけ削除</button>' : ''}</div>`;
  // (Lane U: the number of a set that is on the craft already.)
  const number = symmetryField(p.id);
  if (number) element(root, '.actions', 'div').before(number);
  const twins = state.linkSymmetry ? twinOffer(p.id) : null;
  if (twins) element(root, '.actions', 'div').before(twins);
  element(root, '.actions', 'div').before(mountPose(p.id, () => state.linkSymmetry).element);
  const feed = fuelNetworks(state.parts).network.get(p.id);
  if (feed && (feed.engines.length || feed.tanks.length)) {
    const button = document.createElement('button');
    button.id = 'fuelNetwork';
    button.className = 'wide';
    button.textContent = '燃料系統 · ' + feed.tanks.length + 'タンク / ' + feed.engines.length + '基';
    button.setAttribute('aria-pressed', 'false');
    button.title = '水色：タンク · 橙：エンジン · 緑：接続';
    button.onclick = () => {
      const active = button.getAttribute('aria-pressed') !== 'true';
      fuelOverlay.clear();
      if (active) fuelOverlay.show(state.parts, p.id, objects);
      button.setAttribute('aria-pressed', String(active));
    };
    element(root, '.parttitle', 'div').after(button);
  }
  const linked = root.querySelector('#linkSymmetry');
  if (linked instanceof HTMLInputElement)
    linked.onchange = () => {
      state.linkSymmetry = linked.checked;
      renderInspector();
    };
  elements(root, '[data-operation]', 'input').forEach(el => {
    const operation = dataValue(el, 'operation');
    if (!isEquipmentKey(operation)) throw Error('不明な装備設定です: ' + operation);
    const targets = symmetryTargets(state.parts, p.id, state.linkSymmetry);
    el.indeterminate = targets.some(q => (q[operation] !== false) !== (p[operation] !== false));
    el.onchange = () => applySetting(operation, el.checked);
  });
  if (symmetryTargets(state.parts, p.id, state.linkSymmetry).some(q => q.stage !== p.stage))
    $('#partStage', 'select').insertAdjacentHTML('afterend', '<small>段が混在</small>');
  $('#partStage', 'select').onchange = () => {
    // (Lane E: a stage chosen by hand is not moved again when halves come together.)
    stagedByHand(symmetryTargets(state.parts, p.id, state.linkSymmetry).map(q => q.id));
    applySetting('stage', +$('#partStage', 'select').value);
  };
  $('#duplicate', 'button').onclick = () => beginPlacement({type: p.type, shape: p.shape});
  $('#duplicateBranch', 'button').onclick = () => {
    pickUp(p.id, true);
  };
  $('#shelveBranch', 'button').onclick = () => shelvePart(p.id);
  $('#moveBranch', 'button').onclick = () => {
    pickUp(p.id, false);
  };
  $('#deletePart', 'button').onclick = () => deleteSelected();
  const one = root.querySelector('#deleteOne');
  if (one instanceof HTMLButtonElement) one.onclick = () => deleteSelected(true);
}
/** Says so when an edit moved node-mounted parts off their joints (they become free attachments). */
function notifyReleased(before: readonly FlightPart[], after: readonly FlightPart[]) {
  const count = releasedAttachments(before, after);
  if (count) notify(count + ' 部品が、付いていた端から離れました（つかんで端に近づけると、また付きます）');
}
function dragPose() {
  if (!state.selected) throw Error('部品が選択されていません');
  const o = partObject(state.selected);
  return {position: o.position.toArray(), rotation: [o.rotation.x, o.rotation.y, o.rotation.z]};
}
export function applySetting(
  key: string,
  value: boolean | number,
  id = state.selected,
  linked = state.linkSymmetry
) {
  if (state.flight || state.atCenter) return;
  try {
    if (id === null) throw Error('部品が選択されていません');
    const next =
      key === 'referenceDirection'
        ? structuredClone(state.parts)
        : editSymmetrySetting(state.parts, id, key, value, linked);
    if (key === 'referenceDirection') selectReference(next, id, Number(value), PARTS);
    checkpoint();
    state.parts = next;
    if (key === 'cargoOpen')
      for (const p of state.parts) {
        const o = objects.get(p.id);
        if (o) syncCargoVisual(o, p, spec(p));
      }
    if (key === 'fuelLoad') for (const p of state.parts) showGrains(objects.get(p.id), p.fuelLoad ?? 1);
    if (key === 'solarOpen')
      for (const p of state.parts) {
        const wing: unknown = objects.get(p.id)?.userData.solarWing;
        if (wing instanceof T.Object3D) poseSolarWing(wing, isFolded(p) ? 0 : 1);
      }
    renderInspector();
    hooks.updateInfo();
    renderAssemblyTree();
  } catch (e) {
    notify(errorMessage(e));
  }
}
/** Gives one operation of a part an action group (null: none), with its symmetric counterparts when linked. */
export function applyActionGroup(id: string, operation: string, group: number | null, linked: boolean) {
  if (state.flight || state.atCenter) return;
  try {
    const next = assignActionGroup(state.parts, id, operation, group, linked);
    checkpoint();
    state.parts = next;
  } catch (e) {
    notify(errorMessage(e));
  }
}
/** Puts a part with everything on it on the shelf; the craft stays as it is. */
export function shelvePart(id: string) {
  try {
    hooks.shelve(extractBranch(state.parts, id));
  } catch (e) {
    notify(errorMessage(e));
  }
}
export function deleteSelected(alone = false) {
  if (!state.selected || state.flight) return;
  // A control surface goes by closing its cut in the wing: it would grow back otherwise.
  if (closeCut(state.selected)) return;
  const set = goingSet(state.selected, alone).length,
    ids = goingAlong(state.selected, alone);
  checkpoint();
  state.parts = normalizeSymmetry(state.parts.filter(p => !ids.has(p.id)));
  for (const p of state.parts)
    if (p.dockPartner !== undefined && ids.has(p.dockPartner)) delete p.dockPartner;
  state.selected = null;
  hooks.rebuild();
  notify((set > 1 ? '対称の ' + set + 'つを外しました · ' : '') + ids.size + ' 部品を取り外しました');
}
/** Escape during a gizmo drag: drop the drag without committing it and put the parts back. */
export function cancelGizmoDrag(): boolean {
  const {gizmo} = editorMarkers();
  if (!gizmo.dragging || !state.saveDrag) return false;
  state.saveDrag = null;
  // Ends the drag as a release would; with saveDrag cleared the release commits nothing.
  gizmo.pointerUp(null);
  hooks.rebuild();
  notify('移動を取り消しました');
  return true;
}
export function wireSelection() {
  // One click on a number takes all of it, ready to be written over.
  document.addEventListener('focusin', e => {
    const field = e.target;
    if (!state.flight && field instanceof HTMLInputElement && field.type === 'number')
      setTimeout(() => field.select());
  });
  wirePaint();
  const {controls} = sceneCore();
  const {gizmo} = editorMarkers();
  const {highlight} = selectionOverlays();
  gizmo.addEventListener('dragging-changed', e => {
    controls.enabled = !e.value;
    if (e.value) {
      state.saveDrag = structuredClone(state.parts);
    } else if (state.saveDrag) {
      try {
        if (!state.selected) throw Error('部品が選択されていません');
        const next = editSymmetryPose(state.saveDrag, state.selected, dragPose(), state.linkSymmetry);
        notifyReleased(state.saveDrag, next);
        checkpoint();
        state.parts = next;
      } catch (error) {
        notify(errorMessage(error));
      }
      state.saveDrag = null;
      hooks.rebuild();
    }
  });
  gizmo.addEventListener('objectChange', () => {
    if (state.saveDrag) {
      try {
        if (!state.selected) throw Error('部品が選択されていません');
        for (const p of editSymmetryPose(state.saveDrag, state.selected, dragPose(), state.linkSymmetry)) {
          if (p.id === state.selected) continue;
          const o = partObject(p.id);
          o.position.fromArray(p.p);
          o.rotation.set(...p.r);
        }
      } catch {}
    }
    highlight.update();
    updateWorkshop();
  });
}
