// Spoiler panels of a wing that has them (`spoilers`, wing-section.ts): a row of plates let into the upper
// surface ahead of the trailing edge, hinged at their leading edges. All the panels of a wing are one mesh
// turning about one hinge line (one draw call per wing); their shape follows the wing's own surface, found by
// casting rays at its model once per part type. No import-time side effects.
import type {Shaped} from './shape.js';
import * as T from 'three';
import {PARTS, spec} from './catalog.js';
import {assetModel, modelHere} from './asset-loader.js';
import {bakeAddedDetail} from './part-materials.js';

/** Panel deflection (radians) fully out: ground spoilers. Half out, speedbrakes in flight, stand at half this. */
export const SPOILER_MAX_ANGLE = T.MathUtils.degToRad(55);
/**
 * Spanwise extent of the panels as fractions of the half span from the part's centre (root at -1, tip at
 * +1), the number of panels, and their chord as a share of the wing's box. A tapered panel keeps its spoilers
 * inboard, where its chord is deep; a constant-chord section carries them over most of its span.
 */
interface SpoilerLayout {
  from: number;
  to: number;
  panels: number;
  chord: number;
}
const LAYOUTS: Record<string, SpoilerLayout> = {
  constant: {from: -0.88, to: 0.88, panels: 4, chord: 0.1},
  tapered: {from: -0.88, to: 0.2, panels: 3, chord: 0.11}
};
/** Height of a stowed panel above the skin (share of the wing's thickness), and the panel's own depth. */
const PROUD = 0.012,
  DEPTH = 0.05,
  // Spanwise gap between panels and the gap left ahead of the trailing edge (shares of the wing's box).
  SPAN_GAP = 0.006,
  AFT_GAP = 0.012;
interface SpoilerShape {
  geometry: T.BufferGeometry;
  /** The hinge line: a point on it and the rotation taking +X onto it, in the model's frame. */
  origin: T.Vector3;
  quaternion: T.Quaternion;
}
const shapes = new Map<string, SpoilerShape | null>();

/** Height of the model's upper surface at (x, y) in its own frame, or null where a ray from above misses it. */
function surfaceHeight(model: T.Object3D, ray: T.Raycaster, x: number, y: number, top: number) {
  const world = model.matrixWorld;
  ray.set(new T.Vector3(x, y, top).applyMatrix4(world), new T.Vector3(0, 0, -1).transformDirection(world));
  const hit = ray.intersectObject(model, true)[0];
  return hit ? hit.point.applyMatrix4(world.clone().invert()).z : null;
}

function buildShape(type: string): SpoilerShape | null {
  const definition = PARTS[type],
    [width, chord, thickness] = definition.size,
    model = assetModel(type);
  model.updateMatrixWorld(true);
  const ray = new T.Raycaster(),
    top = thickness * 2,
    trailing = -chord / 2,
    // A wing whose leading edge runs parallel to its trailing edge is a constant-chord section.
    tipChord = (() => {
      for (let y = chord / 2; y > trailing; y -= chord / 200)
        if (surfaceHeight(model, ray, width * 0.45, y, top) !== null) return y - trailing;
      return 0;
    })(),
    layout = tipChord > 0.9 * chord ? LAYOUTS.constant : LAYOUTS.tapered,
    aft = trailing + AFT_GAP * chord,
    fore = aft + layout.chord * chord,
    proud = PROUD * thickness,
    depth = DEPTH * thickness,
    pitch = ((layout.to - layout.from) * width) / 2 / layout.panels,
    gap = SPAN_GAP * width;
  // Each panel: a 3 x 2 grid on the skin (its leading edge, middle and trailing edge at both ends), lifted
  // by `proud`, over a bottom face `depth` below the skin, hidden inside the wing while stowed.
  const panels: {x: [number, number]; z: number[][]}[] = [];
  for (let i = 0; i < layout.panels; i++) {
    const x0 = (layout.from * width) / 2 + i * pitch + gap / 2,
      x1 = x0 + pitch - gap,
      z: number[][] = [];
    for (const x of [x0, x1]) {
      const row: number[] = [];
      for (const y of [fore, (fore + aft) / 2, aft]) {
        const h = surfaceHeight(model, ray, x, y, top);
        if (h === null) return null;
        row.push(h + proud);
      }
      z.push(row);
    }
    panels.push({x: [x0, x1], z});
  }
  // The hinge line through the leading edges of the innermost and outermost panels.
  const first = panels[0],
    last = panels[panels.length - 1],
    a = new T.Vector3(first.x[0], fore, first.z[0][0]),
    b = new T.Vector3(last.x[1], fore, last.z[1][0]),
    axis = b.clone().sub(a).normalize(),
    quaternion = new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), axis),
    inverse = quaternion.clone().invert();
  const positions: number[] = [],
    index: number[] = [];
  const vertex = (x: number, y: number, z: number) => {
    const v = new T.Vector3(x, y, z).sub(a).applyQuaternion(inverse);
    positions.push(v.x, v.y, v.z);
    return positions.length / 3 - 1;
  };
  const quad = (p: number, q: number, r: number, s: number) => index.push(p, q, r, p, r, s);
  const ys = [fore, (fore + aft) / 2, aft];
  for (const panel of panels) {
    // top[end][station], bottom[end][station]; ends at x0, x1, stations fore to aft.
    const topV = panel.x.map((x, e) => ys.map((y, s) => vertex(x, y, panel.z[e][s]))),
      bottomV = panel.x.map((x, e) => ys.map((y, s) => vertex(x, y, panel.z[e][s] - proud - depth)));
    for (let s = 0; s < 2; s++) {
      // Upper face (normal +Z): x0 -> x1 then aft -> fore.
      quad(topV[0][s], topV[0][s + 1], topV[1][s + 1], topV[1][s]);
      // Lower face (normal -Z).
      quad(bottomV[0][s], bottomV[1][s], bottomV[1][s + 1], bottomV[0][s + 1]);
      // End faces.
      quad(topV[0][s], bottomV[0][s], bottomV[0][s + 1], topV[0][s + 1]);
      quad(topV[1][s], topV[1][s + 1], bottomV[1][s + 1], bottomV[1][s]);
    }
    // Leading and trailing edges.
    quad(topV[0][0], topV[1][0], bottomV[1][0], bottomV[0][0]);
    quad(topV[0][2], bottomV[0][2], bottomV[1][2], topV[1][2]);
  }
  // Flat-shaded plates: every face its own normal, so the edges stay crisp at any distance.
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  geometry.dispose();
  // The part shader's panel lines and wear continue the wing's own, as the panel stands stowed.
  bakeAddedDetail(flat, new T.Matrix4().compose(a, quaternion, new T.Vector3(1, 1, 1)), model);
  return {geometry: flat, origin: a, quaternion};
}

/** The skin material of a wing model: the material its largest painted surface uses. */
function skinMaterial(visual: T.Object3D): T.Material | null {
  let best: T.Material | null = null,
    most = -1;
  visual.traverse(node => {
    if (!(node instanceof T.Mesh) || Array.isArray(node.material)) return;
    const count = node.geometry.index?.count ?? node.geometry.getAttribute('position').count;
    if (/white|Ceramic/i.test(node.material.name) && count > most) {
      most = count;
      best = node.material;
    }
  });
  return best;
}

/**
 * Adds the spoiler panels to a wing's cloned model, on the face that stands up in the craft (`upward`: the
 * part's local +Z points up; otherwise its -Z face, mirrored). Returns the mesh to turn (`rotation.x`, see
 * setSpoilers), or null for a part without spoilers.
 */
export function addSpoilers(visual: T.Object3D, {type, shape: own}: Shaped, upward: boolean): T.Mesh | null {
  // A shaped wing brings its own, in a frame along their hinge (part-visuals.ts shapeModel).
  if (own) {
    const plates = visual.getObjectByName('Spoilers')?.children[0];
    return plates instanceof T.Mesh ? plates : null;
  }
  if (!PARTS[type].spoilers || !modelHere(type)) return null;
  if (!shapes.has(type)) shapes.set(type, buildShape(type));
  const shape = shapes.get(type),
    material = skinMaterial(visual);
  if (!shape || !material) return null;
  const side = new T.Group(),
    hinge = new T.Group(),
    mesh = new T.Mesh(shape.geometry, material);
  if (!upward) side.scale.z = -1;
  hinge.position.copy(shape.origin);
  hinge.quaternion.copy(shape.quaternion);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.sharedAsset = true;
  hinge.add(mesh);
  side.add(hinge);
  visual.add(side);
  return mesh;
}

/** Stands the panels at deployment `s` (0 to 1): fully out on the ground, half out as speedbrakes. */
export function setSpoilers(mesh: T.Object3D, s: number) {
  mesh.rotation.x = -T.MathUtils.clamp(s, 0, 1) * SPOILER_MAX_ANGLE;
}

/** Aft travel of a slotted flap at its last setting (share of its chord), and its drop below the wing. */
const FOWLER_AFT = 0.3,
  FOWLER_DROP = 0.08;
interface FlapTrack {
  hinge: T.Object3D;
  part: Shaped;
  restY: number;
  restZ: number;
  /** Metres per degree of flap setting. */
  aft: number;
  drop: number;
}
const tracks = new WeakMap<T.Object3D, FlapTrack>(),
  spoilerMeshes = new WeakMap<T.Object3D, T.Object3D>();
/**
 * Records where a flap's hinge rests, for the Fowler motion of updateWingVisual: a slotted flap runs aft
 * and down on its tracks as it deploys, opening the slot behind the wing; a flaperon, hinged rather than
 * tracked, moves half as far. `upward`: the part's local +Z points up in the craft.
 */
export function trackFlap(o: T.Object3D, hinge: T.Object3D, part: Shaped, upward: boolean) {
  const d = spec(part);
  if (!d.flapAngles || !d.fowler) return;
  const share = d.controlAxis ? 0.5 : 1,
    full = d.flapAngles[d.flapAngles.length - 1];
  tracks.set(o, {
    hinge,
    part: {type: part.type, shape: part.shape},
    restY: hinge.position.y,
    restZ: hinge.position.z,
    aft: (FOWLER_AFT * share * d.size[1]) / full,
    drop: ((upward ? -1 : 1) * FOWLER_DROP * share * d.size[1]) / full
  });
}
/** Adds a wing's spoiler panels (addSpoilers) to the part object `o` holding its model. */
export function fitSpoilers(o: T.Object3D, visual: T.Object3D, part: Shaped, upward: boolean) {
  const mesh = addSpoilers(visual, part, upward);
  if (mesh) spoilerMeshes.set(o, mesh);
}
/**
 * The high-lift visuals of one part object as the flight stands: its spoiler panels (`spoilers`, 0 to 1)
 * and, for a flap, its travel along the track at the flap setting `flapPosition` (`setting` gives its
 * angle; the hinge rotation is the part's deflection, set apart). Allocates nothing.
 */
export function updateWingVisual(
  o: T.Object3D,
  flight: {spoilers: number; flapPosition: number},
  setting: (part: Shaped, position: number) => number
) {
  const spoiler = spoilerMeshes.get(o);
  if (spoiler) setSpoilers(spoiler, flight.spoilers);
  const track = tracks.get(o);
  if (track) {
    const degrees = setting(track.part, flight.flapPosition);
    track.hinge.position.y = track.restY - track.aft * degrees;
    track.hinge.position.z = track.restZ + track.drop * degrees;
  }
}
