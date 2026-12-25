// What a carried part is lined up with, drawn over the scene: a thin line for each plane or edge that
// attracted it, and its name beside the pointer. The lines are kept and moved, never made anew per frame.
import * as T from 'three';
import type {SnapMark} from './smart-snap.js';
import {sceneCore} from './scene.js';

const material = new T.MeshBasicMaterial({
  color: '#0fc4e6',
  transparent: true,
  opacity: 1,
  depthTest: false,
  fog: false
});
const faint = material.clone();
faint.opacity = 0.55;
const lines: T.Mesh[] = [],
  /** Width of a line on the screen (px): a rod as thin as that wherever it is. */
  WIDTH = 2.4,
  rod = new T.CylinderGeometry(0.5, 0.5, 1, 6),
  up = new T.Vector3(0, 1, 0);
let tag: HTMLElement | null = null,
  frame: {left: number; top: number; w: number; h: number} | null = null;
function label(): HTMLElement {
  if (!tag) {
    tag = document.createElement('div');
    tag.id = 'snapTag';
    tag.hidden = true;
    sceneCore().viewport.append(tag);
  }
  return tag;
}
export function showGuides(marks: readonly SnapMark[], at: {clientX: number; clientY: number}): void {
  const {scene, viewport, camera} = sceneCore(),
    words = [...new Set(marks.map(m => m.label).filter(Boolean))];
  while (lines.length < marks.length) {
    const line = new T.Mesh(rod, material);
    line.frustumCulled = false;
    line.renderOrder = 21;
    lines.push(line);
    scene.add(line);
  }
  for (const [i, line] of lines.entries()) {
    const mark = marks[i];
    line.visible = !!mark;
    if (!mark) continue;
    line.material = mark.faint ? faint : material;
    line.position.lerpVectors(mark.from, mark.to, 0.5);
    const along = mark.to.clone().sub(mark.from),
      length = along.length(),
      width =
        (2 *
          WIDTH *
          Math.tan(T.MathUtils.degToRad(camera.fov) / 2) *
          camera.position.distanceTo(line.position)) /
        Math.max(1, viewport.clientHeight);
    line.quaternion.setFromUnitVectors(up, along.normalize());
    line.scale.set(width, Math.max(length, 1e-3), width);
  }
  const text = label();
  text.hidden = !words.length;
  if (!words.length) return;
  const said = words.join(' · ');
  if (text.textContent !== said) text.textContent = said;
  // (The view fills its place in the page; where that is changes with the window only. To ask in every move of the hand lays
  // the page out each time.)
  if (!frame || frame.w !== innerWidth || frame.h !== innerHeight) {
    const {left, top} = viewport.getBoundingClientRect();
    frame = {left, top, w: innerWidth, h: innerHeight};
  }
  const r = frame;
  text.style.transform = `translate(${Math.round(at.clientX - r.left + 18)}px,${Math.round(at.clientY - r.top + 16)}px)`;
}
/** The lines as they stand in the scene: as wide as the main view wants them. */
export const guideLines = (): readonly T.Object3D[] => lines;
export function hideGuides(): void {
  for (const line of lines) line.visible = false;
  if (tag) tag.hidden = true;
}
