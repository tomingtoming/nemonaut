// Tree impostors painted at load into plain byte arrays (no canvas: the node tests build the scenery too).
// Every plant kind is a small 3D model of leaf clusters and limbs (spheres), drawn from four heights of
// eye (level, 30, 60 degrees and straight down) into one atlas: colour with the gaps in alpha, and beside
// it the surface normal and the height above the plant's foot, so one camera-facing quad per plant
// (scenery-vegetation.ts) takes the sun and the sky like a rounded crown instead of a flat card.
import * as T from 'three';
import {idleWork} from './idle-work.js';
import {followContentTier, textureAnisotropy} from './render-quality.js';

type Rgb = readonly [number, number, number];
/** Tile side in texels; a tile spans FOLIAGE_SPAN plant heights, centred on the plant's mid-height. */
const TILE = 160;
export const FOLIAGE_KINDS = 8,
  FOLIAGE_VIEWS = 4,
  FOLIAGE_SPAN = 1.1;
const seeded = (seed: number) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** A sphere of the model, in plant heights from the foot (y up). */
type Blob = {
  x: number;
  y: number;
  z: number;
  r: number;
  color: Rgb;
  shade: number;
  /** How far the crown's own roundness (rather than the cluster's) turns the normal: 0 for limbs. */
  round: number;
  /** Centre of the crown the cluster belongs to (its normals point away from it). */
  cx: number;
  cy: number;
  cz: number;
  ragged: boolean;
};
type Model = {blobs: Blob[]; ground: Rgb};

const LEAF: Rgb = [66, 104, 38],
  LEAF_PALE: Rgb = [98, 126, 46],
  NEEDLE: Rgb = [34, 70, 42],
  PINE: Rgb = [50, 86, 48],
  SHRUB: Rgb = [80, 106, 42],
  FERN: Rgb = [100, 120, 50],
  BARK: Rgb = [92, 70, 50],
  BARK_PALE: Rgb = [168, 162, 148],
  BARK_RED: Rgb = [124, 80, 54],
  DEAD: Rgb = [120, 108, 92];

function builder(random: () => number) {
  const blobs: Blob[] = [];
  return {
    blobs,
    /** A tapering limb from a to b (radii ra to rb). */
    limb(a: T.Vector3Tuple, b: T.Vector3Tuple, ra: number, rb: number, color: Rgb, shade = 1) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        steps = Math.max(2, Math.ceil(length / (Math.min(ra, rb) * 0.9 + 0.004)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        blobs.push({
          x: a[0] + (b[0] - a[0]) * t,
          y: a[1] + (b[1] - a[1]) * t,
          z: a[2] + (b[2] - a[2]) * t,
          r: ra + (rb - ra) * t,
          color,
          shade,
          round: 0,
          cx: 0,
          cy: 0,
          cz: 0,
          ragged: false
        });
      }
    },
    /**
     * A lobe of foliage: leaf clusters over the surface and through the outer part of an ellipsoid, darker
     * toward the crown's middle and its underside (the crown's own shade).
     */
    lobe(
      centre: T.Vector3Tuple,
      radius: T.Vector3Tuple,
      count: number,
      size: number,
      color: Rgb,
      crown: T.Vector3Tuple = centre,
      reach = Math.max(...radius)
    ) {
      for (let i = 0; i < count; i++) {
        const u = random() * 2 - 1,
          a = random() * Math.PI * 2,
          s = Math.sqrt(1 - u * u),
          depth = 0.55 + 0.45 * Math.sqrt(random()),
          x = centre[0] + radius[0] * s * Math.cos(a) * depth,
          y = centre[1] + radius[1] * u * depth,
          z = centre[2] + radius[2] * s * Math.sin(a) * depth,
          out = Math.min(1, Math.hypot(x - crown[0], y - crown[1], z - crown[2]) / reach),
          under = T.MathUtils.clamp((y - crown[1]) / reach, -1, 1);
        blobs.push({
          x,
          y,
          z,
          r: size * (0.7 + 0.6 * random()),
          color,
          shade: (0.62 + 0.38 * out ** 1.5) * (0.85 + 0.15 * under) * (0.84 + 0.32 * random()),
          round: 0.75,
          cx: crown[0],
          cy: crown[1],
          cz: crown[2],
          ragged: true
        });
      }
    }
  };
}

/** The eight plants: [0] oak, [1] poplar, [2] spruce, [3] shrub, [4] snag, [5] birch, [6] pine, [7] undergrowth. */
function models(): Model[] {
  const random = seeded(2203),
    spin = (n: number, f: (a: number, i: number) => void) => {
      const start = random() * Math.PI * 2;
      for (let i = 0; i < n; i++) f(start + ((i + 0.6 * (random() - 0.5)) / n) * Math.PI * 2, i);
    };
  // Round broadleaf: a short bole, forking limbs, a wide crown of lobes.
  const oak = builder(random);
  oak.limb([0, 0, 0], [0, 0.36, 0], 0.038, 0.026, BARK);
  spin(4, a => oak.limb([0, 0.3, 0], [0.2 * Math.cos(a), 0.56, 0.2 * Math.sin(a)], 0.02, 0.008, BARK, 0.8));
  const oakCrown: T.Vector3Tuple = [0, 0.64, 0];
  oak.lobe(oakCrown, [0.3, 0.26, 0.3], 70, 0.07, LEAF, oakCrown, 0.42);
  spin(6, a =>
    oak.lobe(
      [0.25 * Math.cos(a), 0.56 + 0.16 * random(), 0.25 * Math.sin(a)],
      [0.17, 0.14, 0.17],
      34,
      0.06,
      LEAF,
      oakCrown,
      0.42
    )
  );
  oak.lobe([0.03, 0.85, -0.02], [0.2, 0.13, 0.2], 40, 0.06, LEAF, oakCrown, 0.42);
  // Tall narrow crown.
  const poplar = builder(random);
  poplar.limb([0, 0, 0], [0, 0.5, 0], 0.024, 0.012, BARK);
  for (let i = 0; i < 7; i++) {
    const y = 0.24 + i * 0.105,
      w = 0.15 * Math.sin(Math.PI * Math.min(1, (i + 1.2) / 8.2)) + 0.03;
    poplar.lobe(
      [0.03 * (random() - 0.5), y, 0.03 * (random() - 0.5)],
      [w, 0.09, w],
      30,
      0.045,
      [74, 112, 40],
      [0, y, 0],
      w + 0.03
    );
  }
  // Spruce: whorls of drooping boughs, wide at the foot.
  const spruce = builder(random);
  spruce.limb([0, 0, 0], [0, 0.96, 0], 0.02, 0.004, BARK, 0.8);
  for (let tier = 0; tier < 10; tier++) {
    const y = 0.16 + tier * 0.083,
      reach = 0.3 * (1 - tier / 10.6) + 0.02;
    spin(7 + (tier < 5 ? 2 : 0), a => {
      for (let k = 0, n = Math.max(2, Math.round(reach / 0.05)); k < n; k++) {
        const d = ((k + 0.6) / n) * reach * (0.85 + 0.3 * random());
        spruce.blobs.push({
          x: d * Math.cos(a),
          y: y - 0.34 * d + 0.012 * random(),
          z: d * Math.sin(a),
          r: 0.034 * (0.8 + 0.5 * random()) * (1 - 0.25 * (k / n)),
          color: NEEDLE,
          shade: (0.5 + 0.5 * (d / reach)) * (0.8 + 0.4 * random()),
          round: 0.6,
          cx: 0,
          cy: y - 0.12,
          cz: 0,
          ragged: true
        });
      }
    });
  }
  spruce.lobe([0, 0.97, 0], [0.025, 0.05, 0.025], 6, 0.022, NEEDLE);
  // Shrub: a low dome of several lobes down to the ground.
  const shrub = builder(random);
  const shrubCrown: T.Vector3Tuple = [0, 0.3, 0];
  shrub.lobe([0, 0.42, 0], [0.3, 0.38, 0.3], 60, 0.075, SHRUB, shrubCrown, 0.55);
  spin(5, a =>
    shrub.lobe(
      [0.27 * Math.cos(a), 0.26 + 0.12 * random(), 0.27 * Math.sin(a)],
      [0.19, 0.24, 0.19],
      32,
      0.07,
      SHRUB,
      shrubCrown,
      0.55
    )
  );
  // Dead snag: a bole and broken limbs.
  const snag = builder(random);
  snag.limb([0, 0, 0], [-0.02, 0.92, 0.01], 0.032, 0.008, DEAD);
  spin(6, (a, i) => {
    const y = 0.36 + i * 0.09,
      out = 0.26 - i * 0.025,
      end: T.Vector3Tuple = [out * Math.cos(a), y + 0.16, out * Math.sin(a)];
    snag.limb([0, y, 0], end, 0.016, 0.005, DEAD, 0.9);
    snag.limb(end, [end[0] * 1.25, end[1] + 0.09, end[2] * 1.25], 0.006, 0.003, DEAD, 0.9);
  });
  // Birch: a pale, slender bole showing through an open, taller crown of small lobes.
  const birch = builder(random);
  birch.limb([0, 0, 0], [0.01, 0.8, 0], 0.022, 0.008, BARK_PALE);
  const birchCrown: T.Vector3Tuple = [0, 0.66, 0];
  for (let i = 0; i < 11; i++) {
    const y = 0.4 + 0.52 * random(),
      w = 0.26 * Math.sin(Math.PI * T.MathUtils.clamp((y - 0.3) / 0.75, 0.08, 0.95)),
      a = random() * Math.PI * 2;
    birch.lobe(
      [w * 0.8 * Math.cos(a), y, w * 0.8 * Math.sin(a)],
      [0.12, 0.1, 0.12],
      22,
      0.045,
      LEAF_PALE,
      birchCrown,
      0.4
    );
  }
  birch.lobe([0, 0.7, 0], [0.14, 0.26, 0.14], 40, 0.045, LEAF_PALE, birchCrown, 0.4);
  // Pine: a bare reddish bole, a few limbs, flat irregular masses of needles at the top.
  const pine = builder(random);
  pine.limb([0, 0, 0], [0.02, 0.8, 0.01], 0.028, 0.012, BARK_RED);
  const pineCrown: T.Vector3Tuple = [0, 0.8, 0];
  spin(5, (a, i) => {
    const y = 0.58 + 0.07 * i,
      out = 0.26 - 0.03 * i,
      end: T.Vector3Tuple = [out * Math.cos(a), y + 0.1, out * Math.sin(a)];
    pine.limb([0.01, y, 0], end, 0.012, 0.005, BARK_RED, 0.85);
    pine.lobe(end, [0.15, 0.065, 0.15], 34, 0.04, PINE, [end[0] * 0.6, end[1] - 0.06, end[2] * 0.6], 0.2);
  });
  pine.lobe([0.02, 0.92, 0], [0.17, 0.075, 0.17], 44, 0.04, PINE, pineCrown, 0.24);
  // Undergrowth: a tussock of fern and tall weeds.
  const under = builder(random);
  spin(16, a => {
    const out = 0.25 + 0.25 * random(),
      top = 0.35 + 0.55 * random();
    for (let k = 0; k < 8; k++) {
      const t = (k + 0.5) / 8;
      under.blobs.push({
        x: out * t * Math.cos(a),
        y: 0.04 + top * Math.sin(t * 2.2),
        z: out * t * Math.sin(a),
        r: 0.07 * (1 - 0.55 * t),
        color: random() < 0.25 ? [128, 124, 60] : FERN,
        shade: (0.6 + 0.45 * t) * (0.85 + 0.3 * random()),
        round: 0.5,
        cx: 0,
        cy: 0.1,
        cz: 0,
        ragged: true
      });
    }
  });
  under.lobe([0, 0.22, 0], [0.3, 0.22, 0.3], 46, 0.075, FERN, [0, 0.05, 0], 0.45);
  return [
    {blobs: oak.blobs, ground: LEAF},
    {blobs: poplar.blobs, ground: LEAF},
    {blobs: spruce.blobs, ground: NEEDLE},
    {blobs: shrub.blobs, ground: SHRUB},
    {blobs: snag.blobs, ground: DEAD},
    {blobs: birch.blobs, ground: LEAF_PALE},
    {blobs: pine.blobs, ground: PINE},
    {blobs: under.blobs, ground: FERN}
  ];
}

/** Draws a model into its tile as seen from `elevation` radians above the level. */
function drawView(
  model: Model,
  elevation: number,
  ox: number,
  oy: number,
  width: number,
  color: Uint8Array,
  normal: Uint8Array,
  depth: Float32Array
) {
  const se = Math.sin(elevation),
    ce = Math.cos(elevation),
    scale = TILE / FOLIAGE_SPAN;
  depth.fill(-1e9);
  // Unpainted texels carry the foliage's own colour under zero alpha, so mipmaps do not fringe dark.
  const bare = [model.ground[0] * 0.8, model.ground[1] * 0.8, model.ground[2] * 0.8, 0],
    level = [128, 128, 255, 128];
  for (let x = 0; x < TILE; x++) {
    color.set(bare, (oy * width + ox + x) * 4);
    normal.set(level, (oy * width + ox + x) * 4);
  }
  for (let y = 1; y < TILE; y++) {
    const from = (oy * width + ox) * 4,
      to = ((oy + y) * width + ox) * 4;
    color.copyWithin(to, from, from + TILE * 4);
    normal.copyWithin(to, from, from + TILE * 4);
  }
  let hash = 12345;
  const nearest = (b: Blob) => (b.y - 0.5) * se + b.z * ce + b.r;
  for (const b of [...model.blobs].sort((p, q) => nearest(q) - nearest(p))) {
    // Image axes: x right, y up the picture, z toward the eye; the tile is centred on mid-height.
    const py = b.y - 0.5,
      sy = py * ce - b.z * se,
      sz = py * se + b.z * ce,
      R = b.r * scale,
      u0 = (b.x / FOLIAGE_SPAN + 0.5) * TILE,
      v0 = (sy / FOLIAGE_SPAN + 0.5) * TILE;
    // The crown's roundness at the cluster, in image axes.
    let nx = b.x - b.cx,
      ny = b.y - b.cy,
      nz = b.z - b.cz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const cnx = nx * b.round,
      cny = (ny * ce - nz * se) * b.round,
      cnz = (ny * se + nz * ce) * b.round,
      own = 1 - 0.55 * b.round;
    const x0 = Math.max(1, Math.floor(u0 - R)),
      x1 = Math.min(TILE - 2, Math.ceil(u0 + R)),
      y0 = Math.max(1, Math.floor(v0 - R)),
      y1 = Math.min(TILE - 2, Math.ceil(v0 + R));
    hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0;
    const notch = hash;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - u0) / R,
          dy = (y + 0.5 - v0) / R,
          d2 = dx * dx + dy * dy;
        if (d2 >= 1) continue;
        // Hidden behind what is already drawn (the nearest clusters come first): nothing more to work out.
        const lz = Math.sqrt(1 - d2),
          z = sz + b.r * lz,
          j = y * TILE + x;
        if (z <= depth[j]) continue;
        let leaf = 1;
        if (b.ragged) {
          // A ragged rim (eight notches round the cluster) and leaf-sized speckle inside it.
          const sector = (dx > 0 ? 1 : 0) | (dy > 0 ? 2 : 0) | (Math.abs(dx) > Math.abs(dy) ? 4 : 0),
            rim = 0.62 + 0.38 * (((notch >>> (sector * 4)) & 15) / 15);
          if (d2 > rim * rim) continue;
          const speck = (Math.imul((x * 73856093) ^ (y * 19349663) ^ notch, 2654435761) >>> 24) / 255;
          if (speck < 0.08 && d2 > 0.3) continue;
          leaf = 0.86 + 0.28 * speck;
        }
        depth[j] = z;
        const i = ((oy + y) * width + ox + x) * 4,
          lit = b.shade * leaf;
        // (a Uint8Array clamps nothing: it wraps, so the brightest leaves are held at white here)
        const cr = b.color[0] * lit,
          cg = b.color[1] * lit,
          cb = b.color[2] * lit;
        color[i] = cr > 255 ? 255 : cr;
        color[i + 1] = cg > 255 ? 255 : cg;
        color[i + 2] = cb > 255 ? 255 : cb;
        color[i + 3] = 255;
        let mx = dx * own + cnx,
          my = dy * own + cny,
          mz = lz * own + cnz;
        const ml = Math.sqrt(mx * mx + my * my + mz * mz) || 1;
        mx /= ml;
        my /= ml;
        mz /= ml;
        normal[i] = 127.5 + 127.5 * mx;
        normal[i + 1] = 127.5 + 127.5 * my;
        normal[i + 2] = 127.5 + 127.5 * mz;
        // Height above the foot of what is seen here.
        const high = 255 * (b.y + b.r * (dy * ce + lz * se));
        normal[i + 3] = high < 0 ? 0 : high > 255 ? 255 : high;
      }
  }
}

function texture(data: Uint8Array, width: number, height: number, srgb: boolean) {
  const map = new T.DataTexture(data, width, height, T.RGBAFormat);
  if (srgb) map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  followContentTier(() => {
    map.anisotropy = textureAnisotropy();
    map.needsUpdate = true;
  });
  return map;
}

export type FoliageAtlas = {color: T.DataTexture; normal: T.DataTexture};
type Pending = {models: Model[]; color: Uint8Array; normal: Uint8Array; depth: Float32Array; next: number};
let atlas: FoliageAtlas | undefined, pending: Pending | undefined;
const WIDTH = TILE * FOLIAGE_KINDS,
  HEIGHT = TILE * FOLIAGE_VIEWS;
/** Paints up to `tiles` more tiles; returns the work so far, complete when `next` is the tile count. */
function paint(tiles: number): Pending {
  pending ??= {
    models: models(),
    color: new Uint8Array(WIDTH * HEIGHT * 4),
    normal: new Uint8Array(WIDTH * HEIGHT * 4),
    depth: new Float32Array(TILE * TILE),
    next: 0
  };
  for (; tiles > 0 && pending.next < FOLIAGE_KINDS * FOLIAGE_VIEWS; tiles--, pending.next++) {
    const kind = pending.next % FOLIAGE_KINDS,
      view = Math.floor(pending.next / FOLIAGE_KINDS);
    drawView(
      pending.models[kind],
      (view * Math.PI) / 6,
      kind * TILE,
      view * TILE,
      WIDTH,
      pending.color,
      pending.normal,
      pending.depth
    );
  }
  return pending;
}
/**
 * The impostor atlas, FOLIAGE_KINDS columns by FOLIAGE_VIEWS rows (eye level at the bottom, straight down
 * at the top): `color` is the foliage with its gaps in alpha; `normal` the surface normal in the
 * picture's axes (x right, y up, z to the eye) with the height above the foot in alpha.
 */
export function foliageAtlas(): FoliageAtlas {
  if (atlas) return atlas;
  const {color, normal} = paint(Infinity);
  pending = undefined;
  return (atlas = {
    color: texture(color, WIDTH, HEIGHT, true),
    normal: texture(normal, WIDTH, HEIGHT, false)
  });
}
let warming = false;
/** Paints the atlas tile by tile in the background (idle-work.ts), so its first use costs nothing. */
export function warmFoliageAtlas(): void {
  if (atlas || warming) return;
  warming = idleWork(left => {
    do if (atlas || paint(1).next >= FOLIAGE_KINDS * FOLIAGE_VIEWS) return true;
    while (left() > 2);
    return false;
  });
}
