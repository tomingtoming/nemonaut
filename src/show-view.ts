// The finished craft to look at (L, or the button beside the camera): no panels, marks or handles, the craft on its
// stand, the view going slowly round it, the light of the hall, of an evening or of the night, and the photo from
// there. A sheet over the picture takes the hand, so nothing of the craft can be touched by mistake.
import * as T from 'three';
import {state} from './app-state.js';
import {editorMarkers, sceneCore, selectionOverlays} from './scene.js';
import {setHallMood, setShowing, type HallMood} from './hall-light.js';
import {showFinished} from './workshop-bay.js';
import {workshopFrame} from './workshop-layout.js';
import {workshopOverlays} from './workshop-panels.js';
import {cancelPlacement} from './workshop-place.js';
import {select} from './workshop-select.js';
import {handOnView, takePhoto} from './workshop-view.js';
import {notify} from './ui-common.js';

export const SHOW_KEY = 'KeyL';
/** Turn of the view (rad/s): once round in a minute. */
const TURN = (2 * Math.PI) / 60;
/** Lowest and highest place of the camera over the craft's middle (rad from the zenith). */
const LOWEST = 1.62,
  HIGHEST = 0.25;
const MOODS: readonly (readonly [HallMood, string, string])[] = [
  ['work', '作業灯', '1'],
  ['evening', '夕方', '2'],
  ['night', '夜', '3']
];
interface Look {
  middle: T.Vector3;
  /** Where the camera is about the middle, and where it is going. */
  now: T.Spherical;
  to: T.Spherical;
  near: number;
  far: number;
  /** What the picture leaves out and gets back at the end. */
  hidden: T.Object3D[];
  /** The view as it was found. */
  eye: T.Vector3;
  target: T.Vector3;
}
let look: Look | null = null,
  turning = true,
  last = 0;

/** One frame: on round the craft, and gently to where the hand has sent the view. */
export function stepShow(now: number): void {
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!look) return;
  const {camera, controls} = sceneCore();
  if (turning && !hands.size) look.to.theta += TURN * seconds;
  const share = 1 - Math.exp(-7 * seconds);
  for (const axis of ['theta', 'phi', 'radius'] as const)
    look.now[axis] += (look.to[axis] - look.now[axis]) * share;
  controls.target.lerp(look.middle, share);
  camera.position.setFromSpherical(look.now).add(controls.target);
}
const hands = new Map<number, {x: number; y: number}>();
let leave: () => void = () => {};

export function mountShowView(body: HTMLElement = document.body): () => void {
  const sheet = document.createElement('div'),
    bar = document.createElement('div'),
    lights = new Map<HallMood, HTMLButtonElement>(),
    modal = document.getElementById('modal');
  sheet.id = 'showView';
  sheet.hidden = true;
  bar.className = 'showBar';
  const button = (label: string, key: string, title: string, run: () => void) => {
    const b = document.createElement('button'),
      k = document.createElement('kbd');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    k.textContent = key;
    b.append(' ', k);
    b.onclick = () => {
      run();
      b.blur();
    };
    bar.append(b);
    return b;
  };
  const setMood = (mood: HallMood) => {
    setHallMood(mood);
    for (const [m, b] of lights) b.setAttribute('aria-pressed', String(m === mood));
    showFinished(!!look);
  };
  for (const [mood, label, key] of MOODS)
    lights.set(
      mood,
      button(label, key, '機体を照らす光をえらびます', () => setMood(mood))
    );
  const turn = button('回す', 'R', '機体のまわりをゆっくり回ります', () => setTurning(!turning));
  const setTurning = (on: boolean) => {
    turning = on;
    turn.setAttribute('aria-pressed', String(on));
  };
  button('写真をとる', 'P', 'いま見えている絵をPNGで保存します', takePhoto);
  button('組立にもどる', 'Esc', 'パネルをもどします', () => leave());
  sheet.append(bar);
  body.append(sheet);

  const enter = () => {
    if (look || state.flight || state.atCenter || (modal instanceof HTMLDialogElement && modal.open)) return;
    if (!state.parts.length) {
      notify('まず機体を組み立ててください');
      return;
    }
    if (state.placing) cancelPlacement();
    select(null);
    const {camera, controls, craftRoot, markers} = sceneCore(),
      {highlight, partHover, clash, placementCopies} = selectionOverlays(),
      {comMarker, aeroMarker} = editorMarkers(),
      bounds = new T.Box3().setFromObject(craftRoot),
      fit = workshopFrame(bounds, camera.fov, camera.aspect);
    if (!fit) return;
    // As large as it stays whole all the way round, with room for the bar below it.
    const size = bounds.getSize(new T.Vector3()),
      across = Math.hypot(size.x, size.z) / 2,
      up = Math.tan(T.MathUtils.degToRad(camera.fov) / 2),
      far =
        Math.max(4, (0.68 * size.y + 0.25 * across) / up, (1.06 * across) / (up * camera.aspect)) +
        0.6 * across;
    const hidden = [
        highlight,
        partHover,
        clash,
        placementCopies,
        comMarker,
        aeroMarker,
        markers,
        workshopOverlays().interferenceOverlay
      ].filter(o => o.visible),
      now = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target)),
      to = new T.Spherical(far, 1.32, now.theta);
    for (const o of hidden) o.visible = false;
    look = {
      // A little under the craft's middle: the bar stands at the foot of the picture.
      middle: fit.target.clone().add(new T.Vector3(0, -0.045 * far, 0)),
      now,
      to,
      near: 0.25 * far,
      far: 1.6 * far,
      hidden,
      eye: camera.position.clone(),
      target: controls.target.clone()
    };
    setShowing(true);
    hands.clear();
    handOnView();
    body.classList.add('showView');
    sheet.hidden = false;
    setTurning(!matchMedia('(prefers-reduced-motion:reduce)').matches);
    setMood('work');
  };
  leave = () => {
    if (!look) return;
    const {camera, controls} = sceneCore(),
      {hidden, eye, target} = look;
    look = null;
    setShowing(false);
    for (const o of hidden) o.visible = true;
    camera.position.copy(eye);
    controls.target.copy(target);
    body.classList.remove('showView');
    sheet.hidden = true;
    setMood('work');
  };
  window.addEventListener(
    'keydown',
    e => {
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (!look) {
        const typing =
          e.target instanceof Element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
        if (
          e.code !== SHOW_KEY ||
          !e.shiftKey ||
          !plain ||
          e.repeat ||
          typing ||
          body.classList.contains('viewOnly')
        )
          return;
        if (state.flight || state.atCenter) return;
        e.preventDefault();
        enter();
        return;
      }
      // The workshop's own keys rest: what they would change is not on the screen. (Tab and Enter work the bar.)
      e.stopImmediatePropagation();
      if (!plain || e.repeat) return;
      const mood = MOODS.find(([, , key]) => e.code === 'Digit' + key);
      if (mood) setMood(mood[0]);
      else if (e.code === 'KeyR') setTurning(!turning);
      else if (e.code === 'KeyP') takePhoto();
      else if (e.code === 'Escape' || e.code === SHOW_KEY) leave();
      else return;
      e.preventDefault();
    },
    true
  );
  const zoom = (by: number) => {
    if (look) look.to.radius = T.MathUtils.clamp(look.to.radius * by, look.near, look.far);
  };
  sheet.addEventListener('pointerdown', e => {
    if (e.target !== sheet) return;
    hands.set(e.pointerId, {x: e.clientX, y: e.clientY});
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', e => {
    const hand = hands.get(e.pointerId);
    if (!hand || !look) return;
    const other = [...hands].find(([id]) => id !== e.pointerId)?.[1],
      apart = (p: {x: number; y: number}) => (other ? Math.hypot(p.x - other.x, p.y - other.y) : 0),
      at = {x: e.clientX, y: e.clientY};
    if (other) {
      if (apart(at) > 1) zoom(apart(hand) / apart(at));
    } else {
      const turnBy = (2 * Math.PI) / sheet.clientHeight;
      look.to.theta -= (at.x - hand.x) * turnBy;
      look.to.phi = T.MathUtils.clamp(look.to.phi - (at.y - hand.y) * turnBy, HIGHEST, LOWEST);
    }
    hands.set(e.pointerId, at);
  });
  for (const type of ['pointerup', 'pointercancel'] as const)
    sheet.addEventListener(type, e => hands.delete(e.pointerId));
  sheet.addEventListener('wheel', e => {
    e.preventDefault();
    zoom(Math.exp(T.MathUtils.clamp(e.deltaY, -120, 120) * 0.0012));
  });
  new MutationObserver(() => {
    if (look && (state.flight || state.atCenter)) leave();
  }).observe(body, {attributes: true, attributeFilter: ['class']});
  return enter;
}
