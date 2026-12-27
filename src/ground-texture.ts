// Close-range ground detail painted at load into plain byte arrays (no canvas: the node tests build the
// scenery too). The planet's and the Moon's shaders take their shapes at every scale from 3D noise volumes,
// which cannot be filtered anisotropically and hold four voxels per finest cell: seen from a standing
// eye the ground under them is soft and smears toward the horizon. These 2D tiles carry what the last ten
// metres need (blades, grit, pebbles, pits) with mipmaps and anisotropic filtering; surface-shaders.ts
// lays them over the noise at two or three scales, so no single tile's repeat shows.
// Every tile is stored linear with a mean of one half per channel: a lookup times two is a modulation
// that fades to exactly one as its mip level rises, so the far ground keeps the colour the noise gave it.
import * as T from 'three';
import {contentTier, followContentTier} from './render-quality.js';
import {idleWork} from './idle-work.js';

const SIZE = 512;
const seeded = (seed: number) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};
const wrap = (v: number) => ((v % SIZE) + SIZE) % SIZE;
// The painters are generators: they yield every millisecond or so of work, so that warmGroundTextures can
// paint between frames; groundTextures() runs whatever is left in one go. The yields change nothing in
// what is painted (same operations in the same order).
type Painter<R> = Generator<void, R, void>;
/** Rows of a full-tile pass between two yields. */
const ROWS = 32;

/** Tileable fractal value noise on the tile, 0..1. */
function* fractal(random: () => number, first: number, octaves: number): Painter<Float32Array> {
  const field = new Float32Array(SIZE * SIZE);
  let amplitude = 1,
    total = 0;
  for (let o = 0, cells = first; o < octaves; o++, cells *= 2) {
    const lattice = Float32Array.from({length: cells * cells}, random),
      at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)];
    for (let y = 0; y < SIZE; y++) {
      if (y % ROWS === 0) yield;
      for (let x = 0; x < SIZE; x++) {
        const u = (x / SIZE) * cells,
          v = (y / SIZE) * cells,
          i = Math.floor(u),
          j = Math.floor(v),
          a = (u - i) * (u - i) * (3 - 2 * (u - i)),
          b = (v - j) * (v - j) * (3 - 2 * (v - j));
        field[y * SIZE + x] +=
          amplitude *
          ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
            (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
      }
    }
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < field.length; i++) field[i] /= total;
  return field;
}

function texture(data: Uint8Array): T.DataTexture {
  const map = new T.DataTexture(data, SIZE, SIZE, T.RGBAFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  // Ground is seen at a grazing angle from a standing eye: this is where the filter earns its taps.
  followContentTier(() => {
    map.anisotropy = {low: 1, medium: 2, high: 4}[contentTier()];
    map.needsUpdate = true;
  });
  return map;
}

/**
 * Turf seen from above, one tile of about three metres: thousands of blades radiating from tufts over
 * dark thatch, drawn tallest last so that tips cover feet. RGB is the colour modulation (mean one half),
 * A the height of what is drawn there (0 thatch, 1 blade tips), which the terrain uses to let soil show
 * between tufts first.
 */
function* paintTurf(): Painter<Uint8Array> {
  const random = seeded(7717),
    colour = new Float32Array(SIZE * SIZE * 3),
    height = new Float32Array(SIZE * SIZE),
    patch = yield* fractal(random, 4, 4),
    grit = yield* fractal(random, 64, 2);
  yield;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const shade = 0.16 + 0.2 * grit[i];
    colour[i * 3] = shade * 0.95;
    colour[i * 3 + 1] = shade * 0.9;
    colour[i * 3 + 2] = shade * 0.55;
    height[i] = 0.08 * grit[i];
  }
  type Blade = {
    x: number;
    y: number;
    angle: number;
    length: number;
    width: number;
    top: number;
    tint: number[];
  };
  const blades: Blade[] = [];
  for (let tuft = 0; tuft < 2300; tuft++) {
    const cx = random() * SIZE,
      cy = random() * SIZE,
      lush = patch[Math.floor(cy) * SIZE + Math.floor(cx)],
      count = 4 + Math.floor(9 * random() * (0.4 + lush)),
      reach = 0.6 + 0.8 * lush;
    for (let k = 0; k < count; k++) {
      const dry = random() < 0.1 + 0.22 * (1 - lush),
        g = 0.75 + 0.5 * random();
      blades.push({
        x: cx + 5 * (random() - 0.5),
        y: cy + 5 * (random() - 0.5),
        angle: random() * Math.PI * 2,
        length: (9 + 26 * random() ** 1.6) * reach,
        width: 1 + 1.1 * random(),
        top: 0.35 + 0.65 * random() * (0.5 + 0.5 * lush),
        tint: dry
          ? [1.25 * g, 1.12 * g, 0.62 * g]
          : [(0.62 + 0.3 * random()) * g, 1.08 * g, (0.42 + 0.25 * random()) * g]
      });
    }
  }
  yield;
  // Short blades first: what is painted later lies on top.
  blades.sort((a, b) => a.top - b.top);
  yield;
  let drawn = 0;
  for (const blade of blades) {
    if (drawn++ % 48 === 0) yield;
    const bend = 0.9 * (random() - 0.5),
      steps = Math.ceil(blade.length * 1.5);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps,
        angle = blade.angle + bend * t,
        px = blade.x + Math.cos(angle) * blade.length * t,
        py = blade.y + Math.sin(angle) * blade.length * t,
        half = blade.width * (1 - 0.75 * t) * 0.5 + 0.3,
        z = blade.top * (0.25 + 0.75 * t),
        // Feet in the shade of the tuft, tips in the light.
        lit = 0.42 + 0.75 * t ** 0.8;
      for (let dy = -Math.ceil(half); dy <= Math.ceil(half); dy++)
        for (let dx = -Math.ceil(half); dx <= Math.ceil(half); dx++) {
          const cover = T.MathUtils.clamp(half + 0.5 - Math.hypot(dx, dy), 0, 1);
          if (cover <= 0) continue;
          const i = wrap(Math.round(py) + dy) * SIZE + wrap(Math.round(px) + dx);
          if (z < height[i] - 0.05) continue;
          for (let c = 0; c < 3; c++) colour[i * 3 + c] += (blade.tint[c] * lit - colour[i * 3 + c]) * cover;
          height[i] = Math.max(height[i], z * cover);
        }
    }
  }
  yield;
  // Height as a deviation from its own mean, so a far lookup of A is one half like the colours.
  let mean = 0;
  for (const h of height) mean += h / height.length;
  for (let i = 0; i < height.length; i++) height[i] = T.MathUtils.clamp((height[i] * 0.5) / mean, 0, 1);
  yield;
  return pack(colour, height);
}

/** Bytes of a colour field scaled to a mean of one half per channel, with `alpha` (0..1) in A. */
function pack(colour: Float32Array, alpha: Float32Array): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE * 4),
    mean = [0, 0, 0];
  for (let i = 0; i < SIZE * SIZE; i++) for (let c = 0; c < 3; c++) mean[c] += colour[i * 3 + c];
  // One gain for all three channels would keep the painted hue; per channel keeps the far colour exact.
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let c = 0; c < 3; c++)
      data[i * 4 + c] = Math.min(255, Math.round((colour[i * 3 + c] / (mean[c] / (SIZE * SIZE))) * 127.5));
    data[i * 4 + 3] = Math.min(255, Math.round(alpha[i] * 255));
  }
  return data;
}

type Relief = {
  seed: number;
  /** Stones standing proud of the surface and pits sunk into it (with a raised rim when `rimmed`). */
  stones: number;
  pits: number;
  rimmed: boolean;
  /** Fine grain and soft clods, as fractions of the tallest stone. */
  grain: number;
  clods: number;
  /** The stones are broken ones, flat faces and sharp edges, lying as they fell. */
  broken?: boolean;
};
/**
 * Bare ground as a height field: grain, clods, stones and pits. R is the albedo modulation (mean one
 * half: stones a little lighter or darker than the dust, hollows darker), G and B the height's slope
 * along u and v (0.5 is level; a full step is a slope of SLOPE_RANGE), A the height.
 */
function* paintRelief(options: Relief): Painter<Uint8Array> {
  const random = seeded(options.seed),
    height = new Float32Array(SIZE * SIZE),
    albedo = new Float32Array(SIZE * SIZE * 3),
    clods = yield* fractal(random, 8, 4),
    fine = yield* fractal(random, 128, 2),
    tone = yield* fractal(random, 16, 3);
  yield;
  for (let i = 0; i < SIZE * SIZE; i++) {
    height[i] = options.clods * clods[i] + options.grain * fine[i];
    albedo[i * 3] = 0.8 + 0.25 * tone[i] + 0.3 * (fine[i] - 0.5);
  }
  const stamp = (cx: number, cy: number, radius: number, profile: (d: number) => [number, number]) => {
    const reach = Math.ceil(radius * 1.6);
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const d = Math.hypot(dx, dy) / radius;
        if (d >= 1.6) continue;
        const i = wrap(Math.round(cy) + dy) * SIZE + wrap(Math.round(cx) + dx),
          [lift, shade] = profile(d);
        height[i] += lift * radius;
        albedo[i * 3] *= shade;
      }
  };
  // A flake: a polygon of five to seven sides, its top a plane that leans, its edge steep.
  const chip = (cx: number, cy: number, radius: number, tall: number, shade: number) => {
    const sides = 5 + Math.floor(3 * random()),
      turn = random() * Math.PI * 2,
      lean = [0.7 * (random() - 0.5), 0.7 * (random() - 0.5)],
      cuts = Array.from({length: sides}, (_, k) => {
        const a = turn + ((k + 0.6 * (random() - 0.5)) * 2 * Math.PI) / sides,
          far = 0.62 + 0.38 * random();
        return [Math.cos(a) / far, Math.sin(a) / far];
      }),
      reach = Math.ceil(radius * 1.4);
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const x = dx / radius,
          y = dy / radius;
        let d = 0;
        for (const cut of cuts) d = Math.max(d, cut[0] * x + cut[1] * y);
        if (d >= 1 || x * x + y * y > 1.96) continue;
        const i = wrap(Math.round(cy) + dy) * SIZE + wrap(Math.round(cx) + dx),
          top = 0.55 * tall * (1 + lean[0] * x + lean[1] * y);
        height[i] += radius * top * Math.min(1, ((1 - d) * radius) / 1.6);
        albedo[i * 3] *= shade;
      }
  };
  for (let k = 0; k < options.pits; k++) {
    yield;
    if (options.rimmed) {
      // Old and shallow for the most part, a few young and deep; softly rounded over at the rim, all but the smallest
      // rare: a sharp edge round an even floor lay on the dust like a coin.
      const radius = 2.5 + 30 * random() ** 6,
        depth = 0.1 + 0.32 * random() ** 2;
      stamp(random() * SIZE, random() * SIZE, radius, d => {
        const bowl = d < 1 ? (1 - d * d) ** 1.5 : 0,
          rim = Math.exp(-(((d - 1) / 0.24) ** 2));
        return [depth * (0.16 * rim - bowl), 1 - depth * (0.3 * bowl - 0.2 * rim)];
      });
      continue;
    }
    const radius = 3 + 34 * random() ** 4,
      depth = 0.16 + 0.12 * random();
    stamp(random() * SIZE, random() * SIZE, radius, d =>
      d < 1 ? [-depth * (1 - d * d), 1 - 0.1 * (1 - d)] : [0, 1]
    );
  }
  for (let k = 0; k < options.stones; k++) {
    if (k % 16 === 0) yield;
    const radius = options.broken
        ? 0.8 + 11 * random() ** 11
        : 1.2 + (options.rimmed ? 2.3 : 11) * random() ** 4,
      tall = 0.5 + 0.5 * random(),
      shade = 0.78 + 0.5 * random();
    if (options.broken) {
      chip(random() * SIZE, random() * SIZE, radius * 1.5, 0.8 * tall, 1 + 0.35 * (shade - 1));
      continue;
    }
    // A flattened dome with a steep foot.
    stamp(random() * SIZE, random() * SIZE, radius, d =>
      d < 1 ? [tall * Math.pow(1 - d * d, 0.6), shade] : [0, 1]
    );
  }
  yield;
  let low = Infinity,
    high = -Infinity;
  for (const h of height) {
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  const slope = new Float32Array(SIZE * SIZE * 3),
    level = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    if (y % (ROWS * 2) === 0) yield;
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x,
        gx = (height[y * SIZE + wrap(x + 1)] - height[y * SIZE + wrap(x - 1)]) / 2,
        gy = (height[wrap(y + 1) * SIZE + x] - height[wrap(y - 1) * SIZE + x]) / 2;
      slope[i * 3] = albedo[i * 3];
      slope[i * 3 + 1] = gx;
      slope[i * 3 + 2] = gy;
      level[i] = (height[i] - low) / (high - low);
    }
  }
  yield;
  // Height about a mean of one half, like every other channel a far lookup averages.
  let mean = 0;
  for (const h of level) mean += h / level.length;
  for (let i = 0; i < level.length; i++) level[i] = T.MathUtils.clamp((level[i] * 0.5) / mean, 0, 1);
  yield;
  const data = pack(slope, level);
  yield;
  // The slopes are signed: centred on one half, not scaled to a mean.
  for (let i = 0; i < SIZE * SIZE; i++) {
    data[i * 4 + 1] = T.MathUtils.clamp(
      Math.round(127.5 + (slope[i * 3 + 1] / RELIEF_SLOPE_RANGE) * 127.5),
      0,
      255
    );
    data[i * 4 + 2] = T.MathUtils.clamp(
      Math.round(127.5 + (slope[i * 3 + 2] / RELIEF_SLOPE_RANGE) * 127.5),
      0,
      255
    );
  }
  return data;
}
/** Height change per texel that the relief tiles' G and B channels reach at 0 and 1. */
export const RELIEF_SLOPE_RANGE = 1.5;

export type GroundTextures = {
  turf: T.DataTexture;
  earth: T.DataTexture;
  regolith: T.DataTexture;
  chips: T.DataTexture;
};
let textures: GroundTextures | undefined;
const painters = [
  paintTurf,
  // Soil and sand: grit, clods and a scatter of pebbles.
  () => paintRelief({seed: 4409, stones: 1500, pits: 60, rimmed: false, grain: 1.2, clods: 5}),
  // Regolith: dust pocked by small impacts, with fewer and small stones. (The same tile is laid out again at 16, 80 and
  // 640 m, for its pits: a stone as large as a pit is a mound of ten metres there, and was taken for a crater with the
  // light on the wrong side.)
  () => paintRelief({seed: 2861, stones: 520, pits: 380, rimmed: true, grain: 0.9, clods: 4.5}),
  // Broken rock under dust: flakes of all sizes over coarse grit.
  () =>
    paintRelief({
      seed: 9203,
      stones: 1300,
      pits: 0,
      rimmed: false,
      grain: 1.7,
      clods: 4,
      broken: true
    })
];
const painted: Uint8Array[] = [];
/** The tile being painted, between two turns of the warm-up. */
let painting: Painter<Uint8Array> | undefined;
/** Paints on from where it stopped, up to the next yield; true once all tiles are painted. */
function paintOn(): boolean {
  if (painted.length >= painters.length) return true;
  painting ??= painters[painted.length]();
  const step = painting.next();
  if (step.done) {
    painted.push(step.value);
    painting = undefined;
  }
  return painted.length >= painters.length;
}
/** The ground tiles, painted on first use (most of a second); warmGroundTextures does it ahead of that. */
export function groundTextures(): GroundTextures {
  if (textures) return textures;
  while (!paintOn());
  const [turf, earth, regolith, chips] = painted.map(texture);
  return (textures = {turf, earth, regolith, chips});
}
let warming = false;
/** Paints the tiles a little at a time in the background (idle-work.ts); a first use finishes the rest. */
export function warmGroundTextures(): void {
  if (textures || warming) return;
  warming = idleWork(left => {
    do if (textures || paintOn()) return true;
    while (left() > 0);
    return false;
  });
}
