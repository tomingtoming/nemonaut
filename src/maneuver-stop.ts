import {keepBurnPrecision, PRECISION_NAME, PRECISION_TIP, PRECISIONS} from './burn-precision.js';
import {canControl, type ControllableVessel} from './fleet.js';
export interface StopFlight extends ControllableVessel {
  maneuver?: import('./maneuver-node.js').ManeuverNodeRecord | null;
  throttle: number;
  lastThrust: number;
  stats: {mass: number};
}
export type ManeuverStopKind = 'capture' | 'returnPlan' | 'departure';

export function remainingBurnSeconds(f: StopFlight): number | null {
  const n = f?.maneuver;
  if (!n || n.complete || f.throttle <= 0 || f.lastThrust <= 0) return null;
  const left = Math.hypot(...n.remaining),
    force = f.lastThrust,
    acceleration = force / f.stats.mass;
  return Number.isFinite(acceleration) && acceleration > 0 ? left / acceleration : null;
}

// Explicit opt-in per plan. Never lights an engine or chooses its throttle.
export function mountManeuverStop(
  panel: HTMLElement,
  getFlight: () => StopFlight | null | undefined,
  kind: ManeuverStopKind | null = null
): {update: () => void} {
  const accepted = (f: StopFlight | null | undefined) => {
    const node = f?.maneuver;
    return f && node && (kind ? node[kind] : !node.capture && !node.returnPlan && !node.departure)
      ? {f, node}
      : null;
  };
  const label = document.createElement('label'),
    input = document.createElement('input'),
    estimate = document.createElement('small');
  input.type = 'checkbox';
  input.setAttribute('aria-label', 'マニューバのΔvに達したら噴射を止める');
  label.append(
    input,
    document.createTextNode(
      kind ? 'マニューバのΔvで噴射を止める（点火・推力調整は手動）' : 'マニューバのΔvに達したら噴射を止める'
    )
  );
  label.title = '手で点火した噴射のスロットルを、残りΔvが0になったところで0%にします';
  panel.append(label, estimate);
  const precision = document.createElement('select');
  precision.id = 'planPrecisionNow';
  precision.setAttribute('aria-label', PRECISION_NAME);
  precision.title = PRECISION_TIP;
  for (const [value, name] of PRECISIONS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    precision.append(option);
  }
  if (!kind) panel.append(precision);
  precision.onchange = () => {
    const a = accepted(getFlight());
    if (a && !a.node.rendezvous && !a.node.complete && canControl(a.f))
      a.node.tolerance = keepBurnPrecision(Number(precision.value));
    update();
  };
  input.onchange = () => {
    const a = accepted(getFlight());
    if (a && !a.node.complete && canControl(a.f)) a.node.stopAtTarget = input.checked;
    update();
  };
  function update() {
    const a = accepted(getFlight()),
      node = a ? a.node : null;
    input.checked = node?.stopAtTarget === true;
    input.disabled = !a || a.node.complete || !canControl(a.f);
    precision.disabled = input.disabled || !!node?.rendezvous;
    precision.value = String(node?.tolerance ?? 0.5);
    const seconds = a ? remainingBurnSeconds(a.f) : null;
    const other = getFlight()?.maneuver;
    estimate.textContent = !a
      ? other && !kind
        ? other.departure || other.capture || other.returnPlan
          ? '衛星へのマニューバ・衛星からのマニューバでは選べません：±0.5 m/sで止める前提で軌道を計算しています。'
          : 'このマニューバでは選べません。'
        : 'マニューバを作成すると選べます。'
      : a.node.complete
        ? a.f.throttle > 0
          ? '目標到達 · 推力が残っています'
          : '目標到達 · 推力0'
        : seconds !== null
          ? `現在の推力なら残り約 ${seconds.toFixed(1)} 秒（整列時の目安）。`
          : '噴射開始の時刻に、機首をマニューバの向きへ合わせて自分で点火してください。';
  }
  return {update};
}
