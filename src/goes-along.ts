// What goes with the chosen part when it is deleted or taken off: its outline in a quieter colour round every such part, and
// the number in words, before anything is pressed. No import-time side effects.
import * as T from 'three';
import {deleteKey} from './hall-keys.js';
import {state} from './app-state.js';
import {descendants} from './core.js';
import {PartOutline} from './part-outline.js';
import {objects, sceneCore} from './scene.js';
import {symmetryTargets} from './symmetry.js';
import {symmetrySet} from './symmetry-number.js';
import {setText} from './dom.js';

/** What Delete takes: the whole symmetric set while the link is on, or the part alone; each with all that is on it. */
export const goingSet = (id: string, alone = false): string[] =>
  symmetryTargets(state.parts, id, state.linkSymmetry && !alone).map(p => p.id);
export const goingAlong = (id: string, alone = false): Set<string> =>
  new Set(goingSet(id, alone).flatMap(one => [...descendants(state.parts, one)]));
/** What every button that deletes says. */
export function deleteLabel(id: string): string {
  const {size} = goingAlong(id);
  return size > 1 ? '削除 · ' + size + '部品' : '削除';
}
/** How many of the set Ctrl+C and Ctrl+X take, each with what is on it: all, unless the set has lost its order by hand. */
export const cutCount = (id: string): number =>
  symmetrySet(state.parts, id, state.bayMode) ? goingSet(id).length : 1;
/** More parts than this are told, not outlined: a line round everything says nothing. */
const MOST = 60;
/** Several objects as one, for the outline, which asks for the meshes under an object. */
class Together extends T.Object3D {
  constructor(private readonly those: readonly T.Object3D[]) {
    super();
  }
  updateWorldMatrix(up: boolean, down: boolean) {
    for (const o of this.those) o.updateWorldMatrix(up, down);
  }
  traverse(callback: (o: T.Object3D) => void) {
    for (const o of this.those) o.traverse(callback);
  }
}
let outline: PartOutline | null = null,
  words: HTMLElement | null = null;
export function mountGoesAlong(host: HTMLElement): void {
  words = document.createElement('small');
  words.id = 'goesAlong';
  words.hidden = true;
  host.append(words);
}
export function showGoesAlong(id: string | null): void {
  const part = id !== null && !state.flight && !state.atCenter && state.parts.find(p => p.id === id),
    all = part ? goingAlong(part.id) : new Set<string>(),
    cut = part ? cutCount(part.id) * descendants(state.parts, part.id).size : 0;
  if (words) {
    words.hidden = all.size < 2;
    if (all.size > 1)
      setText(
        words,
        cut === all.size
          ? deleteKey() + ' · Ctrl+X：' + all.size + '部品'
          : deleteKey() + '：' + all.size + '部品 · Ctrl+X：' + cut + '部品'
      );
  }
  const others = [...all].flatMap(other => (other === id ? [] : (objects.get(other) ?? []))),
    shown = others.length > 0 && others.length <= MOST && all.size < state.parts.length;
  if (!shown) {
    if (outline) outline.visible = false;
    return;
  }
  if (!outline) {
    outline = new PartOutline(new T.Object3D(), '#a8623a');
    sceneCore().scene.add(outline);
  }
  outline.visible = true;
  outline.setFromObject(new Together(others));
}
/** For pictures without marks. */
export const alongOutline = (): T.Object3D | null => outline;
