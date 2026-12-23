// The map's orbit panel: the present orbit as an instrument, every value on its own labelled place —
// apoapsis and periapsis with the time to each, period, inclination, eccentricity, orbital speed and
// altitude — and one press to make the plan of the circularisation at either apsis.
import {setText} from './dom.js';
import type {OrbitState} from './celestial.js';
import type {ApsisPlan} from './orbit-plan.js';
import {orbitInclination} from './ascent-plane.js';
import {altitudeText, untilText} from './map-rows.js';
import {airBelow} from './periapsis-watch.js';
import {groundTime} from './orbit-readout.js';
import {autopilotStatus} from './autopilot-status.js';

export interface MapOrbitPanel {
  update(o: OrbitState, plan: ApsisPlan, impact: number, landed: boolean): void;
}
export function mountMapOrbitPanel(
  panel: HTMLDetailsElement,
  onCircularize: (at: 'apoapsis' | 'periapsis') => void
): MapOrbitPanel {
  const summary = panel.querySelector('summary'),
    kind = document.createElement('span'),
    apsides = document.createElement('div'),
    circularize = document.createElement('div'),
    rest = document.createElement('div');
  kind.id = 'orbitKind';
  summary?.append(' ', kind);
  apsides.className = 'mapApsides';
  rest.className = 'mapElements';
  circularize.className = 'planButtons mapCircularize';
  const put = (host: HTMLElement, tag: 'span' | 'b' | 'small', text: string, title = '') => {
    const cell = document.createElement(tag);
    cell.textContent = text;
    if (title) cell.title = title;
    host.append(cell);
    return cell;
  };
  const apsis = (at: 'apoapsis' | 'periapsis', name: string, title: string) => {
    put(apsides, 'span', name, title);
    const altitude = put(apsides, 'b', '—'),
      time = put(apsides, 'small', '—'),
      button = document.createElement('button');
    altitude.dataset.orbit = at;
    button.type = 'button';
    button.onclick = () => onCircularize(at);
    circularize.append(button);
    return {altitude, time, button};
  };
  const high = apsis('apoapsis', '遠点 Ap', '軌道のいちばん高い点'),
    low = apsis('periapsis', '近点 Pe', '軌道のいちばん低い点（マイナスは地表の下）');
  const value = (name: string, title: string) => {
    put(rest, 'span', name, title);
    return put(rest, 'b', '—');
  };
  const altitude = value('高度', '現在の高度'),
    speed = value('軌道速度', '天体の中心に対する現在の速度'),
    period = value('周期', '1周にかかる時間'),
    inclination = value('傾斜角', '赤道面に対する軌道面の傾き'),
    eccentricity = value('離心率', '0は円、1に近いほど細長い');
  panel.append(apsides, rest, circularize);
  return {
    update(o, plan, impact, landed) {
      setText(
        kind,
        landed
          ? '着地'
          : {
              circular: 'ほぼ円軌道',
              ellipse: o.periapsis < 0 ? '地表へもどる弾道' : '楕円軌道',
              escape: '脱出軌道',
              radial: '半径方向の飛行'
            }[plan.kind]
      );
      for (const [at, row] of [
        ['apoapsis', high],
        ['periapsis', low]
      ] as const) {
        const point = plan[at],
          radius = o[at],
          reached = !landed && point !== null && point.time !== null && point.time < impact;
        setText(
          row.altitude,
          !landed && Number.isFinite(radius) && !(at === 'apoapsis' && o.energy >= 0)
            ? altitudeText(radius)
            : '—'
        );
        row.altitude.dataset.tone =
          at !== 'periapsis' || landed
            ? ''
            : airBelow(o) === 'inside'
              ? 'danger'
              : airBelow(o) || radius < o.body.atmosphereTop
                ? 'warn'
                : '';
        // An apsis behind the ground is never reached: the time given is the time to the ground.
        setText(
          row.time,
          reached
            ? 'あと ' + untilText(point.time)
            : at === 'periapsis' && !landed && Number.isFinite(impact)
              ? '地表まで ' + groundTime(o, '', autopilotStatus()?.touchdownIn)
              : at === 'apoapsis' && !landed && point !== null
                ? '通過済み'
                : '—'
        );
        const deltaV = reached && plan.kind === 'ellipse' ? point.deltaV : null;
        row.button.disabled = deltaV === null || Math.abs(deltaV) < 0.5;
        setText(
          row.button,
          (at === 'apoapsis' ? '遠点で円軌道化 ' : '近点で円軌道化 ') +
            (deltaV === null ? '—' : (deltaV < 0 ? '−' : '＋') + Math.abs(deltaV).toFixed(1))
        );
        row.button.title =
          (at === 'apoapsis' ? '次の遠点' : '次の近点') +
          'で円軌道にするマニューバを作成します（数字は必要なΔv、m/s）。いま飛んでいる軌道の遠点・近点なので、今あるマニューバがあれば最初のマニューバと入れ替わります';
      }
      setText(altitude, altitudeText(o.altitude));
      setText(speed, o.speed.toFixed(1) + ' m/s');
      setText(
        period,
        landed || plan.kind === 'escape' || plan.kind === 'radial' ? '—' : untilText(plan.period)
      );
      const angle = orbitInclination(o.r, o.relativeVelocity);
      setText(inclination, landed || angle === null ? '—' : angle.toFixed(1) + '°');
      setText(eccentricity, !landed && Number.isFinite(o.eccentricity) ? o.eccentricity.toFixed(4) : '—');
    }
  };
}
