// How the player looks at the craft in the workshop: the named views on keys, the frame that keeps the angle,
// a look around one part, the gentle move of the camera to any of them, the picture without the interface and
// the photo. scene.ts works out where a view stands; frame-loop.ts moves the camera (stepView) and keeps it
// inside the hall. No import-time side effects.
import * as T from 'three';
import {OPENING_VIEW, keepAboveFloor, keepInHall, viewDirection, type NamedView} from './workshop-camera.js';
import {editorMarkers, objects, sceneCore, selectionOverlays, setWorkshopFog, workshopShot} from './scene.js';
import {freeMiddle, freeView, recentView} from './workshop-free-view.js';
import {followFill, hallRoom, seenFromBelow, showUnderside} from './workshop-bay.js';
import {hideGuides} from './placement-guide.js';
import {workshopOverlays} from './workshop-panels.js';
import {hideInterface} from './view-only.js';
import {state} from './app-state.js';
import {nodeAvailable, nodePose, occupiedNodes} from './attachment-nodes.js';
import {isStackEnd} from './node-pick.js';
import {closedEnd} from './shape-fit.js';
import {$, errorMessage, notify} from './ui-common.js';
import {playerName} from './player-name.js';
import {savePicture} from './save-picture.js';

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
  if (!seenFromBelow()) keepInHall(position, target, hallRoom());
  glide = {
    from: {position: camera.position.clone(), target: controls.target.clone()},
    to: {position, target},
    start: performance.now()
  };
  if (calm()) stepView(Infinity);
}
/**
 * How near (px) to the upper or lower edge of the free picture a held part makes the view slide along the craft, and how long
 * (ms) it has to be held there: the view stays still under a hand that is only aiming.
 */
const EDGE = 14,
  LEANT = 700;
let slid = 0,
  leaning = 0;
/** With a part in the hand at the edge of the free picture the view goes on along the craft, as far as there is any. */
function slide(now: number) {
  const seconds = Math.min(0.05, (now - slid) / 1000);
  slid = now;
  const at = holding?.at();
  if (!at || glide) {
    leaning = 0;
    return;
  }
  const {camera, controls, canvas, craftRoot, viewport} = sceneCore(),
    view = canvas.getBoundingClientRect(),
    {metrics, bottom} = freeView(),
    high = metrics,
    low = viewport.clientHeight - bottom,
    y = at.y - view.top,
    pull = y < high + EDGE ? (high + EDGE - y) / EDGE : y > low - EDGE ? -(y - low + EDGE) / EDGE : 0;
  if (!pull) {
    leaning = 0;
    return;
  }
  leaning ||= now;
  if (now - leaning < LEANT) return;
  const box = new T.Box3().setFromObject(craftRoot),
    corner = new T.Vector3();
  if (box.isEmpty()) return;
  camera.updateMatrixWorld();
  let top = Infinity,
    foot = -Infinity;
  for (let i = 0; i < 8; i++) {
    corner
      .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      .project(camera);
    const p = ((1 - corner.y) / 2) * view.height;
    top = Math.min(top, p);
    foot = Math.max(foot, p);
  }
  // On, until the craft's end stands clear inside the picture.
  if (pull > 0 ? top > high + 60 : foot < low - 60) return;
  const metre =
      2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(controls.target),
    step = new T.Vector3(0, 1, 0)
      .applyQuaternion(camera.quaternion)
      .multiplyScalar(T.MathUtils.clamp(pull, -1, 1) * 0.7 * metre * seconds);
  camera.position.add(step);
  controls.target.add(step);
  camera.updateMatrixWorld();
  holding?.again();
}
/** The hand that places parts (workshop-place.ts): where it is, and its word that the view has moved under it. */
let holding: {at: () => {x: number; y: number} | null; again: () => void} | null = null;
export function followHand(hand: NonNullable<typeof holding>): void {
  holding = hand;
}
/** One frame of the camera's move, and its place inside the hall. Around the target, not through the craft. */
export function stepView(now = performance.now()): void {
  const {camera, controls} = sceneCore();
  if (!inWorkshop()) {
    glide = null;
    return;
  }
  slide(now);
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
  mindFloor();
  if (!inWorkshop()) return;
  followFill();
  if (glide || seenFromBelow()) return;
  const {camera, controls} = sceneCore();
  keepInHall(camera.position, controls.target, hallRoom());
  keepAboveFloor(camera.position, controls.target, state.workshopFloor);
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
/** A craft only just begun, from where the camera is: with the floor under it, and the room there is for the rest. */
export function frameWithRoom(): void {
  if (!inWorkshop()) return;
  const {craftRoot} = sceneCore(),
    {min, max} = new T.Box3().setFromObject(craftRoot),
    {camera, viewport} = sceneCore(),
    way = direction(),
    touch = document.body.classList.contains('touch'),
    // (On a phone the hint of the next placing comes over the upper edge, and there is less room to show.)
    hint = touch ? 70 : 0,
    low = Math.max(state.workshopFloor, min.y - (touch ? 1.8 : 6)),
    tall = max.y + 0.5 - low,
    h = viewport.clientHeight,
    // As much of the picture as the panels leave.
    {high} = freeMiddle(freeView(), viewport.clientWidth, h),
    wide = 2 * Math.tan((camera.fov * Math.PI) / 360),
    far = Math.max(touch ? 8 : 11, tall / (wide * Math.max(0.2, high - hint / h))),
    target = new T.Vector3(
      (min.x + max.x) / 2,
      low + tall / 2 + (hint / 2 / h) * wide * far,
      (min.z + max.z) / 2
    );
  glideTo(target.clone().addScaledVector(way, far), target);
}
export function showView(view: NamedView): void {
  if (!inWorkshop()) return;
  if (view === 'below') showUnderside(true);
  look(viewDirection(view, direction()));
}
/** A named view itself, never the one opposite. */
export function faceView(view: NamedView): void {
  if (inWorkshop()) look(viewDirection(view, new T.Vector3()));
}
/** Puts the floor back once the view is over the craft again, or the workshop is left. */
function mindFloor() {
  if (!seenFromBelow()) return;
  const {camera, controls} = sceneCore();
  if (!inWorkshop() || (!glide && camera.position.y > controls.target.y)) showUnderside(false);
}
const VIEW_ORDER: readonly NamedView[] = ['side', 'top', 'front', 'hero', 'below'];
/** The view a key means: Shift and 1 to 5, or the number pad, whose digits are nothing else. The row alone is the tools'. */
export function viewOfKey(code: string, shift: boolean): NamedView | null {
  const found = /^(Digit|Numpad)([1-5])$/.exec(code);
  return found && (shift || found[1] === 'Numpad') ? (VIEW_ORDER[Number(found[2]) - 1] ?? null) : null;
}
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
    {left, right, top, bottom} = recentView(),
    {clientWidth: w, clientHeight: h} = viewport,
    corner = new T.Vector3(),
    boxes = [...ids].flatMap(id => {
      const object = objects.get(id);
      return object ? [new T.Box3().setFromObject(object)] : [];
    });
  // The free ends of the stack too: the next part goes there.
  const used = occupiedNodes(state.parts);
  for (const p of state.parts)
    for (const i of [0, 1])
      if (isStackEnd(p, i) && !closedEnd(p, i) && nodeAvailable(used, p.id, i))
        boxes.push(new T.Box3().expandByPoint(nodePose(p, i).position));
  camera.updateMatrixWorld();
  for (const {min, max} of boxes) {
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
/** Whatever else the photo is to leave out. */
let besides: () => readonly T.Object3D[] = () => [];
export function leaveOut(what: typeof besides): void {
  besides = what;
}
/** The logo a photo is signed with, fetched with the hall. */
let signature: HTMLImageElement | null = null;
export function takePhoto(): void {
  if (!inWorkshop()) return;
  if (!state.parts.length) {
    notify('まず機体を組み立ててください');
    return;
  }
  const {scene, camera, pipeline, canvas, markers} = sceneCore(),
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
  put.push(...besides());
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
    pen.fillText(playerName(name), 32 * u, sheet.height - 52 * u);
    pen.font = `500 ${Math.round(13 * u)}px system-ui,sans-serif`;
    if (signature?.complete && signature.naturalWidth)
      pen.drawImage(signature, 32 * u, sheet.height - 42 * u, 16 * u * (1216 / 200), 16 * u);
    else pen.fillText('NEMONAUT', 33 * u, sheet.height - 30 * u);
  } catch (e) {
    notify(errorMessage(e));
    return;
  } finally {
    for (const o of shown) o.visible = true;
  }
  savePicture(sheet, name);
}
/** The 視点 button and its list of views; on touch the list stands in the ☰ menu (phone-ui.ts). */
export function mountWorkshopView(lookAt: () => void, reference: () => void): void {
  const actions = $('.viewactions', 'div'),
    frame = $('#frame', 'button'),
    open = document.createElement('button'),
    list = document.createElement('div');
  const photo = document.createElement('button');
  photo.type = 'button';
  signature = new Image();
  signature.src = 'logo.svg';
  photo.id = 'photoButton';
  photo.title = '写真をとる：パネルや印のない絵をPNGで保存します F1';
  photo.setAttribute('aria-label', '写真をとる');
  photo.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.6"/></svg>';
  photo.onclick = takePhoto;
  const turntable = document.createElement('button');
  turntable.type = 'button';
  turntable.id = 'showButton';
  turntable.title = '機体をながめる：パネルをしまい、ゆっくり回して見ます Shift+L';
  turntable.setAttribute('aria-label', '機体をながめる');
  turntable.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l3 5v6H9V8z"/><path d="M6.5 14.6C4.3 15.3 3 16.2 3 17.2 3 19.3 7 21 12 21s9-1.7 9-3.800c0-1-1.3-1.9-3.500-2.600"/></svg>';
  turntable.onclick = () => {
    turntable.blur();
    lookAt();
  };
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
    ['横から', 'Shift+1', 'もう一度押すと反対側から', () => showView('side')],
    ['上から', 'Shift+2', 'もう一度押すと機首を上にして', () => showView('top')],
    ['正面から', 'Shift+3', 'もう一度押すとうしろから', () => showView('front')],
    ['ななめから', 'Shift+4', 'もう一度押すとうしろななめから', () => showView('hero')],
    ['下から', 'Shift+5', '床を消して腹側を見ます。もう一度押すとななめ下から', () => showView('below')],
    ['機体全体', 'F', 'いまの角度のまま、機体全体が入るところへ', frameCraft],
    ['機体をながめる', 'Shift+L', 'パネルをしまい、ゆっくり回して見ます。光もえらべます', lookAt],
    ['下絵', '', '三面図や写真を機体のうしろに置いて、なぞります', reference],
    ['写真をとる', 'F1', 'パネルや印のない絵をPNGで保存します', takePhoto],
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
  frame.after(open, photo, turntable);
  actions.append(list);
  // How much of the top edge the buttons take: the figures left of them keep clear (style.css).
  new ResizeObserver(() => {
    if (actions.offsetWidth) document.body.style.setProperty('--actions-w', actions.offsetWidth + 'px');
  }).observe(actions);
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
