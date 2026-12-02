// Foliage and grass textures painted at load into plain byte arrays (no canvas: the node tests build the
// scenery too). Trees are drawn as leaf clusters over a darker interior with a visible trunk, lit from
// the upper left, with alpha for the gaps; the vegetation cards carry them (scenery-vegetation.ts).
import * as T from 'three';
import {followContentTier, textureAnisotropy} from './render-quality.js';

type Rgb = readonly [number, number, number];
const TILE = 256;
/** A painter on one tile of an RGBA atlas; y runs upward like the texture's v. */
function painter(data: Uint8Array, width: number, ox: number, oy: number, w = TILE, h = TILE) {
  const put = (x: number, y: number, [r, g, b]: Rgb, shade: number) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 1 || y < 0 || x >= w - 1 || y >= h - 1) return;
    const i = ((oy + y) * width + ox + x) * 4;
    data[i] = Math.min(255, r * shade);
    data[i + 1] = Math.min(255, g * shade);
    data[i + 2] = Math.min(255, b * shade);
    data[i + 3] = 255;
  };
  return {
    /** A leaf cluster: a disc with a ragged rim, lighter toward its upper left. */
    cluster(cx: number, cy: number, r: number, color: Rgb, shade: number, random: () => number) {
      const notch = [random(), random(), random(), random(), random(), random(), random(), random()];
      for (let y = -r; y <= r; y++)
        for (let x = -r; x <= r; x++) {
          const d = Math.hypot(x, y) / r,
            a = ((Math.atan2(y, x) / Math.PI + 1) * 4) % 8,
            rim =
              0.72 + 0.28 * (notch[Math.floor(a)] * (1 - (a % 1)) + notch[(Math.floor(a) + 1) % 8] * (a % 1));
          if (d < rim) put(cx + x, cy + y, color, shade * (0.82 + 0.3 * ((y - x) / (2 * r) + 0.5)));
        }
    },
    /** A tapering limb from a to b. */
    limb(ax: number, ay: number, bx: number, by: number, wa: number, wb: number, color: Rgb, shade = 1) {
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps,
          half = (wa + (wb - wa) * t) / 2;
        for (let k = -Math.ceil(half); k <= Math.ceil(half); k++)
          if (Math.abs(k) <= half) {
            // Round bark: darker toward the right edge.
            put(
              ax + (bx - ax) * t + k,
              ay + (by - ay) * t,
              color,
              shade * (0.75 + 0.35 * (0.5 - k / (2 * half + 1)))
            );
          }
      }
    }
  };
}
const seeded = (seed: number) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};
const LEAF: Rgb = [70, 108, 40],
  NEEDLE: Rgb = [38, 74, 44],
  BARK: Rgb = [92, 70, 50],
  DEAD: Rgb = [120, 108, 92];
function texture(data: Uint8Array, width: number, height: number) {
  // Colour bleeds into the transparent texels around the leaves, or mipmaps fringe them black.
  for (let pass = 0; pass < 6; pass++) {
    const source = data.slice();
    for (let y = 1; y < height - 1; y++)
      for (let x = 1; x < width - 1; x++) {
        const i = (y * width + x) * 4;
        if (source[i + 3] || data[i] || data[i + 1]) continue;
        for (const j of [i - 4, i + 4, i - width * 4, i + width * 4])
          if (source[j + 3] || source[j] || source[j + 1]) {
            data[i] = source[j];
            data[i + 1] = source[j + 1];
            data[i + 2] = source[j + 2];
            break;
          }
      }
  }
  const map = new T.DataTexture(data, width, height, T.RGBAFormat);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  followContentTier(() => {
    map.anisotropy = textureAnisotropy();
    map.needsUpdate = true;
  });
  return map;
}

let trees: T.DataTexture | undefined;
/**
 * Tree atlas, 3 by 2 tiles: side views of a broadleaf, a conifer and a shrub in the bottom row; a dead
 * snag, and the broadleaf and conifer crowns seen from above, in the top row.
 */
export function foliageAtlas(): T.DataTexture {
  if (trees) return trees;
  const width = TILE * 3,
    height = TILE * 2,
    data = new Uint8Array(width * height * 4),
    random = seeded(2203);
  // Lobes of clusters: a dark mass first, then lit clusters over it so the gaps read as depth.
  const crown = (
    p: ReturnType<typeof painter>,
    lobes: [number, number, number][],
    color: Rgb,
    low: number,
    high: number
  ) => {
    for (const [x, y, r] of lobes) p.cluster(x, y, r * 0.8, color, 0.42, random);
    for (const [x, y, r] of lobes)
      for (let i = 0; i < r * 0.9; i++) {
        const a = random() * Math.PI * 2,
          d = r * Math.sqrt(random()),
          cy = y + d * Math.sin(a) * 0.85,
          lit = 0.55 + 0.75 * T.MathUtils.clamp((cy - low) / (high - low), 0, 1);
        p.cluster(x + d * Math.cos(a), cy, 5 + 7 * random(), color, lit * (0.8 + 0.4 * random()), random);
      }
  };
  const broadleaf = painter(data, width, 0, 0);
  broadleaf.limb(128, 0, 128, 120, 20, 9, BARK);
  broadleaf.limb(128, 80, 84, 140, 8, 3, BARK);
  broadleaf.limb(128, 95, 176, 150, 8, 3, BARK);
  crown(
    broadleaf,
    [
      [128, 178, 52],
      [78, 150, 40],
      [180, 156, 42],
      [100, 205, 36],
      [160, 208, 34],
      [128, 132, 34],
      [56, 118, 22],
      [204, 122, 22]
    ],
    LEAF,
    95,
    250
  );
  const conifer = painter(data, width, TILE, 0);
  conifer.limb(128, 0, 128, 236, 13, 2, BARK, 0.8);
  for (let tier = 0; tier < 9; tier++) {
    const y = 34 + tier * 24,
      half = 104 * (1 - tier / 9.5) + 6;
    for (let x = -half; x <= half; x += 5) {
      const droop = y - Math.abs(x) * 0.42 + 6 * random(),
        lit = 0.5 + 0.5 * (tier / 9) + 0.25 * (1 - Math.abs(x) / half);
      conifer.cluster(
        128 + x,
        droop,
        5 + 5 * random(),
        NEEDLE,
        lit * (0.75 + 0.5 * random()) * (x < 0 ? 1.1 : 0.85),
        random
      );
    }
  }
  const shrub = painter(data, width, TILE * 2, 0);
  crown(
    shrub,
    [
      [128, 62, 50],
      [66, 48, 40],
      [192, 50, 40],
      [100, 96, 30],
      [168, 92, 28]
    ],
    [84, 108, 44],
    0,
    130
  );
  const snag = painter(data, width, 0, TILE);
  snag.limb(128, 0, 122, 236, 16, 3, DEAD);
  for (const [y, dx, dy, w] of [
    [96, -58, 52, 7],
    [120, 62, 44, 7],
    [150, -44, 50, 5],
    [172, 40, 46, 5],
    [200, -22, 34, 3]
  ]) {
    snag.limb(126, y, 126 + dx, y + dy, w, 1.5, DEAD);
    snag.limb(126 + dx * 0.55, y + dy * 0.55, 126 + dx * 0.9, y + dy * 1.05 + 14, 3, 1, DEAD);
  }
  const above = painter(data, width, TILE, TILE);
  crown(
    above,
    [
      [128, 128, 62],
      [76, 150, 40],
      [176, 160, 40],
      [150, 82, 40],
      [86, 88, 36]
    ],
    LEAF,
    20,
    236
  );
  const star = painter(data, width, TILE * 2, TILE);
  for (let branch = 0; branch < 11; branch++) {
    const a = (branch / 11) * Math.PI * 2 + 0.3 * random();
    for (let d = 0; d < 112; d += 5)
      star.cluster(
        128 + d * Math.cos(a),
        128 + d * Math.sin(a),
        4 + 8 * (1 - d / 120) * (0.6 + random()),
        NEEDLE,
        1.25 - 0.7 * (d / 112) * random(),
        random
      );
  }
  return (trees = texture(data, width, height));
}

let grass: T.DataTexture | undefined;
/** Grass atlas, two 256 by 128 tiles: a swatch of turf blades, and a taller seeding clump with flowers. */
export function grassAtlas(): T.DataTexture {
  if (grass) return grass;
  const width = TILE * 2,
    height = 128,
    data = new Uint8Array(width * height * 4),
    random = seeded(881);
  const blade = (
    p: ReturnType<typeof painter>,
    x: number,
    top: number,
    base: number,
    lean: number,
    color: Rgb
  ) => {
    for (let y = 0; y < top; y++) {
      const t = y / top,
        half = (base * (1 - t)) / 2 + 0.35;
      for (let k = -Math.ceil(half); k <= Math.ceil(half); k++)
        if (Math.abs(k) <= half) p.cluster(x + lean * t ** 1.6 + k, y, 0.8, color, 0.8 + 0.45 * t, random);
    }
  };
  const turf = painter(data, width, 0, 0, TILE, height);
  for (let i = 0; i < 110; i++) {
    const dry = random() < 0.16;
    blade(
      turf,
      6 + 244 * random(),
      36 + 84 * random() ** 1.5,
      4 + 4 * random(),
      26 * (random() - 0.5),
      dry ? [150, 138, 72] : [86 + 30 * random(), 120 + 20 * random(), 50]
    );
  }
  const clump = painter(data, width, TILE, 0, TILE, height);
  for (let i = 0; i < 60; i++) {
    const x = 128 + 100 * (random() - 0.5) * (0.4 + random()),
      top = 60 + 62 * random(),
      lean = 46 * (random() - 0.5);
    blade(clump, x, top, 3 + 3 * random(), lean, random() < 0.3 ? [156, 142, 78] : [92, 124, 52]);
    // Seed heads on some, a white or yellow flower on a few.
    if (random() < 0.3) clump.cluster(x + lean, top, 3.5, [176, 158, 98], 1, random);
    else if (random() < 0.14)
      clump.cluster(x + lean, top - 2, 4.5, random() < 0.5 ? [235, 232, 215] : [236, 200, 60], 1.05, random);
  }
  return (grass = texture(data, width, height));
}
