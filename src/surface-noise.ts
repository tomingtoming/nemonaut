// Tileable noise texture shared by the procedural surface shaders (part detail, hangar surfaces): they
// sample it in object or world space, so no model needs UVs for it. Generated once, on first use.
//   R  cloudy fBm, 4 lattice cells across the tile (grime, large roughness patches)
//   G  fine fBm, 32 cells across (grain, brushing)
//   B  white noise per texel (sparkle, speckle)
//   A  cloudy fBm decorrelated from R
import * as T from 'three';
import {followContentTier, textureAnisotropy} from './render-quality.js';
const SIZE = 256;
let texture: T.DataTexture | null = null;
/** Deterministic hash of a lattice point to 0–1. */
function lattice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
/** Value noise with `period` cells across the tile, wrapping at its edges. */
function valueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period,
    y = v * period,
    x0 = Math.floor(x),
    y0 = Math.floor(y),
    fx = x - x0,
    fy = y - y0,
    sx = fx * fx * (3 - 2 * fx),
    sy = fy * fy * (3 - 2 * fy),
    at = (i: number, j: number) => lattice((x0 + i) % period, (y0 + j) % period, seed);
  return (at(0, 0) * (1 - sx) + at(1, 0) * sx) * (1 - sy) + (at(0, 1) * (1 - sx) + at(1, 1) * sx) * sy;
}
function fbm(u: number, v: number, period: number, octaves: number, seed: number): number {
  let sum = 0,
    weight = 0;
  for (let o = 0, gain = 1; o < octaves; o++, gain /= 2) {
    sum += gain * valueNoise(u, v, period << o, seed + o * 17);
    weight += gain;
  }
  return sum / weight;
}
export function surfaceNoise(): T.DataTexture {
  if (texture) return texture;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE,
        v = y / SIZE,
        i = (y * SIZE + x) * 4;
      data[i] = 255 * fbm(u, v, 4, 5, 1);
      data[i + 1] = 255 * fbm(u, v, 32, 3, 2);
      data[i + 2] = 255 * lattice(x, y, 3);
      data[i + 3] = 255 * fbm(u, v, 4, 5, 4);
    }
  const made = (texture = new T.DataTexture(data, SIZE, SIZE, T.RGBAFormat));
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  followContentTier(() => {
    made.anisotropy = textureAnisotropy();
    made.needsUpdate = true;
  });
  return texture;
}
