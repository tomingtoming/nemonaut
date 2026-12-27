// The window behind 空力中心 in the workshop: where the air acts against where the mass is, and what that means
// for this craft, in words. A rocket is judged over its climb from the pad (aero-stability.ts), an aircraft by
// its static margin (aero.ts neutralPoint). Also the words of the design check. The marker is the workshop's own.
import type {Sides} from './craft-figures.js';
import {DESIGN_LIMIT, type ClimbStability} from './aero-stability.js';
import {orbitCapability} from './orbit-capability.js';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {setText} from './dom.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
export type AeroVerdict =
  /** `ahead`: the air acts this far (m) over the centre of mass of the fuelled craft. */
  | {kind: 'rocket'; climb: ClimbStability; ahead: number}
  /**
   * `margin`: static margin in chords; `behind`: metres of the neutral point behind the centre of mass. `slowest`: the
   * speed (m/s) under which its wings do not carry it; `sides`: how the left and the right carry (craft-figures.ts).
   */
  | {kind: 'aircraft'; margin: number; behind: number; slowest?: number; sides?: Sides | null}
  | {kind: 'none'; why: string};
/** Of a share: the air's push over what the SAS holds, as the window shows it. */
export const shareText = (share: number): string =>
  share <= 0 ? '0%（空気が機首をもどす）' : Math.round(share * 100) + '%';
/** Wings that carry the craft only from this speed (m/s) on are none to fly on: the samples need 50 to 60. */
export const WINGLESS = 110;
/**
 * No main wing yet: it could not fly, or its lift acts more than a chord behind the mass, which is a tail alone. Its
 * margin means nothing.
 */
export const wingless = (v: {margin: number; slowest?: number}): boolean =>
  (v.slowest ?? 0) > WINGLESS || v.margin > 1;
/** From this share of the span the lift stands to one side: the craft rolls by itself. */
const LOPSIDED = 0.015;
export const lopsided = (sides: Sides | null | undefined): boolean =>
  !!sides && Math.abs(sides.share) > LOPSIDED && Math.abs(sides.offset) > 0.04;
/** The sides in words. */
export const sidesText = (sides: Sides): string =>
  !lopsided(sides)
    ? 'つり合う'
    : (sides.offset > 0 ? '右へ傾く' : '左へ傾く') +
      '（左 ' +
      sides.left.toFixed(1) +
      ' / 右 ' +
      sides.right.toFixed(1) +
      ' m²）';
/**
 * Stable, neutral or not, in words, and whether that is all right. For an aircraft it speaks of fore and aft alone, and
 * says so; what differs from side to side stands beside it.
 */
export function verdictText(v: AeroVerdict): {ok: boolean; text: string} {
  if (v.kind === 'none') return {ok: true, text: '—'};
  if (v.kind === 'aircraft')
    return wingless(v)
      ? {ok: false, text: '主翼が足りない'}
      : lopsided(v.sides)
        ? {ok: false, text: '左右がつり合わない'}
        : v.margin > 0.03
          ? {ok: true, text: '前後は安定'}
          : v.margin > -0.03
            ? {ok: false, text: '前後がほぼ中立'}
            : {ok: false, text: '前後に不安定'};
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
    : {name: '静安定余裕', value: wingless(latest) ? '—' : (Math.round(latest.margin * 100) || 0) + '%'};
}
/** A figure before and after the last change of the craft, however many steps the change is made in. */
export class BeforeAfter {
  now = '';
  last = '';
  private start = '';
  /** A hand or a key begins something: what stands now is before it. */
  begin(): void {
    this.start = this.now;
  }
  see(value: string): void {
    if (value === this.now) return;
    this.now = value;
    if (this.start !== value) this.last = this.start;
  }
}
const twoOf = (name: string, value: string): [string, string] => [name, value];
export interface AeroPanel {
  /** Shows the figures of the craft in the workshop; null hides the window (in flight, in the centre). */
  update(v: AeroVerdict | null): void;
  /** Opens or closes it; true: open. */
  toggle(): boolean;
}
/** `onClose`: the window was closed by its own button. */
export function mountAeroPanel(onClose: () => void): AeroPanel {
  let window: FloatingWindow | null = null,
    shown: AeroVerdict | null = null;
  const change = new BeforeAfter();
  // A pull shows new figures all the way: before is what stood there when the hand came down.
  for (const type of ['pointerdown', 'keydown'] as const)
    addEventListener(
      type,
      e => {
        if (!(e instanceof KeyboardEvent && e.repeat)) change.begin();
      },
      true
    );
  const verdict = document.createElement('p'),
    legend = document.createElement('div'),
    list = document.createElement('dl'),
    advice = document.createElement('p');
  let moved = false;
  /** Beside the settings of a part or the panel of the craft, not over them; back when they are gone. */
  const keepClear = () => {
      const own = window?.element;
      if (!own || moved || !own.offsetWidth || document.body.classList.contains('touch')) return;
      const width = own.offsetWidth,
        home = document.documentElement.clientWidth - 540,
        library = document.getElementById('library')?.getBoundingClientRect(),
        least = library?.width ? library.right + 8 : 4;
      let left = home;
      for (const e of document.querySelectorAll<HTMLElement>('#designPartWindows .docked,#inspector')) {
        const r = e.getBoundingClientRect();
        if (r.width && r.left < left + width + 8 && r.right > left) left = r.left - width - 8;
      }
      left = Math.round(Math.max(least, left));
      if (own.offsetLeft !== left) own.style.left = left + 'px';
    },
    close = () => {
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
      moved = false;
      // Where the player has put it, it stays, also through a flight.
      window.element.querySelector('header')?.addEventListener('pointermove', e => (moved ||= e.buttons > 0));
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
        [
          '前後の静安定余裕（翼弦の %）',
          wingless(v) ? '—（主翼を付けてから）' : (v.margin * 100).toFixed(0) + '%'
        ],
        ...(v.sides ? [twoOf('左右', sidesText(v.sides))] : [])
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
        ? wingless(v)
          ? '機体の重さを支える翼がまだありません。主翼を付けると、前後の安定を読めます。'
          : lopsided(v.sides)
            ? '左右の翼の大きさか取り付けがちがいます。そのまま飛ぶと、ひとりでに傾きます。'
            : '前後の安定：空力中心が重心より後ろにあると安定。目安は 5〜30%。前すぎるときは、尾翼を後ろへ離すか、重い部品を前へ。'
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
          : v.kind === 'aircraft' && !wingless(v)
            ? (v.margin * 100).toFixed(0) + '%'
            : '';
    // What the last change of the craft did to it.
    change.see(key);
    setText(verdict, text);
    verdict.classList.toggle('warn', !ok);
    legend.hidden = v.kind === 'none';
    list.replaceChildren(
      ...[
        ...rows(v),
        ...(change.last && key
          ? [['変更の前 → 今', change.last.split('（')[0] + ' → ' + key.split('（')[0]]]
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
    keepClear();
  }
  setInterval(keepClear, 300);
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
