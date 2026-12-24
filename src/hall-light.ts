// The light the finished craft is looked at in (show-view.ts): the hall's own, a low evening sun, or a dark hall with
// the rim lamps alone. The workshop itself always has the first. workshop-bay.ts sets the lamps by it,
// flight-lighting.ts the exposure and the mirrored hall. No import-time side effects.
export type HallMood = 'work' | 'evening' | 'night';
export interface HallLight {
  /** Way to the key light; its colour and strength. */
  from: readonly [number, number, number];
  key: string;
  keyPower: number;
  rim: string;
  rimPower: number;
  /** Shares of the soft fill, of the sky light, of the mirrored hall and of the hall's glowing lamps. */
  fill: number;
  ambient: number;
  mirrored: number;
  lamps: number;
}
export const HALL_LIGHTS: Readonly<Record<HallMood, HallLight>> = {
  work: {
    from: [12, 24, 12],
    key: '#fff0d8',
    keyPower: 3.1,
    rim: '#bfe0ff',
    rimPower: 2.3,
    fill: 1,
    ambient: 1,
    mirrored: 1,
    lamps: 1
  },
  evening: {
    from: [17, 9, 13],
    key: '#ffb574',
    keyPower: 3.6,
    rim: '#7fa6ff',
    rimPower: 2.6,
    fill: 0.7,
    ambient: 0.5,
    mirrored: 0.5,
    lamps: 0.45
  },
  night: {
    from: [6, 24, -10],
    key: '#cfe0ff',
    keyPower: 1.5,
    rim: '#8fbcff',
    rimPower: 4.2,
    fill: 0.9,
    ambient: 0.3,
    mirrored: 0.22,
    lamps: 0.12
  }
};
let mood: HallMood = 'work';
export const hallLight = (): HallLight => HALL_LIGHTS[mood];
export function setHallMood(next: HallMood): void {
  mood = next;
}
let looked = false;
/** Whether the finished craft is being looked at (show-view.ts sets it). */
export const showing = (): boolean => looked;
export function setShowing(on: boolean): void {
  looked = on;
}
