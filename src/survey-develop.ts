// From what the camera of a survey has seen to a picture as an early lander sent it: exposed by itself for the light there
// is, pale colours in few steps, grain where the light was poor, lines that are not quite alike. Pure.
/** Pixels of a picture. */
export const FRAME = {wide: 320, high: 240} as const;
/** How bright the middle of a picture comes out, and how far the camera opens or closes for that. */
const KEY = 0.2,
  LEAST = 0.05,
  MOST = 400;
/** Half floats by their upper eleven bits: finer steps than the picture has. */
const values = new Float32Array(2048);
for (let k = 0; k < 2048; k++) {
  const e = (k >> 5) & 31,
    m = (k & 31) / 32;
  values[k] = k >= 1024 || e === 31 ? 0 : e ? 2 ** (e - 15) * (1 + m) : 2 ** -14 * m;
}
/** A number that looks thrown, 0..1, the same for the same place. */
const thrown = (n: number): number => {
  const s = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
  return s - Math.floor(s);
};
/** What a pixel is worth, of a half float or of a byte. */
const reader = (from: Uint16Array | Uint8Array): ((i: number) => number) =>
  from instanceof Uint16Array ? i => values[from[i] >> 5] : i => (from[i] / 255) ** 2.2;
/** Light this many times the middle of the scale still shows its marks. */
const BURNT = 1.6;
/**
 * The gain that brings the picture's middle light to the middle of the scale; less where a good part of the picture (a
 * lamp's pool by night) would then burn to white.
 */
export function autoExposure(from: Uint16Array | Uint8Array): number {
  const read = reader(from);
  const lights: number[] = [];
  let sum = 0;
  // (Every eleventh pixel tells as much as all of them.)
  for (let i = 0; i < from.length; i += 44) {
    const light = 0.21 * read(i) + 0.72 * read(i + 1) + 0.07 * read(i + 2);
    lights.push(light);
    sum += Math.log(1e-5 + light);
  }
  lights.sort((a, b) => a - b);
  const middle = KEY / Math.exp(sum / Math.max(1, lights.length)),
    high = (lights[Math.floor(lights.length * 0.94)] ?? 0) * middle;
  return Math.min(MOST, Math.max(LEAST, middle * Math.min(1, (BURNT / Math.max(high, 1e-6)) ** 0.85)));
}
/** `from`: linear light, lowest row first, four values a pixel. `seed` makes the grain of each picture its own. */
export function develop(
  from: Uint16Array | Uint8Array,
  {data, width, height}: Pick<ImageData, 'data' | 'width' | 'height'>,
  seed: number
): void {
  const read = reader(from),
    gain = autoExposure(from),
    grain = 0.018 + 0.012 * Math.max(0, Math.log10(gain)),
    /** The film's curve, then the screen's: what a lamp lights keeps its marks. */
    tone = (v: number) => Math.min(1, (v * (1 + v / 150)) / (1 + v)) ** (1 / 2.2);
  for (let y = 0; y < height; y++) {
    const own = 1 + 0.035 * (thrown(seed * 91 + y) - 0.5);
    let i = (height - 1 - y) * width * 4,
      o = y * width * 4;
    for (let x = 0; x < width; x++, i += 4, o += 4) {
      const r = tone(read(i) * gain),
        g = tone(read(i + 1) * gain),
        b = tone(read(i + 2) * gain),
        grey = 0.3 * r + 0.59 * g + 0.11 * b,
        spot = grain * (thrown(seed * 37 + o * 0.731) + thrown(seed * 53 + o * 1.117) - 1);
      for (let c = 0; c < 3; c++) {
        const v = (grey + 0.7 * ((c === 0 ? r : c === 1 ? g : b) - grey)) * own + spot;
        // Six bits a colour.
        data[o + c] = (Math.round(Math.min(1, Math.max(0, v)) * 63) * 255) / 63;
      }
      data[o + 3] = 255;
    }
  }
}
