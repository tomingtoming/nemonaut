// What a part has been through in flight: scorched by the air, sooty from its own engines, dusty from the ground,
// salted by the sea. It stands at the head of the part's paint while the flight runs, `^scorch.x.y.z.behind.wide.soot.
// dust.ground.salt.x.y.z.level(.grains)^` in whole numbers, so that staging, docking and wrecks carry it along; saves hold it beside the
// paint (paint-save.ts), and a craft that takes off from a hall is clean (craft-livery.ts frozenLivery). Pure.
import {FLOWN} from './marks.js';

export type Ground = 'soil' | 'regolith' | 'ice';
const GROUNDS: readonly Ground[] = ['soil', 'regolith', 'ice'];
export interface Flown {
  /** 0 to 1 each. */
  scorch: number;
  soot: number;
  dust: number;
  salt: number;
  /** Where the hot air came from, in the part's axes; length 1, or 0 while it is not scorched. */
  wind: readonly [number, number, number];
  /** How far (m) the part's origin lies behind the front of the craft, seen from the hot air, and half the craft's width. */
  behind: number;
  wide: number;
  ground: Ground;
  /** Up, in the part's axes, when dust or salt last settled, and how high along it the water stood (m). */
  up: readonly [number, number, number];
  level: number;
  /** Glowing grains that stick to it (kompeito-watch.ts), 0 to 9. */
  grains: number;
}
export const CLEAN: Flown = {
  scorch: 0,
  soot: 0,
  dust: 0,
  salt: 0,
  wind: [0, 0, 0],
  behind: 0,
  wide: 1,
  ground: 'soil',
  up: [0, 0, 0],
  level: 0,
  grains: 0
};
const STEPS = 15,
  CODE =
    /^\^(\d{1,2})((?:\.-?\d){3})\.(-?\d{1,4})\.(\d{1,3})\.(\d{1,2})\.(\d{1,2})\.([0-2])\.(\d{1,2})((?:\.-?\d){3})\.(-?\d{1,5})(?:\.([1-9]))?\^/,
  whole = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * STEPS),
  way = (v: readonly number[]) => v.map(c => Math.round(Math.min(1, Math.max(-1, c)) * 9) || 0).join('.');
/** The code of a history; '' for a clean part. */
export function flownCode(f: Flown): string {
  const [scorch, soot, dust, salt] = [f.scorch, f.soot, f.dust, f.salt].map(whole);
  if (!scorch && !soot && !dust && !salt && !f.grains) return '';
  return `^${[
    scorch,
    way(f.wind),
    Math.round(Math.min(999, Math.max(-99, f.behind)) * 10),
    Math.round(Math.min(12, Math.max(0.1, f.wide)) * 10),
    soot,
    dust,
    GROUNDS.indexOf(f.ground),
    salt,
    way(f.up),
    Math.round(Math.min(999, Math.max(-999, f.level)) * 100),
    ...(f.grains ? [f.grains] : [])
  ].join('.')}^`;
}
const direction = (text: string): [number, number, number] => {
  const [, x, y, z] = text.split('.').map(Number),
    long = Math.hypot(x, y, z) || 1;
  return [x / long, y / long, z / long];
};
/** The history at the head of a paint; null: none, or not one of this build. */
export function readFlown(paint: string | undefined): Flown | null {
  const m = paint?.startsWith('^') ? CODE.exec(paint) : null;
  if (!m) return null;
  const [scorch, soot, dust, salt] = [m[1], m[5], m[6], m[8]].map(v => Number(v) / STEPS);
  if (Math.max(scorch, soot, dust, salt) > 1) return null;
  return {
    scorch,
    soot,
    dust,
    salt,
    wind: direction(m[2]),
    behind: Number(m[3]) / 10,
    wide: Math.min(12, Math.max(0.1, Number(m[4]) / 10)),
    ground: GROUNDS[Number(m[7])],
    up: direction(m[9]),
    level: Number(m[10]) / 100,
    grains: Number(m[11] ?? 0)
  };
}
/** The same paint with another history. */
export function paintFlown(paint: string | undefined, f: Flown): string | undefined {
  return flownCode(f) + (paint ?? '').replace(FLOWN, '') || undefined;
}
/** Parts as they were built: for a design, the shelf, a new take-off. The same objects where there is nothing to drop. */
export function neverFlown<P extends {paint?: string}>(parts: readonly P[]): P[] {
  return parts.map(p => {
    if (!p.paint?.startsWith('^')) return p;
    const copy = {...p},
      paint = p.paint.replace(FLOWN, '');
    if (paint) copy.paint = paint;
    else delete copy.paint;
    return copy;
  });
}
/** Something that stands on a part's skin and leaves a wake in the hot air: direction round its Y axis from +Z, and height. */
export interface Snag {
  round: number;
  y: number;
}
/** A snag as one number: 1/256 of a turn, 0.1 m; 0 is none. */
const snagCode = (s: Snag | undefined): number =>
  s
    ? 1 +
      (Math.floor((((s.round / (2 * Math.PI)) % 1) + 1) * 256) & 255) +
      256 * Math.min(255, Math.max(0, Math.round((s.y + 12.8) * 10)))
    : 0;
/** The rows the shaders read (flown-look.ts), in the axes of a mesh: `m` takes the mesh's axes to the part's. */
export function flownRows(f: Flown, m: readonly number[], snags: readonly Snag[] = []): Float32Array {
  const turn = ([x, y, z]: readonly number[]) => {
      const v = [0, 4, 8].map(i => m[i] * x + m[i + 1] * y + m[i + 2] * z);
      return v;
    },
    wind = turn(f.wind),
    long = Math.hypot(...wind) || 1,
    up = turn(f.up),
    pack = whole(f.dust) + 16 * whole(f.soot) + 256 * whole(f.salt) + 4096 * GROUNDS.indexOf(f.ground);
  return Float32Array.of(
    ...wind.map(c => (c / long) * f.scorch),
    1 + pack,
    ...up,
    f.up[0] * m[12] + f.up[1] * m[13] + f.up[2] * m[14] - f.level,
    // Metres behind the front at the mesh's origin, half the craft's width, and which way along the part the air ran.
    f.behind - (f.wind[0] * m[12] + f.wind[1] * m[13] + f.wind[2] * m[14]),
    f.wide,
    f.wind[1] > 0 ? -1 : 1,
    0,
    ...[0, 1, 2, 3].map(i => snagCode(snags[i]))
  );
}
