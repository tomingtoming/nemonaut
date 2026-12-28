// A craft that was whole in the picture and has grown out of it is brought back into it: after a pull at a tank, an exchange,
// a part put on. Whoever has come nearer on purpose is left there. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {sceneCore} from './scene.js';
import {recentView} from './workshop-free-view.js';
import {frameCraft} from './workshop-view.js';

const LOOK = 250,
  /** Pixels by which it may reach under the edge of the free picture. */
  EDGE = 6;
let lookedAt = 0,
  seen: unknown = null,
  before: {whole: boolean; size: number} | null = null,
  pressed = false,
  wired = false;
const box = new T.Box3(),
  corner = new T.Vector3();
function now(): {whole: boolean; size: number} {
  const {camera, canvas, craftRoot} = sceneCore(),
    {left, right, top, bottom} = recentView(),
    [w, h] = [canvas.clientWidth, canvas.clientHeight];
  box.setFromObject(craftRoot);
  let whole = !box.isEmpty();
  for (let i = 0; whole && i < 8; i++) {
    corner
      .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      .project(camera);
    const x = ((corner.x + 1) / 2) * w,
      y = ((1 - corner.y) / 2) * h;
    whole = x > left - EDGE && x < w - right + EDGE && y > top - EDGE && y < h - bottom + EDGE;
  }
  return {whole, size: box.isEmpty() ? 0 : box.getSize(corner).length()};
}
/** Every frame of the hall. */
export function keepWhole(): void {
  if (!wired) {
    wired = true;
    window.addEventListener('pointerdown', () => (pressed = true), true);
    for (const type of ['pointerup', 'pointercancel'])
      window.addEventListener(type, () => (pressed = false), true);
  }
  if (state.flight || state.atCenter) {
    before = null;
    return;
  }
  const at = performance.now();
  if (pressed || state.placing || at - lookedAt < LOOK) return;
  lookedAt = at;
  const is = now();
  if (seen !== state.parts && before?.whole && !is.whole && is.size > before.size * 1.005) frameCraft();
  seen = state.parts;
  before = is;
}
