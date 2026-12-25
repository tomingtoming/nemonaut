import {captureBurnEstimate, type BurnEstimateVessel, type CaptureBurnEstimate} from './lunar-capture.js';
import {burnStages, stagedBurnTime} from './burn-estimate.js';
import {canControl, type ControllableVessel} from './fleet.js';
import {setText} from './dom.js';
import {formatDuration} from './orbit-plan.js';
/** Flight fields the map throttle row reads. */
export interface MapThrottleFlight extends BurnEstimateVessel, ControllableVessel {
  parts: BurnEstimateVessel['parts'];
  throttle: number;
  orbit?: {period: number} | null;
  maneuver?: {complete?: boolean; plannedThrottle?: number} | null;
}
export interface MapThrottle {
  update(deltaV?: number | null): void;
}
export const maneuverCountdown = (seconds: number): string =>
  seconds < 10 ? seconds.toFixed(1) + ' 秒' : formatDuration(seconds);
export function mountMapThrottle(
  cutoff: HTMLElement,
  getFlight: () => MapThrottleFlight | null | undefined,
  onSet: (throttle: number) => void
): MapThrottle {
  const row = document.createElement('div');
  row.id = 'mapThrottle';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'マップの推力');
  cutoff.before(row);
  row.append(cutoff);
  const buttons = [1, 10, 100].map(value => {
    // On a phone the burn time stands under the figure, and ◇ for the planned one (style.css).
    const button = document.createElement('button'),
      figure = document.createElement('span'),
      planned = document.createElement('span'),
      time = document.createElement('small');
    figure.textContent = value + '%';
    planned.className = 'planned';
    button.append(figure, planned, time);
    button.setAttribute('aria-label', '推力 ' + value + '%');
    button.onclick = () => {
      const f = getFlight();
      if (f && canControl(f)) onSet(value / 100);
    };
    row.append(button);
    return [button, value, planned, time] as const;
  });
  function update(deltaV: number | null = null) {
    const f = getFlight();
    let estimate: CaptureBurnEstimate | null = null;
    try {
      if (f && deltaV !== null && deltaV > 0) estimate = captureBurnEstimate(f, deltaV);
    } catch {}
    // The stages after the lit one hold what is missing.
    const beyond =
      !!f &&
      !!estimate &&
      !estimate.enough &&
      deltaV !== null &&
      stagedBurnTime(burnStages(f), deltaV) !== null;
    for (const [button, value, mark, time] of buttons) {
      const duration = (estimate?.duration ?? NaN) / (value / 100),
        period = f?.orbit?.period,
        long = estimate && typeof period === 'number' && Number.isFinite(period) && duration > period * 0.05;
      const planned = !!f?.maneuver && !f.maneuver.complete && f.maneuver.plannedThrottle === value / 100;
      button.dataset.planned = String(planned);
      setText(mark, planned ? '［予定］' : '');
      setText(
        time,
        estimate
          ? (estimate.enough
              ? duration < 60
                ? duration.toFixed(1) + '秒'
                : formatDuration(duration)
              : beyond
                ? '要次段'
                : '燃料不足') + (long ? ' ⚠' : '')
          : ''
      );
      button.title = estimate
        ? estimate.enough
          ? '残りΔvをこの推力で噴射する真空での概算。姿勢ずれ・重力・段切替は含みません。' +
            (long ? ' 長時間噴射：瞬間噴射の軌道予測から大きくずれる可能性があります。' : '')
          : '現在の点火段の燃料では残りΔvに届きません。'
        : '点火済みのロケットエンジンとマニューバがあると噴射時間を表示します';
      button.disabled = !f || !canControl(f);
      button.setAttribute('aria-pressed', String(!!f && Math.abs(f.throttle - value / 100) < 1e-6));
    }
  }
  update();
  return {update};
}
