import {satelliteById} from './bodies.js';
import {bodyTexts, named} from './body-names.js';
import {overWater} from './surface-frame.js';
import {canControl} from './fleet.js';
import {spec} from './catalog.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {descentTelemetry, descentGuidance, type DescentVessel} from './descent.js';
import {element} from './dom.js';

/** The flight fields the descent panel reads and sets. */
export interface DescentPanelFlight extends DescentVessel {
  crashed: boolean;
  sas: boolean;
  sasMode: string;
  throttle: number;
  orbit?: {bodyId: string; altitude: number; energy: number} | null;
}
export interface DescentPanel {
  update(): void;
  mountWindow(): void;
}
export function mountDescentPanel(
  host: Element,
  getFlight: () => DescentPanelFlight | null | undefined,
  changed: () => void
): DescentPanel {
  const panel = document.createElement('section');
  panel.id = 'descentPanel';
  panel.hidden = true;
  panel.innerHTML =
    '<strong>モナカ降下・接地計器</strong><p class="descentStatus" role="status"></p><p class="descentNumbers"></p><div><button class="descentRetro">SAS逆行へ</button><button class="descentUp">SAS天頂へ</button></div><div><button class="descentFull">スロットル全開</button><button class="descentHover">静止推力の目安へ</button><button class="descentLess">−0.5%</button><button class="descentMore">＋0.5%</button><button class="descentStop">噴射停止</button></div><small>モナカ周回から逆行に整列し、点火して水平速度を減らします。低速になったら天頂へ。脚の対地距離と鉛直速度を見てスロットルを調整し、最後は1 m/s未満で接地、噴射停止。減速距離は推力を速度の反対へ向けた一定重力の目安です。静止推力は天頂を向いた場合の値で、自動高度保持ではありません。</small>';
  const basicHelp = element(panel, 'small', 'small');
  const expeditionHelp = document.createElement('details');
  expeditionHelp.className = 'flightHelp';
  expeditionHelp.innerHTML =
    '<summary>高いモナカ周回から着陸・帰還する手順</summary><small>Halcyonの着陸船で：①F5で保存。逆行へ整列して噴射し、近点を約1 kmまで下げて停止。②惰性で降下。高速航行が止まったら通常速度で逆行・減速し、水平速度と鉛直速度を確認。停止高度は安全着陸を保証しません。③低速で天頂へ整列し、静止推力を目安に下降速度を調整。高高度で長く低速降下すると燃料を使い切ります。地面へ近づくほど減速し、最後は1 m/s未満で接地・噴射停止。④「モナカから再離陸・周回へ」の手順で周回し、帰還マニューバを作成。離陸のSpaceで下段が離れます。母星の大気へ入る前にもう一度Spaceで上段を切り離し、次のSpaceで傘を待機。熱シールドを進行方向へ向けます。</small><small>上級向けです。操作の遅れ・長い滞空・再計画で不足し得ます。出発時刻で軌道も変わるため、高度・時刻を固定せず計器とマニューバを確認してください。</small>';
  panel.append(expeditionHelp);
  const words = bodyTexts(panel);
  host.after(panel);
  for (const [name, mode] of [
    ['Retro', 'retrograde'],
    ['Up', 'radial']
  ] as const)
    element(panel, '.descent' + name, 'button').onclick = () => {
      const f = getFlight();
      if (f && canControl(f)) {
        f.sas = true;
        f.sasMode = mode;
        changed();
      }
    };
  for (const name of ['Full', 'Hover', 'Less', 'More', 'Stop'])
    element(panel, '.descent' + name, 'button').onclick = () => {
      const f = getFlight();
      if (!f || !canControl(f)) return;
      const d = descentTelemetry(f);
      f.throttle =
        name === 'Stop'
          ? 0
          : name === 'Full'
            ? 1
            : name === 'Hover'
              ? Math.min(1, d.hoverThrottle)
              : Math.max(0, Math.min(1, f.throttle + (name === 'More' ? 0.005 : -0.005)));
      changed();
    };
  let window: FloatingWindow | null = null,
    button: HTMLButtonElement | null = null,
    anchor: Comment | null = null;
  function closeWindow() {
    if (!window) return;
    if (!anchor || !button) throw Error('降下計器の窓が設置されていません');
    anchor.after(panel);
    window.remove();
    window = null;
    button.setAttribute('aria-pressed', 'false');
  }
  function mountWindow() {
    anchor = document.createComment('descent instruments');
    panel.before(anchor);
    const open = document.createElement('button');
    button = open;
    open.id = 'openDescent';
    open.textContent = '降下計器';
    open.hidden = true;
    open.setAttribute('aria-pressed', 'false');
    element(document, '#flightQuickNav', 'div').append(open);
    open.onclick = () => {
      if (window) {
        closeWindow();
        return;
      }
      window = floatingWindow(document.body, {
        title: '降下・接地計器',
        x: innerWidth - 330,
        y: 155,
        onClose: closeWindow
      });
      window.element.classList.add('descentWindow');
      window.content.append(panel);
      open.setAttribute('aria-pressed', 'true');
      window.clamp();
    };
  }
  function update() {
    const f = getFlight(),
      ground =
        f?.orbit?.bodyId === 'planet' &&
        !overWater(f.pos, f.universalTime) &&
        f.parts.some(p => spec(p).landingLeg) &&
        f.orbit.altitude < 10000;
    panel.hidden =
      !f ||
      (!ground &&
        (!satelliteById(f.orbit?.bodyId) || !f.orbit || (f.orbit.energy >= 0 && f.orbit.altitude > 30000)));
    if (button) button.hidden = panel.hidden;
    if (panel.hidden || !f) {
      closeWindow();
      return;
    }
    element(panel, 'strong', 'strong').textContent = ground
      ? '降下・接地計器'
      : named('モナカ降下・接地計器', f.orbit?.bodyId);
    if (!ground) words(f.orbit && {id: f.orbit.bodyId});
    expeditionHelp.hidden = ground;
    (basicHelp.closest('details') || basicHelp).hidden = ground;
    const d = descentTelemetry(f);
    const controllable = canControl(f);
    for (const button of panel.querySelectorAll('button')) button.disabled = !controllable;
    element(panel, '.descentHover', 'button').disabled =
      !controllable || !Number.isFinite(d.hoverThrottle) || d.hoverThrottle > 1;
    element(panel, '.descentStatus', 'p').textContent = descentGuidance(d, f.throttle);
    const distance = (n: number) => (Number.isFinite(n) ? n.toFixed(0) + ' m' : '算出不可');
    element(panel, '.descentNumbers', 'p').textContent =
      `最低部の対地距離 ${distance(d.clearance)} · 水平 ${d.horizontal.toFixed(1)} m/s · 鉛直 ${d.vertical.toFixed(1)} m/s。減速距離 ${distance(d.brakingDistance)}（鉛直のみ ${distance(d.verticalBrakingDistance)}）。天頂静止推力 ${Number.isFinite(d.hoverThrottle) ? (100 * d.hoverThrottle).toFixed(1) + '%' : '—'} · 現在 ${(100 * f.throttle).toFixed(1)}% · 推力軸の傾き ${d.tilt === null ? '—' : d.tilt.toFixed(1) + '°'} · 着陸脚 ${d.legs}本。`;
  }
  return {update, mountWindow};
}
