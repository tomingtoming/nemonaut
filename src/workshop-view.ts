// How the player looks at the craft in the workshop: the named views on keys, the frame that keeps the angle,
// a look around one part, the gentle move of the camera to any of them, the picture without the interface and
// the photo. scene.ts works out where a view stands; frame-loop.ts moves the camera (stepView) and keeps it
// inside the hall. No import-time side effects.
import * as T from 'three';
import {OPENING_VIEW, keepInHall, viewDirection, type NamedView} from './workshop-camera.js';
import {editorMarkers, objects, sceneCore, selectionOverlays, setWorkshopFog, workshopShot} from './scene.js';
import {freeView} from './workshop-free-view.js';
import {hallRoom} from './workshop-bay.js';
import {hideGuides} from './placement-guide.js';
import {workshopOverlays} from './workshop-panels.js';
import {hideInterface} from './view-only.js';
import {state} from './app-state.js';
import {$, errorMessage, notify} from './ui-common.js';

/** Seconds a move of the camera takes. */
const GLIDE = 0.28;
interface Glide {
  from: {position: T.Vector3; target: T.Vector3};
  to: {position: T.Vector3; target: T.Vector3};
  start: number;
}
let glide: Glide | null = null;
const inWorkshop = () => !state.flight && !state.atCenter;
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
function glideTo(position: T.Vector3, target: T.Vector3) {
  const {camera, controls} = sceneCore();
  // Where the walls would stop it, the move ends in front of them.
  keepInHall(position, target, hallRoom());
  glide = {
    from: {position: camera.position.clone(), target: controls.target.clone()},
    to: {position, target},
    start: performance.now()
  };
  if (calm()) stepView(Infinity);
}
/** One frame of the camera's move, and its place inside the hall. Around the target, not through the craft. */
export function stepView(now = performance.now()): void {
  const {camera, controls} = sceneCore();
  if (!inWorkshop()) {
    glide = null;
    return;
  }
  if (glide) {
    const t = Math.min(1, Math.max(0, (now - glide.start) / 1000 / GLIDE)),
      ease = t * t * (3 - 2 * t),
      {from, to} = glide,
      a = new T.Spherical().setFromVector3(from.position.clone().sub(from.target)),
      b = new T.Spherical().setFromVector3(to.position.clone().sub(to.target)),
      round = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
    controls.target.lerpVectors(from.target, to.target, ease);
    camera.position
      .setFromSphericalCoords(
        T.MathUtils.lerp(a.radius, b.radius, ease),
        T.MathUtils.lerp(a.phi, b.phi, ease),
        a.theta + round * ease
      )
      .add(controls.target);
    camera.lookAt(controls.target);
    if (t >= 1) glide = null;
  }
}
/** The camera stays in the hall, however it was moved. */
export function stayInHall(): void {
  if (!inWorkshop() || glide) return;
  const {camera, controls} = sceneCore();
  keepInHall(camera.position, controls.target, hallRoom());
}
function look(direction: T.Vector3) {
  const {controls} = sceneCore(),
    {position, target, fit} = workshopShot(direction);
  controls.maxDistance = fit.maxDistance;
  setWorkshopFog(fit.fogNear, fit.fogFar);
  glideTo(position, target);
}
const direction = () => {
  const {camera, controls} = sceneCore(),
    d = (glide ? glide.to.position : camera.position).clone().sub(glide ? glide.to.target : controls.target);
  return d.lengthSq() > 1e-9 ? d.normalize() : new T.Vector3(...OPENING_VIEW).normalize();
};
/** The whole craft, seen from where the camera is. */
export function frameCraft(): void {
  if (inWorkshop()) look(direction());
}
export function showView(view: NamedView): void {
  if (inWorkshop()) look(viewDirection(view, direction()));
}
/** The keys of the views. */
export const VIEW_KEYS: Readonly<Record<string, NamedView>> = {
  Digit1: 'side',
  Digit2: 'top',
  Digit3: 'front',
  Digit4: 'hero'
};
/** Turns the view about one part: it comes to the middle, the angle and the distance stay. */
export function lookAtPart(id: string): void {
  const object = objects.get(id);
  if (!inWorkshop() || !object) return;
  const {camera, controls} = sceneCore(),
    bounds = new T.Box3().setFromObject(object),
    target = bounds.getCenter(new T.Vector3()),
    offset = camera.position.clone().sub(controls.target);
  // Far off, a small part would stay small: a third of the way to filling the view.
  const near = bounds.getSize(new T.Vector3()).length() * 4;
  if (offset.length() > near * 2) offset.setLength(Math.max(near, offset.length() * 0.6));
  glideTo(target.clone().add(offset), target);
}
/** After a placement: the view moves only when a new part stands outside what the panels leave of it. */
export function keepInView(ids: Iterable<string>): void {
  if (!inWorkshop()) return;
  const {camera, viewport} = sceneCore(),
    {left, right, top, bottom} = freeView(),
    {clientWidth: w, clientHeight: h} = viewport,
    corner = new T.Vector3();
  camera.updateMatrixWorld();
  for (const id of ids) {
    const object = objects.get(id);
    if (!object) continue;
    const {min, max} = new T.Box3().setFromObject(object);
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(camera);
      const x = ((corner.x + 1) / 2) * w,
        y = ((1 - corner.y) / 2) * h;
      if (corner.z > 1 || x < left || x > w - right || y < Math.max(0, top - 60) || y > h - bottom) {
        frameCraft();
        return;
      }
    }
  }
}
/** The picture of the hall and the craft alone, drawn onto a sheet with the craft's name. */
export function takePhoto(): void {
  if (!inWorkshop()) return;
  if (!state.parts.length) {
    notify('まず機体を組み立ててください');
    return;
  }
  const {scene, camera, pipeline, canvas, markers, viewport} = sceneCore(),
    {highlight, partHover, clash, placementCopies} = selectionOverlays(),
    {gizmo, comMarker, aeroMarker} = editorMarkers(),
    {interferenceOverlay} = workshopOverlays(),
    put: T.Object3D[] = [
      highlight,
      partHover,
      clash,
      placementCopies,
      gizmo.getHelper(),
      comMarker,
      aeroMarker,
      markers,
      interferenceOverlay
    ];
  hideGuides();
  if (state.ghost) put.push(state.ghost);
  const shown = put.filter(o => o.visible);
  for (const o of shown) o.visible = false;
  const sheet = document.createElement('canvas'),
    pen = sheet.getContext('2d'),
    name = $('#craftName', 'input').value.trim() || 'Nemonaut';
  try {
    if (!pen) throw Error('写真を作れませんでした');
    pipeline.render(scene, camera, performance.now());
    // In the same turn as the drawing: afterwards the browser may have cleared the canvas.
    sheet.width = canvas.width;
    sheet.height = canvas.height;
    pen.drawImage(canvas, 0, 0);
    const u = sheet.height / 900;
    pen.fillStyle = '#ffffffeb';
    pen.shadowColor = '#000a';
    pen.shadowBlur = 8 * u;
    pen.font = `600 ${Math.round(26 * u)}px system-ui,sans-serif`;
    pen.fillText(name, 32 * u, sheet.height - 52 * u);
    pen.font = `500 ${Math.round(13 * u)}px system-ui,sans-serif`;
    pen.fillText('NEMONAUT', 33 * u, sheet.height - 30 * u);
  } catch (e) {
    notify(errorMessage(e));
    return;
  } finally {
    for (const o of shown) o.visible = true;
  }
  viewport.classList.add('photoFlash');
  setTimeout(() => viewport.classList.remove('photoFlash'), 220);
  sheet.toBlob(image => {
    if (!image) {
      notify('写真を作れませんでした');
      return;
    }
    const a = document.createElement('a'),
      url = URL.createObjectURL(image);
    a.href = url;
    a.download = (name.replace(/[^\p{L}\p{N}_-]/gu, '_') || 'craft') + '.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notify('写真を保存しました · ' + a.download);
  });
}
/** The 視点 button and its list of views; on touch the list stands in the ☰ menu (phone-ui.ts). */
export function mountWorkshopView(): void {
  const actions = $('.viewactions', 'div'),
    frame = $('#frame', 'button'),
    open = document.createElement('button'),
    list = document.createElement('div');
  open.type = 'button';
  open.id = 'viewButton';
  open.textContent = '視点';
  open.title = '横・上・正面・ななめから見る、写真をとる、パネルをかくす';
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-controls', 'viewChoices');
  list.id = 'viewChoices';
  const show = (on: boolean) => {
    list.classList.toggle('open', on);
    open.setAttribute('aria-expanded', String(on));
  };
  for (const [label, key, title, run] of [
    ['横から', '1', 'もう一度押すと反対側から', () => showView('side')],
    ['上から', '2', '', () => showView('top')],
    ['正面から', '3', 'もう一度押すとうしろから', () => showView('front')],
    ['ななめから', '4', 'もう一度押すとうしろななめから', () => showView('hero')],
    ['機体全体', 'F', 'いまの角度のまま、機体全体が入るところへ', frameCraft],
    ['写真をとる', '', 'パネルや印のない絵をPNGで保存します', takePhoto],
    ['パネルをかくす', 'H', 'もう一度 H か Esc でもどります', hideInterface]
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (title) b.title = title;
    if (key) {
      const k = document.createElement('kbd');
      k.textContent = key;
      b.append(' ', k);
    }
    b.onclick = () => {
      show(false);
      run();
      b.blur();
    };
    list.append(b);
  }
  open.onclick = () => show(!list.classList.contains('open'));
  frame.onclick = frameCraft;
  frame.title = '機体全体（角度はそのまま） F';
  frame.after(open);
  actions.append(list);
  const {canvas} = sceneCore();
  // Any hand on the view takes it over from a move under way.
  for (const type of ['pointerdown', 'wheel'] as const)
    canvas.addEventListener(
      type,
      () => {
        show(false);
        if (type === 'wheel') glide = null;
      },
      {passive: true}
    );
}
/** A drag of the view, or a camera key: the game's own move stops where it is. */
export function handOnView(): void {
  glide = null;
}
