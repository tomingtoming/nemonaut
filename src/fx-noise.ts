// One small tiling noise texture (128², built at boot in a few milliseconds) shared by the effect shaders (plumes, particles, re-entry sheath):
// a texture fetch is cheaper than procedural noise per fragment, which is what the effects are bounded by.
import * as T from 'three';
import {idleWork} from './idle-work.js';

const SIZE = 128;
function lattice(x: number, y: number, period: number, seed: number): number {
  const i = (((x % period) + period) % period) + (((y % period) + period) % period) * 57 + seed * 131;
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}
/** Value noise that repeats after `period` cells, at (x, y) in cells. */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    fx = x - x0,
    fy = y - y0,
    sx = fx * fx * (3 - 2 * fx),
    sy = fy * fy * (3 - 2 * fy);
  const a = lattice(x0, y0, period, seed),
    b = lattice(x0 + 1, y0, period, seed),
    c = lattice(x0, y0 + 1, period, seed),
    d = lattice(x0 + 1, y0 + 1, period, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
/**
 * Billows: rounded lumps with creases between them (inverted cellular noise, three octaves), repeating
 * after one tile. What makes smoke read as cauliflower instead of fog.
 */
function billowField(size: number): Float32Array {
  const field = new Float32Array(size * size);
  for (let octave = 0, cells = 4, gain = 1; octave < 3; octave++, cells *= 2, gain *= 0.4) {
    // One feature point per cell, kept in a table: the inner loop is arithmetic only.
    const px = new Float32Array(cells * cells),
      py = new Float32Array(cells * cells);
    for (let i = 0; i < cells * cells; i++) {
      px[i] = 0.15 + 0.7 * lattice(i, octave, 4096, 31);
      py[i] = 0.15 + 0.7 * lattice(i, octave, 4096, 47);
    }
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x / size) * cells,
          v = (y / size) * cells,
          cx = Math.floor(u),
          cy = Math.floor(v);
        let nearest = 9;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const i = ((cx + dx + cells) % cells) + ((cy + dy + cells) % cells) * cells,
              ex = cx + dx + px[i] - u,
              ey = cy + dy + py[i] - v,
              d = ex * ex + ey * ey;
            if (d < nearest) nearest = d;
          }
        field[y * size + x] += gain * Math.max(0, 1 - nearest * 1.15);
      }
  }
  return field;
}
let texture: T.DataTexture | null = null;
/**
 * The shared texture: R = billowy fractal noise, G = the same at twice the frequency from another seed
 * (so two decorrelated lookups cost one fetch), B = plain value noise, A = billows (lumps and creases, for
 * smoke), repeating in both directions. Never disposed.
 */
export function fxNoiseTexture(): T.DataTexture {
  if (texture) return texture;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const fractal = (u: number, v: number, base: number, seed: number) => {
    let sum = 0,
      weight = 0;
    for (let o = 0, period = base, gain = 1; o < 4; o++, period *= 2, gain *= 0.55) {
      sum += gain * valueNoise(u * period, v * period, period, seed + o);
      weight += gain;
    }
    return sum / weight;
  };
  const billows = billowField(SIZE);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE,
        v = y / SIZE,
        i = (y * SIZE + x) * 4;
      data[i] = Math.round(255 * fractal(u, v, 4, 1));
      data[i + 1] = Math.round(255 * fractal(u, v, 8, 7));
      data[i + 2] = Math.round(255 * valueNoise(u * 16, v * 16, 16, 13));
      data[i + 3] = Math.round(255 * Math.min(1, billows[y * SIZE + x] / 1.56));
    }
  texture = new T.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Cells along one side of the puff atlas and their size in texels. */
export const PUFF_GRID = 2;
const PUFF_SIZE = 64,
  PUFF_DEPTH = 20;
/** Deterministic random numbers (mulberry32): the same puffs on every machine and every boot. */
function sequence(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * One puff of smoke as a small volume, lit from the six axis directions and seen from +z: lumps (a
 * cluster of soft spheres torn by noise) on a PUFF_SIZE² × PUFF_DEPTH grid. Returns, per texel, the light
 * that reaches the viewer when it comes from +x, -x, +y, -y, +z (the viewer's side) and -z (behind), each
 * 0–1, and the thickness along the view axis (0–1).
 */
type Puff = {light: Float32Array; thickness: Float32Array};
// A generator: it yields every millisecond or so of work, so that the bake fits between frames
// (warmPuffsInBackground); the yields change nothing in the result.
function* bakePuff(seed: number): Generator<void, Puff, void> {
  const n = PUFF_SIZE,
    nz = PUFF_DEPTH,
    random = sequence(seed),
    density = new Float32Array(n * n * nz);
  // Lumps: one in the middle, the rest around it, smaller the further out.
  const lumps: number[] = [0, 0, 0, 0.62];
  for (let i = 0; i < 13; i++) {
    const a = random() * Math.PI * 2,
      z = random() * 2 - 1,
      s = Math.sqrt(1 - z * z),
      d = 0.3 + 0.38 * random();
    lumps.push(Math.cos(a) * s * d, Math.sin(a) * s * d, z * d * 0.8, (0.26 + 0.2 * random()) * (1.25 - d));
  }
  const blobs = Float64Array.from(lumps);
  // Tearing noise: two octaves of value noise from a small random lattice.
  const L = 12,
    lattice = new Float32Array(L * L * L);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const wrap = (i: number) => ((i % L) + L) % L,
    ease = (t: number) => t * t * (3 - 2 * t),
    noise = (x: number, y: number, z: number) => {
      const x0 = Math.floor(x),
        y0 = Math.floor(y),
        z0 = Math.floor(z),
        fx = ease(x - x0),
        fy = ease(y - y0),
        fz = ease(z - z0),
        i0 = wrap(x0),
        i1 = wrap(x0 + 1),
        j0 = wrap(y0) * L,
        j1 = wrap(y0 + 1) * L,
        k0 = wrap(z0) * L * L,
        k1 = wrap(z0 + 1) * L * L,
        a = lattice[i0 + j0 + k0],
        b = lattice[i0 + j1 + k0],
        c = lattice[i0 + j0 + k1],
        d = lattice[i0 + j1 + k1],
        near = a + (lattice[i1 + j0 + k0] - a) * fx,
        nearUp = b + (lattice[i1 + j1 + k0] - b) * fx,
        far = c + (lattice[i1 + j0 + k1] - c) * fx,
        farUp = d + (lattice[i1 + j1 + k1] - d) * fx,
        front = near + (nearUp - near) * fy,
        back = far + (farUp - far) * fy;
      return front + (back - front) * fz;
    };
  for (let k = 0; k < nz; k++) {
    yield;
    const z = ((k + 0.5) / nz) * 2 - 1;
    for (let j = 0; j < n; j++) {
      const y = ((j + 0.5) / n) * 2 - 1;
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.5) / n) * 2 - 1,
          r2 = x * x + y * y + z * z;
        if (r2 >= 0.86) continue;
        // The puff fills its cell: the field is laid out for a smaller one and stretched.
        const u = x / 1.35,
          v = y / 1.35,
          w = z / 1.35;
        let f = 0;
        for (let b = 0; b < blobs.length; b += 4) {
          const dx = u - blobs[b],
            dy = v - blobs[b + 1],
            dz = w - blobs[b + 2],
            q = 1 - (dx * dx + dy * dy + dz * dz) / (blobs[b + 3] * blobs[b + 3]);
          if (q > 0) f += q * q;
        }
        if (f <= 0) continue;
        // Billows: the noise folded about its middle gives rounded lumps with creases between them
        // (sampled askew, or the creases would follow the lattice's axes).
        const sx = u + 0.37 * v - 0.21 * w,
          sy = v + 0.29 * w - 0.33 * u,
          sz = w + 0.31 * u - 0.27 * v,
          coarse = noise(sx * 3.1 + 5, sy * 3.1 + 5, sz * 3.1 + 5),
          fine = noise(sx * 7.3, sy * 7.3, sz * 7.3),
          tear = 0.62 * Math.abs(2 * coarse - 1) + 0.38 * Math.abs(2 * fine - 1),
          value = (Math.min(f, 1.2) * (1.5 - 1.5 * tear) - 0.3) / 0.45,
          // Nothing reaches the cell's border: sprites must not show their square.
          window = Math.min(1, (0.86 - r2) / 0.3);
        density[i + j * n + k * n * n] = Math.min(1, Math.max(0, value)) * window;
      }
    }
  }
  // Light reaching each cell along the six axes: Beer's law over the smoke between it and the light, with
  // a floor of scattered light so that shadowed creases are dim, not black.
  const step = 2 / n,
    absorb = 3.6,
    toLight = [new Float32Array(density.length), new Float32Array(density.length)],
    light = new Float32Array(n * n * 6),
    thickness = new Float32Array(n * n),
    // (From a table: the exponentials were most of the bake.)
    table = Float32Array.from({length: 512}, (_, i) => {
      const t = Math.exp((-absorb * i) / 128);
      return 0.8 * t + 0.2 * Math.sqrt(Math.sqrt(t));
    }),
    shade = (depth: number) => table[Math.min(511, (depth * 128) | 0)];
  const acc = new Float32Array(n * n * 6),
    seen = new Float32Array(n * n).fill(1);
  for (let axis = 0; axis < 3; axis++) {
    const stride = axis === 0 ? 1 : axis === 1 ? n : n * n,
      count = axis === 2 ? nz : n,
      d = axis === 2 ? 2 / nz : step,
      [plus, minus] = toLight;
    yield;
    // Optical depth toward +axis and toward -axis for every cell.
    for (let c = 0; c < density.length; c++) {
      const along = Math.floor(c / stride) % count;
      if (along === 0) {
        let sum = 0;
        for (let s = 0; s < count; s++) {
          minus[c + s * stride] = sum + 0.5 * density[c + s * stride] * d;
          sum += density[c + s * stride] * d;
        }
        for (let s = 0, before = 0; s < count; s++) {
          const here = density[c + s * stride] * d;
          plus[c + s * stride] = sum - before - 0.5 * here;
          before += here;
        }
      }
    }
    yield;
    // Seen from +z: front to back, each cell hides what is behind it.
    seen.fill(1);
    for (let k = nz - 1; k >= 0; k--)
      for (let p = 0; p < n * n; p++) {
        const c = p + k * n * n,
          a = 1 - Math.exp(-absorb * density[c] * (2 / nz));
        if (a <= 0) continue;
        const w = seen[p] * a;
        acc[p * 6 + axis * 2] += w * shade(plus[c]);
        acc[p * 6 + axis * 2 + 1] += w * shade(minus[c]);
        seen[p] *= 1 - a;
      }
  }
  yield;
  for (let p = 0; p < n * n; p++) {
    const alpha = 1 - seen[p];
    let depth = 0;
    for (let k = 0; k < nz; k++) depth += density[p + k * n * n];
    thickness[p] = Math.min(1, depth / (nz * 0.6));
    for (let c = 0; c < 6; c++) light[p * 6 + c] = alpha > 1e-4 ? acc[p * 6 + c] / alpha : 0.5;
  }
  return {light, thickness};
}
let puffs: [T.DataTexture, T.DataTexture] | null = null;
const baked: Puff[] = [];
/** The puff being baked, between two turns of the background bake. */
let baking: Generator<void, Puff, void> | undefined;
/** Bakes on to the next yield; true once every puff of the atlas is baked. */
function bakeOn(): boolean {
  if (baked.length >= PUFF_GRID * PUFF_GRID) return true;
  baking ??= bakePuff(977 + baked.length * 7919);
  const step = baking.next();
  if (step.done) {
    baked.push(step.value);
    baking = undefined;
  }
  return baked.length >= PUFF_GRID * PUFF_GRID;
}
/**
 * Bakes one more of the atlas's puffs (about 20 ms) and tells whether any are left: lets a caller spread
 * the bake over idle moments before the textures are first asked for.
 */
export function warmPuffTextures(): boolean {
  const before = baked.length;
  while (baked.length === before && !bakeOn());
  return baked.length < PUFF_GRID * PUFF_GRID;
}
let warming = false;
/** Bakes the puffs a little at a time in the background (idle-work.ts); a first use finishes the rest. */
export function warmPuffsInBackground(): void {
  if (puffs || warming) return;
  warming = idleWork(left => {
    do if (bakeOn()) return true;
    while (left() > 0);
    return false;
  });
}
/**
 * Smoke puffs with six-way lighting, baked at first use (tens of milliseconds, less what
 * warmPuffTextures did before): PUFF_GRID² different puffs in an atlas, in two textures. First: light
 * arriving from +x, -x, +y, -y (R, G, B, A); second: from the viewer's side, from behind, the thickness
 * (which the shader turns into opacity and erodes with age) and the plain opacity. A shader weights the
 * six by the squared components of the direction to its light in the sprite's frame. Never disposed.
 */
export function fxPuffTextures(): [T.DataTexture, T.DataTexture] {
  if (puffs) return puffs;
  while (warmPuffTextures());
  const n = PUFF_SIZE,
    side = n * PUFF_GRID,
    sides = new Uint8Array(side * side * 4),
    depth = new Uint8Array(side * side * 4);
  const byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)));
  for (let cell = 0; cell < PUFF_GRID * PUFF_GRID; cell++) {
    const {light, thickness} = baked[cell],
      ox = (cell % PUFF_GRID) * n,
      oy = Math.floor(cell / PUFF_GRID) * n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const p = x + y * n,
          o = (ox + x + (oy + y) * side) * 4;
        sides[o] = byte(light[p * 6]);
        sides[o + 1] = byte(light[p * 6 + 1]);
        sides[o + 2] = byte(light[p * 6 + 2]);
        sides[o + 3] = byte(light[p * 6 + 3]);
        depth[o] = byte(light[p * 6 + 4]);
        depth[o + 1] = byte(light[p * 6 + 5]);
        depth[o + 2] = byte(thickness[p]);
        depth[o + 3] = byte(1 - Math.exp(-4 * thickness[p]));
      }
  }
  const make = (data: Uint8Array) => {
    const t = new T.DataTexture(data, side, side);
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  return (puffs = [make(sides), make(depth)]);
}
