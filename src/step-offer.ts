// After a body was made thicker as a whole a step may stand at its ends. What closes it is offered right there, as two buttons
// beside the joint (on a phone under the craft): an adapter between the two, or the rest of the row as thick. Nothing is asked and nothing has to be put
// away: with the selection the offer goes. No import-time side effects.
import {Vector3} from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import type {FlightPart} from './core.js';
import {evenOut, newSteps} from './girth.js';
import {toScreen} from './handle-layer.js';
import {adapterFor, insertBetween, jointAt} from './insert-between.js';
import {nodePose} from './attachment-nodes.js';
import {sceneCore} from './scene.js';
import {SHAPE_CARDS} from './shape-cards.js';
import type {BodyEnd} from './shape.js';
import {errorMessage, notify} from './ui-common.js';
import {painting} from './workshop-paint.js';
import {recentView} from './workshop-free-view.js';
import {checkpoint} from './workshop-undo.js';

let before: readonly FlightPart[] = [],
  on = '',
  seen: readonly FlightPart[] | null = null,
  steps: ReturnType<typeof newSteps> = [];
const tags = new Map<BodyEnd, HTMLElement>();
/** A pull on the whole girth of a body has been kept. */
export function offerSteps(was: readonly FlightPart[], id: string): void {
  before = was;
  on = id;
  seen = null;
}
const drop = () => {
  if (!on && !tags.size) return;
  on = '';
  before = [];
  seen = null;
  steps = [];
  for (const tag of tags.values()) tag.remove();
  tags.clear();
};
function change(make: () => FlightPart[], word: string) {
  try {
    const next = make();
    checkpoint();
    state.parts = next;
    hooks.rebuild();
    notify(word + ' · Ctrl+Z で戻せます');
  } catch (e) {
    notify(errorMessage(e));
  }
}
function adapt(id: string, end: BodyEnd) {
  const joint = jointAt(state.parts, id, end === 'front' ? 0 : 1),
    card = SHAPE_CARDS.find(c => c.id === 'adapter'),
    made = joint && card && adapterFor(state.parts, joint, card.shape, card.type);
  if (joint && made)
    change(
      () => insertBetween(state.parts, joint, made, {linked: state.linkSymmetry}).parts,
      'つなぎを入れました'
    );
}
function tagFor(end: BodyEnd, even: boolean): HTMLElement {
  const known = tags.get(end);
  if (known) return known;
  const tag = document.createElement('div'),
    add = (text: string, title: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = title;
      b.onclick = run;
      tag.append(b);
    };
  tag.className = 'stepOffer';
  add('＋ つなぎを入れる', '太さの段差に、両側に合わせた円すいを入れます', () => adapt(on, end));
  if (even)
    add('となりも同じ太さに', 'この先につづく胴体の太さも、同じ割合で変えます', () => {
      const id = on;
      change(() => evenOut(state.parts, id, end, {linked: state.linkSymmetry}), 'となりの太さをそろえました');
    });
  sceneCore().viewport.append(tag);
  tags.set(end, tag);
  return tag;
}
/** Every frame of the workshop. */
export function updateStepOffer(): void {
  if (!on) return;
  if (
    state.flight ||
    state.atCenter ||
    state.placing ||
    state.mode !== 'select' ||
    painting() ||
    state.selected !== on
  ) {
    drop();
    return;
  }
  if (seen !== state.parts) {
    seen = state.parts;
    steps = newSteps(before, state.parts, on);
    for (const [end, tag] of tags)
      if (!steps.some(s => s.end === end)) {
        tag.remove();
        tags.delete(end);
      }
    if (!steps.length) {
      drop();
      return;
    }
  }
  const p = state.parts.find(q => q.id === on);
  if (!p) return;
  const tagged = steps.map(({end, even}) => ({
    tag: tagFor(end, even),
    at: nodePose(p, end === 'front' ? 0 : 1).position,
    wide: p.shape?.kind === 'body' || p.shape?.kind === 'shell' ? p.shape[end].w / 2 : 0
  }));
  if (document.body.classList.contains('touch')) atThumb(p, tagged);
  else besideJoint(tagged);
}
interface Tagged {
  tag: HTMLElement;
  at: Vector3;
  wide: number;
}
function besideJoint(tagged: readonly Tagged[]) {
  const {canvas, camera} = sceneCore(),
    room = canvas.clientWidth - recentView().right;
  for (const {tag, at, wide} of tagged) {
    const s = toScreen(at),
      px =
        (wide * canvas.clientHeight) /
        (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(at)),
      x = Math.min(s.x + px + 44, room - tag.offsetWidth - 8);
    tag.hidden = !s.ahead;
    tag.style.transform = `translate(${x.toFixed(1)}px,${(s.y - tag.offsetHeight / 2).toFixed(1)}px)`;
  }
}
/** On a phone the stages and the grips stand beside the craft: the offer lies under it, a row for each step. */
function atThumb(p: FlightPart, tagged: readonly Tagged[]) {
  const {viewport} = sceneCore(),
    {left, right, bottom} = recentView(),
    middle = toScreen(new Vector3(...p.p));
  let y = viewport.clientHeight - bottom - 6;
  // The lower joint's row is the lower one.
  for (const {tag, at} of [...tagged].sort((a, b) => toScreen(b.at).y - toScreen(a.at).y)) {
    const s = toScreen(at),
      dx = s.x - middle.x,
      dy = s.y - middle.y,
      way = Math.abs(dy) > Math.abs(dx) ? (dy < 0 ? '↑' : '↓') : dx < 0 ? '←' : '→';
    // Which of two steps a row is for: where it lies from the middle of the body.
    if (tagged.length > 1) tag.dataset.way = way;
    else delete tag.dataset.way;
    tag.hidden = document.body.classList.contains('sheet-open');
    tag.style.width = viewport.clientWidth - left - right + 'px';
    y -= tag.offsetHeight + 4;
    tag.style.transform = `translate(${left}px,${y.toFixed(1)}px)`;
  }
}
