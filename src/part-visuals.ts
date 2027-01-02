// Part visuals: a part's 3D object (model, hinge, gimbal, wheel, RCS plumes,
// cargo) and the rebuild of the craft's objects under craftRoot. No import-time side effects.
import * as T from 'three';
import {LaidCover, lieOn} from './skin-cover.js';
import {markGeometry, type LaidMark} from './skin-details.js';
import {makeSurfaceHinge} from './surface-hinge.js';
import {fitSpoilers, trackFlap, updateWingVisual} from './wing-spoilers.js';
import {flapSetting} from './aero.js';
import {fitTurbofan} from './turbofan-visuals.js';
import {drawsOf} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {filmMaterial, filmOf, measureFilm} from './film-wing.js';
import {fitLightParts, updateLightParts} from './light-parts.js';
import {fitWheel, updateWheel} from './reaction-wheels.js';
import {fitWinch} from './winch-show.js';
import {disposeFlex} from './engine-flex.js';
import {fitActuators} from './actuators.js';
import {wearHistoryOf} from './flown-show.js';
import {fitDetail} from './detail-levels.js';
import {offerLevels} from './skin-levels.js';
import {armSide, makeRoverWheel} from './rover-wheel.js';
import {disposePierced} from './skin-openings.js';
import {fitSaddles} from './saddles.js';
import {makeSolarWing} from './solar-wing-visual.js';
import {foldsUp, type SolarPart} from './solar-wings.js';
import {bulgesOn} from './gear-room.js';
import {fitGearLegs, hasGearLeg, makeGearLeg, poseGearLeg, setGearLeg} from './gear-legs.js';
import {spec} from './catalog.js';
import type {FlightPart, Flight} from './core.js';
import {RCS_DIRECTIONS, rcsOutlet} from './rcs.js';
import {syncCargoVisual} from './cargo-geometry.js';
import {disposeWreckVisual} from './failure-visuals.js';
import {createPlume, isPlume, releasePlume, setPlumePower, type PlumeMesh} from './engine-plume.js';
import {state} from './app-state.js';
import {objects, mainRenderQuality} from './scene.js';
import {drawnBody, drawnWing} from './skin-tail.js';
import {strapHalf} from './skin-joint.js';
import {buildSkin, type SkinLod, type SkinSurroundings} from './shape-mesh.js';
import type {Runs} from './skin-body.js';
import {deckPlace, deckPlan, type DeckStand} from './skin-flightdeck.js';
import {shapeSkin, wingSkin} from './shape-skin.js';
import {footOf, rootClear} from './skin-root.js';
import {SKIN_RATIO} from './surface-mount.js';
import {partRotation} from './part-frame.js';
import {liveryMaterial} from './livery.js';
import {shapeKey, type BodyShape, type PartShape, type Shaped, type WingShape} from './shape.js';
import type {Stacked} from './skin-joint.js';
import type {Behind} from './skin-root.js';
import type {HullBody} from './skin-hull.js';
import {assetModel, isLate, lateModel, withFlightDeck} from './asset-loader.js';
import {isClear, tunePartModel} from './part-materials.js';
import {dressCover, dressPart, undress, type Dresser} from './dress.js';
import {wearsFoil} from './livery-frame.js';
import {engineMaxThrust} from './resources.js';
import {screwRotor, screwSpinStep, screwSpinTarget} from './screw-spin.js';
import {
  gearFold,
  gearFoldPivot,
  gearStrutScale,
  gearStrutTop,
  gearTravel,
  isRetractable
} from './landing-gear.js';
type MeshLike = T.Object3D & {geometry?: T.BufferGeometry; material?: T.Material | T.Material[]};
/** Exit radius and length (m) of an RCS jet's plume: a short, wide puff of cold gas. */
const RCS_PLUME = {radius: 0.035, length: 0.75};
/**
 * Frees what the visuals under `root`, which is leaving the scene, own: wreck tints, the materials of
 * engine and RCS plumes (pooled by engine-plume.ts, which shares their geometry), and the geometry and
 * materials of other meshes that are not clones of a loaded model.
 */
export function disposeVisuals(root: T.Object3D) {
  disposeWreckVisual(root);
  disposeFlex(root);
  // Lane C.
  undress(root);
  root.traverse((o: MeshLike) => {
    // A leg's opening and doors are cut to its craft's skin (gear-legs.ts): their geometry is their own.
    if (o.userData.ownGeometry) o.geometry?.dispose();
    if (o instanceof T.Mesh) disposePierced(o);
    if (o.userData.sharedAsset) return;
    if (isPlume(o)) {
      releasePlume(o);
      return;
    }
    o.geometry?.dispose();
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
}
/** A copy of a loaded model; where a part's is still on its way, what stands in for it until it has come. */
export function cloneModel(type: string) {
  const stand = lateModel(type);
  if (stand) return stand;
  const model = assetModel(type).clone(true);
  model.traverse(m => {
    if (m instanceof T.Mesh) {
      // A glass canopy lets the light in on its pilot (lane E).
      m.castShadow = !isClear(m.material);
      // A canopy is thin cloth lit through: its own coarse shadow would lie on it in blocks.
      m.receiveShadow = type !== 'parachute-open';
      m.userData.sharedAsset = true;
    }
  });
  return model;
}
/** Models made from shapes, the last ones used: clones share their geometry, as those of a loaded model do. */
const shapeModels = new Map<string, T.Object3D>(),
  SHAPE_MODELS = 160;
const SKIN_LOD = {high: 0, medium: 1, low: 2} as const;
/** Lane D: while a shape is pulled its skins are made one step coarser, and at full detail when it is let go. */
let draft: 0 | 1 = 0;
export function draftSkins(on: boolean): void {
  draft = on ? 1 : 0;
}
const LODS = [0, 1, 2, 2] as const,
  skinLod = (tier: keyof typeof SKIN_LOD) => LODS[SKIN_LOD[tier] + draft];
/** The surroundings as a text that is equal where the skin comes out equal. */
function aroundKey(around: SkinSurroundings): string {
  return [
    around.bullet ? 'bullet' : '',
    around.shoe ? 'shoe' : '',
    around.paired ? 'pair' : '',
    around.clear?.toFixed(5) ?? '',
    ...[around.bend, around.behind].map(b =>
      b ? shapeKey(b.shape) + b.toOwn.elements.map(e => Math.round(e * 1e4) + 0).join() : ''
    ),
    around.behind ? aroundKey(around.behind.on) : '',
    around.folded ? shapeKey(around.folded) : '',
    around.wrapped ? 'wrapped' : '',
    around.fuselage ? 'fuselage' : '',
    around.glazed ? 'glazed' : '',
    around.runs ? 'run' + JSON.stringify(around.runs) : '',
    around.above ? 'above' + shapeKey(around.above) + JSON.stringify(around.stops ?? []) : '',
    ...(around.bulges ?? []).map(
      b =>
        'bulge' +
        [...b.toLeg.elements, ...b.humps.flatMap(h => [h.x, h.z, h.halfX, h.halfZ, h.high])]
          .map(e => Math.round(e * 1e3) + 0)
          .join()
    ),
    ...(around.mounts ?? []).map(m => [m.x, m.z, m.radius].map(v => Math.round(v * 1e3)).join()),
    ...(around.bodies ?? []).flatMap(b => [
      shapeKey(b.shape),
      // Tenths of a millimetre: four fins round a body have four different places, two wings of a kind one.
      b.toBody.elements.map(e => Math.round(e * 1e4) + 0).join()
    ])
  ].join('|');
}
/** The meshes of a shape's skin at one level, hung as they move. */
function assembled(shape: PartShape, around: SkinSurroundings, lod: SkinLod): T.Object3D {
  const own = new T.Group();
  // Pieces of one material are one mesh: one draw call.
  const meshes = new Map<string, {material: T.Material; geometries: T.BufferGeometry[]}>();
  for (const {role, geometry, pivot, axis, side} of buildSkin(shape, around, lod)) {
    if (role === 'door' && pivot) {
      // Hung at its sill, under the name by which cargo-geometry.ts opens it.
      const door = new T.Group(),
        mesh = new T.Mesh(geometry, liveryMaterial(role));
      door.name = side === 1 ? 'CargoDoorRight' : 'CargoDoorLeft';
      door.userData.swings = true;
      door.position.copy(pivot);
      mesh.position.copy(pivot).negate();
      door.add(mesh);
      own.add(door);
      continue;
    }
    if (role === 'spoiler' && pivot && axis && shape.kind === 'wing') {
      // In a frame along its hinge, whose Z looks out of the upper side: wing-spoilers.ts turns the mesh in it.
      const frame = new T.Group(),
        x = axis.clone().multiplyScalar(shape.hand),
        y = new T.Vector3(0, 1, 0).addScaledVector(x, -x.y).normalize();
      frame.name = 'Spoilers';
      frame.position.copy(pivot);
      frame.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, x.clone().cross(y)));
      frame.updateMatrix();
      geometry.applyMatrix4(frame.matrix.clone().invert());
      frame.add(new T.Mesh(geometry, liveryMaterial(role)));
      own.add(frame);
      continue;
    }
    // Lane E: tuned by its name as the canopy of any cockpit (part-materials.ts).
    const film = filmOf(shape),
      material =
        role === 'glass'
          ? new T.MeshStandardMaterial({name: 'Canopy glass'})
          : film && role !== 'fillet'
            ? filmMaterial(film.hand)
            : liveryMaterial(role),
      known = meshes.get(material.name);
    if (film && role !== 'fillet') measureFilm(geometry, shape);
    if (known) known.geometries.push(geometry);
    else meshes.set(material.name, {material, geometries: [geometry]});
    if (pivot && axis) own.userData.hinge = {pivot: pivot.toArray(), axis: axis.toArray()};
  }
  for (const {material, geometries} of meshes.values()) own.add(new T.Mesh(joined(geometries), material));
  return own;
}
function shapeModel(shape: PartShape, around: SkinSurroundings): T.Object3D {
  const {tier} = mainRenderQuality(),
    lod = skinLod(tier),
    key = [tier, lod, shapeKey(shape), aroundKey(around)].join('|');
  let model = shapeModels.get(key);
  // Asked for again: the youngest once more.
  shapeModels.delete(key);
  if (!model) {
    model = assembled(shape, around, lod);
    tunePartModel(model, tier === 'high');
    // Its coarser levels are made when it is first seen from far enough (detail-levels.ts).
    const geometries = (of: T.Object3D) => {
        const list: T.BufferGeometry[] = [];
        of.traverse(o => {
          if (o instanceof T.Mesh) list.push(o.geometry);
        });
        return list;
      },
      own = geometries(model);
    offerLevels(own, shapeSkin(shape).size, lod, coarser =>
      geometries(assembled(shape, around, LODS[coarser]))
    );
  }
  shapeModels.set(key, model);
  if (shapeModels.size > SHAPE_MODELS)
    for (const [oldest, old] of shapeModels) {
      // Still drawn somewhere, it is uploaded again; otherwise its buffers are free.
      old.traverse(o => {
        if (o instanceof T.Mesh) o.geometry.dispose();
      });
      shapeModels.delete(oldest);
      break;
    }
  return model;
}
/** One geometry of several with the attributes of skin-grid.ts; `feature` is filled in where only some have it. */
function joined(all: readonly T.BufferGeometry[]): T.BufferGeometry {
  if (all.length === 1) return all[0];
  const out = new T.BufferGeometry(),
    count = all.reduce((n, g) => n + g.getAttribute('position').count, 0),
    index: number[] = [];
  for (const name of new Set(all.flatMap(g => Object.keys(g.attributes)))) {
    const size = all.find(g => g.hasAttribute(name))?.getAttribute(name).itemSize ?? 1,
      values = new Float32Array(count * size);
    let at = 0;
    for (const g of all) {
      if (g.hasAttribute(name)) values.set(g.getAttribute(name).array, at);
      at += g.getAttribute('position').count * size;
    }
    out.setAttribute(name, new T.BufferAttribute(values, size));
  }
  let base = 0;
  for (const g of all) {
    const own = g.getIndex();
    if (own) for (let i = 0; i < own.count; i++) index.push(base + own.getX(i));
    base += g.getAttribute('position').count;
    g.dispose();
  }
  out.setIndex(index);
  return out;
}
/** The skin of a stock stack body as a wing's root sees it, where its catalogue entry says what it is. */
function hullShape(part: Shaped): BodyShape | null {
  const d = spec(part);
  if (d.shape?.kind === 'shell' && d.shape.form !== 'fairing') {
    const {length, front, rear} = d.shape;
    return {kind: 'body', length, front, rear, use: 'empty'};
  }
  if (d.shape) return d.shape.kind === 'body' ? drawnBody(d.shape) : null;
  const [top, bottom] = d.stackDiameters ?? [null, null];
  if (top === null || bottom === null || d.decoupler || d.thrust) return null;
  const end = (w: number) => ({w: w * SKIN_RATIO, h: w * SKIN_RATIO, n: 2});
  return {kind: 'body', length: d.size[1], front: end(top), rear: end(bottom), use: 'empty'};
}
/** The surroundings of the parts drawn last, by part: a part that breaks off keeps the skin it had. */
const drawnWith = new Map<string, SkinSurroundings>();
/** Lane E: a cover in the hand takes the curve of the hull it is held to; `ghost` is its picture there. */
export function layCover(ghost: T.Object3D, held: FlightPart, parts: readonly FlightPart[]): void {
  if (held.shape?.kind !== 'cover') return;
  const around = skinSurroundings(held, parts),
    key = aroundKey(around);
  if (ghost.userData.lies === key) return;
  ghost.userData.lies = key;
  const lod = skinLod(mainRenderQuality().tier),
    {shape} = held,
    cover = new LaidCover(shape, around.bodies ?? [], lod),
    [laid] = buildSkin(shape, around, lod);
  ghost.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const marks: readonly LaidMark[] | undefined = o.userData.laid,
      now = marks ? markGeometry(shape, marks, undefined, cover) : laid.geometry;
    if (!now) return;
    // (The points are the same ones, elsewhere: it keeps its paint. The first time they become its own.)
    if (!ghost.userData.own && !o.userData.dressed) o.geometry = o.geometry.clone();
    const g: T.BufferGeometry = o.geometry;
    for (const name of ['position', 'normal']) {
      const from = now.getAttribute(name),
        to = g.getAttribute(name);
      if (from.count !== to.count) return;
      if (ghost.userData.own && to instanceof T.BufferAttribute) {
        to.array.set(from.array);
        to.needsUpdate = true;
      } else g.setAttribute(name, from);
    }
    g.boundingSphere = g.boundingBox = null;
  });
  ghost.userData.own = true;
}
/** Lane D: a part drawn anew looks again at what stands against it. */
export const forgetSkin = (id: string): boolean => drawnWith.delete(id);
/** Lane D: finds out for every part of a craft what its skin runs on into, before its objects are made. */
export function surroundAll(
  parts: readonly FlightPart[],
  /** Another craft stands meanwhile and keeps its own (craft-ahead.ts). */
  beside = false,
  craft: Dresser | null = null
): ReadonlyMap<string, SkinSurroundings> {
  if (!beside) drawnWith.clear();
  for (const p of parts) if (p.shape) drawnWith.set(p.id, builtSurroundings(p, parts, craft));
  return drawnWith;
}
/** What the skin of a part runs on into; in flight as in the craft it was built into, gone parts and all (as-built.ts). */
function builtSurroundings(
  p: FlightPart,
  parts: readonly FlightPart[],
  craft: Dresser | null
): SkinSurroundings {
  const from = craft?.built?.get(p.id)?.from,
    then = from?.byId.get(p.id);
  return from && then ? skinSurroundings(then, from.parts) : skinSurroundings(p, parts);
}
/** What stands against a part and shows in its skin (shape-mesh.ts). */
export function skinSurroundings(p: FlightPart, parts: readonly FlightPart[]): SkinSurroundings {
  const around = standingAgainst(p, parts),
    bulges = p.shape?.kind === 'wing' || p.shape?.kind === 'body' ? bulgesOn(p, parts, standingAgainst) : [];
  return bulges.length ? {...around, bulges} : around;
}
function standingAgainst(p: FlightPart, parts: readonly FlightPart[]): SkinSurroundings {
  if (!p.shape) return {};
  if (p.shape.kind === 'wing') return wingSurroundings(p, p.shape.root, parts);
  if (p.shape.kind === 'cut') {
    const wing = parts.find(q => q.id === p.parent);
    if (wing?.shape?.kind !== 'wing') return {};
    const clear = clearOf(wing.shape, drawnWith.get(wing.id) ?? skinSurroundings(wing, parts));
    return clear > p.shape.from ? {clear} : {};
  }
  if (p.shape.kind === 'cover') {
    // Lane E: it lies on the body it stands on and those joined to it (skin-cover.ts).
    const mother = parts.find(q => q.id === p.parent),
      hull = mother && hullShape(mother);
    return hull ? {bodies: chainOf(p, mother, hull, p.shape.length / 2 + 0.1, parts)} : {};
  }
  const runs = stageRuns(p, parts),
    above = stackedOn(p, parts),
    stage = {
      ...(runs && {runs}),
      ...(above && {above}),
      ...(above && {stops: onJoint(p, parts)}),
      ...(wearsFoil(p, parts) && {wrapped: true as const})
    };
  if (p.shape.kind === 'body' && p.attachment?.mode !== 'surface' && flies(parts))
    return {...stage, fuselage: true};
  if (p.shape.kind === 'body' && p.attachment?.mode === 'surface') {
    // Mounted on another body's side: the two are joined by a fillet (skin-weld.ts).
    const mother = parts.find(q => q.id === p.parent),
      hull = mother?.shape?.kind === 'body' ? drawnBody(mother.shape) : null;
    return mother && hull ? {...stage, bodies: chainOf(p, mother, hull, p.shape.length / 2, parts)} : stage;
  }
  if (p.shape.kind !== 'shell' || p.shape.form !== 'skirt') return stage;
  const toOwn = placeOf(p).invert();
  return {
    ...stage,
    mounts: parts
      .filter(q => q.parent === p.id && spec(q).thrustMedium === 'independent')
      .map(q => {
        const at = new T.Vector3(...q.p).applyMatrix4(toOwn),
          d = spec(q);
        return {x: at.x, z: at.z, radius: (d.stackDiameters?.[0] ?? d.size[0]) / 2};
      })
  };
}
/**
 * Lane D: what was worked out for a wing on the bodies it stands on, for the next time it is asked: every edit asks for every
 * wing, and a root is tenths of a second of work for an airliner on a phone.
 */
function remembered<V>(store: Map<string, V>, shape: WingShape, on: SkinSurroundings, make: () => V): V {
  const key = JSON.stringify([shape, on]),
    known = store.get(key) ?? make();
  store.delete(key);
  store.set(key, known);
  if (store.size > 60)
    for (const oldest of store.keys()) {
      store.delete(oldest);
      break;
    }
  return known;
}
const clearances = new Map<string, number>(),
  feet = new Map<string, readonly T.Vector3[]>();
/** Where the flaps of a wing begin. */
const clearOf = (shape: WingShape, on: SkinSurroundings): number =>
  shape.cuts.length ? remembered(clearances, shape, on, () => rootClear(shape, on)) : 0;
/** Whether a part list is a rocket: engines that bring their own oxidizer, and no wheels to land on. */
const rockets = new WeakMap<readonly FlightPart[], {count: number; rocket: boolean}>();
function isRocket(parts: readonly FlightPart[]): boolean {
  const known = rockets.get(parts);
  if (known?.count === parts.length) return known.rocket;
  const rocket =
    parts.some(p => spec(p).thrustMedium === 'independent') &&
    !parts.some(p => spec(p).wheel || (spec(p).wing && p.shape?.kind === 'wing' && p.shape.cuts.length > 0));
  rockets.set(parts, {count: parts.length, rocket});
  return rocket;
}
/** Whether a part list is an aircraft: wings with control surfaces. */
const flies = (parts: readonly FlightPart[]): boolean =>
  parts.some(p => p.shape?.kind === 'wing' && p.shape.cuts.length > 0);
/**
 * The body or skirt that stands on a rocket's part wall to wall, with one section at the joint. An interstage or a fairing has
 * joints of its own, made to part (skin-shell.ts).
 */
function stackedOn(p: FlightPart, parts: readonly FlightPart[]): Stacked | undefined {
  const own = strapped(p);
  if (!own || !isRocket(parts)) return undefined;
  for (const q of parts) {
    const shape = q === p ? undefined : strapped(q);
    if (!shape) continue;
    const m = placeOf(p).invert().multiply(placeOf(q)).elements;
    if (
      m[0] > 0.9999 &&
      m[5] > 0.9999 &&
      Math.hypot(m[12], m[14]) < 0.01 &&
      Math.abs(m[13] - (own.length + shape.length) / 2) < 0.01 &&
      Math.abs(own.front.w - shape.rear.w) < 0.01 &&
      Math.abs(own.front.h - shape.rear.h) < 0.01
    )
      return shape;
  }
  return undefined;
}
/** Where the foot of a fin crosses the upper joint of the part it stands beside: directions round it, half the angle of each. */
function onJoint(p: FlightPart, parts: readonly FlightPart[]): [number, number][] {
  const {shape} = p;
  if (shape?.kind !== 'body' && shape?.kind !== 'shell') return [];
  const reach = strapHalf(shape) + 0.01,
    toOwn = placeOf(p).invert(),
    upper = shape.length / 2;
  return parts.flatMap((q): [number, number][] => {
    if (q.shape?.kind !== 'wing') return [];
    const m = toOwn.clone().multiply(placeOf(q)),
      at = new T.Vector3().applyMatrix4(m);
    if (Math.abs(at.y - upper) > q.shape.root + 1 || Math.hypot(at.x, at.z) > 4 * shape.front.w + 2)
      return [];
    const wing = drawnWing(q.shape),
      on = wingSurroundings(q, q.shape.root, parts),
      foot = remembered(feet, wing, on, () => footOf(wing, on, 1)).map(v => v.clone().applyMatrix4(m)),
      angles: number[] = [],
      middle = Math.atan2(at.x, at.z),
      turn = (v: T.Vector3) => {
        const a = Math.atan2(v.x, v.z) - middle;
        return Math.atan2(Math.sin(a), Math.cos(a));
      };
    for (const [i, b] of foot.entries()) {
      const a = foot[(i + foot.length - 1) % foot.length];
      // Every place of the foot over the strap, and where its line crosses either edge of it.
      if (Math.abs(b.y - upper) < reach) angles.push(turn(b));
      for (const y of [upper - reach, upper + reach])
        if ((a.y - y) * (b.y - y) < 0) angles.push(turn(a.clone().lerp(b, (y - a.y) / (b.y - a.y))));
    }
    if (!angles.length) return [];
    const [low, high] = [Math.min(...angles), Math.max(...angles)],
      near = (v: number) => Math.round(v * 1e4) / 1e4;
    return [
      [near(middle + (low + high) / 2), near((high - low) / 2 + 0.02 / Math.max(0.3, shape.front.w / 2))]
    ];
  });
}
const strapped = ({shape}: FlightPart): Stacked | undefined =>
  (shape?.kind === 'body' && !shape.caps && !shape.intake) ||
  (shape?.kind === 'shell' && shape.form === 'skirt')
    ? shape
    : undefined;
/** Parts whose skin the raceway of a stage runs over: straight tanks and the walls joined to them. */
const carriesRun = (p: FlightPart): boolean =>
  (p.shape?.kind === 'body' && p.shape.use !== 'bay' && p.shape.use !== 'cabin') ||
  (p.shape?.kind === 'shell' && p.shape.form !== 'fairing');
/** The raceway over a part of a rocket: which ends it runs on over, as one line with the neighbour's. */
function stageRuns(p: FlightPart, parts: readonly FlightPart[]): Runs | undefined {
  if (!carriesRun(p) || !isRocket(parts)) return undefined;
  const own = p.shape,
    tank = (q: FlightPart) => q.shape?.kind === 'body' && q.shape.use === 'tank',
    ends = {front: false, rear: false},
    feed = {front: false, rear: false};
  if (!own || (own.kind !== 'body' && own.kind !== 'shell')) return undefined;
  const half = own.length / 2;
  let nextTank = tank(p);
  for (const q of parts) {
    if (q === p || !carriesRun(q) || !q.shape || (q.shape.kind !== 'body' && q.shape.kind !== 'shell'))
      continue;
    // Wall to wall, turned alike, of one section: whatever joins them (an engine stands inside an interstage).
    const place = placeOf(p).invert().multiply(placeOf(q)),
      m = place.elements,
      reach = q.shape.length / 2;
    if (m[0] < 0.9999 || m[5] < 0.9999 || Math.hypot(m[12], m[14]) > 0.01) continue;
    for (const [end, other, gap] of [
      ['front', 'rear', m[13] - reach - half],
      ['rear', 'front', -m[13] - reach - half]
    ] as const) {
      const a = own[end],
        b = q.shape[other];
      if (Math.abs(gap) > 0.02 || Math.abs(a.w - b.w) > 0.02 || Math.abs(a.h - b.h) > 0.02) continue;
      ends[end] = true;
      feed[end] = tank(q);
      nextTank ||= tank(q);
    }
  }
  if (!nextTank) return undefined;
  // As wide as suits the craft's thickest stage, all the way up.
  const size = Math.max(
    ...parts.map(q => (tank(q) && q.shape?.kind === 'body' ? Math.max(q.shape.front.w, q.shape.rear.w) : 0))
  );
  return {...ends, size, ...(tank(p) && {feed})};
}
/** The bodies a wing's root stands on: its parent, and what is joined to that along the same axis nearby. */
function wingSurroundings(
  p: FlightPart,
  root: number,
  parts: readonly FlightPart[],
  /** Without the wing behind it, for that wing itself. */
  alone = false
): SkinSurroundings {
  const parent = parts.find(q => q.id === p.parent),
    hull = parent && hullShape(parent),
    folded = parts.find(q => q.parent === p.id && bentOut(q, p))?.shape,
    fold = folded?.kind === 'wing' ? {folded} : {};
  if (parent?.shape?.kind === 'wing' && p.shape?.kind === 'wing')
    return bentOut(p, parent)
      ? {...fold, bend: {shape: parent.shape, toOwn: placeOf(p).invert().multiply(placeOf(parent))}}
      : {...fold, ...tailJoint(p, parent, parts)};
  if (parent && spec(parent).thrust && p.shape?.kind === 'wing')
    return {...fold, ...engineJoint(p, p.shape, parent)};
  if (!parent || !hull) return {};
  const bodies = chainOf(p, parent, hull, root * 1.2, parts);
  // (A set of four fins has opposite pairs too, but those stand square to the hull: no blister there.)
  const shoe =
    isRocket(parts) &&
    !!p.shape &&
    p.shape.kind === 'wing' &&
    !p.shape.cuts.length &&
    // Lane D: a flat-faced fin is bolted on, a fin with an aerofoil grows out of the hull.
    p.shape.section === 'wedge';
  const behind = alone ? undefined : strakeOf(p, parts);
  return {
    ...fold,
    ...(behind && {behind}),
    bodies,
    paired: !shoe && !!opposite(p, parts),
    ...(shoe && {shoe})
  };
}
/** A body as one surface with those joined to it along its axis, as far as a part beside it reaches, in the part's axes. */
function chainOf(
  p: FlightPart,
  parent: FlightPart,
  hull: BodyShape,
  beyond: number,
  parts: readonly FlightPart[]
): HullBody[] {
  const wing = placeOf(p),
    axis = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(parent)),
    bodies = [{shape: hull, toBody: placeOf(parent).invert().multiply(wing)}],
    joined = new Set([parent.id]),
    reach = beyond;
  for (let grown = true; grown;) {
    grown = false;
    for (const q of parts) {
      if (
        joined.has(q.id) ||
        !(joined.has(q.parent ?? '') || parts.some(c => joined.has(c.id) && c.parent === q.id))
      )
        continue;
      const shape = hullShape(q);
      if (!shape || Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(partRotation(q)).dot(axis)) < 0.9999)
        continue;
      const place = placeOf(q).invert().multiply(wing),
        at = new T.Vector3().applyMatrix4(place);
      // On the same line, and near enough for the root, its fillet and its fairing.
      if (Math.abs(at.y) > shape.length / 2 + reach) continue;
      const beside = new T.Vector3(...q.p)
        .sub(new T.Vector3(...parent.p))
        .projectOnPlane(axis)
        .length();
      if (beside > 0.75 * Math.max(hull.front.w, hull.rear.w)) continue;
      bodies.push({shape, toBody: place});
      joined.add(q.id);
      grown = true;
    }
  }
  return bodies;
}
/** Whether a wing is a winglet: it stands on the very tip of another, chord on chord, turned up or down. */
function bentOut(p: FlightPart, wing: FlightPart): boolean {
  if (p.shape?.kind !== 'wing' || wing.shape?.kind !== 'wing' || p.shape.moves || p.shape.cuts.length)
    return false;
  const toWing = placeOf(wing).invert().multiply(placeOf(p)),
    skin = wingSkin(wing.shape),
    {s, x, z} = skin.locate(wingSkin(p.shape).point(0, 0.5).applyMatrix4(toWing)),
    out = new T.Vector3(1, 0, 0).transformDirection(toWing),
    forward = new T.Vector3(0, 1, 0).transformDirection(toWing);
  return (
    s > 0.94 &&
    s < 1.06 &&
    Math.abs(x - 0.5) < 0.3 &&
    Math.abs(z) < 0.1 * p.shape.root &&
    out.x > -0.2 &&
    forward.y > 0.9
  );
}
/** The wing a strake or a dorsal fin runs into: in one plane with it, its leading edge where the strake is highest. */
function strakeOf(p: FlightPart, parts: readonly FlightPart[]): Behind | undefined {
  const {shape} = p;
  if (shape?.kind !== 'wing' || shape.moves || shape.cuts.length || shape.tip > 0.4 * shape.root)
    return undefined;
  const own = wingSkin(shape),
    tail = own.point(1, 1),
    from = placeOf(p).invert();
  for (const q of parts) {
    if (q === p || q.shape?.kind !== 'wing' || q.parent === p.id || q.shape.tip > 0.9 * q.shape.root)
      continue;
    const toOwn = from.clone().multiply(placeOf(q)),
      e = toOwn.elements;
    // Spans alike, chords alike.
    if (e[0] < 0.95 || e[5] < 0.95) continue;
    const other = wingSkin(q.shape),
      a = other.point(0, 0).applyMatrix4(toOwn),
      b = other.point(1, 0).applyMatrix4(toOwn),
      s = (tail.x - a.x) / (b.x - a.x),
      nose = other.point(s, 0).applyMatrix4(toOwn);
    if (s > -0.05 && s < 0.6 && Math.abs(nose.z) < 0.12 && Math.abs(nose.y - tail.y) < 0.35 * shape.root)
      return {shape: q.shape, toOwn, on: wingSurroundings(q, q.shape.root, parts, true)};
  }
  return undefined;
}
/** A fin on an engine's casing: the casing ends in a nozzle, so a slim fairing of its own carries the root. */
function engineJoint(p: FlightPart, shape: WingShape, engine: FlightPart): SkinSurroundings {
  const {root, thick} = shape,
    toEngine = placeOf(engine).invert().multiply(placeOf(p)),
    middle = wingSkin(shape).point(0, 0.5).applyMatrix4(toEngine),
    out = Math.hypot(middle.x, middle.z),
    w = Math.max(1.5 * thick[0] * root, 0.12);
  // Beside the casing, not on an end of it.
  if (out < 0.3 * spec(engine).size[0]) return {};
  const length = 1.22 * root,
    section = {w: 1.7 * w, h: w, n: 2.4},
    pod: BodyShape = {
      kind: 'body',
      length,
      front: section,
      rear: section,
      caps: {
        front: {length: 0.34 * length, blunt: 0.55, droop: 0},
        rear: {length: 0.24 * length, blunt: 0.6, droop: 0}
      },
      use: 'empty'
    },
    // In the wing's own axes: along its chord, its middle on the casing's skin.
    sink = out - (spec(engine).stackDiameters?.[0] ?? spec(engine).size[0]) / 2,
    at = wingSkin(shape).point(0, 0.46);
  return {
    bodies: [{shape: pod, toBody: new T.Matrix4().makeTranslation(-(at.x - sink), -at.y, -at.z)}],
    bullet: true
  };
}
/** The other half of a pair of wings that stand across their parent. */
function opposite(p: FlightPart, parts: readonly FlightPart[]): FlightPart | undefined {
  return parts.find(
    q =>
      q !== p &&
      q.shape?.kind === 'wing' &&
      q.parent === p.parent &&
      !!q.symmetryGroup &&
      q.symmetryGroup === p.symmetryGroup &&
      new T.Vector3(1, 0, 0)
        .applyQuaternion(partRotation(q))
        .dot(new T.Vector3(1, 0, 0).applyQuaternion(partRotation(p))) < -0.8
  );
}
/** Which of two parts comes first, by where they stand: ids are dealt anew with every craft. */
function firstOf(a: FlightPart, b: FlightPart): boolean {
  for (const [i, v] of a.p.entries()) if (Math.abs(v - b.p[i]) > 1e-4) return v > b.p[i];
  return a.id < b.id;
}
/** Tail planes on a fin meet in a slim fairing that lies along it: the first of the two draws it for both. */
function tailJoint(p: FlightPart, fin: FlightPart, parts: readonly FlightPart[]): SkinSurroundings {
  const other = opposite(p, parts);
  if (!other || p.shape?.kind !== 'wing' || fin.shape?.kind !== 'wing') return {};
  const {root, thick} = p.shape,
    toFin = placeOf(fin).invert().multiply(placeOf(p)),
    middle = wingSkin(p.shape).point(0, 0.52).applyMatrix4(toFin),
    fins = wingSkin(fin.shape),
    chord = fins.chord(Math.min(1, Math.max(0, fins.locate(middle).s))),
    d = Math.max(0.13 * root, 1.3 * thick[0] * root, 1.25 * fin.shape.thick[1] * chord),
    round = {w: d, h: d, n: 2},
    length = 1.7 * root,
    shape: BodyShape = {
      kind: 'body',
      length,
      front: round,
      rear: round,
      caps: {
        front: {length: 0.36 * length, blunt: 0.75, droop: 0},
        rear: {length: 0.42 * length, blunt: 0.45, droop: 0}
      },
      use: 'empty'
    },
    toBody = new T.Matrix4().makeTranslation(-middle.x, -middle.y, 0).multiply(toFin);
  return {bodies: [{shape, toBody}], bullet: firstOf(p, other)};
}
const placeOf = (p: Pick<FlightPart, 'p' | 'r'>): T.Matrix4 =>
  new T.Matrix4().compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1));
/** Lane E: what stands behind the panes of a body's nose, if one sees through them; on `low` they are dark. */
function flightDeck(shape: PartShape): DeckStand | null {
  if (shape.kind !== 'body' || mainRenderQuality().tier === 'low') return null;
  const plan = deckPlan(shape);
  return plan && deckPlace(shape, plan);
}
/** The model of a part as it stands: the loaded one of its type, or the skin of its own shape. */
export function partModel(
  part: Shaped & SolarPart,
  around: SkinSurroundings = {},
  /** It belongs to a craft; for a picture or a part in the hand nothing is fetched. */
  stands = false
): T.Object3D {
  const {shape} = spec(part);
  if (!shape) {
    const model = cloneModel(part.type);
    if (!isLate(model)) makeSolarWing(model, part);
    return model;
  }
  const deck = flightDeck(shape),
    model = shapeModel(shape, deck ? {...around, glazed: true} : around).clone(true);
  model.traverse(m => {
    if (!(m instanceof T.Mesh)) return;
    m.castShadow = !isClear(m.material);
    m.receiveShadow = true;
    m.userData.sharedAsset = true;
  });
  // What stands behind the panes.
  if (deck) {
    const inside = new T.Group(),
      {model: kind, at, scale} = deck;
    // Modelled with +Y up and +Z forward; a body's up is +Z, its way forward +Y, its starboard side +X.
    inside.quaternion.setFromRotationMatrix(
      new T.Matrix4().makeBasis(new T.Vector3(-1, 0, 0), new T.Vector3(0, 0, 1), new T.Vector3(0, 1, 0))
    );
    inside.position.copy(at);
    inside.scale.setScalar(scale);
    model.add(inside);
    withFlightDeck(kind, () => inside.add(cloneModel(kind)), stands);
  }
  if (shape.kind === 'cover')
    lieOn(model, new LaidCover(shape, around.bodies ?? [], skinLod(mainRenderQuality().tier)));
  return model;
}
/** Lane D: the skins of a craft that are still to be made, a piece of work each; the rebuild then finds them ready. */
export const skinsToMake = (parts: readonly FlightPart[]): (() => void)[] =>
  parts.flatMap(p => {
    const {shape} = p;
    if (!shape) return [];
    return [
      // (What it stands on is remembered: the second step finds it.)
      () => void skinSurroundings(p, parts),
      () => {
        const around = skinSurroundings(p, parts);
        shapeModel(shape, flightDeck(shape) ? {...around, glazed: true} : around);
      }
    ];
  });
/** The object of a part; `parts` are those of its craft, for the skins that run on into their neighbours. */
export function makePartVisual(
  p: FlightPart,
  parts: readonly FlightPart[] = [],
  craft: Dresser | null = null
) {
  const around = drawnWith.get(p.id) ?? builtSurroundings(p, parts, craft);
  if (p.shape) drawnWith.set(p.id, around);
  const o = new T.Group();
  o.userData.partId = p.id;
  const visual = partModel(p, around, true),
    skinHinge = hingeOf(visual),
    // The part's local +Z stands up in the craft: the face that carries spoilers, the way a flap drops.
    upward = new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...p.r)).y >= 0;
  o.position.fromArray(p.p);
  o.rotation.set(...p.r);
  // (Its model is still on its way: made anew when it has come.)
  if (isLate(visual)) return o.add(visual);
  fitSpoilers(o, visual, p, upward);
  fitTurbofan(o, visual);
  if (spec(p).reactionTorque) fitWheel(o, visual);
  if (spec(p).grains) fitLightParts(o, visual, state.flight ? 1 : (p.fuelLoad ?? 1), !!spec(p).generator);
  if (spec(p).winch) fitWinch(o, visual);
  // Lane C.
  if (craft) {
    dressPart(visual, p, craft);
    // For models that join this visual later: the detailed level of a hero part, the cover of an engine.
    o.userData.dress = (model: T.Object3D) => dressPart(model, p, craft);
    o.userData.dressCover = (cover: T.Object3D, engine: FlightPart) => dressCover(cover, engine, craft);
  }
  // Hero parts: the detailed level joins this visual when it has been fetched.
  fitDetail(o, visual, p, () => {
    if (o.userData.gimbal instanceof T.Object3D) fitActuators(o.userData.gimbal, visual);
    if (hasGearLeg(o))
      fitGearLegs(state.flight?.parts ?? state.parts, id => objects.get(id), p.id, skinSurroundings);
    fitSaddles(state.flight?.parts ?? state.parts, id => objects.get(id), p.id);
    wearHistoryOf(o, p, parts);
  });
  if (spec(p).controlAxis || spec(p).flapAngles || spec(p).trimmable) {
    const hinge = makeSurfaceHinge(visual, skinHinge ? {...spec(p), hingePivot: skinHinge.pivot} : spec(p));
    o.add(skinHinge ? alongHinge(hinge, visual, skinHinge.axis) : hinge);
    o.userData.hinge = hinge;
    trackFlap(o, hinge, p, upward);
  } else if (spec(p).gimbal) {
    o.add(visual);
    const nozzle = visual.getObjectByName('GimbalNozzle');
    if (nozzle) {
      const pivotAt = spec(p).gimbalPivot;
      if (!pivotAt) throw Error('ジンバルの支点がありません: ' + p.type);
      const pivot = new T.Group();
      pivot.position.fromArray(pivotAt);
      visual.add(pivot);
      nozzle.removeFromParent();
      nozzle.position.sub(pivot.position);
      pivot.add(nozzle);
      o.userData.gimbal = pivot;
      fitActuators(pivot, visual);
    }
  } else if (spec(p).leg) {
    // Landing gear by the leg: its own model and mechanism (gear-legs.ts).
    o.add(visual);
    makeGearLeg(o, visual, p, new T.Group(), new T.Group());
  } else if (spec(p).arm) {
    // A rover's wheel on its arms (rover-wheel.ts); the side follows from where it stands on its body.
    o.add(visual);
    const body = (state.flight?.parts ?? state.parts).find(q => q.id === p.parent);
    makeRoverWheel(o, visual, armSide(p, body), new T.Group(), new T.Group());
  } else if (spec(p).wheel) {
    const steering = new T.Group(),
      rolling = new T.Group();
    rolling.add(visual);
    steering.add(rolling);
    if (isRetractable(p.type)) {
      // Retractable gear folds about a pivot: the top of the wheel, or the strut's top once
      // rebuildCraft has mounted a strut. The inner group carries the wheel and the strut back to place.
      const fold = new T.Group(),
        inner = new T.Group();
      fold.position.y = spec(p).size[1] / 2;
      inner.position.y = -fold.position.y;
      inner.add(steering);
      fold.add(inner);
      o.add(fold);
      o.userData.gearFold = fold;
      o.userData.gearInner = inner;
    } else o.add(steering);
    o.userData.steeringVisual = steering;
    o.userData.rollingVisual = rolling;
  } else o.add(visual);
  const {screwBlades, screwPivot} = spec(p);
  if (screwBlades && screwPivot) {
    const rotor = screwRotor(visual, screwBlades, screwPivot);
    if (rotor) o.userData.rotor = rotor;
  }
  if (spec(p).rcsThrust) {
    // From the bells as they are drawn; the force acts at the block's own size (rcs.ts).
    const {size, center} = spec(p).drawn ?? {size: spec(p).size, center: [0, 0, 0]};
    o.userData.rcsPlumes = RCS_DIRECTIONS.map(direction => {
      // The plume runs along its -Y: turn +Y to the thrust direction, opposite to the exhaust.
      const plume = createPlume('rcs', RCS_PLUME.radius, RCS_PLUME.length);
      plume.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...direction));
      plume.position.copy(rcsOutlet(size, direction)).add(new T.Vector3().fromArray(center));
      o.add(plume);
      return plume;
    });
  }
  if (foldsUp(p.type)) o.userData.solarWing = visual;
  syncCargoVisual(o, p, spec(p));
  // Lane C: what it has flown through, on a stage that has just come off too.
  wearHistoryOf(o, p, parts);
  return o;
}
/** The hinge line a skin was made with (shapeModel). */
function hingeOf(visual: T.Object3D): {pivot: number[]; axis: number[]} | null {
  const hinge: unknown = visual.userData.hinge;
  return typeof hinge === 'object' &&
    hinge !== null &&
    'pivot' in hinge &&
    'axis' in hinge &&
    Array.isArray(hinge.pivot) &&
    Array.isArray(hinge.axis)
    ? {pivot: hinge.pivot, axis: hinge.axis}
    : null;
}
/**
 * A control surface cut from a swept or tapered wing turns about its own hinge line, not about the span: the
 * hinge stands in a frame laid along that line, and what turns it goes on turning it about its X.
 */
function alongHinge(hinge: T.Group, visual: T.Object3D, axis: number[]): T.Object3D {
  const frame = new T.Group();
  frame.position.copy(hinge.position);
  frame.quaternion.setFromUnitVectors(new T.Vector3(1, 0, 0), new T.Vector3().fromArray(axis));
  hinge.position.set(0, 0, 0);
  // The model stays where it was: turned back inside the turned frame.
  visual.quaternion.premultiply(frame.quaternion.clone().invert());
  visual.position.applyQuaternion(frame.quaternion.clone().invert());
  frame.add(hinge);
  return frame;
}
/** What turns or glows inside a part: its reaction wheel; the wheels of a drive that pushes with light and the grains in its tank, as the flight `f` stands. */
export function updateLight(o: T.Object3D | undefined, f: Flight, p: FlightPart) {
  const d = spec(p);
  if (d.reactionTorque) updateWheel(o, f, p);
  if (!o || !d.grains) return;
  const whole = !f.crashed && !f.thermal.get(p.id)?.failed,
    made = d.generator ? generatorOf(f) : null;
  updateLightParts(
    o,
    f.universalTime,
    whole ? (f.engineThrust.get(p.id) ?? 0) / (d.thrust || 1) : 0,
    whole ? (f.fuel.get(p.id) ?? 0) / (d.fuel || 1) : 0,
    whole && made ? made.rate / made.rated : 0
  );
}
/** Spoiler panels and the flaps' Fowler travel as the flight `f` stands (wing-spoilers.ts). */
export function updateWingSurfaces(o: T.Object3D | undefined, f: Pick<Flight, 'spoilers' | 'flapPosition'>) {
  if (o) updateWingVisual(o, f, flapSetting);
}
/**
 * Turns a screw's rotor at the rate of the thrust it gives in flight (throttle × submersion × active), on the
 * flight's own clock: a paused flight stands still, and a long frame does not jump the rotor ahead.
 */
export function updateScrewVisual(o: T.Object3D | undefined, f: Flight, p: FlightPart) {
  const rotor = o?.userData.rotor;
  if (!o || !(rotor instanceof T.Group)) return;
  const last = o.userData.rotorTime,
    dt = typeof last === 'number' ? Math.min(0.1, Math.max(0, f.universalTime - last)) : 0,
    speed = typeof o.userData.rotorSpeed === 'number' ? o.userData.rotorSpeed : 0,
    delivered = f.crashed ? 0 : f.engineThrust.get(p.id) || 0,
    full = engineMaxThrust(p),
    // An airscrew's thrust falls with airspeed while its engine keeps turning: its rotor follows the
    // throttle whenever it delivers anything; a water screw follows the thrust it gives.
    // One that electricity turns goes as fast as what it draws lets it: the third root of that.
    motor = spec(p).motor,
    thrust = motor
      ? full * Math.cbrt(f.crashed ? 0 : (drawsOf(f.engineThrust)?.get(p.id) ?? 0) / motor)
      : spec(p).thrustLapseSpeed
        ? delivered > 0
          ? full * f.throttle
          : 0
        : delivered,
    next = screwSpinStep(
      speed,
      screwSpinTarget(thrust, full, spec(p).size[0] / 2, spec(p).screwTipSpeed),
      dt
    );
  o.userData.rotorTime = f.universalTime;
  o.userData.rotorSpeed = next;
  rotor.rotation.y = (rotor.rotation.y + next * dt) % (2 * Math.PI);
}
/**
 * Folds a retractable gear visual toward the vessel's gear state over GEAR_TRAVEL_TIME on the flight's own
 * clock (a paused flight holds the pose); a visual seen for the first time takes the state at once.
 */
export function updateGearVisual(o: T.Object3D | undefined, f: Flight) {
  if (o && hasGearLeg(o)) {
    // A leg with doors takes three seconds where the old wheels took one.
    const last: unknown = o.userData.gearTime,
      at: unknown = o.userData.gearPosition,
      now =
        typeof last === 'number' && typeof at === 'number'
          ? gearTravel(at, f.gearDeployed, Math.min(0.1, Math.max(0, f.universalTime - last)) / 3)
          : f.gearDeployed
            ? 1
            : 0;
    o.userData.gearTime = f.universalTime;
    o.userData.gearPosition = now;
    setGearLeg(o, now);
    return;
  }
  const fold = o?.userData.gearFold;
  if (!o || !(fold instanceof T.Group)) return;
  const last = o.userData.gearTime,
    position = o.userData.gearPosition,
    next =
      typeof last === 'number' && typeof position === 'number'
        ? gearTravel(position, f.gearDeployed, Math.min(0.1, Math.max(0, f.universalTime - last)))
        : f.gearDeployed
          ? 1
          : 0,
    pose = gearFold(next);
  o.userData.gearTime = f.universalTime;
  o.userData.gearPosition = next;
  fold.rotation.x = pose.angle;
  fold.scale.setScalar(pose.scale);
}
export function updateRCSVisual(o: T.Object3D | undefined, f: Flight) {
  if (!o?.userData.rcsPlumes) return;
  const jets = f.rcsJets.filter(j => j.id === o.userData.partId);
  o.userData.rcsPlumes.forEach((mesh: PlumeMesh, index: number) => {
    const level = jets.find(j => j.index === index)?.level || 0;
    mesh.visible = level > 0.01 && !f.crashed;
    setPlumePower(mesh, level);
  });
}
/**
 * Lays a strut from its fixed top (in the wheel's frame) to the axle, which the suspension has moved down by
 * `extension`: only the tube stretches, the top fitting keeps its proportions, and the fork arms' X stays
 * on the resting axle.
 */
function poseStrut(mount: T.Object3D, top: T.Vector3, width: number, extension: number) {
  const axle = new T.Vector3(0, -extension, 0),
    delta = top.clone().sub(axle),
    length = delta.length(),
    along = delta.clone().normalize(),
    across = new T.Vector3(1, 0, 0).projectOnPlane(along);
  if (across.lengthSq() < 1e-6) across.set(0, 0, 1).projectOnPlane(along);
  across.normalize();
  mount.position.copy(axle).add(top).multiplyScalar(0.5);
  mount.quaternion.setFromRotationMatrix(
    new T.Matrix4().makeBasis(across, along, across.clone().cross(along))
  );
  mount.scale.set(width, length, width);
  // The end fittings are modelled in strut widths about their own ends: undo the stretch.
  for (const name of ['StrutTop', 'StrutFork']) {
    const end = mount.getObjectByName(name);
    if (end) end.scale.y = width / length;
  }
}
/** Stretches a wheel's strut to the axle after the suspension moved it (the fork rides on the wheel itself). */
export function updateStrutVisual(o: T.Object3D | undefined) {
  if (o && hasGearLeg(o)) return poseGearLeg(o);
  const strut: unknown = o?.userData.strut,
    steering: unknown = o?.userData.steeringVisual;
  if (!isStrut(strut) || !(steering instanceof T.Group)) return;
  poseStrut(strut.mount, strut.top, strut.width, -steering.position.y);
}
function isStrut(value: unknown): value is {mount: T.Object3D; top: T.Vector3; width: number} {
  return (
    typeof value === 'object' &&
    value !== null &&
    'mount' in value &&
    value.mount instanceof T.Object3D &&
    'top' in value &&
    value.top instanceof T.Vector3 &&
    'width' in value &&
    typeof value.width === 'number'
  );
}
/** Gives a wheel without a leg of its own the strut it stands on, from its parent (landing-gear.ts). */
export function fitStrut(p: FlightPart, parts: readonly FlightPart[], wheel: T.Object3D) {
  if (!spec(p).wheel || spec(p).leg || spec(p).arm) return;
  const parent = parts.find(a => a.id === p.parent);
  if (!parent) return;
  // A drive wheel standing on a surface by its hub needs no strut.
  if (p.attachment?.mode === 'surface' && !isRetractable(p.type)) return;
  const from = new T.Vector3(...p.p),
    to = gearStrutTop(p, parent);
  if (to) {
    const fold = wheel.userData.gearFold,
      inner = wheel.userData.gearInner;
    if (fold instanceof T.Group && inner instanceof T.Group) {
      // Fold about the strut's top, in the wheel's own axes: where the physics puts the folded mass.
      fold.position.copy(gearFoldPivot(p, parent));
      inner.position.copy(fold.position).negate();
    }
    // The strut lives in the wheel's own frame, where the resting axle is the origin: the top fitting
    // and the tube hang from a fixed point there, the fork rides on the steered, sprung wheel.
    const holder = inner instanceof T.Group ? inner : wheel,
      steering = wheel.userData.steeringVisual,
      mount = cloneModel('gear-strut'),
      forkEnd = mount.getObjectByName('StrutFork'),
      width = 0.12 * gearStrutScale(p.type),
      top = to.sub(from).applyQuaternion(wheel.quaternion.clone().invert());
    holder.add(mount);
    // The end fittings' shadows fall within the tube's and the wheel's. As casters they are six of the
    // strut's nine draws in the shadow pass: a CPU cost on many-wheeled craft.
    for (const name of ['StrutTop', 'StrutFork'])
      mount.getObjectByName(name)?.traverse(m => (m.castShadow = false));
    wheel.userData.strut = {mount, top, width};
    poseStrut(mount, top, width, 0);
    if (forkEnd && steering instanceof T.Group) {
      // Uniform in strut widths, leaning with the resting strut, turning and travelling with the wheel.
      forkEnd.removeFromParent();
      forkEnd.position.set(0, 0, 0);
      forkEnd.quaternion.copy(mount.quaternion);
      forkEnd.scale.setScalar(width);
      steering.add(forkEnd);
    }
  }
}
