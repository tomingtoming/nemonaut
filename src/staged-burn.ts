// A burn that the lit stage does not hold and the next ones do: how long it lasts through them, how hard it pushes, and
// whether the automatic burn may drop the empty stage on the way (safe-staging.ts). Pure.
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import type {Flight} from './core.js';
import {captureBurnEstimate, type CaptureBurnEstimate} from './lunar-capture.js';
import {safeStaging} from './safe-staging.js';

/** Seconds the engine rests after a separation (maneuver-session.ts). */
export const STAGE_CLEAR = 1.5;
export type StagedVessel = Pick<
  Flight,
  'parts' | 'fuel' | 'active' | 'stage' | 'networks' | 'started' | 'stats' | 'thermal'
>;
/**
 * The burn of `dv` m/s at full thrust: in the lit stage where that holds it, else through the ones after it
 * (`stages`). `why`: the reason why it cannot go on to them; '' where the craft lacks the Δv altogether, or none is needed.
 */
export function burnAcross(f: StagedVessel, dv: number): {burn: CaptureBurnEstimate; why: string} {
  const lit = captureBurnEstimate(f, dv);
  if (lit.enough) return {burn: lit, why: ''};
  const stages = burnStages(f),
    seconds = stagedBurnTime(stages, dv);
  if (seconds === null) return {burn: lit, why: ''};
  const next = safeStaging(f);
  if (typeof next === 'string') return {burn: lit, why: next};
  // How long each stage pushes, and from when on.
  const spans: {from: number; to: number; acceleration: number; exhaust: number}[] = [];
  let from = 0,
    left = dv;
  for (const {dv: holds, acceleration, exhaust} of stages) {
    if (left <= 1e-6) break;
    const part = Math.min(left, holds),
      to = from + (exhaust / acceleration) * (1 - Math.exp(-part / exhaust));
    spans.push({from, to, acceleration, exhaust});
    from = to + STAGE_CLEAR;
    left -= part;
  }
  return {
    why: '',
    burn: {
      ...lit,
      duration: seconds + (spans.length - 1) * STAGE_CLEAR,
      enough: true,
      stages: spans.length,
      push: t => {
        const s = spans.find(span => t >= span.from && t < span.to);
        return s ? s.acceleration / (1 - (s.acceleration * (t - s.from)) / s.exhaust) : 0;
      }
    }
  };
}
