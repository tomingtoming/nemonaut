// Which level of detail each part of the craft in the picture is drawn in: generated skins and hero parts, out of one
// budget of triangles per tier that counts the shadows too.
//
// Skins have two or three levels (skin-levels.ts): the coarsest is drawn whose surface lies less than a pixel or so
// from the finest one's. Hero parts: every tier starts with the light models (hero-parts.ts). On the `high` tier the detailed model of a type is fetched when a craft first has such a
// part, and joins the part's visual when it arrives: until then, and for ever if it cannot be had, the light
// one stands there. Each named node of the light model is a group (asset-loader.ts splits them so), and the
// detailed meshes hang in the same groups: what gimbals, turns or folds moves both.
//
// The rule for hero parts, once a frame: of those large enough in the picture, the largest first, as many are drawn in
// detail as fit what the rest leaves of the budget, and always one. A single large engine is always detailed; of a cluster only
// the nearest are, and only when the view is close.
import * as T from 'three';
import {fineModel, requestFineModel} from './asset-loader.js';
import {hasTwoLevels} from './hero-parts.js';
import {isClear} from './part-materials.js';
import {mainRenderQuality} from './scene.js';
import {spec} from './catalog.js';
import {swungOut} from './engine-flex.js';
import {drawnLevels, type DrawnLevel} from './drawn-levels.js';
import {clustered} from './mesh-cluster.js';
import {levelsOf, type SkinLevels} from './skin-levels.js';
import type {Shaped} from './shape.js';

/** Triangles of all craft in one frame, the shadow passes included. */
export const TRIANGLES = {high: 350000, medium: 130000, low: 60000} as const;
/** Passes that draw the casters: the wide shadow map and the near one (flight-shadows.ts). */
export const SHADOW_PASSES = {high: 2, medium: 2, low: 1} as const;
/** Triangles of detailed hero parts drawn at once, where nothing else is known of the craft. */
export const DETAIL_BUDGET = 170000;
/** What the detailed hero parts may always take, however much the rest of a large craft is (lane E: of a heavy lifter
 * seen from beside its wheels nothing else was detailed than an engine at the picture's edge). */
export const DETAIL_LEAST = 130000;
/** How far (pixels) a skin may lie from its finest level, in the picture and in the shadows. */
const SLACK = {shown: 0.7, shadow: 2.5, rough: {high: 8, medium: 10, low: 18}};
/** Height in pixels (of the part's bounding sphere) from which a part is worth its detail, and below which it loses it. */
const SHOW_PX = 220,
  HIDE_PX = 180;

/** A part as the choice sees it. */
export interface DetailCandidate {
  /** Apparent height in pixels. */
  pixels: number;
  triangles: number;
  /** Drawn in detail in the last frame. */
  fine: boolean;
}
/** Which candidates to draw in detail: the largest in the picture first, within the budget, at least one. */
export function chooseDetail(candidates: readonly DetailCandidate[], budget = DETAIL_BUDGET): Set<number> {
  const chosen = new Set<number>(),
    order = candidates
      .map((c, i) => ({...c, i}))
      .filter(c => c.pixels >= (c.fine ? HIDE_PX : SHOW_PX))
      // What is detailed already keeps its place unless another is clearly larger: no flicker between equals.
      .sort((a, b) => b.pixels * (b.fine ? 1.08 : 1) - a.pixels * (a.fine ? 1.08 : 1));
  let spent = 0;
  for (const {i, triangles} of order) {
    if (chosen.size && spent + triangles > budget) continue;
    chosen.add(i);
    spent += triangles;
  }
  return chosen;
}

/** A mesh of a skin and the levels it can be drawn at. */
interface SkinMesh {
  mesh: T.Mesh;
  /** Which of the skin's meshes it is. */
  index: number;
  drawn: DrawnLevel;
}
interface Detailed {
  root: T.Object3D;
  visual: T.Object3D;
  type: string;
  id: string;
  /** What is drawn whatever the distance, unless the part is out of the picture. */
  plain: {mesh: T.Mesh; drawn: DrawnLevel; model: Model; geometry: T.BufferGeometry}[];
  skins: SkinMesh[];
  levels: SkinLevels | null;
  /** The light meshes of a hero part with two levels. */
  coarse: T.Mesh[];
  fine: T.Mesh[] | null;
  fineDrawn: DrawnLevel[];
  /** Meshes that bend with a swinging engine (engine-flex.ts), of both levels. */
  soft: {mesh: T.Mesh; drawn: DrawnLevel}[];
  longest: number;
  twofold: boolean;
  shown: boolean;
  triangles: number;
  radius: number;
  /** The same of all one sees of it: of a landing gear the leg over the wheel's box too (lane E). */
  bulk: number;
  attached: () => void;
  /** This frame's: pixels per metre at the part (0: out of the picture), and the level of its skin. */
  scale: number;
  level: number;
}
const drawn = new Set<Detailed>();
const trianglesOf = (g: T.BufferGeometry): number => (g.index?.count ?? g.attributes.position.count) / 3;

/** A loaded mesh and its plainer stand-ins, made when they are first wanted and shared by all equal parts. */
interface Model {
  own: T.BufferGeometry;
  triangles: number;
  /** Metres: the longest side of its box; nearly that of the whole part for a small piece of a large one. */
  size: number;
  /** Seen small, very small, as a few pixels, and as a shadow. */
  mid: T.BufferGeometry | null;
  far: T.BufferGeometry | null;
  tiny: T.BufferGeometry | null;
  dot: T.BufferGeometry | null;
  shadow: T.BufferGeometry | null;
  /** A shadow seen from near by. */
  near: T.BufferGeometry | null;
  /** The tier the shadows were made for. */
  tier: 'high' | 'medium' | 'low';
}
const models = new WeakMap<object, Model>(),
  /** Cells of the grid along a mesh's longest side. */
  FAR_CELLS = {mid: 56, far: 30, tiny: 13, dot: 6},
  SHADOW_CELLS = {high: 16, medium: 11, low: 9},
  /** What has fewer triangles is not worth a stand-in. */
  PLAIN = {mid: 150, far: 300, tiny: 40, dot: 12, shadow: 60, near: 200},
  /** How much finer the grid of a shadow is that is seen from near by. */
  NEARER = 2.5;
const KEPT = ['position', 'normal', 'partPos', 'partNrm', 'partTone', 'partGrid', 'partCell'];
function modelOf(own: T.BufferGeometry, part: number): Model {
  const {position} = own.attributes;
  let model = models.get(position);
  if (!model) {
    if (!own.boundingBox) own.computeBoundingBox();
    const box = own.boundingBox?.getSize(new T.Vector3()) ?? new T.Vector3();
    // (A dressed mesh gives its buffers back when it goes: the model keeps a hold of its own on them.)
    const kept = new T.BufferGeometry().setIndex(own.index);
    for (const name of KEPT) if (own.attributes[name]) kept.setAttribute(name, own.attributes[name]);
    model = {
      own: kept,
      triangles: trianglesOf(own),
      size: Math.max(box.x, box.y, box.z, 0.6 * part),
      mid: null,
      far: null,
      tiny: null,
      dot: null,
      shadow: null,
      near: null,
      tier: mainRenderQuality().tier
    };
    models.set(position, model);
  }
  return model;
}
function standIn(model: Model, which: 'mid' | 'far' | 'tiny' | 'dot' | 'shadow' | 'near'): T.BufferGeometry {
  if (model.triangles < PLAIN[which]) return model.own;
  const {tier} = mainRenderQuality();
  if (model.tier !== tier) Object.assign(model, {tier, shadow: null, near: null});
  return (model[which] ??=
    which === 'mid' || which === 'far' || which === 'tiny' || which === 'dot'
      ? clustered(model.own, model.size / FAR_CELLS[which], KEPT, true)
      : clustered(
          model.own,
          model.size / (SHADOW_CELLS[tier] * (which === 'near' ? NEARER : 1)),
          ['position'],
          false
        ));
}
const bulkOf = (part: Shaped): number => {
  const {size, leg} = spec(part);
  return Math.hypot(size[0], size[1] / 2 + (leg?.reach ?? size[1] / 2), size[2]) / 2;
};
/** Lane D: whether a part that is made has its detailed model fetched (craft-ahead.ts makes some that nobody sees). */
let fetches = true;
export const fetchFine = (on: boolean): void => void (fetches = on);
/**
 * Registers a part's visual `root` (its model clone `visual` somewhere below it), dressed. `attached` runs when the
 * detailed meshes of a hero part have joined: nodes only they have exist from then on.
 */
export function fitDetail(
  root: T.Object3D,
  visual: T.Object3D,
  part: Shaped,
  attached: () => void = () => {}
) {
  const longest = Math.max(...spec(part).size),
    twofold = hasTwoLevels(spec(part).model || part.type) && mainRenderQuality().tier === 'high',
    d: Detailed = {
      root,
      visual,
      type: part.type,
      id: String(root.userData.partId ?? ''),
      plain: [],
      skins: [],
      levels: null,
      coarse: [],
      fine: null,
      fineDrawn: [],
      soft: [],
      longest,
      twofold,
      shown: false,
      triangles: 0,
      radius: Math.hypot(...spec(part).size) / 2,
      bulk: bulkOf(part),
      attached,
      scale: 0,
      level: 0
    };
  visual.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const mesh: T.Mesh = o,
      level = levelsOf(mesh.geometry),
      own: DrawnLevel = {};
    drawnLevels.set(mesh, own);
    if (level) {
      d.skins.push({mesh, index: level.mesh, drawn: own});
      d.levels = level.levels;
    } else {
      const {geometry} = mesh;
      d.plain.push({mesh, drawn: own, model: modelOf(geometry, longest), geometry});
      if (swungOut(mesh) !== null) d.soft.push({mesh, drawn: own});
    }
    if (twofold) d.coarse.push(mesh);
  });
  if (twofold && fetches) requestFineModel(part.type);
  drawn.add(d);
}
/** Hangs the detailed meshes into the groups of the light model's nodes. */
function attach(d: Detailed, source: T.Object3D) {
  const model = source.clone(true),
    fine: T.Mesh[] = [];
  d.root.userData.dress?.(model);
  for (const node of [...model.children]) {
    if (!node.children.length) {
      // A mark: one the light model lacks joins it.
      if (!d.root.getObjectByName(node.name)) d.visual.add(node);
      continue;
    }
    node.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      o.castShadow = !isClear(o.material);
      o.receiveShadow = true;
      o.visible = false;
      o.userData.sharedAsset = o.userData.fine = true;
      // The light meshes cast the shadow of both.
      const own: DrawnLevel = {shadow: null};
      drawnLevels.set(o, own);
      d.fineDrawn.push(own);
      if (swungOut(o) !== null) d.soft.push({mesh: o, drawn: own});
      // Picking, snapping and dropping work on the light meshes, which stay in place.
      o.raycast = () => {};
      d.triangles += trianglesOf(o.geometry);
      fine.push(o);
    });
    const place = d.root.getObjectByName(node.name);
    if (place) place.add(...node.children);
    else d.visual.add(node);
  }
  d.fine = fine;
  d.attached();
}
/** The coarsest level that lies within `slack` metres of the finest. */
export function coarsest(error: readonly number[], slack: number): number {
  let level = 0;
  while (level + 1 < error.length && error[level + 1] <= slack) level++;
  return level;
}
const place = new T.Vector3(),
  view = new T.Frustum(),
  toView = new T.Matrix4(),
  ball = new T.Sphere(),
  candidates: DetailCandidate[] = [],
  ready: Detailed[] = [];
/** Triangles of a skin at a level; one that is not made yet counts as the finer one that stands in for it. */
function skinTriangles(d: Detailed, level: number): number {
  const made = d.levels?.made[level] ?? d.levels?.made[0];
  return made ? made.reduce((sum, g) => sum + trianglesOf(g), 0) : 0;
}
/** Size in pixels below which a loaded mesh is drawn as its plain stand-in: half a cell of it is less than a pixel then. */
const FAR_PIXELS = 42;
/** …and at most, however tight the budget: a larger one would show it. */
const MOST_PIXELS = {high: 110, medium: 130, low: 200};
let smallest = FAR_PIXELS;
/** What is drawn of a loaded mesh so many pixels large: nothing in its place, or the stand-in whose cells are no larger in the picture than those of the first at its limit. */
function smallAs(model: Model, pixels: number): T.BufferGeometry | undefined {
  if (pixels >= smallest) {
    // As far as that goes: on `low` a craft that is still too much has its larger pieces a little plainer as well.
    const {tier} = mainRenderQuality(),
      spent = tier === 'low' && smallest >= MOST_PIXELS.low;
    return spent && pixels < (smallest * FAR_CELLS.mid) / FAR_CELLS.far ? standIn(model, 'mid') : undefined;
  }
  const cells = (pixels / smallest) * FAR_CELLS.far;
  return standIn(model, cells < FAR_CELLS.dot ? 'dot' : cells < FAR_CELLS.tiny ? 'tiny' : 'far');
}
/** What casts the shadow of a loaded mesh that is drawn at so many pixels to a metre: itself, or a plainer one. */
function castAs(model: Model, away: number, pressed: number): T.BufferGeometry | undefined {
  const {tier} = mainRenderQuality(),
    // Half a cell off: from near by one would see it.
    rough = (((0.5 * model.size) / SHADOW_CELLS[tier]) * away) / pressed;
  return rough < SLACK.rough[tier]
    ? standIn(model, 'shadow')
    : rough < SLACK.rough[tier] * NEARER
      ? standIn(model, 'near')
      : undefined;
}
/**
 * Lane D: makes what the parts under `root` will be drawn as, seen from where the camera is now, a mesh a step: a craft that is made
 * ahead (craft-ahead.ts) has it all at hand in its first picture.
 */
export function* levelsAhead(
  root: T.Object3D,
  camera: T.PerspectiveCamera,
  height: number
): Generator<void, void> {
  const perRadian = height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2)),
    pressed = Math.min(2, smallest / FAR_PIXELS);
  for (const d of [...drawn]) {
    if (d.root.parent !== root) continue;
    const distance = Math.max(d.radius * 0.5, d.root.getWorldPosition(place).distanceTo(camera.position)),
      away = perRadian / Math.max(0.3, distance - d.radius);
    if (d.levels)
      for (const slack of [SLACK.shown, SLACK.shadow]) {
        const level = coarsest(d.levels.error, slack / away);
        if (d.levels.made[level]) continue;
        d.levels.make(level);
        yield;
      }
    for (const {mesh, model} of d.plain) {
      if (mesh.castShadow) castAs(model, away, pressed);
      smallAs(model, model.size * away);
      yield;
    }
  }
}
/** Chooses the level of every part for this frame; `height` is the picture's, in pixels. */
export function updateDetail(
  camera: T.PerspectiveCamera,
  height: number,
  /** Parts of all vessels that nobody can see (enclosed.ts). */
  hidden: (id: string) => boolean = () => false
) {
  if (!drawn.size) return;
  const {tier} = mainRenderQuality(),
    perRadian = height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2));
  view.setFromProjectionMatrix(
    toView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    camera.coordinateSystem,
    camera.reversedDepth
  );
  candidates.length = ready.length = 0;
  // Short of triangles, shadows make do with less too.
  const pressed = Math.min(2, smallest / FAR_PIXELS);
  let shadows = 0,
    light = 0,
    // One level a frame is made: a craft that is seen from afar for the first time does not stop the picture.
    makes = 1;
  for (const d of drawn) {
    if (!d.root.parent) {
      drawn.delete(d);
      continue;
    }
    if (hidden(d.id)) {
      d.scale = 0;
      for (const {drawn: own} of [...d.skins, ...d.plain]) own.shown = own.shadow = null;
      for (const own of d.fineDrawn) own.shown = null;
      continue;
    }
    if (d.twofold && !d.fine) {
      const source = d.root.userData.wreckTinted ? null : fineModel(d.type);
      if (source) attach(d, source);
    }
    const distance = Math.max(d.radius * 0.5, d.root.getWorldPosition(place).distanceTo(camera.position));
    // (Fairings and legs reach beyond a part's own box.)
    ball.set(place, 1.6 * d.radius + 0.3);
    d.scale =
      d.root.visible && view.intersectsSphere(ball) ? perRadian / Math.max(0.3, distance - d.radius) : 0;
    const away = perRadian / Math.max(0.3, distance - d.radius);
    if (d.levels) {
      const {error, made} = d.levels,
        want = (slack: number) => {
          const level = coarsest(error, slack);
          if (made[level]) return level;
          if (makes > 0) {
            makes--;
            d.levels?.make(level);
            return level;
          }
          return made.findLastIndex((m, i) => !!m && i < level);
        };
      d.level = want(SLACK.shown / away);
      const shadow = Math.max(d.level, want(SLACK.shadow / away));
      for (const s of d.skins) s.drawn.shadow = made[shadow]?.[s.index] ?? undefined;
      shadows += skinTriangles(d, shadow);
      light += d.scale ? skinTriangles(d, d.level) : 0;
    }
    // A soft joint shows its bend from near by only: elsewhere the engine swings as one piece.
    for (const {mesh, drawn: own} of d.soft)
      own.bent = d.scale > 0 && (swungOut(mesh) ?? 0) * 0.3 * d.longest * away > 0.7;
    for (const p of d.plain) {
      const {geometry} = p.mesh;
      if (geometry !== p.geometry) {
        // Cut to the skin it lies on since (gear-legs.ts, saddles.ts).
        p.geometry = geometry;
        p.model = modelOf(geometry, d.longest);
      }
      if (p.mesh.castShadow) {
        const {model} = p;
        p.drawn.shadow = castAs(model, away, pressed);
        // On `low` a piece of a few pixels casts none.
        if (tier === 'low' && model.size * away < 9) p.drawn.shadow = null;
        else shadows += trianglesOf(p.drawn.shadow ?? model.own);
      }
      if (!d.scale) continue;
      p.drawn.shown = smallAs(p.model, p.model.size * away);
      // (What stands behind its detailed model costs nothing.)
      if (p.mesh.visible) light += trianglesOf(p.drawn.shown ?? p.model.own);
    }
    if (d.fine) {
      ready.push(d);
      ball.radius = 0.55 * d.radius;
      // What only just reaches into the picture stands behind what one looks at.
      const looked = d.scale && view.intersectsSphere(ball) ? 1 : 0.4;
      candidates.push({
        pixels: (looked * 2 * d.bulk * d.scale * Math.max(0.3, distance - d.radius)) / distance,
        triangles: d.triangles,
        fine: d.shown
      });
    }
  }
  // Too much for the tier even so: more of the loaded parts, the smallest in the picture first, make do with their
  // plain stand-ins; slowly back when there is room again.
  const least = light + SHADOW_PASSES[tier] * shadows;
  if (least > TRIANGLES[tier]) smallest = Math.min(MOST_PIXELS[tier], smallest * 1.12);
  else if (least < 0.8 * TRIANGLES[tier]) smallest = Math.max(FAR_PIXELS, smallest / 1.03);
  const chosen = chooseDetail(
    candidates,
    Math.max(DETAIL_LEAST, TRIANGLES[tier] - SHADOW_PASSES[tier] * shadows - light)
  );
  for (const [i, d] of ready.entries()) {
    if (chosen.has(i) === d.shown) continue;
    d.shown = !d.shown;
    for (const mesh of d.coarse) {
      mesh.visible = !d.shown;
      const level = drawnLevels.get(mesh);
      if (level) level.standsIn = d.shown;
    }
    for (const mesh of d.fine ?? []) mesh.visible = d.shown;
  }
  for (const d of drawn) {
    if (hidden(d.id)) continue;
    for (const own of d.fineDrawn) own.shown = d.scale ? undefined : null;
    // What lies outside the picture is not drawn, but may cast its shadow into it.
    for (const s of d.skins)
      s.drawn.shown = d.scale ? (d.levels?.made[d.level]?.[s.index] ?? undefined) : null;
    for (const p of d.plain)
      // The fittings C lays on a skin are a millimetre high and a hand wide: beyond sixty metres nothing is left of them.
      if (!d.scale || (p.mesh.name === 'details' && d.scale < 18)) p.drawn.shown = null;
  }
}
