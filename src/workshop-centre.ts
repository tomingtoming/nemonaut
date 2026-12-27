// The workshop's line of sight goes through the middle of the free part of the picture, not of the whole of it: what
// the view turns about, zooms to and frames stands clear of the panels, in every view and on every screen. When the
// panels change (a part's window opens, a stage is added) the picture slides over.
import type {PerspectiveCamera} from 'three';
import {freeMiddle, freeView} from './workshop-free-view.js';

/** Frames between two looks at where the panels are, and the share of the way the picture slides each frame. */
const LOOK = 6,
  SLIDE = 0.22;
const now = {x: 0, y: 0},
  goal = {x: 0, y: 0};
let frames = 0,
  drawn = '';
/** `still`: a part is in the hand; the picture stays where it is, whatever the panels do. */
export function centreView(
  camera: PerspectiveCamera,
  viewport: HTMLElement,
  atOnce = false,
  still = false
): void {
  const {clientWidth: w, clientHeight: h} = viewport;
  if (!w || !h) return;
  if (still && !atOnce && camera.view?.enabled) return;
  if (atOnce || frames++ % LOOK === 0) Object.assign(goal, freeMiddle(freeView(), w, h));
  for (const axis of ['x', 'y'] as const) {
    const left = goal[axis] - now[axis];
    now[axis] = atOnce || Math.abs(left) < 0.5 ? goal[axis] : now[axis] + left * SLIDE;
  }
  const key = [now.x, now.y, w, h].join();
  if (key === drawn && camera.view?.enabled) return;
  drawn = key;
  camera.setViewOffset(w, h, -now.x, -now.y, w, h);
}
/** The line of sight through the middle again: in flight and in the space center. */
export function centreWhole(camera: PerspectiveCamera): void {
  if (camera.view?.enabled) camera.clearViewOffset();
}
