// The window behind 空力中心 in the workshop: where the air acts against where the mass is, and what that means
// for this craft, in words. A rocket is judged over its climb from the pad (aero-stability.ts), an aircraft by
// its static margin (aero.ts neutralPoint). Also the words of the design check. The marker is the workshop's own.
import {DESIGN_LIMIT, type ClimbStability} from './aero-stability.js';
import {orbitCapability} from './orbit-capability.js';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {setText} from './dom.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
export type AeroVerdict =
  /** `ahead`: the air acts this far (m) over the centre of mass of the fuelled craft. */
  | {kind: 'rocket'; climb: ClimbStability; ahead: number}
  /** `margin`: static margin in chords; `behind`: metres of the neutral point behind the centre of mass. */
  | {kind: 'aircraft'; margin: number; behind: number}
  | {kind: 'none'; why: string};
/** Of a share: the air's push over what the SAS holds, as the window shows it. */
export const shareText = (share: number): string =>
  share <= 0 ? '0%（空気が機首をもどす）' : Math.round(share * 100) + '%';
/** Stable, neutral or not, in words, and whether that is all right. */
export function verdictText(v: AeroVerdict): {ok: boolean; text: string} {
  if (v.kind === 'none') return {ok: true, text: '—'};
  if (v.kind === 'aircraft')
    return v.margin > 0.03
      ? {ok: true, text: '安定'}
      : v.margin > -0.03
        ? {ok: false, text: 'ほぼ中立'}
        : {ok: false, text: '不安定'};
  const {share} = v.climb.worst;
  return share > DESIGN_LIMIT
    ? {ok: false, text: '不安定：舵が負ける'}
    : v.ahead > 0.05
      ? {ok: true, text: '舵で支えて安定'}
      : {ok: true, text: '安定'};
}
const about = (n: number, step: number) => (Math.floor(n / step) * step).toLocaleString('en-US');
/**
 * The design check of a rocket that starts from the pad: whether its controls hold it against the air on the
 * way up. A craft made for hops, with legs and no way to orbit, is told its speed instead: it is not flown
 * through the dense air at full thrust.
 */
export function airCheck(parts: readonly FlightPart[], climb: ClimbStability): [boolean, string] {
  const {worst, loses} = climb;
  if (worst.share <= DESIGN_LIMIT || !loses) return [true, '大気の中で姿勢をたもてる'];
  const from = '約' + about(loses.speed, 10) + ' m/s（高度 約' + about(loses.altitude, 100) + ' m）';
  return parts.some(p => spec(p).landingLeg) && orbitCapability(parts, 'land')?.verdict !== 'enough'
    ? [true, '低速の飛行向き：' + from + 'より速いと空気に負けて転倒します']
    : [
        false,
        '空力的に不安定：全開で上昇すると ' +
          from +
          'から空気に負けて転倒します · 尾部（いちばん下）に、大きめのフィンを4枚'
      ];
}
let latest: AeroVerdict | null = null;
/** The craft's stability as one figure, for the read-out of a wing that is being shaped; null when it has none. */
export function stabilityFigure(): {name: string; value: string} | null {
  if (!latest || latest.kind === 'none') return null;
  return latest.kind === 'rocket'
    ? {name: '空気の力 ÷ SASの支え', value: Math.round(Math.max(0, latest.climb.worst.share) * 100) + '%'}
    : {name: '静安定余裕', value: (Math.round(latest.margin * 100) || 0) + '%'};
}
export interface AeroPanel {
  /** Shows the figures of the craft in the workshop; null hides the window (in flight, in the centre). */
  update(v: AeroVerdict | null): void;
  /** Opens or closes it; true: open. */
  toggle(): boolean;
}
/** `onClose`: the window was closed by its own button. */
export function mountAeroPanel(onClose: () => void): AeroPanel {
  let window: FloatingWindow | null = null,
    shown: AeroVerdict | null = null,
    before: {now: string; last: string} | null = null;
  const verdict = document.createElement('p'),
    legend = document.createElement('div'),
    list = document.createElement('dl'),
    advice = document.createElement('p');
  const close = () => {
      window?.remove();
      window = null;
    },
    open = () => {
      // Left of the staging list, clear of the craft in the middle.
      window = floatingWindow(document.body, {
        title: '空力中心',
        x: document.documentElement.clientWidth - 540,
        y: 112,
        onClose: () => {
          close();
          onClose();
        }
      });
      // Reads and commands nothing, like the window of the centre of buoyancy.
      window.element.classList.add('aeroWindow');
      window.content.classList.add('buoyancyPanel', 'aeroPanel');
      window.content.append(verdict, legend, list, advice);
    };
  legend.className = 'buoyancyLegend';
  legend.innerHTML = '<span class="aeroMass">● 重心</span><span class="aeroCenter">● 空力中心</span>';
  verdict.className = 'aeroVerdict';
  verdict.setAttribute('role', 'status');
  const metres = (n: number) => (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(2) + ' m';
  const rows = (v: AeroVerdict): [string, string][] => {
    if (v.kind === 'none') return [];
    if (v.kind === 'aircraft')
      return [
        ['重心から後ろへ', metres(v.behind)],
        ['静安定余裕（翼弦の %）', (v.margin * 100).toFixed(0) + '%']
      ];
    const {worst} = v.climb,
      force = (n: number) => Math.round(Math.abs(n) / 1000).toLocaleString('en-US');
    return [
      ['重心からの高さ（下なら安定）', metres(v.ahead)],
      ['空気の力 ÷ SASの支え', shareText(worst.share)],
      [
        'いちばん厳しいとき',
        '段 ' +
          String(worst.stage).padStart(2, '0') +
          ' · ' +
          (worst.altitude / 1000).toFixed(1) +
          ' km · ' +
          Math.round(worst.speed) +
          ' m/s'
      ],
      [
        '5°ずれたとき 空気 / 舵',
        (worst.air > 0 ? force(worst.air) : '0') + ' / ' + force(worst.helm) + ' kN·m'
      ]
    ];
  };
  const adviceText = (v: AeroVerdict): string =>
    v.kind === 'none'
      ? v.why
      : v.kind === 'aircraft'
        ? '空力中心が重心より後ろにあると安定。前すぎるときは、尾翼を後ろへ離すか、重い部品を前へ。'
        : verdictText(v).ok
          ? '100%をこえると、少しのずれから転倒します。フィンを尾部に足すほど、空力中心が下がって小さくなります。'
          : '尾部（重心よりできるだけ下）にフィンを足すと、空力中心が下がります。100%より小さくなれば飛べます。';
  function paint() {
    const v = shown;
    if (!window) return;
    window.element.hidden = !v;
    if (!v) return;
    const {ok, text} = verdictText(v),
      key =
        v.kind === 'rocket'
          ? shareText(v.climb.worst.share)
          : v.kind === 'aircraft'
            ? (v.margin * 100).toFixed(0) + '%'
            : '';
    // What the last change of the craft did to it.
    if (before?.now !== key) before = {now: key, last: before?.now ?? ''};
    setText(verdict, text);
    verdict.classList.toggle('warn', !ok);
    legend.hidden = v.kind === 'none';
    list.replaceChildren(
      ...[
        ...rows(v),
        ...(before.last && key
          ? [['変更の前 → 今', before.last.split('（')[0] + ' → ' + key.split('（')[0]]]
          : [])
      ].flatMap(([name, value]) => {
        const dt = document.createElement('dt'),
          dd = document.createElement('dd');
        dt.textContent = name;
        dd.textContent = value;
        return [dt, dd];
      })
    );
    setText(advice, adviceText(v));
    window.clamp();
  }
  return {
    update(v) {
      shown = latest = v;
      paint();
    },
    toggle() {
      if (window) close();
      else open();
      paint();
      return window !== null;
    }
  };
}
