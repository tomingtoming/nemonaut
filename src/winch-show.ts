// The ring that parts a ship in two (winch-ring.ts), drawn: its yoke and the crew part's plate move off from its winches, the
// plate turns in the yoke, drums turn, jets blow, and the cables run between. All of it hangs in the ring's own object, so that
// nothing comes from two places at once: a cable stands as still as the ship. The part's own place is that of the winches. No import-time side effects.
import * as T from 'three';
import {createPlume, setPlumePower, type PlumeMesh} from './engine-plume.js';
import {CABLE_ANGLES, EYE, HINGE, SOCKET, WINCHES} from './winch-ring.js';

/** How a ring stands: closed is {paid: 0, turn: 0, jets: 0}. */
export interface WinchView {
  /** Metres of cable out: how far the yoke has moved from where it lies when closed. */
  paid: number;
  /** How far the crew part has turned about its hinge (rad, 0 to pi). */
  turn: number;
  /** How hard the jets push (-1 to 1): positive makes the ship turn faster about the ring's +X. */
  jets: number;
}
export const CLOSED: WinchView = {paid: 0, turn: 0, jets: 0};
/** Radius (m) of a cable, and of the drum it comes off. */
const CABLE = 0.008,
  DRUM = 0.15;
/** Mouths of the jets as the model has them: x and z are mirrored, `y` and `lean` those of either half. */
const JET = {
  x: 1.935,
  z: 0.365,
  winches: {y: -0.42, lean: -0.35},
  crew: {y: 0.46, lean: 0.35},
  radius: 0.054
};
interface Pieces {
  yoke: T.Object3D;
  upper: T.Object3D;
  drums: {drum: T.Object3D; axis: T.Vector3}[];
  cables: T.Mesh;
  jets: {plume: PlumeMesh; crew: boolean; blows: 1 | -1}[];
}
const fitted = new WeakMap<T.Object3D, Pieces>();

/**
 * Three round cables of unit height in one mesh. A cable far off is thinner than a pixel, and would come and go in dashes: it is
 * drawn a pixel wide and fainter instead.
 */
function cableMesh(): T.Mesh {
  const sides = 6,
    positions: number[] = [],
    axes: number[] = [],
    normals: number[] = [],
    index: number[] = [];
  for (const [x, , z] of WINCHES) {
    const first = positions.length / 3;
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < sides; i++) {
        const a = (2 * Math.PI * i) / sides;
        positions.push(x + CABLE * Math.cos(a), j, z + CABLE * Math.sin(a));
        axes.push(x, z);
        normals.push(Math.cos(a), 0, Math.sin(a));
      }
    for (let i = 0; i < sides; i++) {
      const a = first + i,
        b = first + ((i + 1) % sides);
      index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('cableAxis', new T.Float32BufferAttribute(axes, 2));
  geometry.setIndex(index);
  const pixel = {value: 0.001},
    material = new T.MeshStandardMaterial({
      name: 'Winch cable',
      color: 0xb9b6a8,
      roughness: 0.6,
      transparent: true,
      depthWrite: false
    });
  material.onBeforeCompile = shader => {
    shader.uniforms.uPixel = pixel;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 cableAxis;\nuniform float uPixel;\nvarying float vCover;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  float away = max(.01, -(modelViewMatrix * vec4(cableAxis.x, position.y, cableAxis.y, 1.)).z);
  float wide = max(1., .75 * uPixel * away / ${CABLE.toFixed(4)});
  vCover = 1. / wide;
  transformed.xz = cableAxis + (position.xz - cableAxis) * wide;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCover;')
      .replace(
        '#include <opaque_fragment>',
        '#include <opaque_fragment>\ngl_FragColor.a = clamp(1.15 * vCover, .55, 1.);'
      );
  };
  material.customProgramCacheKey = () => 'winch-cable';
  const mesh = new T.Mesh(geometry, material),
    size = new T.Vector2();
  mesh.name = 'Cables';
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget(),
      high = target ? target.height : renderer.getDrawingBufferSize(size).y;
    // (Angle of a pixel: the projection's own scale over half the picture's height.)
    pixel.value = 2 / (camera.projectionMatrix.elements[5] * Math.max(1, high));
  };
  return mesh;
}
/** Finds the pieces of a ring's model; nothing for any other part. */
export function fitWinch(o: T.Object3D, visual: T.Object3D): void {
  const yoke = visual.getObjectByName('Yoke'),
    upper = visual.getObjectByName('Upper');
  if (!yoke || !upper) return;
  const drums = CABLE_ANGLES.flatMap((a, i) => {
      const drum = visual.getObjectByName('Drum' + i);
      return drum ? [{drum, axis: new T.Vector3(-Math.sin(a), 0, Math.cos(a))}] : [];
    }),
    cables = cableMesh(),
    jets: Pieces['jets'] = [];
  cables.visible = false;
  visual.add(cables);
  for (const crew of [false, true])
    for (const x of [JET.x, -JET.x])
      for (const blows of [1, -1] as const) {
        const {y, lean} = crew ? JET.crew : JET.winches,
          plume = createPlume('rcs', JET.radius, 1.1);
        plume.quaternion.setFromUnitVectors(
          new T.Vector3(0, -1, 0),
          new T.Vector3(0, lean, blows).normalize()
        );
        plume.position.set(x, crew ? y - HINGE : y, blows * JET.z);
        (crew ? upper : visual).add(plume);
        jets.push({plume, crew, blows});
      }
  fitted.set(o, {yoke, upper, drums, cables, jets});
}
export function showWinch(o: T.Object3D | undefined, view: WinchView): void {
  const pieces = o && fitted.get(o);
  if (!pieces) return;
  const {yoke, upper, drums, cables, jets} = pieces,
    paid = Math.max(0, view.paid);
  yoke.position.y = upper.position.y = HINGE + paid;
  upper.rotation.x = view.turn;
  for (const {drum, axis} of drums) drum.quaternion.setFromAxisAngle(axis, -((paid / DRUM) % (2 * Math.PI)));
  cables.visible = paid > 0.001;
  cables.position.y = EYE;
  cables.scale.y = Math.max(1e-3, paid + SOCKET - EYE);
  // A plate turned half round has its bells the other way: which of them push is asked of where they look now.
  const way = Math.sign(Math.cos(view.turn)) || 1;
  for (const {plume, crew, blows} of jets) {
    const power = Math.max(0, view.jets * (crew ? -blows * way : blows));
    plume.visible = power > 0.01;
    setPlumePower(plume, Math.min(1, power));
  }
}
/** Where the pieces stand, for checks; null for any other part. */
export const winchPieces = (o: T.Object3D): Pieces | null => fitted.get(o) ?? null;
