// The attitude by numbers: MechJeb's Smart A.S.S. (SURF) as a window behind the last button of the SAS
// directions. Heading, pitch and, if ticked, roll over the local horizon, typed or stepped, and the
// directions the SAS grid has no room for. What keeps the craft there is steered-attitude.ts.
import {state} from './app-state.js';
import {holdAttitude} from './attitude-hold.js';
import {steeredStateText, attitudeReading, steeringName} from './attitude-state.js';
import {autopilotStatus} from './autopilot-status.js';
import type {Flight} from './core.js';
import {element, setText, setTitle} from './dom.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {onInstrumentTick, refreshInstruments} from './instrument-tick.js';
import {drawHoldMark} from './navball-markers.js';
import {
  endSteering,
  inAirAsAircraft,
  presentAttitude,
  steer,
  steering,
  steeringOf,
  steeringRefusal,
  type Steering,
  type SteeredMode
} from './steered-attitude.js';
type Axis = 'heading' | 'pitch' | 'roll';
const AXES = [
  ['heading', '方位', 'HDG', '真北が0°、東が90°'],
  ['pitch', '仰角', 'PIT', '地平線が0°、真上が90°'],
  ['roll', 'ロール', 'ROL', '右に傾けて＋。0°で天地が水平。印を外すとロールはそのまま']
] as const;
const DIRECTIONS: readonly (readonly [mode: SteeredMode, label: string, title: string])[] = [
  [
    'horizontal',
    '水平逆行',
    '横の動きを打ち消す向き。低い所では地面に対して、高い所では軌道の速度で（速度の表示と同じ）。横に0.3 m/s未満なら今の向き'
  ],
  ['relativePrograde', '相対順行', '目標に対する速度の向き（RVEL＋）。減らす向きはSASの「相対逆行」'],
  ['antitarget', '反目標', '目標から離れる向き（TGT−）']
];
interface View {
  panel: FloatingWindow;
  axes: Record<Axis, {input: HTMLInputElement; now: HTMLElement; steps: HTMLButtonElement[]}>;
  roll: HTMLInputElement;
  hold: HTMLButtonElement;
  end: HTMLButtonElement;
  directions: Map<SteeredMode, HTMLButtonElement>;
  status: HTMLOutputElement;
}
let view: View | null = null,
  /** The numbers in the fields: kept while the window is closed, and for the next craft. */
  wanted: {heading: number; pitch: number; roll: number; force: boolean} | null = null,
  shown: Flight | null = null,
  /** Why the last press did nothing. */
  refusal = '';
const whole = (v: number): string => String(Math.round(v)).replace('-', '−');
function takePresent(f: Flight): void {
  const now = presentAttitude(f);
  wanted = {
    heading: Math.round(now.heading ?? wanted?.heading ?? 90) % 360,
    pitch: Math.round(now.pitch),
    roll: Math.round(now.roll ?? 0),
    force: wanted?.force ?? false
  };
}
const asked = (mode: SteeredMode): Steering => ({
  mode,
  heading: wanted?.heading ?? 90,
  pitch: wanted?.pitch ?? 0,
  roll: mode === 'surface' && wanted?.force ? wanted.roll : null
});
function apply(mode: SteeredMode): void {
  const f = state.flight;
  if (!f) return;
  refusal = '';
  try {
    if (autopilotStatus()) return;
    steer(f, asked(mode));
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  refresh();
  refreshInstruments();
}
/** Numbers were changed: a craft already kept on them follows at once, as in MechJeb. */
function changed(): void {
  const f = state.flight;
  if (wanted) {
    const {heading, pitch, roll} = steeringOf({...asked('surface'), roll: wanted.roll});
    wanted = {...wanted, heading, pitch, roll: roll ?? 0};
  }
  fill();
  if (f && steering(f)?.mode === 'surface') apply('surface');
  else refresh();
}
function fill(): void {
  if (!view || !wanted) return;
  for (const [axis] of AXES) view.axes[axis].input.value = String(wanted[axis]);
  view.roll.checked = wanted.force;
}
function open(): void {
  const f = state.flight;
  if (!f) return;
  if (view) {
    view.panel.front();
    return;
  }
  const panel = floatingWindow(document.body, {
    title: '方位・仰角',
    x: innerWidth - 380,
    y: 150,
    onClose: closeAttitudeWindow
  });
  panel.element.classList.add('attitudeWindow');
  const table = document.createElement('div'),
    kept = steering(f),
    axes: Partial<View['axes']> = {};
  table.className = 'attitudeAxes';
  if (kept?.mode === 'surface')
    wanted = {
      heading: kept.heading,
      pitch: kept.pitch,
      roll: kept.roll ?? wanted?.roll ?? 0,
      force: kept.roll !== null
    };
  else if (!wanted) takePresent(f);
  const head = document.createElement('div');
  head.className = 'attitudeHead';
  for (const text of ['', '現在', '指令']) {
    const cell = document.createElement('small');
    cell.textContent = text;
    head.append(cell);
  }
  table.append(head);
  const roll = document.createElement('input');
  roll.type = 'checkbox';
  for (const [axis, name, code, title] of AXES) {
    const row = document.createElement('div'),
      label = document.createElement('label'),
      now = document.createElement('b'),
      input = document.createElement('input'),
      step = (by: number) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = (by < 0 ? '−' : '+') + Math.abs(by);
        b.setAttribute('aria-label', name + ' ' + b.textContent + '°');
        b.onclick = () => {
          if (!wanted) return;
          wanted = {...wanted, [axis]: wanted[axis] + by, ...(axis === 'roll' ? {force: true} : {})};
          changed();
        };
        return b;
      },
      steps = [step(-10), step(-1), step(1), step(10)];
    label.title = title;
    if (axis === 'roll') label.append(roll);
    label.append(name, ' ', Object.assign(document.createElement('small'), {textContent: code}));
    input.type = 'number';
    input.step = 'any';
    input.setAttribute('aria-label', name + ' °');
    input.onchange = () => {
      const typed = Number(input.value);
      if (input.value.trim() && Number.isFinite(typed) && wanted)
        wanted = {...wanted, [axis]: typed, ...(axis === 'roll' ? {force: true} : {})};
      changed();
    };
    input.onkeydown = e => {
      // Typed and confirmed: the numbers are meant now. An autopilot that has the attitude keeps it.
      if (e.key !== 'Enter') return;
      input.blur();
      apply('surface');
    };
    row.append(label, now, steps[0], steps[1], input, steps[2], steps[3]);
    table.append(row);
    axes[axis] = {input, now, steps};
  }
  roll.onchange = () => {
    if (wanted) wanted = {...wanted, force: roll.checked};
    changed();
  };
  const button = (text: string, act: () => void, title = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.onclick = act;
      if (title) b.title = title;
      return b;
    },
    present = button(
      '現在の向きを入れる',
      () => {
        if (state.flight) takePresent(state.flight);
        changed();
      },
      '今の方位・仰角・ロールを数字の欄に入れます'
    ),
    hold = button('この向きで保つ', () => apply('surface')),
    end = button(
      '解除',
      () => {
        if (state.flight) {
          endSteering(state.flight);
          holdAttitude(state.flight);
        }
        refresh();
        refreshInstruments();
      },
      '数字の向きをやめ、SASは今の向きを保ちます'
    ),
    main = document.createElement('div'),
    others = document.createElement('div'),
    more = document.createElement('small'),
    status = document.createElement('output'),
    directions = new Map<SteeredMode, HTMLButtonElement>();
  hold.className = 'primary';
  main.className = others.className = 'attitudeButtons';
  main.append(hold, end, present);
  more.className = 'attitudeMore';
  more.textContent = 'ほかの向き';
  for (const [mode, label, title] of DIRECTIONS) {
    const b = button(label, () => apply(mode), title);
    directions.set(mode, b);
    others.append(b);
  }
  status.setAttribute('role', 'status');
  panel.content.append(table, main, more, others, status);
  const {heading, pitch, roll: rolled} = axes;
  if (!heading || !pitch || !rolled) throw Error('姿勢の欄がありません');
  view = {panel, axes: {heading, pitch, roll: rolled}, roll, hold, end, directions, status};
  shown = f;
  refusal = '';
  fill();
  refresh();
  panel.clamp();
}
export function closeAttitudeWindow(): void {
  view?.panel.remove();
  view = null;
}
function refresh(): void {
  const f = state.flight;
  if (!view) return;
  if (!f || state.atCenter) {
    closeAttitudeWindow();
    return;
  }
  if (shown !== f) {
    shown = f;
    refusal = '';
  }
  const pilot = autopilotStatus(),
    kept = pilot ? null : steering(f),
    now = presentAttitude(f),
    reading = attitudeReading(f);
  for (const [axis] of AXES) {
    const value = now[axis];
    setText(
      view.axes[axis].now,
      value === null ? '—' : whole(axis === 'heading' ? Math.round(value) % 360 : value) + '°'
    );
  }
  view.hold.disabled = !!pilot || kept?.mode === 'surface';
  setText(view.hold, kept?.mode === 'surface' ? '保持中' : 'この向きで保つ');
  view.end.disabled = !kept;
  for (const [mode, b] of view.directions) {
    const why = pilot ? '自動操縦が姿勢を制御しています' : steeringRefusal(f, mode),
      title = why || (DIRECTIONS.find(d => d[0] === mode)?.[2] ?? '');
    b.disabled = !!why;
    b.setAttribute('aria-pressed', String(kept?.mode === mode));
    setTitle(b, title);
  }
  setText(
    view.status,
    pilot
      ? '「' +
          pilot.name +
          '」が姿勢を制御しています。数字の向きは働きません。自動操縦が終わっても自動では戻らないので、もう一度「この向きで保つ」を押してください'
      : refusal
        ? refusal
        : kept
          ? steeringName(kept) + '\n' + (reading ? steeredStateText(f, reading) : '') + note(f)
          : '地平線を基準に向きを保ちます。機体が進んでも、方位と仰角は変わりません'
  );
}
/** What keeping it means for this craft, now. */
function note(f: Flight): string {
  return inAirAsAircraft(f)
    ? '\n方位へは最大20°のバンクで旋回します（ロールを決めると水平のまま回ります）。速度と高度は保ちません'
    : document.body.classList.contains('touch')
      ? '\n操縦している間は手動、離すと戻します。「SAS」かほかの向きで終わります'
      : '\n操縦キーを押している間は手動、離すと戻します。Tかほかの向きで終わります';
}
export function mountAttitudeWindow(): void {
  const button = element(document, '#sasAuto', 'button'),
    mark = document.createElement('canvas'),
    ctx = mark.getContext('2d'),
    ratio = Math.min(3, Math.max(1, Math.ceil(devicePixelRatio || 1)));
  mark.width = mark.height = 20 * ratio;
  mark.setAttribute('aria-hidden', 'true');
  if (ctx) {
    ctx.scale(ratio, ratio);
    drawHoldMark(ctx, 10, 10, 6);
  }
  button.prepend(mark);
  button.onclick = () => {
    if (view) closeAttitudeWindow();
    else open();
    button.blur();
  };
  onInstrumentTick(refresh);
}
