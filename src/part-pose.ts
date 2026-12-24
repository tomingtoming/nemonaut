// Where a part stands, by hand and to the centimetre: the arrow keys move the selected one (nudge.ts), and the fields of
// its window show the place along named axes, with buttons that turn it. One change is one step for the undo, which joins
// those that go on (workshop-undo.ts). No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import type {FlightPart} from './core.js';
import {releasedAttachments} from './attachment-nodes.js';
import {NUDGE, AXIS_NAMES, nudgeOf} from './nudge.js';
import {partRotation} from './part-frame.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {partName} from './shape-names.js';
import {sceneCore} from './scene.js';
import {errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';

/** Gives a part a pose, with its symmetric fellows; false where it cannot. */
function pose(p: FlightPart, position: readonly number[], q: T.Quaternion, linked: boolean): boolean {
  const e = new T.Euler().setFromQuaternion(q);
  try {
    const next = editSymmetryPose(
        state.parts,
        p.id,
        {position: [...position], rotation: [e.x, e.y, e.z]},
        linked
      ),
      loose = releasedAttachments(state.parts, next);
    checkpoint();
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
  if (pose(p, at, partRotation(p), state.linkSymmetry))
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
  note.textContent = '矢印キー 5 cm · Shift 1 cm · Ctrl 25 cm · PageUp / PageDown 高さ';
  element.append(note);
  update();
  return {element, update};
}
