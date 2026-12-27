// Where a part stands, by hand and to the centimetre: the arrow keys move the selected one (nudge.ts), and the fields of
// its window show the place along named axes, with buttons that turn it. One change is one step for the undo; a series of
// arrow keys is one together (undo-history.ts). No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import type {FlightPart} from './core.js';
import {releasedAttachments} from './attachment-nodes.js';
import {NUDGE, AXIS_NAMES, nudgeOf} from './nudge.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {nodePose} from './attachment-nodes.js';
import {nodes, spec} from './catalog.js';
import {isTurnKey, turnOf, turnStep, turnedWords} from './smart-snap.js';
import {definitionMount} from './surface-mount.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {uprightInMiddle} from './middle-fin.js';
import {partName} from './shape-names.js';
import {objects, sceneCore} from './scene.js';
import {errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';

/** Gives a part a pose, with its symmetric fellows; false where it cannot. */
function pose(
  p: FlightPart,
  position: readonly number[],
  q: T.Quaternion,
  linked: boolean,
  /** Presses of the same keys on the same part are one step for the undo. */
  series: string | null = null
): boolean {
  const e = new T.Euler().setFromQuaternion(q);
  try {
    const next = editSymmetryPose(
        state.parts,
        p.id,
        {position: [...position], rotation: [e.x, e.y, e.z]},
        linked
      ),
      loose = releasedAttachments(state.parts, next);
    checkpoint(series);
    state.parts = next;
    hooks.rebuild();
    if (loose) notify(loose + ' 部品が、付いていた端から離れました（つかんで端に近づけると、また付きます）');
    return true;
  } catch (e) {
    notify(errorMessage(e));
    return false;
  }
}
const chosen = () => state.parts.find(p => p.id === state.selected);
/** Way of the presses not yet carried out: a held key comes faster than a craft is drawn. */
let due: {id: string; by: T.Vector3} | null = null;
const PACE = 60;
function carryOut() {
  const {id, by} = due ?? {id: '', by: new T.Vector3()},
    p = state.parts.find(q => q.id === id);
  due = null;
  if (!p) return;
  const at = p.p.map((v, i) => Math.round((v + by.getComponent(i)) * 1000) / 1000),
    axis = ([0, 1, 2] as const).find(i => by.getComponent(i)) ?? 0;
  if (pose(p, at, partRotation(p), state.linkSymmetry, 'nudge ' + p.id))
    notify('「' + partName(p) + '」 ' + AXIS_NAMES[axis] + ' ' + at[axis].toFixed(2) + ' m');
}
/** A key on the selected part; false: it means nothing here. */
export function nudgeSelected(e: {
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean {
  const p = chosen();
  if (!p || state.flight || state.atCenter || state.placing) return false;
  const {camera} = sceneCore(),
    move = nudgeOf(
      e.code,
      new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
      camera.getWorldDirection(new T.Vector3())
    );
  if (!move) return false;
  if (due && due.id !== p.id) carryOut();
  if (!due) {
    due = {id: p.id, by: new T.Vector3()};
    setTimeout(carryOut, PACE);
  }
  const step = e.ctrlKey || e.metaKey ? NUDGE.coarse : e.shiftKey ? NUDGE.fine : NUDGE.plain;
  due.by.setComponent(move.axis, due.by.getComponent(move.axis) + move.sign * step);
  return true;
}

/** What the turning keys have added up on the part that is being turned. */
let turning: {id: string; parts: readonly FlightPart[]; by: number[]} | null = null;
/** Where a part is held: its end on the other's end, or the foot it stands on the skin with. */
function heldAt(p: FlightPart): T.Vector3 {
  const own = p.attachment?.mode === 'node' ? p.attachment.ownNode : undefined;
  return own === undefined || !nodes(p)[own]
    ? partPointToVessel(p, definitionMount(spec(p)).point.toArray())
    : nodePose(p, own).position;
}
/** The keys that turn a part in the hand turn the chosen one too, by the same steps, about where it is held. */
export function turnSelected(code: string, fine: boolean): boolean {
  const p = chosen();
  if (!p?.parent || state.flight || state.atCenter || state.placing || !isTurnKey(code)) return false;
  const {axis, degrees} = turnOf(p, code, fine),
    step = turnStep(p, code, fine),
    at = heldAt(p),
    place = new T.Vector3(...p.p).sub(at).applyQuaternion(step).add(at),
    by = turning?.id === p.id && turning.parts === state.parts ? turning.by : [0, 0, 0];
  if (!pose(p, place.toArray(), step.multiply(partRotation(p)), state.linkSymmetry, 'turn ' + p.id))
    return true;
  by[axis] += degrees;
  turning = {id: p.id, parts: state.parts, by};
  notify('「' + partName(p) + '」を回しました：' + (turnedWords(by) || 'もとの向き'));
  return true;
}
/** A tail fin that stands beside the middle or leans: where it would stand upright, else null. */
const middleFor = (p: FlightPart) =>
  state.bayMode === 'sph' && p.parent
    ? uprightInMiddle(
        p,
        state.parts.find(q => q.id === p.parent),
        objects.get(p.parent)
      )
    : null;
export function standsAside(id: string): boolean {
  const p = state.parts.find(q => q.id === id);
  return !!p && !!middleFor(p);
}
/** Sets it there, with its rudder and all that is on it. */
export function standInMiddle(id: string): void {
  const p = state.parts.find(q => q.id === id),
    to = p && middleFor(p);
  if (p && to && pose(p, to.pos.toArray(), to.q, false))
    notify('「' + partName(p) + '」を中央にまっすぐ立てました（Ctrl+Z で戻せます）');
}
export interface PosePanel {
  element: HTMLElement;
  update(): void;
}
/** What the turning buttons turn about, seen from the pilot's seat; a rocket's nose is up. */
const TURNS: readonly (readonly [string, string, T.Vector3Tuple])[] = [
  ['横に傾ける', '前後の軸のまわりに回します', [0, 0, 1]],
  ['前後に傾ける', '左右の軸のまわりに回します', [1, 0, 0]],
  ['向きを変える', '上下の軸のまわりに回します', [0, 1, 0]]
];
export function mountPose(id: string, linked: () => boolean): PosePanel {
  const element = document.createElement('section'),
    find = () => state.parts.find(p => p.id === id),
    fields: HTMLInputElement[] = [],
    head = document.createElement('b'),
    places = document.createElement('div'),
    note = document.createElement('small');
  element.className = 'partPose';
  head.textContent = '位置と向き';
  places.className = 'posePlaces';
  const update = () => {
    const p = find();
    if (!p) return;
    for (const [i, field] of fields.entries())
      if (document.activeElement !== field) field.value = p.p[i].toFixed(2);
  };
  for (const [i, name] of AXIS_NAMES.entries()) {
    const label = document.createElement('label'),
      text = document.createElement('span'),
      field = document.createElement('input');
    text.textContent = name + ' m';
    field.type = 'number';
    field.step = String(NUDGE.plain);
    field.onchange = () => {
      const p = find(),
        v = Number(field.value);
      if (!p) return;
      if (!field.value.trim() || !Number.isFinite(v) || Math.abs(v) > 1000) {
        field.value = p.p[i].toFixed(2);
        notify('読めない数字なので、もとの値にもどしました');
        return;
      }
      if (v.toFixed(2) === p.p[i].toFixed(2)) return;
      pose(
        p,
        p.p.map((old, k) => (k === i ? v : old)),
        partRotation(p),
        linked()
      );
      update();
    };
    field.onkeydown = e => {
      if (e.key === 'Enter') field.blur();
    };
    fields.push(field);
    label.append(text, field);
    places.append(label);
  }
  element.append(head, places);
  for (const [name, title, axis] of TURNS) {
    const row = document.createElement('div'),
      text = document.createElement('span');
    row.className = 'poseTurn';
    row.title = title;
    text.textContent = name;
    row.append(text);
    for (const degrees of [-15, -1, 1, 15]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = (degrees > 0 ? '+' : '−') + Math.abs(degrees) + '°';
      b.setAttribute('aria-label', name + ' ' + b.textContent);
      b.onclick = () => {
        const p = find(),
          turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(...axis), (degrees * Math.PI) / 180);
        if (p) pose(p, p.p, turn.multiply(partRotation(p)), linked());
      };
      row.append(b);
    }
    element.append(row);
  }
  note.className = 'poseKeys';
  note.textContent =
    '矢印キー 5 cm · Shift 1 cm · Ctrl 25 cm · PageUp / PageDown 高さ · W S A D Q E で回す（Shift で細かく）';
  element.append(note);
  update();
  return {element, update};
}
