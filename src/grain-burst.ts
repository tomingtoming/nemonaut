// Glowing grains that go off all at once: how bright, how large and how late, from the energy alone. 100 kg are 9.0e18 J, two
// thousand megatons; a gram is a town's bomb of 1945. The rules of thumb of real explosions in air hold over all of that. In
// space there is only the light. Pure; burst-sky.ts and burst-cloud.ts draw it, sound-mix.ts sounds it.
import type {CelestialBody} from './bodies.js';
/** What went off, as the flight tells it (grain-blast.ts GrainBlast has all of this). */
export interface GrainBurst {
  /** Universal time (s). */
  readonly time: number;
  /** Where it was in the scene then (m). */
  readonly at: Readonly<Record<'x' | 'y' | 'z', number>>;
  /** J. */
  readonly energy: number;
  /** The world near which it was, and the density of its air there (kg/m³; 0 in space). */
  readonly body: CelestialBody;
  readonly density: number;
}
/** The energy (J) that the air turns into fire, cloud and blast: half of it near the ground, next to nothing high up. */
export const intoAir = (b: Pick<GrainBurst, 'energy' | 'density'>): number =>
  b.density > 0.002 ? (0.5 * b.energy * b.density) / (b.density + 0.02) : 0;
export const kilotons = (energy: number): number => Math.max(0, energy) / 4.184e12;
/** The flash is over in about so long (s): what one compares it by is so much sunlight. */
const FLASH = 0.5,
  SUNSHINE = 1361,
  LIGHT = 299792458;
/** How bright the flash is seen from so far (m), in suns as they stand over home. */
export const sunsAt = (energy: number, distance: number): number =>
  Math.max(0, energy) / (4 * Math.PI * Math.max(1, distance) ** 2) / (SUNSHINE * FLASH);
/** Light takes its time (s), between two worlds half a minute. */
export const lightDelay = (distance: number): number => distance / LIGHT;
const smooth = (x: number, from: number, to: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** Never all of the picture, and for whoever wants little motion only a pale veil. */
export const VEIL = {most: 0.9, calm: 0.16};
/**
 * How much of the view the flash takes (0 to 1): one sun is but a light; thousands of them, as anywhere a craft is lost by it
 * (grain-blast.ts), are all there is.
 */
export const veilOf = (suns: number, calm = false): number =>
  suns > 0 ? smooth(Math.log10(suns), 0, 3.6) * (calm ? VEIL.calm : VEIL.most) : 0;

/**
 * The one flash over the picture. It comes softly and goes slowly, and it never flickers: whatever else goes off within
 * the next seconds can only join the rise of the first. (More than three flashes a second can harm; here there is one in five.)
 */
export class FlashVeil {
  static readonly APART = 5;
  /** All of it is gone after so long (s): what was lost is told soon after (blast-aftermath.ts). */
  static readonly OVER = 3.2;
  private onset = -Infinity;
  private peak = 0;
  private from = 0;
  private rise = 0.16;
  /** `now` in seconds of the player's own clock: fast time makes no flicker of it. */
  flash(strength: number, now: number, calm = false): void {
    const since = now - this.onset;
    if (since < this.rise) this.peak = Math.max(this.peak, strength);
    if (since < FlashVeil.APART || !(strength > 0)) return;
    this.from = this.level(now);
    this.peak = Math.max(strength, this.from);
    this.rise = calm ? 0.7 : 0.16;
    this.onset = now;
  }
  level(now: number): number {
    const t = now - this.onset;
    if (!(t >= 0) || this.peak <= 0) return 0;
    if (t < this.rise) return this.from + (this.peak - this.from) * smooth(t, 0, this.rise);
    return (
      this.peak *
      Math.exp(-(t - this.rise) / (0.35 + 0.6 * this.peak)) *
      (1 - smooth(t, 0.55 * FlashVeil.OVER, FlashVeil.OVER))
    );
  }
  clear(): void {
    this.onset = -Infinity;
    this.peak = 0;
  }
}

/** Radius of the fireball in air (m): 170 m of 21 kt, 4 km of 50 Mt. */
export const fireballRadius = (kt: number): number => 50 * kt ** 0.4;
/** Seconds for which it shines as a fire. */
export const fireballSeconds = (kt: number): number => Math.min(60, 0.35 * kt ** 0.4);
/** Greatest height and radius (m) of the cloud, in air that ends at `top`: whoever goes round above the air stays clear of it. */
export const cloudSize = (kt: number, top: number): {height: number; radius: number} => ({
  height: Math.min(0.75 * top, 6500 * kt ** 0.22),
  radius: Math.min(1.2 * top, 1400 * kt ** 0.33)
});
/** Share of its height a cloud has reached at an age (s): most of it in three minutes. */
export const cloudRisen = (age: number): number => 1 - Math.exp(-Math.max(0, age) / 75);
/** The last it is seen of (s). */
export const CLOUD_LASTS = 1500;
/** Seconds after which the blast is where one stands: it goes with the sound. */
export const blastArrives = (distance: number, sound = 340): number => distance / Math.max(100, sound);
/** How loud it is there (0 to 1); 0 where it is not heard at all. */
export function blastLevel(kt: number, distance: number): number {
  const level = Math.min(1, ((0.6 * Math.cbrt(kt)) / Math.max(0.01, distance / 1000)) ** 0.6);
  return level < 0.03 ? 0 : level;
}
