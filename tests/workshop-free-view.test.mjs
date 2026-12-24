import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera, Vector3} from 'three';
import {freeMiddle, freeView} from '../dist/workshop-free-view.js';

/** A page of rectangles [left, top, width, height] by selector. */
const page = (rects, touch = false) => {
  globalThis.getComputedStyle = e => ({visibility: e.hidden ? 'hidden' : 'visible'});
  const element = r =>
    r && {
      hidden: r[4],
      getBoundingClientRect: () => ({
        left: r[0],
        top: r[1],
        width: r[2],
        height: r[3],
        right: r[0] + r[2],
        bottom: r[1] + r[3]
      })
    };
  return {
    getElementById: id => element(rects['#' + id]),
    querySelector: s => element(rects[s]) ?? null,
    body: {classList: {contains: () => touch}}
  };
};
const desk = {
  '#viewport': [0, 0, 1600, 900],
  header: [0, 0, 1600, 52],
  '#viewport>.metrics': [400, 64, 540, 78],
  '#library': [12, 64, 300, 824],
  '#toolbar': [320, 840, 680, 48],
  '#stageDock': [1416, 740, 172, 150]
};
test('the window of a part takes its width from the free picture, and the stages beside it', () => {
  const plain = freeView(page(desk)),
    open = freeView(
      page({...desk, '#designPartWindows .docked': [1258, 104, 330, 784], '#stageDock': [1190, 400, 58, 480]})
    );
  assert.equal(plain.left, 312);
  assert.ok(plain.right < 100, 'a short list of stages hardly counts: ' + plain.right);
  assert.ok(open.right >= 342);
  const a = freeMiddle(plain, 1600, 900),
    b = freeMiddle(open, 1600, 900);
  assert.ok(b.x < a.x && b.wide < a.wide);
});
test('a sheet over the lower half takes from below, what it hides does not count', () => {
  const v = freeView(
    page(
      {
        '#viewport': [0, 0, 412, 839],
        header: [0, 0, 412, 96],
        '#viewport>.metrics': [8, 456, 396, 74, true],
        '#library': [0, 536, 412, 303],
        '#stageDock': [284, 104, 120, 340, true],
        '.floatingWindow': [0, 378, 412, 461]
      },
      true
    )
  );
  assert.deepEqual([v.left, v.right, v.top, v.bottom], [0, 0, 96, 461]);
});
test('what the view turns about stands in the middle of the free picture', () => {
  const free = freeMiddle(freeView(page(desk)), 1600, 900),
    camera = new PerspectiveCamera(45, 1600 / 900, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.setViewOffset(1600, 900, -free.x, -free.y, 1600, 900);
  camera.updateMatrixWorld();
  const p = new Vector3().project(camera);
  assert.ok(Math.abs(((p.x + 1) / 2) * 1600 - (800 + free.x)) < 0.01);
  assert.ok(Math.abs(((1 - p.y) / 2) * 900 - (450 + free.y)) < 0.01);
});
