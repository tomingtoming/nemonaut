// Dresses the model of a placed part in the livery of its craft. The materials come from the livery's look
// (livery-look.ts): the skin material for generated skins, and variants of the shared part materials for loaded
// models, chosen by the role each material's recipe gives it (part-materials.ts): `body` takes the whole design,
// `accent`, `trim` and `foil` its colours. The place in paint space travels as five attributes that are constant
// over a mesh (divisor 1): the geometry behind them stays shared by all equal parts.
import {drawnBody} from './skin-tail.js';
import * as T from 'three';
import {builtOf, type Built} from './as-built.js';
import {spec, type Part} from './catalog.js';
import {liveryCode, readLivery, FAMILY, type Family, type Livery, type LiveryFrame} from './livery-plan.js';
import {paintMatrix, partFamily} from './livery-frame.js';
import {detailStyle, fewFittings, fitted, type CraftDress} from './craft-livery.js';
import type {CraftDetails} from './livery-details.js';
import {BUILD, BUILDS, liveryLook, onLookDropped, LiveryLook} from './livery-look.js';
import {liveryScheme} from './livery-schemes.js';
import {PartMaterial} from './part-materials.js';
import {LiveryPartMaterial, liveryVariant} from './livery-part-material.js';
import {filmOf} from './film-wing.js';
import {partRotation} from './part-frame.js';
import {stuffIn} from './skin-stuff.js';
import {SkinMaterial, type SkinDetail} from './skin-material.js';
import {
  completeSkin,
  DETAIL,
  detailGeometry,
  wingDetailGeometry,
  wingDetails,
  type DetailStyle,
  markGeometry,
  type LaidMark,
  type SkinDetailPatch,
  type WingDetailPatch
} from './skin-details.js';
import {letteringAspect} from './livery-atlas.js';
import {lineCode, markLine} from './mark-letters.js';
import {coverOf} from './skin-cover.js';
import {markAxes, marksOf, takesMarks, type Mark} from './marks.js';
import {wingSkin} from './shape-skin.js';
import type {WingShape} from './shape.js';
import type {PaintRole} from './paint.js';
import {flownRows, type Flown, type Snag} from './flown.js';
import {wearHistory} from './craft-batch.js';
import type {RenderTier} from './render-quality.js';

const PAINT_ROWS = ['paintX', 'paintY', 'paintZ'] as const,
  PAINT_ATTRIBUTES = [...PAINT_ROWS, 'paintInfo', 'paintStain'] as const,
  FLOWN_ATTRIBUTES = ['flownA', 'flownB', 'flownC'] as const,
  OWN_ATTRIBUTES: readonly string[] = [...PAINT_ATTRIBUTES, ...FLOWN_ATTRIBUTES],
  /** Zone of a rocket's raceway (skin-grid.ts ZONE). */
  RACEWAY = 9;
/** The materials of a look, made as they are needed; they go with it. */
interface Wardrobe {
  skin: Map<SkinDetail, SkinMaterial>;
  parts: Map<PartMaterial, Map<PaintRole, T.Material>>;
}
const wardrobes = new WeakMap<LiveryLook, Wardrobe>();
function wardrobe(look: LiveryLook): Wardrobe {
  let known = wardrobes.get(look);
  if (!known) wardrobes.set(look, (known = {skin: new Map(), parts: new Map()}));
  return known;
}
/** The skins in use whose shader can be made plainer, and which one they are drawn with now. */
const adjustable = new Set<SkinMaterial>();
let detailNow: SkinDetail = 'full';
/** Draws the skin of every craft with the full or the plain shader (tier medium: skin-economy.ts). */
export function setSkinDetail(detail: SkinDetail) {
  if (detail === detailNow) return;
  detailNow = detail;
  for (const m of adjustable) {
    m.detail = detail;
    m.needsUpdate = true;
  }
}
export const skinDetailNow = (): SkinDetail => detailNow;
onLookDropped(look => {
  const {skin, parts} = wardrobe(look);
  for (const m of skin.values()) {
    adjustable.delete(m);
    m.dispose();
  }
  for (const variants of parts.values()) for (const m of variants.values()) m.dispose();
  wardrobes.delete(look);
  look.dispose();
});
export function skinMaterial(look: LiveryLook, tier: RenderTier): SkinMaterial {
  const {skin} = wardrobe(look),
    detail: SkinDetail = tier === 'low' ? 'plain' : 'full';
  let material = skin.get(detail);
  if (!material) {
    skin.set(detail, (material = new SkinMaterial(look, detail, tier === 'high')));
    if (tier !== 'low') {
      material.detail = detailNow;
      adjustable.add(material);
    }
  }
  return material;
}
function partVariant(base: PartMaterial, look: LiveryLook, structural: boolean): T.Material {
  const {parts} = wardrobe(look),
    // The painted rings of the old tanks and adapters measured the parts, not the craft: they take the design.
    // So does the dark skin of a submarine's hull, which is all trim.
    designed =
      structural &&
      (base.role === 'accent' ||
        (base.role === 'trim' && look.uniforms.craftBuild.value.x === BUILD.submarine)),
    as = designed ? 'body' : base.role;
  if (!as) return base;
  let variants = parts.get(base);
  if (!variants) parts.set(base, (variants = new Map()));
  let material = variants.get(as);
  if (!material) variants.set(as, (material = liveryVariant(base, look, as)));
  return material;
}
/** Brings the materials that hold colours of a look up to date after it was repainted in place. */
export function restyle(look: LiveryLook) {
  for (const [base, variants] of wardrobe(look).parts)
    for (const [as, material] of variants)
      if (material instanceof PartMaterial && as !== 'body') material.copy(liveryVariant(base, look, as));
}
/** What the parts of one craft need to know of each other to be dressed. */
export interface Dresser {
  dress: CraftDress;
  tier: RenderTier;
  /** The look of the craft's own livery, when its owner keeps one (the workshop's, repainted in place). */
  look: LiveryLook | null;
  index: Map<string, number>;
  /** Exits of engines and thrusters in paint space, with the size of the soot they leave. */
  soot: {id: string; at: T.Vector3; size: number}[];
  /** It lives in space only. */
  airless: boolean;
  style: DetailStyle;
  /** A mark that is in the hand is not on its part meanwhile. */
  lifted?: {id: string; index: number} | null;
  /** Landing gear legs that hang from a wing (lane E): their own door wears the wing's paint. */
  onWing: ReadonlySet<string>;
  /** The fittings of each body. */
  details: CraftDetails;
  /** Lane D: they are those from before an edit: new ones are being laid out, and what stands keeps what it wears. */
  asBefore: boolean;
  /** In flight: the craft each part was built into, with its own dresser, whatever is left of it now (as-built.ts). */
  built?: ReadonlyMap<string, {craft: Dresser; from: Built}>;
}
/** Who dresses a part: the craft it left the hall in, where that is known. */
const dresserOf = (p: Pick<Part, 'id'>, craft: Dresser): Dresser => craft.built?.get(p.id)?.craft ?? craft;
const builtDressers = new WeakMap<Built, {tier: RenderTier; dresser: Dresser}>();
/** The dresser of a whole craft as it left the hall. */
function builtDresser(
  from: Built,
  tier: RenderTier,
  dressOf: (parts: readonly Part[]) => CraftDress
): Dresser {
  let known = builtDressers.get(from);
  if (known?.tier !== tier) {
    // (Laid out from the whole craft, not from what was drawn of it last.)
    for (const p of from.parts) carried.delete(p.id);
    builtDressers.set(from, (known = {tier, dresser: craftDresser(from.parts, dressOf(from.parts), tier)}));
  }
  return known.dresser;
}
/** The dresser of vessels in flight: every part as in the craft it was built into; the rest by what stands. */
export function flyingDresser(
  parts: readonly Part[],
  tier: RenderTier,
  dressOf: (parts: readonly Part[]) => CraftDress
): Dresser {
  const built = new Map(
      parts.flatMap(p => {
        const from = builtOf(p.id);
        return from ? [[p.id, {craft: builtDresser(from, tier, dressOf), from}] as const] : [];
      })
    ),
    [first] = built.values();
  return {
    ...(first && built.size === parts.length ? first.craft : craftDresser(parts, dressOf(parts), tier)),
    built
  };
}
const SOOT_REACH = 1.6;
export function craftDresser(
  parts: readonly Part[],
  dress: CraftDress,
  tier: RenderTier,
  look: LiveryLook | null = null,
  /** The fittings as they were, for a craft that is laid out later (workshop-livery.ts). */
  asBefore = false
): Dresser {
  // What a skin carries goes with the way it is built: the kind of craft its design is made for.
  const toPaint = paintMatrix(dress.frame),
    soot: Dresser['soot'] = [];
  for (const p of parts) {
    const d = spec(p);
    if ((!d.thrust || d.thrustMedium === 'water' || d.thrustLapseSpeed || d.motor) && !d.rcsThrust) continue;
    // An escape tower lights as it leaves (lane E).
    if (d.decoupler) continue;
    const place = paintPlace(p),
      at = new T.Vector3(0, d.rcsThrust ? 0 : -d.size[1] / 2, 0).applyMatrix4(place).applyMatrix4(toPaint);
    soot.push({id: p.id, at, size: d.rcsThrust ? 0.22 : Math.min(1.6, 0.6 * d.size[0])});
  }
  // Craft that never fly in air have no engine for it, and nothing on them is sooty from one.
  const burners = parts
      .map(p => spec(p))
      .filter(d => d.thrust && d.thrustMedium === 'independent' && !d.decoupler),
    airless = burners.length > 0 && burners.every(d => (d.ispSeaLevel ?? d.isp ?? 0) < 0.5 * (d.isp ?? 1));
  const style = detailStyle(dress.livery),
    wings = new Set(parts.filter(p => !!spec(p).wing).map(p => p.id)),
    onWing = new Set(parts.filter(p => spec(p).leg && p.parent && wings.has(p.parent)).map(p => p.id));
  return {
    dress,
    tier,
    onWing,
    asBefore,
    details:
      !parts.length || (tier === 'low' && style !== 'ship')
        ? new Map()
        : asBefore
          ? carriedBy(parts)
          : tier === 'low'
            ? fewFittings(parts, dress.livery)
            : detailsOf(parts, dress, style),
    look,
    index: new Map(parts.map((p, i) => [p.id, i])),
    soot,
    airless,
    style
  };
}
/** What each part carried when it was last drawn as part of a whole craft: a stage that has gone keeps it. */
const carried = new Map<string, readonly SkinDetailPatch[]>();
/** What the bodies of a craft carried before, as far as it still fits on them. */
const carriedBy = (parts: readonly Part[]): CraftDetails =>
  new Map(
    parts.flatMap((p): [string, readonly SkinDetailPatch[]][] => {
      const {shape} = spec(p),
        list = shape?.kind === 'body' ? carried.get(p.id) : undefined;
      return list && shape?.kind === 'body'
        ? [[p.id, list.filter(d => Math.abs(d.y) + d.half[1] < shape.length / 2)]]
        : [];
    })
  );
function detailsOf(parts: readonly Part[], dress: CraftDress, style: DetailStyle): CraftDetails {
  if (parts.every(p => spec(p).shape?.kind !== 'body')) return new Map();
  // In flight what is left of a craft: as it was, not laid out anew.
  if (
    parts.every(p => readLivery(p.paint)?.frame) &&
    parts.every(p => spec(p).shape?.kind !== 'body' || carried.has(p.id))
  )
    return new Map(parts.flatMap(p => (carried.has(p.id) ? [[p.id, carried.get(p.id) ?? []]] : [])));
  const details = fitted(parts, dress, style);
  if (carried.size > 1200) carried.clear();
  for (const p of parts) if (spec(p).shape?.kind === 'body') carried.set(p.id, details.get(p.id) ?? []);
  return details;
}
/** Where a part was when its craft was painted: its place, or the one docking took it from. */
function paintPlace(p: Pick<Part, 'p' | 'r' | 'paintPose'>): T.Matrix4 {
  const kept = p.paintPose,
    known = Array.isArray(kept) && kept.length === 6 && kept.every(v => Number.isFinite(v)),
    [x, y, z, a, b, c] = known ? kept : [...p.p, ...p.r];
  return new T.Matrix4().compose(
    new T.Vector3(x, y, z),
    partRotation({r: [a, b, c]}),
    new T.Vector3(1, 1, 1)
  );
}
/** The fittings of a wing that do not lie on what is lettered there. */
function clearOfMarks(
  shape: WingShape,
  details: readonly WingDetailPatch[],
  toPaint: T.Matrix4,
  livery: Livery,
  frame: LiveryFrame
): WingDetailPatch[] {
  const skin = wingSkin(shape),
    marks = (frame.marks ?? []).filter(m => m.face === 'wing');
  return details.filter(d => {
    const at = skin.point(d.s, d.x, 1).applyMatrix4(toPaint);
    return marks.every(
      m =>
        Math.abs(at.x - m.a) > m.size / 2 + d.half[1] + 0.12 ||
        Math.abs(Math.abs(at.y) - m.v) > (letteringAspect(livery.number) * m.size) / 2 + d.half[0] + 0.12
    );
  });
}
const detailModels = new Map<string, T.BufferGeometry | null>();
/** Lane B: a small thing fixed on a rocket's side, which is painted before it is put on: no edge of colour runs across it. */
const standsAlone = (p: Part): boolean => {
  const {shape} = spec(p);
  return (
    (shape?.kind === 'cover' && shape.form === 'blister') ||
    (shape?.kind === 'body' && p.attachment?.mode === 'surface' && shape.length < 2.5)
  );
};
/** Its place in the paint drawn together to its middle: it takes the colour that is there. */
function inOneColour(toPaint: T.Matrix4): T.Matrix4 {
  const at = new T.Vector3().setFromMatrixPosition(toPaint),
    small = 0.01;
  return new T.Matrix4()
    .makeTranslation(at)
    .scale(new T.Vector3(small, small, small))
    .multiply(new T.Matrix4().makeTranslation(at.negate()))
    .multiply(toPaint);
}
/** Dresses `visual`, the fresh model of `p` in its own axes, before anything in it is hung on a hinge. */
export function dressPart(visual: T.Object3D, p: Part, craft: Dresser, whole = visual) {
  craft = dresserOf(p, craft);
  const {livery, frame} = craft.dress.of(p),
    look = craft.look && livery === craft.dress.livery ? craft.look : liveryLook(livery, frame),
    d = spec(p),
    family = partFamily(p, frame.axis),
    structural = family === 'body' && !d.control,
    seed = craft.index.get(p.id) ?? 0,
    skin = skinMaterial(look, craft.tier),
    toPaint = paintMatrix(frame).multiply(paintPlace(p));
  // (Lane B: on low nothing but the windows a ship's deck house looks ahead through.)
  const low = craft.tier === 'low',
    list = (craft.details.get(p.id) ?? []).filter(e => !low || (e.end && e.zone === DETAIL.window));
  if ((d.shape?.kind === 'body' || d.shape?.kind === 'wing') && !filmOf(d.shape) && (!low || list.length)) {
    const key =
      JSON.stringify(d.shape) +
      craft.tier +
      craft.style +
      (seed % 5) +
      family +
      JSON.stringify(list) +
      (d.shape.kind === 'wing' ? JSON.stringify([toPaint.elements, frame.marks, livery.number]) : '');
    let geometry = detailModels.get(key);
    if (geometry === undefined) {
      if (detailModels.size > 96) {
        for (const old of detailModels.values()) old?.dispose();
        detailModels.clear();
      }
      if (d.shape.kind === 'wing')
        geometry =
          craft.style === 'aircraft' && family === 'wing'
            ? wingDetailGeometry(
                d.shape,
                clearOfMarks(d.shape, wingDetails(d.shape, seed % 5), toPaint, livery, frame)
              )
            : null;
      else geometry = detailGeometry(drawnBody(d.shape), list, craft.tier === 'high' ? 0 : 1);
      detailModels.set(key, geometry);
    }
    if (geometry) {
      const mesh = new T.Mesh(geometry, skin);
      mesh.name = 'details';
      mesh.receiveShadow = true;
      mesh.userData.sharedAsset = true;
      visual.add(mesh);
    }
  }
  const laid = d.shape
    ? laidMarks(p, livery, frame, craft.lifted?.id === p.id ? craft.lifted.index : -1)
    : [];
  if (d.shape && laid.length) {
    const cover = coverOf(whole),
      // (Lane E: how a cover lies depends on its hull.)
      key = 'marks' + JSON.stringify([d.shape, laid, cover?.point(0, 0), cover?.point(0, 0.4 * d.size[0])]);
    let geometry = detailModels.get(key);
    if (geometry === undefined)
      detailModels.set(key, (geometry = markGeometry(d.shape, laid, undefined, cover)));
    if (geometry) {
      const mesh = new T.Mesh(geometry, skin);
      mesh.name = 'marks';
      mesh.userData.laid = laid;
      mesh.receiveShadow = true;
      mesh.userData.sharedAsset = true;
      visual.add(mesh);
    }
  }
  if (takesMarks(d.shape)) visual.userData.fitted = p.id;
  whole.userData.fittedWith = fittings(p, craft);
  whole.userData.lifted = liftedOff(p, craft);
  wear(
    visual,
    craft.style === 'rocket' && standsAlone(p) ? inOneColour(toPaint) : toPaint,
    look,
    skin,
    structural,
    d.shape,
    {
      about: info(p, craft, frame, family, seed, livery, hasRuns(whole)),
      soot: stain(p, craft, toPaint),
      // The doors of a leg wear the skin they lie in (lane E).
      family: d.leg
        ? name => FAMILY[craft.onWing.has(p.id) && /^Gear(Leg|Panel)/.test(name) ? 'wing' : 'body']
        : undefined
    }
  );
}
const lookIds = new WeakMap<LiveryLook, number>();
let looksSeen = 0;
/** Lane D: all that dressing a part depends on beside the part itself and its fittings, to tell whether it must be dressed anew. */
export function dressCode(p: Part, craft: Dresser): string {
  craft = dresserOf(p, craft);
  const {livery, frame} = craft.dress.of(p),
    look = craft.look && livery === craft.dress.livery ? craft.look : liveryLook(livery, frame),
    toPaint = paintMatrix(frame).multiply(paintPlace(p));
  let id = lookIds.get(look);
  if (id === undefined) lookIds.set(look, (id = ++looksSeen));
  return JSON.stringify([
    id,
    liveryCode(livery, false),
    craft.tier,
    craft.style,
    craft.airless,
    craft.onWing.has(p.id),
    craft.index.get(p.id),
    toPaint.elements,
    frame.axis,
    frame.split,
    frame.width,
    stain(p, craft, toPaint)
  ]);
}
/** Lane D: which of its marks is in the hand. */
export const liftedOff = (p: Part, craft: Dresser): number =>
  craft.lifted?.id === p.id ? craft.lifted.index : -1;
/** Lane D: what the fittings of a part are made of beside its own shape, to tell whether they are still the ones it has. */
export function fittings(p: Part, craft: Dresser): string {
  craft = dresserOf(p, craft);
  const {shape} = spec(p);
  return JSON.stringify([
    craft.details.get(p.id) ?? [],
    shape?.kind === 'wing' && (craft.dress.of(p).frame.marks ?? []).filter(m => m.face === 'wing'),
    liftedOff(p, craft)
  ]);
}
/** Changes the fittings of a body that is dressed already for those its craft has now; `root` is the part's object. */
export function refit(root: T.Object3D, p: Part, craft: Dresser) {
  const visual = fittedIn(root, p);
  if (!visual) return;
  const model = new T.Group();
  dressPart(model, p, craft, visual);
  for (const old of visual.children.filter(o => o.name === 'details' || o.name === 'marks')) {
    undress(old);
    visual.remove(old);
  }
  for (const fresh of [...model.children]) visual.add(fresh);
}
/** The model of a part, in the part's own axes, on which its fittings and marks lie. */
export function fittedIn(root: T.Object3D, p: Pick<Part, 'id'>): T.Object3D | null {
  let visual: T.Object3D | null = null;
  root.traverse(o => {
    if (o.userData.fitted === p.id) visual = o;
  });
  return visual;
}
/** The marks of a part as they are painted in a livery: with their words, and what the shader needs of each. */
function laidMarks(p: Part, livery: Livery, frame: LiveryFrame, without = -1): LaidMark[] {
  return marksOf(p).flatMap((mark, i) =>
    i === without ? [] : layMark(mark, livery, 0, hangs(p, frame, mark))
  );
}
const IN_HAND = 1,
  NO_PLACE = 2;
function layMark(mark: Mark, livery: Livery, flags: number, down: boolean): LaidMark[] {
  const words = wordsOf(mark, livery),
    lettered = mark.kind === 'number' || mark.kind === 'name' || mark.kind === 'text';
  if (lettered && !words) return [];
  const line = lettered ? markLine(words, down) : null;
  return [{mark, aspect: line?.aspect ?? 1, code: (line ? lineCode(line) : 0) + 64 * mark.ink + 512 * flags}];
}
/** Whether a mark is read from its top down on a craft that stands: Japanese is then written with each letter upright. */
function hangs(p: Part, frame: LiveryFrame, mark: Mark): boolean {
  if (frame.axis !== 'up') return false;
  // How far aft, which is down, one goes along the part's Y.
  const aft = new T.Vector3(0, 1, 0).transformDirection(paintMatrix(frame).multiply(paintPlace(p))).x;
  return aft * markAxes(mark).read[1] > 0.9;
}
/** What a mark says on a craft in this livery. */
export const wordsOf = (mark: Mark, livery: Livery): string =>
  (mark.text || (mark.kind === 'number' ? livery.number : mark.kind === 'name' ? livery.name : '')).trim();
/** Width over height of a mark's words. */
export const wordsAspect = (mark: Mark, livery: Livery): number => {
  const words = wordsOf(mark, livery);
  return words ? markLine(words).aspect : 1;
};
/** Shows a mark in the hand on a part, as it will be painted there, red where it cannot stay; replaces the last one. */
export function showMark(root: T.Object3D, p: Part, craft: Dresser, mark: Mark, fits: boolean) {
  const visual = fittedIn(root, p),
    {shape} = spec(p);
  if (!visual || !shape) return;
  hideMark(root, p);
  const {livery, frame} = craft.dress.of(p),
    look = craft.look && livery === craft.dress.livery ? craft.look : liveryLook(livery, frame),
    laid = layMark(mark, livery, IN_HAND + (fits ? 0 : NO_PLACE), hangs(p, frame, mark)),
    geometry = markGeometry(shape, laid, 0.006, coverOf(visual));
  if (!geometry) return;
  const model = new T.Group(),
    mesh = new T.Mesh(geometry, skinMaterial(look, craft.tier));
  model.add(mesh);
  wear(model, paintMatrix(frame).multiply(paintPlace(p)), look, skinMaterial(look, craft.tier), true, shape, {
    about: info(
      p,
      craft,
      frame,
      partFamily(p, frame.axis),
      craft.index.get(p.id) ?? 0,
      livery,
      hasRuns(visual)
    ),
    soot: stain(p, craft, paintMatrix(frame).multiply(paintPlace(p)))
  });
  mesh.name = 'markInHand';
  mesh.userData.geometry = geometry;
  mesh.raycast = () => {};
  visual.add(mesh);
}
export function hideMark(root: T.Object3D, p: Pick<Part, 'id'>) {
  const visual = fittedIn(root, p),
    old = visual?.children.find(o => o.name === 'markInHand');
  if (!visual || !old) return;
  const {geometry} = old.userData;
  undress(old);
  visual.remove(old);
  if (geometry instanceof T.BufferGeometry) geometry.dispose();
}
/** Dresses the cover that hides an engine between two stages: it stands in the engine's own axes. */
export function dressCover(cover: T.Object3D, engine: Part, craft: Dresser) {
  craft = dresserOf(engine, craft);
  const {livery, frame} = craft.dress.of(engine),
    look = craft.look && livery === craft.dress.livery ? craft.look : liveryLook(livery, frame);
  cover.updateMatrix();
  wear(
    cover,
    paintMatrix(frame).multiply(paintPlace(engine)).multiply(cover.matrix),
    look,
    skinMaterial(look, craft.tier),
    true,
    undefined,
    {about: [FAMILY.body, 4, 0.5, 0.5], soot: [0, 0, 0, 0]}
  );
}
/** Puts the look's materials on every mesh under `root` and hangs the painted ones in paint space. */
function wear(
  root: T.Object3D,
  toPaint: T.Matrix4,
  look: LiveryLook,
  skin: SkinMaterial,
  structural: boolean,
  shape: Part['shape'],
  {about, soot, family}: {about: T.Vector4Tuple; soot: T.Vector4Tuple; family?: (node: string) => number}
) {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert(),
    meshes: T.Mesh[] = [];
  root.traverse(o => {
    if (o instanceof T.Mesh) meshes.push(o);
  });
  for (const mesh of meshes) {
    let painted = false;
    const swap = (m: T.Material): T.Material => {
      if (m instanceof SkinMaterial) {
        painted = true;
        return skin;
      }
      if (!(m instanceof PartMaterial) || !m.role) return m;
      const worn = partVariant(m, look, structural);
      painted ||= worn instanceof LiveryPartMaterial;
      return worn;
    };
    const material: T.Material | T.Material[] = mesh.material;
    mesh.material = Array.isArray(material) ? material.map(swap) : swap(material);
    if (!painted) continue;
    if (shape && mesh.name !== 'details' && mesh.name !== 'marks' && mesh.name !== 'markInHand')
      completeSkin(mesh.geometry, shape);
    let node: T.Object3D = mesh;
    while (family && node.parent && node.parent !== root) node = node.parent;
    hang(
      mesh,
      toPaint.clone().multiply(inverse).multiply(mesh.matrixWorld),
      family ? [family(node.name), about[1], about[2], about[3]] : about,
      soot
    );
  }
}
/**
 * Paint that follows a part in the hand: the dressed meshes under `root` show the design by where they are drawn,
 * so that what is carried looks as it will once it is put down there.
 */
export function followPaint(root: T.Object3D, craft: Dresser) {
  const toPaint = paintMatrix(craft.dress.frame),
    rows = new T.Matrix4();
  root.traverse(o => {
    if (!(o instanceof T.Mesh) || !o.userData.dressed) return;
    const geometry: T.BufferGeometry = o.geometry,
      held = PAINT_ROWS.map(name => geometry.getAttribute(name));
    o.onBeforeRender = () => {
      const e = rows.multiplyMatrices(toPaint, o.matrixWorld).elements;
      for (const [i, row] of held.entries()) {
        if (!(row instanceof T.InstancedBufferAttribute)) continue;
        const a = row.array;
        let moved = false;
        for (let j = 0; j < 4; j++) {
          moved ||= Math.abs(a[j] - e[i + 4 * j]) > 1e-4;
          a[j] = e[i + 4 * j];
        }
        // Read at the next frame: a picture behind the hand, which nobody sees.
        if (moved) row.needsUpdate = true;
      }
    };
  });
}
const zones = new WeakMap<T.BufferAttribute | T.InterleavedBufferAttribute, ReadonlySet<number>>();
/** The zones a skin's geometry has; read once per geometry. */
function zonesOf(geometry: T.BufferGeometry): ReadonlySet<number> {
  const tone = geometry.attributes.tone;
  if (!tone) return new Set();
  let known = zones.get(tone);
  if (!known) {
    const found = new Set<number>();
    for (let i = 0; i < tone.count; i++) found.add(Math.round(tone.getX(i)));
    zones.set(tone, (known = found));
  }
  return known;
}
const hasRuns = (visual: T.Object3D): boolean => hasZone(visual, RACEWAY);
/** Whether the skin has a zone cut into it already (a2-attributes.md: 30 windows, 33 the flight deck). */
const hasZone = (visual: T.Object3D, wanted: number): boolean => {
  let found = false;
  visual.traverse(o => {
    if (found || !(o instanceof T.Mesh) || o.name === 'details') return;
    found = zonesOf(o.geometry).has(wanted);
  });
  return found;
};
/** Family (+16 on a wing's skin, +32 times its stuff: skin-stuff.ts), strips of panels (negative: its nose points aft), seed (+1 a cold tank, +2 a raceway runs over it, +4 a payload fairing), frame pitch. */
function info(
  p: Part,
  craft: Dresser,
  frame: LiveryFrame,
  family: Family,
  seed: number,
  livery: Livery,
  runs: boolean
): T.Vector4Tuple {
  const {shape} = spec(p),
    {kind} = liveryScheme(livery.scheme),
    home = paintMatrix(frame).multiply(paintPlace(p)).elements,
    kin =
      FAMILY[family] +
      32 *
        stuffIn(livery, p, family, {
          upper: home[12] < frame.split,
          aside:
            kind === 'rocket'
              ? Math.hypot(home[13], home[14]) > 1.3 * frame.width
              : Math.abs(home[13]) > 0.4 * frame.width
        }),
    [, , , strip] = BUILDS[BUILD[kind]].panel,
    wing = shape?.kind === 'wing' ? shape : shape?.kind === 'cut' ? shape.panel : null,
    chance = ((seed * 0.61803) % 1) * 0.98;
  if (wing)
    return [
      kin + 16,
      Math.max(1, Math.round((wing.root + wing.tip) / 2 / Math.min(0.6, strip))),
      chance,
      wing.span / Math.max(1, Math.round(wing.span / 0.5))
    ];
  if (!shape) return [kin, 4, chance, 0.5];
  // Bodies and shells: strips round the middle, frames along the length.
  const [w, length, h] = spec(p).size,
    round = (Math.PI / 2) * (w + h),
    // Sheets grow with the hull they are laid on.
    large = craft.style === 'aircraft' ? Math.min(2, Math.max(1, (w + h) / 5.2)) : 1,
    aft = home[4] <= 0 ? 1 : -1,
    cold = craft.style === 'rocket' && shape.kind === 'body' && shape.use === 'tank' && seed % 2 === 1;
  return [
    kin,
    aft * Math.max(2, Math.round(round / strip / large)),
    chance + (cold ? 1 : 0) + (runs ? 2 : 0) + (shape.kind === 'shell' && shape.form === 'fairing' ? 4 : 0),
    length / Math.max(1, Math.round(length / (0.5 * large)))
  ];
}
/** The soot of the nozzle whose jet passes close to this part. */
function stain(p: Part, craft: Dresser, toPaint: T.Matrix4): T.Vector4Tuple {
  const {size} = spec(p),
    fromPaint = toPaint.clone().invert(),
    v = new T.Vector3();
  // (Below 0: no soot at all, skin-material.ts.)
  let best: T.Vector4Tuple = [0, 0, 0, craft.airless ? -1 : 0],
    nearest = Infinity;
  for (const e of craft.soot) {
    if (e.id === p.id) continue;
    // A little behind the exit, where the plume has widened.
    v.copy(e.at)
      .setX(e.at.x + 0.5 * e.size)
      .applyMatrix4(fromPaint);
    const off = Math.hypot(...[v.x, v.y, v.z].map((c, i) => Math.max(0, Math.abs(c) - size[i] / 2)));
    if (off < e.size * SOOT_REACH * 0.5 && off < nearest) {
      nearest = off;
      best = [e.at.x, e.at.y, e.at.z, e.size];
    }
  }
  return best;
}
/** Hangs a mesh in paint space: its own thin geometry over the shared buffers. */
function hang(mesh: T.Mesh, m: T.Matrix4, about: T.Vector4Tuple, soot: T.Vector4Tuple) {
  const shared: T.BufferGeometry = mesh.geometry,
    own = new T.InstancedBufferGeometry(),
    e = m.elements;
  own.instanceCount = 1;
  if (!shared.boundingSphere) shared.computeBoundingSphere();
  if (!shared.boundingBox) shared.computeBoundingBox();
  own.boundingSphere = shared.boundingSphere;
  own.boundingBox = shared.boundingBox;
  for (const [name, attribute] of Object.entries(shared.attributes)) own.setAttribute(name, attribute);
  own.setIndex(shared.index);
  for (const g of shared.groups) own.addGroup(g.start, g.count, g.materialIndex);
  own.setDrawRange(shared.drawRange.start, shared.drawRange.count);
  const rows = [
    [e[0], e[4], e[8], e[12]],
    [e[1], e[5], e[9], e[13]],
    [e[2], e[6], e[10], e[14]],
    about,
    soot
  ];
  PAINT_ATTRIBUTES.forEach((name, i) =>
    own.setAttribute(name, new T.InstancedBufferAttribute(new Float32Array(rows[i]), 4))
  );
  mesh.geometry = own;
  // (Its history, flown-look.ts, for as long as no pool draws it.)
  for (const [i, name] of FLOWN_ATTRIBUTES.entries())
    own.setAttribute(name, new T.InstancedBufferAttribute(Float32Array.of(0, 0, 0, i ? 0 : 1), 4));
  mesh.userData.dressed = true;
}
/** Shows what a part has been through (flown.ts) on all of its meshes. `root`: its object; `snags`: what stands on it. */
export function showFlown(root: T.Object3D, flown: Flown, snags: readonly Snag[] = []) {
  root.updateWorldMatrix(true, true);
  const back = root.matrixWorld.clone().invert(),
    m = new T.Matrix4();
  root.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const rows = flownRows(flown, m.multiplyMatrices(back, o.matrixWorld).elements, snags);
    wearHistory(o, rows);
    if (!o.userData.dressed) return;
    const g: T.BufferGeometry = o.geometry;
    for (const [i, name] of FLOWN_ATTRIBUTES.entries())
      g.setAttribute(name, new T.InstancedBufferAttribute(rows.slice(4 * i, 4 * i + 4), 4));
  });
}
/** Frees what dressing made for the meshes under `root`; the shared buffers stay with their owners. */
export function undress(root: T.Object3D) {
  root.traverse(o => {
    if (!(o instanceof T.Mesh) || !o.userData.dressed) return;
    const g: T.BufferGeometry = o.geometry;
    for (const name of Object.keys(g.attributes)) if (!OWN_ATTRIBUTES.includes(name)) g.deleteAttribute(name);
    g.setIndex(null);
    g.dispose();
    delete o.userData.dressed;
  });
}
