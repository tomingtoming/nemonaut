import {Vector3, Quaternion, MOUSE} from 'three';
const worldUp = new Vector3(0, 1, 0);
type OrbitControls = import('three/addons/controls/OrbitControls.js').OrbitControls;
// three r180 OrbitControls keeps these private frame caches; @types/three does not declare them.
export type OrbitControlsFrame = OrbitControls & {_quat: Quaternion; _quatInverse: Quaternion};
const hasFrame = (controls: OrbitControls): controls is OrbitControlsFrame =>
  '_quat' in controls &&
  controls._quat instanceof Quaternion &&
  '_quatInverse' in controls &&
  controls._quatInverse instanceof Quaternion;

// A low marine view follows shallow dives below the opaque sea surface.
// This only chooses the initial/F-key offset; orbit input remains unrestricted.
export function flightFrameOffset(distance: number, up: Vector3, water = false): Vector3 {
  return new Vector3(1, water ? 0.06 : 0.65, 1.3)
    .normalize()
    .multiplyScalar(distance)
    .applyQuaternion(new Quaternion().setFromUnitVectors(worldUp, up));
}

/**
 * The view a flight starts with (and F returns to) away from water: a low three-quarter view, 24 degrees
 * off the local z axis (south) on the side the light comes from, so the lit flank is seen. A small craft
 * is looked at from 9 degrees above its middle (over the pad's blast walls); a tall rocket from below its
 * middle, near the ground, so it stands against the sky. On the launch pad that is the south side between
 * the blast walls, looking past the craft at the service tower; on the runway it is ahead of the nose.
 *
 * `onPad`: a craft under PAD_SMALL metres standing on the launch pad is seen from due NORTH instead. It
 * cannot share a frame with the 40 m service tower 24 m to its north-west, the water tower to the
 * north-east or the lightning masts on the four corners: from the south one of them always stands cut off
 * at the frame's edge. From the north they are all behind the eye; the craft stands between the blast
 * walls against the open sky, the access road leading away behind it, the light across it from one side.
 * Orbit input stays unrestricted.
 */
const VIEW_AZIMUTH = (24 * Math.PI) / 180;
export const PAD_SMALL = 7;
export function flightViewOffset(
  distance: number,
  up: Vector3,
  light?: Vector3,
  height = 0,
  onPad = false
): Vector3 {
  const frame = new Quaternion().setFromUnitVectors(worldUp, up),
    side = light && new Vector3(1, 0, 0).applyQuaternion(frame).dot(light) < 0 ? -1 : 1,
    tall = Math.min(1, Math.max(0, (height - 8) / 32)),
    elevation = ((9 - 17 * tall * tall * (3 - 2 * tall)) * Math.PI) / 180,
    north = onPad && height < PAD_SMALL;
  return new Vector3(
    north ? 0 : side * Math.sin(VIEW_AZIMUTH) * Math.cos(elevation),
    Math.sin(elevation),
    (north ? -1 : Math.cos(VIEW_AZIMUTH)) * Math.cos(elevation)
  )
    .multiplyScalar(distance)
    .applyQuaternion(frame);
}
/**
 * Distance at which a craft `height` tall and `width` across (its widest horizontal extent) fills about
 * half of the frame: 50 % of its height (42 % for a craft under 8 m on a wide screen, where it would
 * otherwise stand large in a lot of empty width), or 70 % of its width where that is the tighter fit (a wide aircraft,
 * any craft on an upright phone). `fov` is the vertical field of view in degrees.
 */
export function flightViewDistance(height: number, width: number, fov: number, aspect: number): number {
  const vertical = Math.tan((fov * Math.PI) / 360),
    horizontal = vertical * Math.max(0.01, aspect);
  // The wide-screen margin is for small craft: a tall rocket is already a thin line in a wide frame.
  const wide = Math.min(1, Math.max(0, (aspect - 1.2) / 0.4)) * Math.min(1, Math.max(0, (16 - height) / 8)),
    fill = 0.5 - 0.08 * wide * wide * (3 - 2 * wide);
  return Math.max(5, height / (2 * vertical * fill), width / (2 * horizontal * 0.7));
}

// Three r180 caches this frame at construction. Keep it synchronized with the
// local vertical so orbit/pan input and camera.lookAt use the same up direction.
export function setOrbitUp(controls: OrbitControls, up: Vector3): void {
  controls.object.up.copy(up);
  if (!hasFrame(controls)) throw Error('OrbitControls の内部フレーム(_quat/_quatInverse)が見つかりません');
  controls._quat.setFromUnitVectors(controls.object.up, worldUp);
  controls._quatInverse.copy(controls._quat).invert();
}

export function frameTrackedVessel(controls: OrbitControls, focus: Vector3, up: Vector3): void {
  setOrbitUp(controls, up);
  controls.target.copy(focus);
  const offset = new Vector3(14, 10, 18).applyQuaternion(new Quaternion().setFromUnitVectors(worldUp, up));
  controls.object.position.copy(focus).add(offset);
  controls.update();
}

// Apply after OrbitControls, including its damping. Do not move the focus or
// the vessel. Water mode deliberately permits the camera below sea level.
export function constrainSurfaceCamera(controls: OrbitControls, center: Vector3, radius: number): boolean {
  const camera = controls.object,
    radial = camera.position.clone().sub(center);
  if (!('near' in camera) || typeof camera.near !== 'number')
    throw Error('カメラの近クリップ面(near)が見つかりません');
  const minimum = radius + Math.max(0.5, camera.near * 2);
  if (radial.lengthSq() >= minimum * minimum) return false;
  if (radial.lengthSq() < 1e-12) radial.copy(camera.up);
  camera.position.copy(center).add(radial.setLength(minimum));
  camera.lookAt(controls.target);
  return true;
}

/** Lowest camera height above the ground or the water in flight, metres (the near plane may ask for more): above the grass. */
export const CAMERA_GROUND_MARGIN = 1.2;
/**
 * The largest polar angle (measured from the local vertical at the orbit target, OrbitControls'
 * maxPolarAngle) at which a camera `distance` from a target `targetAltitude` above a body of `radius` is
 * still `margin` above the surface. Dragging or key-turning the view downwards stops there: the camera
 * keeps its distance and stays above the ground, as in KSP, instead of being pushed up through the craft.
 * π (no limit) when the whole orbit sphere clears the surface: in orbit, or zoomed in on a craft high up.
 * `submerged`: the craft is under water; the view follows it below the sea surface, without a limit.
 */
export function groundPolarLimit(
  radius: number,
  targetAltitude: number,
  distance: number,
  margin = CAMERA_GROUND_MARGIN,
  submerged = false
): number {
  if (submerged || !(distance > 0) || !(radius > 0)) return Math.PI;
  const target = radius + targetAltitude,
    lowest = radius + margin;
  if (!(target > 0)) return Math.PI;
  // |target·up + distance·dir|² ≥ lowest², with cos = up·dir.
  const cos = (lowest * lowest - target * target - distance * distance) / (2 * target * distance);
  if (cos <= -1) return Math.PI;
  // A target lower than the margin and nearer than the shortfall cannot be seen from above the margin at
  // this distance: the view stays just off the vertical and constrainSurfaceCamera lifts the camera.
  return Math.max(1e-3, Math.acos(Math.min(1, cos)));
}

// Arrow-key orbit: Left/Right turn around the local vertical (camera.up); Up raises the camera
// to look down more, Down lowers it.
// Keeps the distance and stays inside the controls' polar range, short of the poles.
export const ARROW_ORBIT = {azimuthRate: Math.PI / 2, polarRate: Math.PI / 3};
export function orbitByArrows(
  controls: OrbitControls,
  held: {has(code: string): boolean},
  dt: number
): boolean {
  const turn = (held.has('ArrowLeft') ? 1 : 0) - (held.has('ArrowRight') ? 1 : 0),
    tilt = (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0);
  if ((!turn && !tilt) || !(dt > 0)) return false;
  const up = controls.object.up.clone().normalize(),
    offset = controls.object.position.clone().sub(controls.target),
    distance = offset.length();
  if (!(distance > 0)) return false;
  offset.applyAxisAngle(up, turn * ARROW_ORBIT.azimuthRate * dt);
  const polar = Math.acos(Math.min(1, Math.max(-1, offset.dot(up) / distance))),
    margin = 1e-3;
  const min = Math.max(controls.minPolarAngle ?? 0, margin),
    max = Math.min(controls.maxPolarAngle ?? Math.PI, Math.PI - margin);
  const next = Math.min(max, Math.max(min, polar - tilt * ARROW_ORBIT.polarRate * dt)),
    axis = new Vector3().crossVectors(up, offset);
  if (axis.lengthSq() > 1e-12 && next !== polar) offset.applyAxisAngle(axis.normalize(), next - polar);
  controls.object.position.copy(controls.target).add(offset);
  return true;
}

/**
 * Mouse buttons of the 3D view. In flight the left button is free (a click on the scene does nothing
 * there), so left drag turns the view like right drag. The workshop keeps the left button for picking
 * and placing parts and for the move/rotate handles; a left press on empty space (`emptyPress`,
 * workshopEmptyPress below) turns the view there too.
 *
 * `modifier`: Shift, Ctrl or Cmd is held as the button goes down. OrbitControls swaps turn and pan under
 * a modifier; in flight Shift is the throttle, so the assignment is swapped back there and a drag turns
 * the view whatever is held (the middle button always pans). The workshop keeps Shift + right drag = pan.
 */
export function sceneMouseButtons(
  flying: boolean,
  modifier = false,
  emptyPress = false
): {LEFT: MOUSE | null; MIDDLE: MOUSE; RIGHT: MOUSE} {
  const turn = flying && modifier ? MOUSE.PAN : MOUSE.ROTATE,
    pan = flying && modifier ? MOUSE.ROTATE : MOUSE.PAN;
  return {LEFT: flying || emptyPress ? turn : null, MIDDLE: pan, RIGHT: turn};
}
/**
 * A left press in the workshop that may turn the view when dragged: it starts on empty space (no part
 * under the pointer), on no move/rotate handle, and no part is being placed (the ghost follows the pointer
 * and the press places it). A press that does not move still counts as a click (workshopClick): on empty
 * space that puts the selection away, as before.
 */
export function workshopEmptyPress(press: {
  button: number;
  placing: boolean;
  onGizmo: boolean;
  onPart: boolean;
}): boolean {
  return press.button === 0 && !press.placing && !press.onGizmo && !press.onPart;
}
/** Movement (px) from press to release that still counts as a click in the workshop. */
export const WORKSHOP_CLICK_SLOP = 5;
export function workshopClick(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) <= WORKSHOP_CLICK_SLOP;
}
/**
 * Zoom on keys: PageUp and `+` move in, PageDown and `-` move out. By physical key (`Equal` is the key
 * right of `-`: `=`/`+` on a US keyboard, `^` on a Japanese one), so no Shift is needed: Shift is the
 * throttle in flight.
 */
export const zoomKeys: Readonly<Record<string, number>> = {
  PageUp: 1,
  Equal: 1,
  NumpadAdd: 1,
  PageDown: -1,
  Minus: -1,
  NumpadSubtract: -1
};
/** Keys that move a camera: the arrows and the zoom keys. */
export const isCameraKey = (code: string): boolean => code.startsWith('Arrow') || code in zoomKeys;
type Held = {has(code: string): boolean};
/** Held camera keys as signed commands: turn +1 = Left, tilt +1 = Up, zoom +1 = in. Opposite keys cancel. */
export function cameraKeyMotion(held: Held): {turn: number; tilt: number; zoom: number} {
  let zoom = 0;
  for (const [code, sign] of Object.entries(zoomKeys)) if (held.has(code)) zoom += sign;
  return {
    turn: (held.has('ArrowLeft') ? 1 : 0) - (held.has('ArrowRight') ? 1 : 0),
    tilt: (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0),
    zoom: Math.sign(zoom)
  };
}
/** Key zoom rate: the distance (the map's extent) halves or doubles in ln 2 / KEY_ZOOM_RATE ≈ 0.46 s. */
export const KEY_ZOOM_RATE = 1.5;
/** Key zoom of the 3D view: keeps the direction, stays inside the controls' distance range. */
export function zoomByKeys(controls: OrbitControls, held: Held, dt: number): boolean {
  const {zoom} = cameraKeyMotion(held);
  if (!zoom || !(dt > 0)) return false;
  const offset = controls.object.position.clone().sub(controls.target),
    distance = offset.length();
  if (!(distance > 0)) return false;
  const next = Math.min(
    controls.maxDistance,
    Math.max(controls.minDistance, distance * Math.exp(-zoom * KEY_ZOOM_RATE * dt))
  );
  if (Math.abs(next - distance) <= distance * 1e-12) return false;
  controls.object.position.copy(controls.target).add(offset.setLength(next));
  return true;
}
/**
 * The orbit map's view after `dt` seconds of held camera keys. The arrows turn it the way the same drag
 * does: Left like dragging left, Up like dragging down (seen more from above), as in the 3D view.
 */
export const MAP_KEYS = {yawRate: Math.PI / 2, pitchRate: Math.PI / 3, pitchLimit: Math.PI / 2};
export type MapView = {yaw: number; pitch: number; extent: number | null};
export function mapViewByKeys(
  view: MapView,
  held: Held,
  dt: number,
  clampExtent: (extent: number) => number = x => x
): MapView | null {
  const {turn, tilt, zoom} = cameraKeyMotion(held);
  if ((!turn && !tilt && !zoom) || !(dt > 0)) return null;
  return {
    yaw: view.yaw - turn * MAP_KEYS.yawRate * dt,
    pitch: Math.min(
      MAP_KEYS.pitchLimit,
      Math.max(-MAP_KEYS.pitchLimit, view.pitch + tilt * MAP_KEYS.pitchRate * dt)
    ),
    extent:
      view.extent === null || !zoom
        ? view.extent
        : clampExtent(view.extent * Math.exp(-zoom * KEY_ZOOM_RATE * dt))
  };
}
/** Which view the held camera keys drive: none in the space centre, the map while it is open, else the 3D view. */
export function cameraKeyView(at: {center: boolean; mapOpen: boolean}): 'none' | 'map' | 'scene' {
  return at.center ? 'none' : at.mapOpen ? 'map' : 'scene';
}
