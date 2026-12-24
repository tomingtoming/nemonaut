// From the half floats of a render target to the bytes of a canvas: exposure, the film curve and the screen's gamma in one
// table of all 65536 values. Pure.
/** The value of a half float. */
export function fromHalf(h: number): number {
  const sign = h & 0x8000 ? -1 : 1,
    e = (h >> 10) & 31,
    m = h & 1023;
  if (e === 31) return m ? 0 : sign * Infinity;
  return sign * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * (m / 1024));
}
const film = (x: number) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
export class Tone {
  private readonly table = new Uint8ClampedArray(65536);
  constructor(readonly exposure: number) {
    for (let h = 0; h < 0x7c00; h++)
      this.table[h] = 255 * Math.min(1, film(0.6 * exposure * fromHalf(h))) ** (1 / 2.2);
    // Brighter than the format holds; what is below nothing stays black.
    this.table.fill(255, 0x7c00, 0x7c01);
  }
  /** The picture turned over: a target's first row is its lowest. */
  paint(from: Uint16Array, {data, width, height}: ImageData): void {
    for (let y = 0; y < height; y++) {
      let i = (height - 1 - y) * width * 4,
        o = y * width * 4;
      for (let x = 0; x < width; x++, i += 4, o += 4) {
        data[o] = this.table[from[i]];
        data[o + 1] = this.table[from[i + 1]];
        data[o + 2] = this.table[from[i + 2]];
        data[o + 3] = 255;
      }
    }
  }
}
let tone: Tone | null = null;
/** The table for an exposure, made when it changes. */
export const onDemand = (exposure: number): Tone =>
  tone && Math.abs(tone.exposure - exposure) < 1e-3 ? tone : (tone = new Tone(exposure));
