import {startAtMoon} from './flight-environments.js';
import {satelliteById} from './bodies.js';
import {bodyTexts, named} from './body-names.js';
import {hasVacuumEngine} from './engine-medium.js';
import {setAscentAttitude, lunarOrbitReached, type AscentAttitudeFlight} from './lunar-ascent.js';
import {descentTelemetry, type DescentVessel} from './descent.js';
import {canControl} from './fleet.js';
import {element, elements} from './dom.js';

export interface AscentPanelFlight extends AscentAttitudeFlight, DescentVessel {
  parts: readonly (import('./aero.js').AeroPart & {id: string})[];
  stats: {com: import('three').Vector3; mass: number};
  crashed?: boolean;
  orbit?: import('./celestial.js').OrbitState | null;
  environment: string;
  throttle: number;
  fuelRatio: number;
}
export interface AscentPanel {
  update(): void;
}
export function mountAscentPanel(
  host: Element,
  getFlight: () => AscentPanelFlight | null | undefined,
  changed: () => void
): AscentPanel {
  const panel = document.createElement('details');
  panel.id = 'ascentPanel';
  panel.hidden = true;
  panel.innerHTML =
    '<summary>モナカから再離陸・周回へ</summary><p class="ascentStatus" role="status"></p><p class="ascentNumbers"></p><div><button data-pitch="90">直立へ整列</button><button data-pitch="45">45°へ整列</button><button data-pitch="0">水平へ整列</button><button class="ascentPrograde">SAS順行へ</button></div><div><button class="ascentBurn">全開で噴射</button><button class="ascentStop">離陸噴射を停止</button></div><details class="flightHelp"><summary>Halcyonでの離陸手順</summary><small>①直立で全開、Spaceで点火。下段を残して上がります。②高度300 mで45°、3 kmで水平へ整列。③遠点20 kmで噴射停止。④無推力で上昇し、鉛直速度が約3 m/sになったらSAS順行・全開。⑤近点5 kmを越えたら停止し、遠点もモナカ重力圏内か確認。「Halcyon Ascent」で確かめた目安です。機体を変えたら、推力と燃料を見直してください。</small><small>整列ボタンはその瞬間の局所角度をSAS姿勢保持へ指定します。水平の方位は水平速度方向、低速時は基準方向です。時間と移動に伴い地平線との角度は変わります。実際に旋回するにはホイール・電力などの装備が必要です。点火・停止は手動です。</small></details>';
  host.before(panel);
  const words = bodyTexts(panel);
  let vessel: AscentPanelFlight | null = null;
  for (const button of elements(panel, '[data-pitch]', 'button'))
    button.onclick = () => {
      const f = getFlight();
      if (!f || !canControl(f)) return;
      setAscentAttitude(f, Number(button.dataset.pitch));
      changed();
    };
  element(panel, '.ascentPrograde', 'button').onclick = () => {
    const f = getFlight();
    if (f && canControl(f)) {
      f.sas = true;
      f.sasMode = 'prograde';
      changed();
    }
  };
  for (const [selector, throttle] of [
    ['.ascentBurn', 1],
    ['.ascentStop', 0]
  ] as const)
    element(panel, selector, 'button').onclick = () => {
      const f = getFlight();
      if (f && canControl(f)) {
        f.throttle = throttle;
        changed();
      }
    };
  function update() {
    const f = getFlight(),
      o = f?.orbit;
    panel.hidden = !f || !satelliteById(o?.bodyId) || !hasVacuumEngine(f.parts);
    if (panel.hidden || !f || !o) return;
    words(o.body);
    if (vessel !== f) {
      vessel = f;
      panel.open = startAtMoon(f.environment)?.place === 'surface';
    }
    for (const button of panel.querySelectorAll('button')) button.disabled = !canControl(f);
    const d = descentTelemetry(f),
      success = lunarOrbitReached(o) && o.periapsis > 5000;
    element(panel, '.ascentStatus', 'p').textContent = f.crashed
      ? '機体損傷'
      : success
        ? f.throttle > 0
          ? '周回条件を満たしました：噴射を停止'
          : named('モナカ周回成立：近点5 km超・遠点は重力圏内', o.body)
        : !f.started
          ? '直立へ整列し、Spaceで点火段を作動'
          : d.thrust === 0
            ? '推進剤・点火済みエンジンを確認'
            : f.landed
              ? '全開で離陸し、300 mで45°へ'
              : o.apoapsis >= 20000
                ? f.throttle > 0 && o.vertical > 5
                  ? '遠点20 km以上：噴射を止め、遠点へ上昇'
                  : '鉛直速度が約3 m/sになったら順行・全開。近点5 kmで停止'
                : o.altitude < 300
                  ? '直立で上昇：高度300 mで45°へ'
                  : o.altitude < 3000
                    ? '45°で加速：高度3 kmで水平へ'
                    : '水平加速：遠点20 kmで噴射停止';
    const km = (n: number) => (Number.isFinite(n) ? (n / 1000).toFixed(1) + ' km' : '脱出');
    element(panel, '.ascentNumbers', 'p').textContent =
      `高度 ${km(o.altitude)} · 鉛直 ${o.vertical.toFixed(1)} m/s · 水平 ${d.horizontal.toFixed(1)} m/s。遠点 ${km(o.apoapsis)} / 近点 ${km(o.periapsis)}。燃料 ${(100 * f.fuelRatio).toFixed(0)}% · ${named('モナカTWR ', o.body)}${(d.acceleration / d.gravity).toFixed(1)}（全開）。`;
  }
  return {update};
}
