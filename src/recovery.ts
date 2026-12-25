import * as T from 'three';
export const chuteNames = {
  stowed: '収納',
  armed: '安全条件待ち',
  reefed: '縮帆展開',
  open: '全開',
  landed: '着地',
  cut: '切離し済み'
};
export type ChuteStatus = keyof typeof chuteNames;
/** What a chute is doing, in a word; one that has come down says where. */
export const chuteName = (status: ChuteStatus, afloat: boolean): string =>
  status === 'landed' && afloat ? '着水' : chuteNames[status];
export interface ParachuteState {
  status: ChuteStatus;
  fraction: number;
}
export interface ParachuteConditions {
  altitude: number;
  speed: number;
  vertical: number;
  density: number;
}
const waitReasons = new WeakMap<ParachuteState, string>();
/**
 * On the water a craft is never `landed`. Its chute is down once the craft has floated for a second no faster than this
 * (m/s): under a canopy it comes down at five or more, and the plunge and the first bounce are quicker than that too.
 */
export const CALM = {speed: 1.5, seconds: 1};
/** How long the craft of a chute has floated so (s). Not kept in a save: after loading it takes that second again. */
const calm = new WeakMap<ParachuteState, number>();
/** Lets the canopies of a craft at rest go: they carry nothing any more. */
export function settleChutes(chutes: ReadonlyMap<string, ParachuteState>): void {
  for (const state of chutes.values())
    if (state.fraction > 0 && state.status !== 'cut') {
      state.status = 'landed';
      state.fraction = 0;
    }
}
/**
 * The fastest (m/s) a parachute opens at, reefed and fully. At home, where it opens in dense air, that is 250 and
 * 80; in thin air the push of the wind (Pa) allows more, up to about twice and once the speed of sound there.
 */
const REEFED = {speed: 250, pressure: 6000, most: 450},
  FULL = {speed: 80, pressure: 3200, most: 230};
const opensAt = ({speed, pressure, most}: typeof REEFED, density: number): number =>
  Math.max(speed, Math.min(most, Math.sqrt((2 * pressure) / Math.max(density, 1e-6))));
export const parachuteWaitReason = (state: ParachuteState): string => waitReasons.get(state) || '';
export function parachuteBlocker({altitude, speed, vertical, density}: ParachuteConditions): string {
  if (!(density > 0.003)) return '大気不足';
  if (!(altitude < 5000)) return '高度5 km以上';
  if (!(vertical < 0)) return '降下待ち';
  const fastest = opensAt(REEFED, density);
  if (!(speed < fastest))
    return fastest > REEFED.speed
      ? '速すぎます（' + Math.round(fastest) + ' m/sより下でひらく）'
      : '速度250 m/s以上';
  if (!(0.5 * density * speed * speed < 35000)) return '動圧過大';
  return '';
}
/** A parachute carries the craft: reefed or fully open. */
export function hangsFromChute(f: {chutes: ReadonlyMap<string, ParachuteState>}): boolean {
  for (const {status} of f.chutes.values()) if (status === 'reefed' || status === 'open') return true;
  return false;
}
export function parachuteStep(
  state: ParachuteState,
  {
    altitude,
    speed,
    vertical,
    density,
    landed,
    afloat = false
  }: ParachuteConditions & {landed: boolean; afloat?: boolean},
  dt: number
): void {
  if (state.status === 'cut') {
    state.fraction = 0;
    return;
  }
  const still = afloat && speed < CALM.speed ? (calm.get(state) ?? 0) + dt : 0;
  if (still || calm.has(state)) calm.set(state, still);
  const down = landed || still >= CALM.seconds;
  if (down && state.fraction > 0) {
    state.status = 'landed';
    state.fraction = 0;
    return;
  }
  const reason = state.status === 'armed' ? parachuteBlocker({altitude, speed, vertical, density}) : '';
  waitReasons.set(state, reason);
  if (state.status === 'armed' && !reason) state.status = 'reefed';
  if (state.status === 'reefed' && altitude < 1500 && speed < opensAt(FULL, density)) state.status = 'open';
  const target = state.status === 'open' ? 1 : state.status === 'reefed' ? 0.08 : 0;
  state.fraction += T.MathUtils.clamp(target - state.fraction, -dt / 3, dt / 3);
}
export function parachuteDrag(
  velocity: T.Vector3,
  density: number,
  area: number,
  fraction: number,
  mass: number,
  dt: number
): T.Vector3 {
  const speed = velocity.length();
  if (!speed || !fraction) return new T.Vector3();
  const force = Math.min(
    0.5 * density * speed * speed * area * 1.5 * fraction,
    (mass * speed) / (Math.max(dt, 1e-6) * 2)
  );
  return velocity.clone().multiplyScalar(-force / speed);
}
