// The closed part 「詳しい設定」 of the automatic ascent's window: the limits, the path of the turn with a plot of
// it and of the flown track, staging and the end of the ascent, and what the limits are about as numbers.
// The settings themselves are ascent-options.ts; the limit that acts now is lit.
import {
  PATH_LIMITS,
  SWITCHED,
  ascentOptions,
  defaultAscentOptions,
  plannedPath,
  type AscentOptions
} from './ascent-options.js';
import type {AscentLimiter} from './ascent-prototype.js';
import {ascentLoads, type AscentRecord} from './ascent-record.js';
import type {Flight} from './core.js';
import {setText} from './dom.js';
export interface AscentSettingsUi {
  readonly element: HTMLDetailsElement;
  /** The settings in the fields; throws with the reason when one makes no sense. */
  read(): AscentOptions;
  fill(o: AscentOptions): void;
  /** `target`: the altitude flown to (m); `warning`: what the forecast says of these settings. */
  refresh(
    f: Flight,
    now: {limiters: readonly AscentLimiter[]; record: AscentRecord | null; target: number; warning: string}
  ): void;
}
/** Open or closed, as it was left. */
let opened = false;
const SWITCHES = [
  [
    'dynamicPressure',
    '動圧の上限',
    'kPa',
    '1',
    '空気の力が大きくなりすぎないよう推力を絞ります（MechJebのLimit Q）'
  ],
  ['acceleration', '加速度の上限', 'G', '0.1', '推力による加速度。印を外すと全開のまま上がります'],
  ['throttle', '推力の上限', '%', '5', 'スロットルをこれより上げません'],
  [
    'angleOfAttack',
    '迎角の上限',
    '°',
    '1',
    '空気の流れと機首の角度をこれより大きくしません。空気が薄くなると緩めます'
  ],
  ['roll', 'ロール', '°', '10', '0°で背を上に。印を外すと、ロールは成り行きです']
] as const;
export function ascentSettingsUi(root: Document, changed: () => void): AscentSettingsUi {
  const element = root.createElement('details'),
    summary = root.createElement('summary');
  element.className = 'ascentDetails';
  element.open = opened;
  element.ontoggle = () => (opened = element.open);
  summary.textContent = '詳しい設定';
  // Unfolded by hand, its rows come into the window, which is shorter than all of them.
  summary.onclick = () => {
    if (!element.open)
      requestAnimationFrame(() => requestAnimationFrame(() => element.scrollIntoView({block: 'start'})));
  };
  element.append(summary);
  const heading = (text: string) => {
      const h = root.createElement('small');
      h.className = 'ascentGroup';
      h.textContent = text;
      element.append(h);
    },
    checkbox = () => {
      const box = root.createElement('input');
      box.type = 'checkbox';
      box.onchange = changed;
      return box;
    },
    number = (name: string, step: string, min: number, max: number) => {
      const input = root.createElement('input');
      input.type = 'number';
      input.step = step;
      input.min = String(min);
      input.max = String(max);
      input.setAttribute('aria-label', name);
      input.onchange = changed;
      input.onkeydown = e => {
        if (e.key === 'Enter') input.blur();
      };
      return input;
    },
    row = (
      name: string,
      unit: string,
      title: string,
      input: HTMLInputElement | null,
      box?: HTMLInputElement
    ) => {
      const line = root.createElement('div'),
        label = root.createElement('label');
      line.className = 'ascentRow';
      line.title = title;
      if (box) label.append(box);
      label.append(name);
      line.append(label);
      if (input) {
        const small = root.createElement('small');
        small.textContent = unit;
        line.append(input, small);
      }
      element.append(line);
      return line;
    },
    loads = root.createElement('dl'),
    figures: HTMLElement[] = [];
  loads.className = 'ascentLoads';
  for (const [name, title] of [
    ['動圧', '空気の力の強さ（½ρv²）'],
    ['迎角', '空気の流れと機首の角度'],
    ['推力の加速度', ''],
    ['使ったΔv', 'エンジンが出したΔv。増えた軌道速度と、下の3つの損失に分かれます'],
    ['重力 / 空気 / 向きの損失', '重さを支えた分 / 空気抵抗の分 / 進む向きと違う方へ押した分']
  ] as const) {
    const dt = root.createElement('dt'),
      dd = root.createElement('dd');
    dt.textContent = name;
    dt.title = title;
    dd.textContent = '—';
    loads.append(dt, dd);
    figures.push(dd);
  }
  element.append(loads);
  heading('上限と姿勢');
  const defaults = defaultAscentOptions(),
    switches = SWITCHES.map(([key, name, unit, step, title]) => {
      const box = checkbox(),
        input = number(name, step, SWITCHED[key].min, SWITCHED[key].max);
      return {key, box, input, line: row(name, unit, title, input, box)};
    });
  heading('旋回の道すじ');
  const pathOn = checkbox();
  row('自分で決める', '', '印を外すと自動：800 mから35 kmまでに機首を30°まで倒します', null, pathOn);
  const path = (
    [
      ['start', '開始高度', 'km', '0.1'],
      ['end', '終了高度', 'km', '1'],
      ['angle', '終わりの仰角', '°', '5'],
      ['shape', '倒し方', '%', '10']
    ] as const
  ).map(([key, name, unit, step]) => {
    const input = number(PATH_LIMITS[key].name, step, PATH_LIMITS[key].min, PATH_LIMITS[key].max);
    row(
      name,
      unit,
      key === 'shape' ? '100%で高度に比例して倒す。小さいほど早く、大きいほど遅く倒します' : '',
      input
    );
    return {key, input};
  });
  const plot = root.createElement('canvas'),
    caption = root.createElement('small');
  plot.width = 544;
  plot.height = 330;
  plot.setAttribute('role', 'img');
  plot.setAttribute('aria-label', '上昇の道すじの図');
  caption.className = 'ascentPlotKey';
  caption.textContent = '点線：機首の向きどおりに進んだ道すじ · 実線：実際の航跡';
  element.append(plot, caption);
  heading('段と終わり方');
  const autostage = checkbox(),
    lastOn = checkbox(),
    last = number('自動で進める最後の段', '1', SWITCHED.lastStage.min, SWITCHED.lastStage.max),
    before = number('切り離し前の待ち', '0.5', 0, 30),
    after = number('段と段の間の待ち', '0.5', 0, 30),
    circularize = checkbox();
  row('自動で次段へ進む', '', '印を外すと、点火も切り離しもSpace（次段）を押すまで待ちます', null, autostage);
  row('進めるのはこの段まで', '段', '段の番号は左の段の表のものです。その先は待ちます', last, lastOn);
  row('切り離し前の待ち', '秒', '燃え尽きてから切り離すまで', before);
  row('段と段の間の待ち', '秒', '段を進めてから次に進めるまで', after);
  row(
    '円軌道化まで行う',
    '',
    '印を外すと、遠点が目標に届いて大気を出たところで終わります',
    null,
    circularize
  );
  const warning = root.createElement('small'),
    reset = root.createElement('button');
  warning.className = 'ascentWarning';
  warning.setAttribute('role', 'status');
  reset.type = 'button';
  reset.textContent = '初期値に戻す';
  element.append(warning, reset);
  const fill = (o: AscentOptions) => {
    for (const {key, box, input} of switches) {
      box.checked = o[key].on;
      input.value = String(o[key].value);
    }
    pathOn.checked = o.path.on;
    for (const {key, input} of path) input.value = String(o.path[key]);
    autostage.checked = o.autostage;
    lastOn.checked = o.lastStage.on;
    last.value = String(o.lastStage.value);
    before.value = String(o.stageBefore);
    after.value = String(o.stageAfter);
    circularize.checked = o.circularize;
  };
  reset.onclick = () => {
    fill(defaults);
    changed();
  };
  /** Fields of what is switched off are greyed. */
  const show = () => {
    for (const {input} of path) input.disabled = !pathOn.checked;
    lastOn.disabled = before.disabled = after.disabled = !autostage.checked;
    last.disabled = !autostage.checked || !lastOn.checked;
    for (const {box, input} of switches) input.disabled = !box.checked;
  };
  const typed = (input: HTMLInputElement): number => (input.value.trim() ? Number(input.value) : NaN),
    read = (): AscentOptions => {
      const o = defaultAscentOptions();
      for (const {key, box, input} of switches) o[key] = {on: box.checked, value: typed(input)};
      o.path.on = pathOn.checked;
      for (const {key, input} of path) o.path[key] = typed(input);
      o.autostage = autostage.checked;
      o.lastStage = {on: lastOn.checked, value: typed(last)};
      o.stageBefore = typed(before);
      o.stageAfter = typed(after);
      o.circularize = circularize.checked;
      return ascentOptions(o);
    };
  let drawn = '';
  function draw(o: AscentOptions, track: AscentRecord['track'], target: number): void {
    const top = Math.max(o.path.on ? o.path.end * 1000 : 35000, 35000),
      planned = plannedPath(o.path, Math.min(top, target)),
      key = JSON.stringify(o.path) + track.length + target;
    if (key === drawn) return;
    drawn = key;
    const ctx = plot.getContext('2d');
    if (!ctx) return;
    const {width: w, height: h} = plot,
      lowest = 26,
      wide = Math.max(planned.at(-1)?.downrange ?? 0, 20000) * 1.05,
      high = top * 1.1,
      // One scale for both axes: angles look as they are flown.
      scale = Math.min((w - 70) / wide, (h - lowest - 8) / high),
      x = (m: number) => 62 + m * scale,
      y = (m: number) => h - lowest - m * scale;
    ctx.clearRect(0, 0, w, h);
    ctx.font = '20px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (let km = 0; km * 1000 <= high; km += top > 45000 ? 20 : 10) {
      ctx.strokeStyle = '#ffffff24';
      ctx.beginPath();
      ctx.moveTo(62, y(km * 1000));
      ctx.lineTo(w, y(km * 1000));
      ctx.stroke();
      ctx.fillStyle = '#9fb3bd';
      ctx.fillText(km + ' km', 58, y(km * 1000));
    }
    const line = (
      points: readonly {downrange: number; altitude: number}[],
      color: string,
      dash: number[]
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.setLineDash(dash);
      ctx.beginPath();
      points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](x(p.downrange), y(p.altitude)));
      ctx.stroke();
      ctx.setLineDash([]);
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(62, 0, w - 62, h);
    ctx.clip();
    line(planned, '#8fb7c9', [8, 7]);
    line(track, '#ffbf68', []);
    ctx.restore();
    ctx.fillStyle = '#9fb3bd';
    ctx.textAlign = 'left';
    ctx.fillText('地上の距離 → ' + Math.round((w - 70) / scale / 1000) + ' km', 66, h - 10);
  }
  return {
    element,
    read,
    fill,
    refresh(f, {limiters, record, target, warning: text}) {
      if (!element.open) return;
      show();
      const now = ascentLoads(f),
        speed = (v: number) => String(Math.round(v));
      setText(figures[0], now.pressure.toFixed(1) + ' kPa');
      setText(figures[1], now.angle === null ? '—' : now.angle.toFixed(1) + '°');
      setText(figures[2], now.acceleration.toFixed(2) + ' G');
      setText(figures[3], record ? speed(record.expended) + ' m/s' : '—');
      setText(
        figures[4],
        record ? [record.gravity, record.drag, record.steering].map(speed).join(' / ') + ' m/s' : '—'
      );
      for (const {key, line} of switches)
        line.classList.toggle('acting', key !== 'roll' && limiters.includes(key));
      setText(warning, text);
      let o: AscentOptions | null = null;
      try {
        o = read();
      } catch {}
      if (o) draw(o, record?.track ?? [], target);
    }
  };
}
