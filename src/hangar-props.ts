// Ground equipment of the assembly hall: each prop is one merged geometry with vertex colours, built once
// from boxes and cylinders at real size (metres, standing on y = 0, its working side toward −x), and
// drawn as one InstancedMesh per kind. They give the hall its human scale: a hall for an 80 m craft gets
// more of them, never bigger ones.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
type Rgb = T.Vector3Tuple;
const RED: Rgb = [0.2, 0.022, 0.016],
  YELLOW: Rgb = [0.36, 0.2, 0.012],
  BLACK: Rgb = [0.008, 0.009, 0.01],
  RUBBER: Rgb = [0.012, 0.012, 0.013],
  STEEL: Rgb = [0.05, 0.06, 0.066],
  GALVANISED: Rgb = [0.11, 0.125, 0.13],
  WHITE: Rgb = [0.34, 0.35, 0.34],
  WOOD: Rgb = [0.13, 0.085, 0.045],
  WOOD_DARK: Rgb = [0.085, 0.055, 0.03],
  BLUE: Rgb = [0.015, 0.05, 0.13],
  ORANGE: Rgb = [0.42, 0.1, 0.012];
/** Collects coloured boxes and cylinders and merges them into one geometry. */
class PropBuilder {
  private readonly pieces: T.BufferGeometry[] = [];
  private readonly euler = new T.Euler();
  private readonly matrix = new T.Matrix4();
  private add(geometry: T.BufferGeometry, at: T.Vector3Tuple, rgb: Rgb, rotation: T.Vector3Tuple) {
    this.matrix.makeRotationFromEuler(this.euler.set(...rotation)).setPosition(...at);
    geometry.applyMatrix4(this.matrix);
    const count = geometry.getAttribute('position').count,
      colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set(rgb, i * 3);
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
    geometry.deleteAttribute('uv');
    this.pieces.push(geometry);
    return this;
  }
  box(size: T.Vector3Tuple, at: T.Vector3Tuple, rgb: Rgb, rotation: T.Vector3Tuple = [0, 0, 0]) {
    return this.add(new T.BoxGeometry(...size), at, rgb, rotation);
  }
  /** Cylinder along Y before `rotation`; `top` is its upper radius when it tapers. */
  rod(
    radius: number,
    length: number,
    at: T.Vector3Tuple,
    rgb: Rgb,
    rotation: T.Vector3Tuple = [0, 0, 0],
    top = radius
  ) {
    return this.add(new T.CylinderGeometry(top, radius, length, 12), at, rgb, rotation);
  }
  /** A wheel on an axle along z. */
  wheel(radius: number, width: number, at: T.Vector3Tuple) {
    return this.rod(radius, width, at, RUBBER, [Math.PI / 2, 0, 0]).rod(
      radius * 0.5,
      width * 1.1,
      at,
      GALVANISED,
      [Math.PI / 2, 0, 0]
    );
  }
  /** A straight member from `a` to `b` with a square section. */
  beam(a: T.Vector3Tuple, b: T.Vector3Tuple, thickness: number, rgb: Rgb) {
    const from = new T.Vector3(...a),
      to = new T.Vector3(...b),
      geometry = new T.BoxGeometry(thickness, from.distanceTo(to), thickness),
      q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    geometry.applyQuaternion(q);
    return this.add(geometry, from.add(to).multiplyScalar(0.5).toArray(), rgb, [0, 0, 0]);
  }
  build(): T.BufferGeometry {
    const merged = mergeGeometries(this.pieces);
    for (const piece of this.pieces) piece.dispose();
    if (!merged) throw Error('小道具の形状を結合できません');
    return merged;
  }
}
/** Tool cart: drawer cabinet on castors with a push handle and a tray of tools. */
function toolCart() {
  const b = new PropBuilder()
    .box([1.0, 0.72, 0.5], [0, 0.53, 0], RED)
    .box([1.04, 0.03, 0.54], [0, 0.9, 0], BLACK);
  for (let i = 0; i < 5; i++) {
    const y = 0.25 + i * 0.135;
    b.box([0.94, 0.012, 0.012], [0, y - 0.06, 0.252], BLACK).box(
      [0.5, 0.018, 0.02],
      [0, y, 0.262],
      GALVANISED
    );
  }
  b.box([0.03, 0.3, 0.03], [0.5, 1.0, -0.2], GALVANISED)
    .box([0.03, 0.3, 0.03], [0.5, 1.0, 0.2], GALVANISED)
    .rod(0.018, 0.46, [0.52, 1.14, 0], GALVANISED, [Math.PI / 2, 0, 0])
    .box([0.3, 0.07, 0.16], [-0.2, 0.95, 0.05], BLUE)
    .box([0.36, 0.03, 0.05], [0.18, 0.93, -0.1], GALVANISED);
  for (const x of [-0.4, 0.4]) for (const z of [-0.19, 0.19]) b.wheel(0.07, 0.04, [x, 0.07, z]);
  return b.build();
}
/** Fuel bowser: a tank on a four-wheel chassis with a tow bar, hose reel and filler hatch. */
function bowser() {
  const b = new PropBuilder()
    .rod(0.58, 2.3, [0, 1.12, 0], WHITE, [0, 0, Math.PI / 2])
    .rod(0.52, 2.5, [0, 1.12, 0], WHITE, [0, 0, Math.PI / 2])
    .rod(0.595, 0.16, [-0.55, 1.12, 0], ORANGE, [0, 0, Math.PI / 2])
    .rod(0.595, 0.16, [0.55, 1.12, 0], ORANGE, [0, 0, Math.PI / 2])
    .rod(0.16, 0.1, [0.1, 1.72, 0], STEEL)
    .box([2.7, 0.12, 0.9], [0, 0.5, 0], STEEL)
    .box([0.5, 0.5, 0.8], [-1.05, 0.8, 0], YELLOW)
    .rod(0.2, 0.3, [-1.05, 1.2, 0], BLACK, [Math.PI / 2, 0, 0])
    .beam([1.35, 0.5, 0], [2.3, 0.32, 0], 0.07, STEEL)
    .rod(0.07, 0.05, [2.32, 0.32, 0], STEEL);
  for (const x of [-0.85, 0.85]) for (const z of [-0.52, 0.52]) b.wheel(0.3, 0.2, [x, 0.3, z]);
  for (const z of [-0.47, 0.47]) b.box([1.2, 0.03, 0.26], [-0.85, 0.63, z], STEEL);
  return b.build();
}
/** Cable reel: two flanges, a drum of cable, chocks. */
function cableReel() {
  const b = new PropBuilder().rod(0.42, 0.72, [0, 0.72, 0], ORANGE, [Math.PI / 2, 0, 0]);
  for (const z of [-0.4, 0.4])
    b.rod(0.72, 0.06, [0, 0.72, z], WOOD, [Math.PI / 2, 0, 0]).rod(0.12, 0.08, [0, 0.72, z], STEEL, [
      Math.PI / 2,
      0,
      0
    ]);
  for (const x of [-0.5, 0.5]) b.box([0.22, 0.12, 0.9], [x, 0.06, 0], WOOD_DARK, [0, 0, x > 0 ? 0.5 : -0.5]);
  return b.build();
}
/** Pallet with strapped crates. */
function pallet() {
  const b = new PropBuilder();
  for (const z of [-0.45, 0, 0.45]) b.box([1.2, 0.1, 0.1], [0, 0.05, z], WOOD_DARK);
  for (let i = 0; i < 6; i++) b.box([0.16, 0.025, 1.0], [-0.52 + i * 0.208, 0.113, 0], WOOD);
  b.box([1.05, 0.8, 0.9], [0, 0.53, 0], WOOD).box(
    [0.6, 0.5, 0.6],
    [-0.15, 1.18, 0.05],
    WOOD_DARK,
    [0, 0.2, 0]
  );
  for (const x of [-0.3, 0.3])
    b.box([0.04, 0.82, 0.006], [x, 0.53, 0.453], BLACK)
      .box([0.04, 0.82, 0.006], [x, 0.53, -0.453], BLACK)
      .box([0.04, 0.006, 0.91], [x, 0.933, 0], BLACK);
  for (const x of [-0.53, 0.53])
    for (const y of [0.2, 0.86]) b.box([0.012, 0.05, 0.92], [x, y, 0], WOOD_DARK);
  b.box([0.3, 0.2, 0.004], [0.05, 0.6, 0.455], WHITE);
  return b.build();
}
/**
 * Mobile work platform: stairs with stringers and handrails climbing toward −x to a railed deck 2 m up,
 * on a braced frame with castors. The deck's open side faces −x (the craft).
 */
function workPlatform() {
  const b = new PropBuilder(),
    top = 2.0,
    steps = 9,
    run = 0.26,
    rise = top / (steps + 1);
  b.box([1.2, 0.05, 1.0], [-0.6, top, 0], GALVANISED);
  for (let i = 0; i < steps; i++)
    b.box([0.24, 0.035, 0.84], [(i + 0.5) * run, top - (i + 1) * rise, 0], GALVANISED);
  const foot: T.Vector3Tuple = [steps * run + 0.12, 0.08, 0];
  for (const z of [-0.45, 0.45]) {
    b.beam([0, top - 0.05, z], [foot[0], foot[1], z], 0.06, STEEL);
    // Handrail and its posts along the stairs, then round the deck.
    b.beam([0, top + 1.0, z], [foot[0], foot[1] + 1.0, z], 0.04, YELLOW);
    b.beam([0, top + 0.5, z], [foot[0], foot[1] + 0.5, z], 0.03, YELLOW);
    for (const t of [0, 0.5, 1]) {
      const x = foot[0] * t,
        y = top + (foot[1] - top) * t;
      b.box([0.04, 1.0, 0.04], [x, y + 0.5, z], YELLOW);
    }
    for (const y of [0.5, 1.0]) b.box([1.2, 0.04, 0.04], [-0.6, top + y, z * 1.07], YELLOW);
    for (const x of [-1.18, -0.6]) b.box([0.04, 1.0, 0.04], [x, top + 0.5, z * 1.07], YELLOW);
    // Legs under the deck, braced, on castors.
    for (const x of [-1.15, -0.05]) {
      b.box([0.06, top - 0.16, 0.06], [x, top / 2 + 0.06, z], STEEL);
      b.wheel(0.08, 0.05, [x, 0.08, z]);
    }
    b.beam([-1.15, 0.3, z], [-0.05, top - 0.2, z], 0.035, STEEL);
    b.box([1.1, 0.05, 0.05], [-0.6, 0.3, z], STEEL);
    b.wheel(0.08, 0.05, [foot[0], 0.08, z]);
  }
  b.box([0.05, 0.05, 0.9], [foot[0], 0.2, 0], STEEL).box([0.05, 0.05, 0.9], [-1.15, 0.3, 0], STEEL);
  // A chain across the open side.
  b.box([0.015, 0.015, 1.0], [-1.19, top + 0.9, 0], BLACK);
  return b.build();
}
/** One 2.5 m lift of scaffold (stack them): standards, ledgers, a diagonal brace, deck and guard rails. */
function scaffold() {
  const b = new PropBuilder(),
    w = 1.0,
    d = 0.65,
    h = 2.5;
  for (const x of [-w, w]) for (const z of [-d, d]) b.rod(0.03, h, [x, h / 2, z], GALVANISED);
  for (const y of [0.12, h - 0.1])
    for (const z of [-d, d]) b.rod(0.025, 2 * w, [0, y, z], GALVANISED, [0, 0, Math.PI / 2]);
  for (const y of [0.12, h - 0.1])
    for (const x of [-w, w]) b.rod(0.025, 2 * d, [x, y, 0], GALVANISED, [Math.PI / 2, 0, 0]);
  b.beam([-w, 0.15, d], [w, h - 0.15, d], 0.035, GALVANISED).beam(
    [w, 0.15, -d],
    [-w, h - 0.15, -d],
    0.035,
    GALVANISED
  );
  for (const z of [-0.42, 0, 0.42]) b.box([2 * w - 0.06, 0.04, 0.38], [0, h - 0.05, z], WOOD);
  for (const y of [0.55, 1.05]) {
    b.rod(0.02, 2 * w, [0, y, d], YELLOW, [0, 0, Math.PI / 2]);
    for (const x of [-w, w]) b.rod(0.02, 2 * d, [x, y, 0], YELLOW, [Math.PI / 2, 0, 0]);
  }
  b.box([2 * w, 0.14, 0.02], [0, 0.2, d + 0.02], WOOD_DARK);
  // Ladder up the back.
  for (const x of [0.3, 0.7]) b.rod(0.018, h, [x, h / 2, -d - 0.06], GALVANISED);
  for (let y = 0.3; y < h; y += 0.3) b.rod(0.014, 0.4, [0.5, y, -d - 0.06], GALVANISED, [0, 0, Math.PI / 2]);
  return b.build();
}
/** Hazard-striped bollard on a base plate. */
function bollard() {
  const b = new PropBuilder().rod(0.16, 0.02, [0, 0.01, 0], STEEL);
  for (let i = 0; i < 6; i++) b.rod(0.075, 0.15, [0, 0.095 + i * 0.15, 0], i % 2 ? BLACK : YELLOW);
  return b.rod(0.075, 0.03, [0, 0.935, 0], STEEL, [0, 0, 0], 0.04).build();
}
/** Traffic cone with a reflective band. */
function cone() {
  return new PropBuilder()
    .box([0.36, 0.03, 0.36], [0, 0.015, 0], BLACK)
    .rod(0.14, 0.24, [0, 0.15, 0], ORANGE, [0, 0, 0], 0.095)
    .rod(0.095, 0.12, [0, 0.33, 0], WHITE, [0, 0, 0], 0.07)
    .rod(0.07, 0.2, [0, 0.49, 0], ORANGE, [0, 0, 0], 0.03)
    .build();
}
/** Fire point for a wall or column (its back at x = 0, facing −x): board, extinguisher, sign. */
function firePoint() {
  return new PropBuilder()
    .box([0.03, 1.1, 0.5], [-0.015, 1.15, 0], RED)
    .box([0.012, 0.3, 0.3], [-0.036, 1.95, 0], WHITE)
    .box([0.012, 0.16, 0.16], [-0.044, 1.95, 0], RED)
    .rod(0.085, 0.5, [-0.14, 1.0, 0], RED)
    .rod(0.085, 0.06, [-0.14, 1.28, 0], RED, [0, 0, 0], 0.035)
    .rod(0.025, 0.07, [-0.14, 1.34, 0], BLACK)
    .box([0.13, 0.025, 0.03], [-0.16, 1.385, 0], BLACK)
    .beam([-0.19, 1.33, 0.05], [-0.2, 0.95, 0.09], 0.02, BLACK)
    .box([0.05, 0.04, 0.2], [-0.05, 0.86, 0], STEEL)
    .build();
}
/** Workbench with a shelf, a vice and a tool chest. */
function workbench() {
  const b = new PropBuilder()
    .box([1.9, 0.06, 0.8], [0, 0.9, 0], WOOD)
    .box([1.7, 0.03, 0.6], [0, 0.3, 0], STEEL);
  for (const x of [-0.88, 0.88])
    for (const z of [-0.34, 0.34]) b.box([0.06, 0.88, 0.06], [x, 0.44, z], STEEL);
  b.box([1.9, 0.5, 0.03], [0, 1.2, -0.39], STEEL)
    .box([0.5, 0.26, 0.3], [-0.5, 1.06, -0.15], RED)
    .box([0.52, 0.02, 0.32], [-0.5, 1.2, -0.15], BLACK)
    .box([0.16, 0.12, 0.14], [0.65, 0.99, 0.28], BLUE)
    .box([0.05, 0.1, 0.22], [0.65, 1.07, 0.3], STEEL)
    .rod(0.012, 0.3, [0.65, 1.0, 0.43], GALVANISED, [0, 0, Math.PI / 2])
    .box([0.35, 0.04, 0.24], [0.1, 0.95, 0.1], GALVANISED, [0, 0.3, 0]);
  return b.build();
}
// Seven-segment strokes of the digits used on bay numbers: a b c d e f g.
const DIGITS: Record<number, string> = {1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc'};
/** Bay number board for a wall or column (its back at x = 0, facing −x), centred on y = 0. */
function baySign(digit: number) {
  const b = new PropBuilder()
    .box([0.03, 1.3, 0.95], [-0.015, 0, 0], BLUE)
    .box([0.02, 1.22, 0.87], [-0.024, 0, 0], BLACK);
  b.box([0.024, 0.07, 0.87], [-0.026, -0.57, 0], YELLOW);
  const segments: Record<string, [y: number, z: number, upright: boolean]> = {
    a: [0.42, 0, false],
    g: [0.05, 0, false],
    d: [-0.32, 0, false],
    f: [0.235, -0.2, true],
    b: [0.235, 0.2, true],
    e: [-0.135, -0.2, true],
    c: [-0.135, 0.2, true]
  };
  for (const name of DIGITS[digit] ?? '') {
    const [y, z, upright] = segments[name];
    b.box(upright ? [0.012, 0.33, 0.08] : [0.012, 0.08, 0.4], [-0.04, y, z], WHITE);
  }
  return b.build();
}
export const PROP_KINDS = [
  'toolCart',
  'bowser',
  'cableReel',
  'pallet',
  'workPlatform',
  'scaffold',
  'bollard',
  'cone',
  'firePoint',
  'workbench',
  'sign1',
  'sign2',
  'sign3',
  'sign4',
  'sign5',
  'sign6'
] as const;
export type PropKind = (typeof PROP_KINDS)[number];
/** Builds every prop's geometry (the caller owns and keeps them). */
export function buildProps(): Record<PropKind, T.BufferGeometry> {
  return {
    toolCart: toolCart(),
    bowser: bowser(),
    cableReel: cableReel(),
    pallet: pallet(),
    workPlatform: workPlatform(),
    scaffold: scaffold(),
    bollard: bollard(),
    cone: cone(),
    firePoint: firePoint(),
    workbench: workbench(),
    sign1: baySign(1),
    sign2: baySign(2),
    sign3: baySign(3),
    sign4: baySign(4),
    sign5: baySign(5),
    sign6: baySign(6)
  };
}
