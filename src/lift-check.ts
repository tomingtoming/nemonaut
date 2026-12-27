// Engines burn on the pad and nothing moves: how much of the craft's weight they carry. Pure.
import {bodyUp} from './celestial.js';
import type {Flight} from './core.js';

type Standing = Pick<Flight, 'pos' | 'universalTime' | 'orbit' | 'throttle' | 'landed'> & {
  stats: {mass: number};
  telemetry: Pick<Flight['telemetry'], 'engineForce' | 'groundContact' | 'surfaceSpeed'>;
};
/**
 * The share of the weight that the thrust carries while the craft stands with its engines burning, and whether they give
 * all they have (or opening the throttle would not be enough); null while it moves, or when they carry it.
 */
export function heldByWeight(f: Standing): {share: number; full: boolean} | null {
  const {engineForce, groundContact, surfaceSpeed} = f.telemetry,
    body = f.orbit?.body;
  if (!engineForce || !body || !(groundContact || f.landed) || (surfaceSpeed ?? 0) > 0.5) return null;
  const gravity = body.mu / (body.radius + (f.orbit?.altitude ?? 0)) ** 2,
    push = engineForce.dot(bodyUp(f.pos, f.universalTime)),
    share = push / (f.stats.mass * gravity);
  if (push < 1 || share >= 1) return null;
  return {share, full: f.throttle > 0.99 || share / Math.max(f.throttle, 0.01) < 1};
}
