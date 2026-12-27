// The small second view while a part is in the hand: the same place seen at a right angle to the main view, so that depth
// can be judged without turning the camera: from above where the craft is seen from a side, from the side where it is seen
// from above or below. It shows the carried part, the craft's centre line and how far off it the part stands. Drawn into
// a target of its own, with the programs of the main picture, and read back without stopping the page; only when the hand
// or the craft has moved. No import-time side effects.
import * as T from 'three';
import {compileReady} from './compile-ready.js';
import {onDemand} from './second-view-tone.js';
import {guideLines} from './placement-guide.js';
import {selectionOverlays, editorMarkers, sceneCore} from './scene.js';
import {showView} from './workshop-view.js';
import {storageKey} from './app-id.js';
import {state} from './app-state.js';

const WIDE = 280,
  HIGH = 190,
  /** Pixels of the picture per pixel of the page. */
  FINE = 1.5,
  /** Milliseconds between two pictures. */
  PACE = 40,
  /** On a slow machine it takes no more than this share of the time. */
  SHARE = 0.25,
  /** Least height (m) of what is shown. */
  LEAST = 2.4,
  BOARD = new T.Color('#1b2a33');
interface Side {
  name: 'top' | 'side';
  eye: T.Vector3;
  up: T.Vector3;
}
/** The nose of an aircraft to the left in both, as in the views on the keys 1 and 2. */
const ABOVE: Side = {name: 'top', eye: new T.Vector3(0, 1, 0), up: new T.Vector3(-1, 0, 0)},
  BESIDE: Side = {name: 'side', eye: new T.Vector3(1, 0, 0), up: new T.Vector3(0, 1, 0)};
interface View {
  box: HTMLElement;
  title: HTMLElement;
  pen: CanvasRenderingContext2D;
  image: ImageData;
  target: T.WebGLRenderTarget;
  camera: T.OrthographicCamera;
  bytes: Uint16Array;
}
let view: View | null = null,
  side: Side = ABOVE,
  drawn = '',
  last = 0,
  reading = false,
  took = 0,
  asked = false,
  held: T.Object3D | null = null,
  ready: 'no' | 'soon' | 'yes' = 'no';
let known = false;
const wanted = () => localStorage.getItem(storageKey('second-view')) !== 'off';
/** Whether there is room for it, and a pointer that hovers. */
const fits = () => !document.body.classList.contains('touch') && innerWidth >= 1100 && innerHeight >= 640;
let entry: HTMLButtonElement | null = null;
function toggle() {
  localStorage.setItem(storageKey('second-view'), wanted() ? 'off' : 'on');
  entry?.setAttribute('aria-pressed', String(wanted()));
}
/** Its switch in the list of views. */
export function mountSecondView(): void {
  entry = document.createElement('button');
  entry.type = 'button';
  entry.id = 'secondViewSwitch';
  entry.textContent = '小さい図';
  entry.title = '部品を持っている間、もう1つの向きを右下に出します';
  entry.setAttribute('aria-pressed', String(wanted()));
  entry.onclick = toggle;
  document.querySelector('#viewChoices')?.append(entry);
}
function make(): View | null {
  if (view) return view;
  const {viewport, renderer} = sceneCore(),
    box = document.createElement('div'),
    canvas = document.createElement('canvas'),
    title = document.createElement('small'),
    close = document.createElement('button'),
    pen = canvas.getContext('2d'),
    w = Math.round(WIDE * FINE),
    h = Math.round(HIGH * FINE);
  if (!pen) return null;
  canvas.width = w;
  canvas.height = h;
  box.id = 'secondView';
  box.hidden = true;
  box.title = 'クリックすると、この向きを大きく見ます';
  close.type = 'button';
  close.textContent = '×';
  close.title = '小さい図をしまう（「視点」から出せます）';
  close.setAttribute('aria-label', '小さい図をしまう');
  close.onclick = e => {
    e.stopPropagation();
    toggle();
    hide();
  };
  box.onclick = () => showView(side.name);
  box.append(canvas, title, close);
  viewport.append(box);
  const reversed = renderer.capabilities.reversedDepthBuffer;
  return (view = {
    box,
    title,
    pen,
    image: pen.createImageData(w, h),
    // As the main picture's (render-pipeline.ts): the same programs draw into both.
    target: new T.WebGLRenderTarget(w, h, {
      type: T.HalfFloatType,
      samples: 4,
      depthTexture: reversed ? new T.DepthTexture(w, h, T.FloatType) : null
    }),
    camera: new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 200),
    bytes: new Uint16Array(w * h * 4)
  });
}
let measured = '',
  place: DOMRect | null = null;
/** Left of the window with a part's settings and of the stages that stand beside it, where one is at the right edge. */
function dodge(box: HTMLElement): string {
  const left = (e: Element | null) => {
      const r = e?.getBoundingClientRect();
      return r?.width ? r.left : innerWidth;
    },
    aside = left(document.querySelector('#designPartWindows .docked')),
    right =
      aside < innerWidth
        ? Math.round(innerWidth - Math.min(aside, left(document.querySelector('#stageDock'))) + 8) + 'px'
        : '';
  if (box.style.right !== right) box.style.right = right;
  return right;
}
/** Where the view stands or will stand while a part is in the hand; null where it is not wanted. */
export function secondViewPlace(): DOMRect | null {
  if (!state.parts.length || !fits() || !wanted()) return null;
  const box = make()?.box,
    size = innerWidth + 'x' + innerHeight + (box ? dodge(box) : '');
  if (!box) return null;
  if (measured === size) return place;
  measured = size;
  const {hidden} = box;
  box.style.visibility = hidden ? 'hidden' : '';
  box.hidden = false;
  place = box.getBoundingClientRect();
  box.hidden = hidden;
  box.style.visibility = '';
  return place;
}
function hide() {
  if (view) view.box.hidden = true;
  drawn = '';
}
/** Draws the scene as the small view shows it: the craft and the hand alone, on a plain ground. */
function draw({target, camera}: View) {
  const {renderer, scene, bay} = sceneCore(),
    {highlight, partHover} = selectionOverlays(),
    {gizmo} = editorMarkers(),
    away = [bay, highlight, partHover, gizmo.getHelper(), ...guideLines()].filter(o => o.visible),
    ground = scene.background,
    before = renderer.getRenderTarget(),
    shadows = renderer.shadowMap.autoUpdate;
  for (const o of away) o.visible = false;
  try {
    scene.background = BOARD;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target);
    if (ready === 'no') {
      ready = 'soon';
      // (Of what is held: the rest of the scene has been drawn with the same programs already. The first time all of it.)
      const own = held;
      void compileReady(renderer, known && own ? own : scene, camera, scene).then(() => {
        known = true;
        if (held === own) ready = 'yes';
      });
    } else renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(before);
    renderer.shadowMap.autoUpdate = shadows;
    scene.background = ground;
    for (const o of away) o.visible = true;
  }
}
/** One frame: whether the view is wanted, and its picture where something has moved. */
export function updateSecondView(now: number): void {
  const {ghost, pendingPose} = state;
  if (state.flight || state.atCenter || !state.placing || !state.parts.length || !fits() || !wanted()) {
    if (view && !view.box.hidden) hide();
    return;
  }
  const made = make();
  if (!made) return;
  if (!ghost?.visible || !pendingPose) {
    hide();
    return;
  }
  // Another thing in the hand may bring a material that this view has not drawn yet.
  if (ghost !== held) {
    held = ghost;
    ready = 'no';
    last = now;
  }
  if (asked || reading || ready === 'soon' || now - last < Math.max(PACE, took / SHARE)) return;
  // A task of its own, after the main picture: the hand does not wait for both.
  asked = true;
  setTimeout(() => {
    asked = false;
    if (state.ghost === held && state.pendingPose && state.placing && !state.flight) picture(made, now);
  });
}
function picture(made: View, now: number) {
  const {ghost} = state;
  if (!ghost?.visible) return;
  const {camera: main, controls} = sceneCore(),
    d = main.position.clone().sub(controls.target).normalize();
  // (A little play, so that it does not flicker between the two at the edge.)
  if (Math.abs(d.y) < 0.68) side = ABOVE;
  else if (Math.abs(d.y) > 0.74) side = BESIDE;
  const key = [
    side.name,
    ...ghost.position.toArray(),
    ...ghost.quaternion.toArray(),
    state.parts.length
  ].join();
  if (key === drawn) return;
  const {camera, target, bytes, box, title} = made,
    hand = new T.Box3().setFromObject(ghost),
    middle = hand.getCenter(new T.Vector3()),
    size = hand.getSize(new T.Vector3()),
    [first] = state.parts,
    lies = state.bayMode === 'sph',
    // The nearest point of the craft's centre line: along Z in the horizontal hall, upright in the other.
    centre = lies
      ? new T.Vector3(first.p[0], first.p[1], middle.z)
      : new T.Vector3(first.p[0], middle.y, first.p[2]),
    right = side.up.clone().cross(side.eye),
    on = (v: T.Vector3) => [v.dot(right), v.dot(side.up)] as const,
    span = (axis: T.Vector3) =>
      Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z,
    [gu, gv] = on(middle),
    [cu, cv] = on(centre),
    high = Math.max(
      LEAST,
      1.35 * (Math.abs(gv - cv) + span(side.up)),
      (1.2 * (Math.abs(gu - cu) + span(right)) * HIGH) / WIDE
    ),
    at = middle.clone().add(centre).multiplyScalar(0.5);
  Object.assign(camera, {
    left: (-high * WIDE) / HIGH / 2,
    right: (high * WIDE) / HIGH / 2,
    top: high / 2,
    bottom: -high / 2
  });
  camera.up.copy(side.up);
  camera.position.copy(at).addScaledVector(side.eye, 50);
  camera.lookAt(at);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  last = now;
  dodge(box);
  const start = performance.now();
  draw(made);
  took = performance.now() - start;
  if (ready !== 'yes') return;
  drawn = key;
  reading = true;
  const {name} = side,
    pixel = (HIGH * FINE) / high,
    spot = (v: T.Vector3): [number, number] => {
      const [u, w] = on(v.clone().sub(at));
      return [(WIDE * FINE) / 2 + u * pixel, (HIGH * FINE) / 2 - w * pixel];
    },
    // Off the line as this view shows it.
    off =
      name === 'top' && !lies ? Math.hypot(gu - cu, gv - cv) : lies ? Math.abs(gv - cv) : Math.abs(gu - cu),
    marks: Marks = {
      hand: spot(middle),
      centre: spot(centre),
      way: name === 'top' && !lies ? 'point' : lies ? 'across' : 'upright',
      off
    };
  void sceneCore()
    .renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height, bytes)
    .then(() => {
      if (!state.placing) return;
      onDemand(sceneCore().renderer.toneMappingExposure).paint(bytes, made.image);
      made.pen.putImageData(made.image, 0, 0);
      annotate(made.pen, marks);
      title.textContent = name === 'top' ? '上から' : '横から';
      box.hidden = false;
    })
    .catch(() => undefined)
    .finally(() => (reading = false));
}
interface Marks {
  hand: readonly [number, number];
  centre: readonly [number, number];
  /** How the centre line lies in the picture. */
  way: 'point' | 'across' | 'upright';
  off: number;
}
/** The centre line, and from it to the middle of what is in the hand. */
function annotate(pen: CanvasRenderingContext2D, {hand, centre, way, off}: Marks) {
  const {width, height} = pen.canvas,
    [x, y] = centre;
  pen.lineWidth = 1.5 * FINE;
  pen.strokeStyle = '#6fe3f2b0';
  pen.setLineDash([9, 6]);
  pen.beginPath();
  if (way !== 'upright')
    (pen.moveTo(way === 'point' ? x - 26 : 0, y), pen.lineTo(way === 'point' ? x + 26 : width, y));
  if (way !== 'across')
    (pen.moveTo(x, way === 'point' ? y - 26 : 0), pen.lineTo(x, way === 'point' ? y + 26 : height));
  pen.stroke();
  pen.setLineDash([]);
  const words = off < 0.005 ? '中心の上' : '中心から ' + off.toFixed(2) + ' m',
    [hx, hy] = way === 'across' ? [hand[0], hand[1]] : hand,
    from = way === 'across' ? [hx, y] : way === 'upright' ? [x, hy] : [x, y];
  pen.strokeStyle = '#ffb45c';
  pen.beginPath();
  pen.moveTo(from[0], from[1]);
  pen.lineTo(hx, hy);
  pen.stroke();
  pen.font = `600 ${13 * FINE}px system-ui,sans-serif`;
  pen.textAlign = 'right';
  pen.lineWidth = 4 * FINE;
  pen.strokeStyle = '#0e171ccc';
  pen.strokeText(words, width - 10, height - 12);
  pen.fillStyle = '#ffd9a8';
  pen.fillText(words, width - 10, height - 12);
}
