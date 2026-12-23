// Tileable 3D noise volumes shared by the sky, terrain, ocean, cloud and moon shaders. Built once from
// typed arrays (no canvas, no WebGL: the tests construct the scenery in Node). RGBA8 so that the GPU may
// generate the mip chain everywhere; the mips are what band-limit every octave by pixel footprint.
import * as T from 'three';
import {idleWork} from './idle-work.js';

/** Voxels per side: the gradient volume (16 per coarsest cell, 4 per finest), then the cell volume. */
const GRADIENT_SIZE = 128,
  CELL_SIZE = 64;
/** Lattice cells of the coarsest octave across one tile; a lookup at `p / (8 * cell)` has cells of `cell`. */
export const NOISE_CELLS = 8;
/** The stored gradient is d(value)/d(base cell) divided by this, mapped to 0..1. */
export const NOISE_GRADIENT_RANGE = 4;

function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function volume(data: Uint8Array, size: number): T.Data3DTexture {
  const texture = new T.Data3DTexture(data, size, size, size);
  texture.format = T.RGBAFormat;
  texture.type = T.UnsignedByteType;
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
// Quintic fade and its derivative: C2 across cells, so the stored gradient has no creases.
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10),
  slope = (t: number): number => 30 * t * t * (t * (t - 2) + 1);
const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * Three octaves of gradient (Perlin) noise, 8, 16 and 32 cells per tile, in R with their summed analytic
 * gradient in GBA: one lookup yields a smooth height and its slope, so relief normals need no finite
 * differences. Gradient noise, not value noise: thresholded value noise shows its square cells.
 */
/** A volume filled row by row: `step(rows)` writes that many more and returns true once all are written. */
type Builder = {data: Uint8Array; step: (rows: number) => boolean};
function gradientNoise(): Builder {
  const n = GRADIENT_SIZE,
    data = new Uint8Array(n * n * n * 4),
    octaves = [
      {cells: NOISE_CELLS, amplitude: 0.56},
      {cells: NOISE_CELLS * 2, amplitude: 0.28},
      {cells: NOISE_CELLS * 4, amplitude: 0.16}
    ],
    random = generator(90217),
    // A unit vector per lattice point.
    lattices = octaves.map(o => {
      const vectors = new Float32Array(o.cells ** 3 * 3);
      for (let k = 0; k < vectors.length; k += 3) {
        const y = random() * 2 - 1,
          a = random() * 2 * Math.PI,
          r = Math.sqrt(1 - y * y);
        vectors[k] = r * Math.cos(a);
        vectors[k + 1] = y;
        vectors[k + 2] = r * Math.sin(a);
      }
      return vectors;
    });
  // Stretch of the summed value about 0.5: its standard deviation comes out near 0.2.
  const contrast = 1.6;
  let i = 0,
    y = 0,
    z = 0;
  const row = () => {
    {
      for (let x = 0; x < n; x++) {
        let value = 0,
          gx = 0,
          gy = 0,
          gz = 0;
        for (let o = 0; o < octaves.length; o++) {
          const {cells, amplitude} = octaves[o],
            lattice = lattices[o],
            scale = cells / n,
            px = (x + 0.5) * scale,
            py = (y + 0.5) * scale,
            pz = (z + 0.5) * scale,
            ix = Math.floor(px),
            iy = Math.floor(py),
            iz = Math.floor(pz),
            fx = px - ix,
            fy = py - iy,
            fz = pz - iz,
            ux = fade(fx),
            uy = fade(fy),
            uz = fade(fz),
            sx = slope(fx),
            sy = slope(fy),
            sz = slope(fz),
            // Gradients are per base cell: a finer octave changes `cells / NOISE_CELLS` times faster.
            k = (amplitude * cells) / NOISE_CELLS;
          for (let corner = 0; corner < 8; corner++) {
            const cx = corner & 1,
              cy = (corner >> 1) & 1,
              cz = corner >> 2,
              at = 3 * (((ix + cx) % cells) + cells * (((iy + cy) % cells) + cells * ((iz + cz) % cells))),
              vx = lattice[at],
              vy = lattice[at + 1],
              vz = lattice[at + 2],
              ramp = vx * (fx - cx) + vy * (fy - cy) + vz * (fz - cz),
              wx = cx ? ux : 1 - ux,
              wy = cy ? uy : 1 - uy,
              wz = cz ? uz : 1 - uz;
            value += amplitude * wx * wy * wz * ramp;
            gx += k * ((cx ? sx : -sx) * wy * wz * ramp + wx * wy * wz * vx);
            gy += k * ((cy ? sy : -sy) * wx * wz * ramp + wx * wy * wz * vy);
            gz += k * ((cz ? sz : -sz) * wx * wy * ramp + wx * wy * wz * vz);
          }
        }
        data[i++] = byte(0.5 + value * contrast);
        data[i++] = byte(0.5 + (gx * contrast) / (2 * NOISE_GRADIENT_RANGE));
        data[i++] = byte(0.5 + (gy * contrast) / (2 * NOISE_GRADIENT_RANGE));
        data[i++] = byte(0.5 + (gz * contrast) / (2 * NOISE_GRADIENT_RANGE));
      }
    }
    if (++y === n) {
      y = 0;
      z++;
    }
  };
  return {
    data,
    step: rows => {
      for (let k = 0; k < rows && z < n; k++) row();
      return z >= n;
    }
  };
}

/**
 * Cellular noise, one feature point per cell (8 cells per tile): RGB is the vector from the nearest
 * feature point in cell units (mapped from -1..1), A its length. A crater bowl's slope is linear in that
 * vector, so its normals interpolate exactly. Where two cells meet the filtered vector passes through
 * zero, so "near a feature point" must be read from A, and features must end within a quarter cell.
 */
function cellNoise(): Builder {
  const n = CELL_SIZE,
    cells = NOISE_CELLS,
    data = new Uint8Array(n * n * n * 4),
    random = generator(41233),
    // Feature points keep to the middle half of their cells: no two are closer than half a cell, so
    // whatever stays within a quarter cell of its point never meets a neighbour's.
    points = Float32Array.from({length: cells ** 3 * 4}, (_, k) =>
      k % 4 === 3 ? random() : 0.25 + 0.5 * random()
    );
  let i = 0,
    y = 0,
    z = 0;
  const row = () => {
    {
      for (let x = 0; x < n; x++) {
        const px = ((x + 0.5) * cells) / n,
          py = ((y + 0.5) * cells) / n,
          pz = ((z + 0.5) * cells) / n,
          ix = Math.floor(px),
          iy = Math.floor(py),
          iz = Math.floor(pz);
        let best = Infinity,
          bx = 0,
          by = 0,
          bz = 0;
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const cx = ix + dx,
                cy = iy + dy,
                cz = iz + dz,
                cell =
                  4 * (((cx % cells) + cells) % cells) +
                  4 * cells * ((((cy % cells) + cells) % cells) + cells * (((cz % cells) + cells) % cells)),
                vx = px - (cx + points[cell]),
                vy = py - (cy + points[cell + 1]),
                vz = pz - (cz + points[cell + 2]),
                d = vx * vx + vy * vy + vz * vz;
              if (d < best) {
                best = d;
                bx = vx;
                by = vy;
                bz = vz;
              }
            }
        data[i++] = byte(0.5 + bx * 0.5);
        data[i++] = byte(0.5 + by * 0.5);
        data[i++] = byte(0.5 + bz * 0.5);
        data[i++] = byte(Math.sqrt(best));
      }
    }
    if (++y === n) {
      y = 0;
      z++;
    }
  };
  return {
    data,
    step: rows => {
      for (let k = 0; k < rows && z < n; k++) row();
      return z >= n;
    }
  };
}

let textures: {gradient: T.Data3DTexture; cell: T.Data3DTexture} | null = null,
  pending: {gradient: Builder; cell: Builder} | null = null;
/** The two shared volumes, never disposed (every flight reuses them). Finishes whatever warmNoise left. */
export function noiseTextures(): {gradient: T.Data3DTexture; cell: T.Data3DTexture} {
  if (textures) return textures;
  pending ??= {gradient: gradientNoise(), cell: cellNoise()};
  pending.gradient.step(Infinity);
  pending.cell.step(Infinity);
  textures = {
    gradient: volume(pending.gradient.data, GRADIENT_SIZE),
    cell: volume(pending.cell.data, CELL_SIZE)
  };
  pending = null;
  return textures;
}
/**
 * Builds the volumes (most of a second of work in one go) a few rows at a time in the background
 * (idle-work.ts), so the first flight does not stall on them. A flight that starts earlier finishes the
 * rest itself. Does nothing where there is no background to work in.
 */
export function warmNoise(): void {
  if (textures || pending) return;
  let builders: {gradient: Builder; cell: Builder} | undefined;
  const queued = idleWork(left => {
    // Taken over by noiseTextures(): nothing left to do here.
    if (!builders || pending !== builders) return true;
    do if (builders.gradient.step(8) && builders.cell.step(8)) return true;
    while (left() > 0);
    return false;
  });
  if (queued) pending = builders = {gradient: gradientNoise(), cell: cellNoise()};
}

/** Cells a side of the crater table: every wrapped coordinate the craters are laid out in repeats in multiples of it. */
const CRATER_CELLS = 16;
let craters: T.Data3DTexture | null = null;
/**
 * One crater per cell: RGB its centre in the cell (within the middle half, so that whatever keeps to a
 * quarter cell of it stays in its own cell), A a random number. Read with texelFetch: the shader works the
 * distance out exactly, where a stored distance field turned every crater into the polygon of its texels.
 */
export function craterTable(): T.Data3DTexture {
  if (craters) return craters;
  const n = CRATER_CELLS,
    random = generator(41233),
    data = Uint8Array.from({length: n ** 3 * 4}, (_, k) =>
      byte(k % 4 === 3 ? random() : 0.25 + 0.5 * random())
    );
  craters = volume(data, n);
  craters.minFilter = craters.magFilter = T.NearestFilter;
  craters.generateMipmaps = false;
  return craters;
}
