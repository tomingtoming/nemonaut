// One small tiling noise texture shared by the effect shaders (plumes, particles, re-entry sheath):
// a texture fetch is cheaper than procedural noise per fragment, which is what the effects are bounded by.
import * as T from 'three';

const SIZE = 64;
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
let texture: T.DataTexture | null = null;
/**
 * The shared texture: R = billowy fractal noise, G = the same at twice the frequency from another seed
 * (so two decorrelated lookups cost one fetch), repeating in both directions. Never disposed.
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
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE,
        v = y / SIZE,
        i = (y * SIZE + x) * 4;
      data[i] = Math.round(255 * fractal(u, v, 4, 1));
      data[i + 1] = Math.round(255 * fractal(u, v, 8, 7));
      data[i + 2] = Math.round(255 * valueNoise(u * 16, v * 16, 16, 13));
      data[i + 3] = 255;
    }
  texture = new T.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
