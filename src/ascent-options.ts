// The settings of the automatic ascent beside its target orbit (MechJeb's Ascent Settings): what limits the
// thrust, the path of the turn, who stages, and how it ends. Each keeps its number while it is switched off.
// The defaults are the flight the guidance always flew. Checked here, for the window and for saved flights.
/** A setting with a switch; its number stays while it is off. */
export interface Switched {
  on: boolean;
  value: number;
}
/** The turn: nose from straight up at `start` km down to `angle`° over the horizon at `end` km; `shape` % bends it. */
export interface AscentPath {
  on: boolean;
  start: number;
  end: number;
  angle: number;
  shape: number;
}
export interface AscentOptions {
  /** kPa */
  dynamicPressure: Switched;
  /** G (9.81 m/s²) of thrust */
  acceleration: Switched;
  /** % */
  throttle: Switched;
  /** Degrees between the nose and the flow of the air. */
  angleOfAttack: Switched;
  /** Off: the turn the guidance has of its own. */
  path: AscentPath;
  autostage: boolean;
  /** The last stage it fires by itself. */
  lastStage: Switched;
  /** Seconds between the end of a stage and its separation, and between two stagings. */
  stageBefore: number;
  stageAfter: number;
  circularize: boolean;
  /** Degrees rolled to the right of heads up. */
  roll: Switched;
}
type SwitchedKey = 'dynamicPressure' | 'acceleration' | 'throttle' | 'angleOfAttack' | 'lastStage' | 'roll';
/** What the number of each switched setting may be, with its name. */
export const SWITCHED: Record<SwitchedKey, {min: number; max: number; name: string}> = {
  dynamicPressure: {min: 5, max: 200, name: '動圧の上限'},
  acceleration: {min: 1.2, max: 20, name: '加速度の上限'},
  throttle: {min: 10, max: 100, name: '推力の上限'},
  angleOfAttack: {min: 1, max: 45, name: '迎角の上限'},
  lastStage: {min: 0, max: 9, name: '自動で進める最後の段'},
  roll: {min: -180, max: 180, name: 'ロール'}
};
export const PATH_LIMITS = {
  start: {min: 0.1, max: 20, name: '旋回の開始高度'},
  end: {min: 5, max: 70, name: '旋回の終了高度'},
  angle: {min: 0, max: 80, name: '旋回の終わりの仰角'},
  shape: {min: 20, max: 300, name: '旋回の倒し方'}
} as const;
const DELAY = {min: 0, max: 30};
/** Where the guidance's own turn begins and ends (m), and the nose at its end (degrees over the horizon). */
export const OWN_TURN = {start: 800, end: 35000, angle: 30};
export const defaultAscentOptions = (): AscentOptions => ({
  dynamicPressure: {on: false, value: 20},
  acceleration: {on: true, value: 4},
  throttle: {on: false, value: 100},
  angleOfAttack: {on: false, value: 5},
  path: {
    on: false,
    start: OWN_TURN.start / 1000,
    end: OWN_TURN.end / 1000,
    angle: OWN_TURN.angle,
    shape: 100
  },
  autostage: true,
  lastStage: {on: false, value: 0},
  stageBefore: 0,
  stageAfter: 0,
  circularize: true,
  roll: {on: false, value: 0}
});
export const isDefaultOptions = (o: AscentOptions): boolean =>
  JSON.stringify(o) === JSON.stringify(defaultAscentOptions());
const outside = (name: string, min: number, max: number) =>
  Error(name + '：' + String(min).replace('-', '−') + '〜' + max + ' の範囲で指定してください');
function within(value: unknown, {min, max, name}: {min: number; max: number; name: string}): number {
  if (typeof value !== 'number' || !(value >= min && value <= max)) throw outside(name, min, max);
  return value;
}
const flag = (value: unknown, otherwise: boolean): boolean =>
  typeof value === 'boolean' ? value : otherwise;
/** A complete, checked copy; what is missing is the default. Throws with the reason on a number out of range. */
export function ascentOptions(value: Partial<AscentOptions> | null | undefined): AscentOptions {
  const o = defaultAscentOptions(),
    given: Partial<AscentOptions> = value && typeof value === 'object' ? value : {};
  for (const key of [
    'dynamicPressure',
    'acceleration',
    'throttle',
    'angleOfAttack',
    'lastStage',
    'roll'
  ] as const) {
    const own = given[key];
    if (own && typeof own === 'object')
      o[key] = {on: flag(own.on, o[key].on), value: within(own.value, SWITCHED[key])};
  }
  if (!Number.isInteger(o.lastStage.value)) throw Error('自動で進める最後の段は整数で指定してください');
  const {path} = given;
  if (path && typeof path === 'object') {
    o.path = {
      on: flag(path.on, false),
      start: within(path.start, PATH_LIMITS.start),
      end: within(path.end, PATH_LIMITS.end),
      angle: within(path.angle, PATH_LIMITS.angle),
      shape: within(path.shape, PATH_LIMITS.shape)
    };
    if (o.path.end < o.path.start + 1) throw Error('旋回の終了高度は開始高度より1 km以上高くしてください');
  }
  o.autostage = flag(given.autostage, true);
  o.circularize = flag(given.circularize, true);
  for (const [key, name] of [
    ['stageBefore', '切り離し前の待ち'],
    ['stageAfter', '段と段の間の待ち']
  ] as const)
    if (given[key] !== undefined) o[key] = within(given[key], {...DELAY, name});
  return o;
}
/** Degrees over the horizon the nose is told to have at `altitude` (m) in the turn. */
export function turnPitch(altitude: number, path: AscentPath): number {
  const start = path.on ? path.start * 1000 : OWN_TURN.start,
    end = path.on ? path.end * 1000 : OWN_TURN.end,
    share = Math.min(1, Math.max(0, (altitude - start) / (end - start)));
  return path.on
    ? 90 - Math.pow(share, path.shape / 100) * (90 - path.angle)
    : 90 - share * (90 - OWN_TURN.angle);
}
/** The path a craft would take that flew where its nose points: metres downrange by altitude, up to `top`. */
export function plannedPath(
  path: AscentPath,
  top: number,
  step = 250
): {downrange: number; altitude: number}[] {
  const points = [{downrange: 0, altitude: 0}];
  let downrange = 0;
  for (let altitude = 0; altitude < top; altitude += step) {
    const pitch = (Math.max(2, turnPitch(altitude + step / 2, path)) * Math.PI) / 180;
    downrange += step / Math.tan(pitch);
    points.push({downrange, altitude: altitude + step});
  }
  return points;
}
