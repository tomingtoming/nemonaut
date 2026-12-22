// The first-timer's rocket: the example Pioneer with a separation ring under the pod and a parachute on
// it, so that the first flight can come home (Space lights the engine, Space again leaves the booster,
// Space once more arms the parachute). Flown headless: straight up at full throttle it tops out near
// 100 km and the pod lands at 7 m/s; forgetting the separation still lands the whole rocket.
import {PARTS, part, preset, type Part} from './catalog.js';
export const BEGINNER_NAME = 'Pioneer Home / 00';
export function beginnerRocket(): Part[] {
  const parts = preset('rocket'),
    pod = parts[0],
    ringHeight = PARTS.decoupler.size[1],
    below = parts.slice(1);
  for (const p of below) p.p = [p.p[0], p.p[1] - ringHeight, p.p[2]];
  const ring = part(
    'decoupler',
    [pod.p[0], pod.p[1] - PARTS.capsule.size[1] / 2 - ringHeight / 2, pod.p[2]],
    [0, 0, 0],
    pod.id,
    1
  );
  for (const p of below) if (p.parent === pod.id) p.parent = ring.id;
  const chute = part('parachute', [pod.p[0], pod.p[1] + 0.85, pod.p[2]], [0, 0, 0], pod.id, 2);
  return [pod, ring, ...below, chute];
}
/** Whether `parts` are still the craft a new player starts with (either starter), part for part. */
export function isStarterCraft(parts: readonly Part[]): boolean {
  const same = (starter: readonly Part[]) =>
    parts.length === starter.length &&
    parts.every(
      (p, i) =>
        p.type === starter[i].type &&
        p.stage === starter[i].stage &&
        !p.paint &&
        p.p.every((v, axis) => Math.abs(v - starter[i].p[axis]) < 1e-6) &&
        p.r.every((v, axis) => Math.abs(v - starter[i].r[axis]) < 1e-6)
    );
  return same(preset('rocket')) || same(beginnerRocket());
}
