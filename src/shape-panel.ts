// The shape of a part by sliders and numbers, in its window (design-part-windows.ts). Everything follows live; one
// pull of a slider is one undo step (shape-edit.ts). Built from the part's shape, and built anew when what can be
// set changes (an end closed, a control surface added); otherwise only the values are written.
import * as T from 'three';
import type {FlightPart} from './core.js';
import type {Dresser} from './dress.js';
import {keyStep, slideBy, timesWords} from './size-steps.js';
import {foamed, structureSeen} from './livery-structure.js';
import {layingOutCraft, standingDresser} from './workshop-livery.js';
import {
  applyShape,
  commitShape,
  editingShape,
  joinEnd,
  previewShape,
  previewTurn,
  settlingShape,
  type EditOptions
} from './shape-edit.js';
import {limitCut, limitShape, roomForSection, withEnd, withSection, type StackShape} from './shape-fit.js';
import {weldRadius} from './skin-weld.js';
import {stationAt} from './shape-skin.js';
import {wingAngles} from './wing-angles.js';
import {hooks} from './app-hooks.js';
import {ROLE_NAMES, partName} from './shape-names.js';
import {jointOf, neighbourAt, sameSection} from './shape-neighbours.js';
import {
  SHAPE_LIMITS,
  STRUCTURES,
  exponentOf,
  squareness,
  withStation,
  withoutStation,
  type Bay,
  type BodyEnd,
  type BodyShape,
  type CoverShape,
  type Cut,
  type CutRole,
  type PartShape,
  type ShellShape,
  type Station,
  type Structure,
  type WingShape
} from './shape.js';

const DEGREE = Math.PI / 180;
/** Sweep of the leading edge, as one sees it, from the quarter chord's; and back. */
export const leadOf = ({sweep, root, tip, span}: WingShape): number =>
  Math.atan(Math.tan(sweep) + (root - tip) / (4 * span));
export const sweepFor = (lead: number, {root, tip, span}: WingShape): number =>
  Math.atan(Math.tan(lead) - (root - tip) / (4 * span));
/** A free stretch of the trailing edge for one more control surface: the widest gap; null when there is none. */
export function freeStretch(wing: WingShape): {from: number; to: number} | null {
  if (wing.cuts.length >= SHAPE_LIMITS.cut.count) return null;
  const edges = [0.03, ...wing.cuts.flatMap(c => [c.from - 0.02, c.to + 0.02]), 0.95];
  let best: {from: number; to: number} | null = null;
  for (let i = 0; i < edges.length; i += 2)
    if (edges[i + 1] - edges[i] > (best ? best.to - best.from : 0.1))
      best = {from: edges[i], to: edges[i + 1]};
  return best;
}
/** What a control surface is by its place: outboard on a level wing rolls, inboard is a flap; tails by how they stand. */
export function roleFor(p: Pick<FlightPart, 'r'>, wing: WingShape, middle: number): CutRole {
  const {dihedral} = wingAngles(p),
    roles = wing.cuts.map(c => c.role);
  if (Math.abs(dihedral) > 50 * DEGREE || roles.includes('rudder')) return 'rudder';
  if (roles.includes('elevator') && !roles.includes('aileron')) return middle > 0.5 ? 'aileron' : 'elevator';
  return middle > 0.55 ? 'aileron' : 'flap';
}
export function newCut(
  p: Pick<FlightPart, 'r'>,
  wing: WingShape,
  from: number,
  to: number,
  chord = 0.25
): Cut {
  let n = 1;
  while (wing.cuts.some(c => c.key === 'c' + n)) n++;
  return limitCut(wing, {key: 'c' + n, role: roleFor(p, wing, (from + to) / 2), from, to, chord});
}

/** おまかせ, リブ, 波板, 三角格子, 溶接, なし: a piece of wall each. */
const WALL_PICTURES = [
  'M6 14l5-5M12 3l.8 2.2 2.2.8-2.2.8L12 9l-.8-2.2L9 6l2.2-.8zM18 9l.5 1.5 1.5.5-1.5.5L18 13l-.5-1.5L16 11l1.5-.5z',
  'M2 3h20M2 13h20M5 3v10M8.5 3v10M12 3v10M15.5 3v10M19 3v10',
  'M2 13c1.7 0 1.7-10 3.3-10s1.7 10 3.4 10 1.7-10 3.3-10 1.7 10 3.4 10 1.6-10 3.3-10 1.7 10 3.3 10',
  'M2 3h20M2 13h20M2 13l5-10 5 10 5-10 5 10M4.5 8h15',
  'M2 2v12M22 2v12M2 5.5h20M2 10.5h20',
  'M3 3h18v10H3z'
].map(d => `<svg viewBox="0 0 24 16" aria-hidden="true"><path d="${d}"/></svg>`);
const WALL_NAMES: Readonly<Record<Structure, string>> = {
  ribbed: 'リブ',
  corrugated: '波板',
  grid: '三角格子',
  welded: '溶接',
  plain: 'なし'
};
export interface ShapePanel {
  element: HTMLElement;
  update(): void;
}
/** A slider with a number beside it. `curve`: the slider is finer at its low end (lengths). */
interface Row {
  set(value: number): void;
}
export function mountShapePanel(
  id: string,
  find: () => FlightPart | undefined,
  parts: () => readonly FlightPart[],
  linked: () => boolean
): ShapePanel {
  const element = document.createElement('section');
  element.className = 'shapePanel';
  element.setAttribute('aria-label', '形');
  let rows: {row: Row; read: () => number}[] = [],
    built = '',
    shownEnd: BodyEnd = 'front',
    /** Which of the sections between the ends the rows are about. */
    shownSection = 0;
  const shape = (): PartShape | undefined => find()?.shape,
    options = (more: EditOptions = {}): EditOptions => ({linked: linked(), ...more});
  function row(
    host: HTMLElement,
    label: string,
    unit: string,
    [min, max, step]: readonly [number, number, number],
    read: () => number,
    /** The edit a value makes, from the part as it was when the pull began. */
    write: (value: number, start: number) => void,
    curve = false,
    /** Why it cannot be set now: the row keeps its place, greyed. */
    off = ''
  ) {
    const line = document.createElement('div'),
      name = document.createElement('span'),
      slider = document.createElement('input'),
      number = document.createElement('input'),
      sign = document.createElement('small'),
      times = document.createElement('small'),
      steps = 1000,
      toSlider = (v: number) => {
        const t = T.MathUtils.clamp((v - min) / (max - min), 0, 1);
        return (curve ? Math.sqrt(t) : t) * steps;
      },
      fromSlider = (s: number) => {
        const t = s / steps;
        return Math.round((min + (curve ? t * t : t) * (max - min)) / step) * step;
      },
      digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    line.className = 'shapeRow';
    name.textContent = label;
    slider.type = 'range';
    slider.min = '0';
    slider.max = String(steps);
    slider.step = '1';
    slider.setAttribute('aria-label', label);
    number.type = 'number';
    number.step = String(step);
    number.setAttribute('aria-label', label + (unit ? '（' + unit + '）' : ''));
    sign.textContent = unit;
    let start: number | null = null;
    const put = (v: number) => {
      number.value = v.toFixed(digits);
    };
    const give = (v: number) => {
      start ??= read();
      put(v);
      write(v, start);
      times.textContent = unit === 'm' && start > 0 ? timesWords(v, start) : '';
    };
    slider.oninput = () => give(fromSlider(Number(slider.value)));
    // The hand moves it from where it stands, finely at first; a press beside the knob goes one step that way.
    slider.addEventListener('pointerdown', e => {
      if (e.button !== 0 || slider.disabled) return;
      e.preventDefault();
      slider.focus({preventScroll: true});
      slider.setPointerCapture(e.pointerId);
      const box = slider.getBoundingClientRect(),
        from = Number(slider.value) / steps,
        knob = box.left + 8 + from * (box.width - 16);
      let moved = false,
        fine = e.shiftKey,
        base = {x: e.clientX, at: from},
        at = from;
      const move = (m: PointerEvent) => {
          if (!moved && Math.abs(m.clientX - e.clientX) < 3) return;
          moved = true;
          if (m.shiftKey !== fine) {
            fine = m.shiftKey;
            base = {x: m.clientX, at};
          }
          at = T.MathUtils.clamp(base.at + slideBy((m.clientX - base.x) / (box.width - 16), fine), 0, 1);
          slider.value = String(at * steps);
          give(fromSlider(at * steps));
        },
        up = () => {
          slider.removeEventListener('pointermove', move);
          slider.removeEventListener('pointerup', up);
          slider.removeEventListener('pointercancel', up);
          if (!moved && Math.abs(e.clientX - knob) > 10) {
            const v = T.MathUtils.clamp(read() + Math.sign(e.clientX - knob) * step * 2, min, max);
            slider.value = String(toSlider(v));
            give(v);
            moved = true;
          }
          if (moved) slider.dispatchEvent(new Event('change', {bubbles: true}));
        };
      slider.addEventListener('pointermove', move);
      slider.addEventListener('pointerup', up);
      slider.addEventListener('pointercancel', up);
    });
    slider.addEventListener('keydown', e => {
      const v = keyStep(e.code, e.shiftKey, read(), unit === 'm' ? 0.01 : step);
      if (v === null || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const to = T.MathUtils.clamp(v, min, max);
      slider.value = String(toSlider(to));
      give(to);
      slider.dispatchEvent(new Event('change', {bubbles: true}));
    });
    slider.onchange = () => {
      start = null;
      times.textContent = '';
      commitShape();
    };
    number.onchange = () => {
      const v = Number(number.value);
      if (!Number.isFinite(v) || number.value === '') {
        put(read());
        return;
      }
      write(T.MathUtils.clamp(v, min, max), read());
      commitShape();
    };
    number.onkeydown = e => {
      if (e.key === 'Enter') number.blur();
    };
    slider.disabled = number.disabled = !!off;
    line.classList.toggle('off', !!off);
    line.title = off;
    times.className = 'times';
    line.append(name, slider, number, sign, times);
    host.append(line);
    rows.push({
      read,
      row: {
        set(v) {
          if (off) number.value = '';
          else if (document.activeElement !== number) put(v);
          if (start === null) slider.value = String(toSlider(v));
        }
      }
    });
  }
  const choice = <V extends string>(
    host: HTMLElement,
    label: string,
    entries: readonly (readonly [V, string])[],
    current: V | 'none',
    pick: (v: V) => void
  ): HTMLElement => {
    const line = document.createElement('div'),
      name = document.createElement('span'),
      group = document.createElement('div');
    line.className = 'shapeChoice';
    name.textContent = label;
    group.className = 'segments' + (entries.length > 4 ? ' many' : '');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [value, text] of entries) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('aria-pressed', String(value === current));
      b.onclick = () => pick(value);
      group.append(b);
    }
    line.append(...(label ? [name] : []), group);
    host.append(line);
    return line;
  };
  const button = (host: HTMLElement, text: string, title: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.onclick = run;
    host.append(b);
    return b;
  };

  // ── What a body and a shell have in common: the section at each end ──────────────────────────────
  /** The rows of the end shown, and the line of buttons under them. */
  function sections<S extends StackShape>(
    first: S,
    now: () => S,
    set: (change: (s: S) => S, more?: EditOptions) => void,
    names: readonly [front: string, rear: string]
  ): HTMLElement {
    choice(
      element,
      '',
      [
        ['front', names[0]],
        ['rear', names[1]]
      ] as const,
      shownEnd,
      end => {
        shownEnd = end;
        built = '';
        update();
      }
    );
    const end = shownEnd,
      flat = () => now()[end].h / now()[end].w;
    row(
      element,
      '太さ',
      'm',
      [0.2, 10, 0.025],
      () => now()[end].w,
      v => set(s => withEnd(s, end, {...s[end], w: v, h: (v * s[end].h) / s[end].w}), {follow: true}),
      true
    );
    row(
      element,
      '高さの割合',
      '%',
      [40, 200, 1],
      () => flat() * 100,
      v => set(s => withEnd(s, end, {...s[end], h: (s[end].w * v) / 100}), {follow: true})
    );
    row(
      element,
      '角ばり',
      '%',
      [0, 100, 1],
      () => squareness(now()[end].n) * 100,
      v => set(s => withEnd(s, end, {...s[end], n: exponentOf(v / 100)}), {follow: true})
    );
    const line = document.createElement('div');
    line.className = 'shapeButtons';
    const own = find(),
      next = own && neighbourAt(parts(), own, end),
      section = next?.section ?? null,
      same = sameSection(section, first[end]),
      why =
        first.kind === 'body' && first.caps?.[end]
          ? '丸く閉じた端には、隣がありません'
          : !next
            ? 'この端には、まだ何も付いていません'
            : !section
              ? '隣の「' + partName(next.part) + '」には、合わせる太さがありません'
              : same
                ? '隣は「' + partName(next.part) + '」'
                : '隣は「' + partName(next.part) + '」 · 太さ ' + section.w.toFixed(2) + ' m',
      note = document.createElement('small');
    note.className = 'shapeNote';
    note.textContent = why;
    if (first.kind === 'body') {
      // How this end goes with the part at it. (The row stays, greyed, where there is none.)
      const joint = own ? jointOf(parts(), own, end) : null,
        group = choice(
          element,
          '隣とのつなぎ',
          [
            ['flow', '流れるように'],
            ['size', '太さだけ'],
            ['free', '自由']
          ] as const,
          joint ?? 'none',
          to => joinEnd(id, end, to, linked())
        );
      group.title = section
        ? '流れるように：太さも傾きも続けます。太さだけ：太さがいっしょに変わります'
        : why;
      for (const b of group.querySelectorAll('button')) b.disabled = !section || !joint;
    } else {
      const b = button(
        line,
        same ? '✓ 隣とぴったり' : '隣の太さに合わせる',
        section && !same ? 'この端を、付いている部品の太さと断面に合わせます' : why,
        () => section && applyShape(id, withEnd(now(), end, section), options())
      );
      b.disabled = !section || same;
    }
    element.append(line, note);
    return line;
  }

  /** How a part is built: light parts weigh a third, and bear little load and no heat. */
  const made = (light: true | undefined, set: (light: true | undefined) => void) =>
    choice(
      element,
      '造り',
      [
        ['normal', '標準'],
        ['light', '軽飛行機']
      ] as const,
      light ? 'light' : 'normal',
      as => set(as === 'light' || undefined)
    );
  // ── Bodies ─────────────────────────────────────────────────────────────────────────────────────
  function body(first: BodyShape) {
    const now = (): BodyShape => {
        const s = shape();
        return s?.kind === 'body' ? s : first;
      },
      set = (change: (s: BodyShape) => BodyShape, more: EditOptions = {}) =>
        previewShape(id, change(startShape()), options(more)),
      startShape = (): BodyShape => {
        const s = editStart?.kind === 'body' ? editStart : now();
        return (editStart = s);
      };
    choice(
      element,
      '中身',
      [
        ['tank', '燃料'],
        ['empty', 'なし'],
        ['cabin', '客室'],
        ['bay', '荷室'],
        ['hull', '船'],
        ['dive', '潜水艦']
      ] as const,
      first.use,
      use => {
        const {fill: _, bay: _bay, intake, light, structure, ...rest} = now();
        applyShape(
          id,
          {
            ...rest,
            use,
            ...(use === 'bay' && {bay: {from: 0.12, to: 0.88, half: 1.15}}),
            ...(intake && (use === 'tank' || use === 'empty') && {intake}),
            ...(light && use === 'empty' && {light}),
            ...(structure && use === 'tank' && {structure})
          },
          options()
        );
      }
    );
    row(
      element,
      '長さ',
      'm',
      [0.1, 20, 0.05],
      () => now().length,
      v => set(s => ({...s, length: v})),
      true
    );
    // The rest of the hull stays empty and weighs less (a wide aircraft holds far more than it can lift).
    // (The row stays, greyed, when the content is another: what is below it must not move under the hand.)
    row(
      element,
      'タンクの割合',
      '%',
      [5, 100, 1],
      () => (now().fill ?? 1) * 100,
      v => set(s => ({...s, fill: v / 100})),
      false,
      first.use === 'tank' ? '' : '中身が「燃料」のときだけ決められます'
    );
    const end = shownEnd,
      cap = () => now().caps?.[end],
      line = sections(first, now, set, ['前の端', 'うしろの端']);
    button(
      line,
      cap() ? 'この端を開く' : 'この端を丸く閉じる',
      cap() ? '平らな端にもどして、部品を付けられるようにします' : 'とがった先端や丸い尾部にします',
      () => {
        const s = now();
        if (s.caps?.[end]) {
          const {[end]: gone, ...rest} = s.caps,
            {caps: _, ...plain} = s;
          applyShape(
            id,
            {
              ...plain,
              length: Math.max(0.1, s.length - (gone?.length ?? 0)),
              ...(Object.keys(rest).length && {caps: rest})
            },
            options()
          );
        } else {
          const across = Math.max(s[end].w, s[end].h);
          applyShape(
            id,
            {
              ...s,
              length: s.length + across * 1.2,
              caps: {...s.caps, [end]: {length: across * 1.2, blunt: 0.4, droop: 0}}
            },
            options()
          );
        }
      }
    );
    if (end === 'front') mouth(line, first, now, set);
    if (cap()) {
      const change = (part: Partial<NonNullable<ReturnType<typeof cap>>>) =>
        set(s => {
          const old = s.caps?.[end];
          if (!old) return s;
          const grown = {...old, ...part};
          return {...s, length: s.length + grown.length - old.length, caps: {...s.caps, [end]: grown}};
        });
      row(
        element,
        '先の長さ',
        'm',
        [0.1, 12, 0.05],
        () => cap()?.length ?? 0,
        v => change({length: v}),
        true
      );
      row(
        element,
        '先の丸み',
        '%',
        [0, 100, 1],
        () => (cap()?.blunt ?? 0) * 100,
        v => change({blunt: v / 100})
      );
      row(
        element,
        '先の垂れ',
        'm',
        [-2, 2, 0.01],
        () => cap()?.droop ?? 0,
        v => change({droop: v})
      );
    }
    between(first, now, set);
    if (own()?.attachment?.mode === 'surface') weld(now, set);
    // The far end moves against the one that is joined to the parent.
    row(
      element,
      '前の上下',
      'm',
      [-4, 4, 0.01],
      () => now().shift?.[1] ?? 0,
      v => set(s => ({...s, shift: [s.shift?.[0] ?? 0, v]}))
    );
    row(
      element,
      '前の左右',
      'm',
      [-4, 4, 0.01],
      () => now().shift?.[0] ?? 0,
      v => set(s => ({...s, shift: [v, s.shift?.[1] ?? 0]}))
    );
    // What belongs to one content alone stands last, so that nothing moves when the content changes. (造り: lane F.)
    if (first.bay) doors(now, set);
    if (first.use === 'tank') wall(first, now);
    if (first.use === 'empty')
      made(first.light, light => {
        const {light: _, ...rest} = now();
        applyShape(id, {...rest, ...(light && {light})}, options());
      });
  }

  /** How a tank's wall is built, as it shows on a rocket: a row with a picture each, and what is to be seen of it. */
  function wall(first: BodyShape, now: () => BodyShape) {
    const note = document.createElement('small'),
      line = choice(
        element,
        '壁のつくり',
        [
          ['auto', 'おまかせ'],
          ['ribbed', 'リブ'],
          ['corrugated', '波板'],
          ['grid', '三角格子'],
          ['welded', '溶接'],
          ['plain', 'なし']
        ] as const,
        first.structure ?? 'auto',
        way => {
          // (The panel is built anew only when the craft has its new skin: the press is answered at once.)
          for (const b of line.querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b.dataset.way === way));
          note.hidden = true;
          const {structure: _, ...rest} = now();
          applyShape(id, {...rest, ...(way !== 'auto' && {structure: way})}, options());
        }
      );
    line.classList.add('wallChoice');
    for (const [i, b] of [...line.querySelectorAll('button')].entries()) {
      b.dataset.way = (['auto', ...STRUCTURES] as const)[i];
      b.insertAdjacentHTML('afterbegin', WALL_PICTURES[i]);
    }
    note.className = 'shapeNote';
    element.append(note);
    const tell = () => {
      const p = find(),
        craft = standingDresser();
      if (!p || !craft || layingOutCraft() || editingShape() || settlingShape()) return;
      const text = wallNote(p, craft);
      if (note.textContent !== text) note.textContent = text;
      note.hidden = !text;
    };
    tell();
    // (The lettering finds its place between the frames after a change, and may take the room.)
    const timer = setInterval(() => (note.isConnected ? tell() : clearInterval(timer)), 250);
  }
  function wallNote(p: FlightPart, {dress, style, details, tier}: Dresser): string {
    if (tier === 'low') return 'この端末の画質では描きません';
    const {livery, frame} = dress.of(p),
      seen = structureSeen(p, parts(), livery, style, details.get(p.id) ?? []),
      asked = p.shape?.kind === 'body' && p.shape.structure;
    if ('way' in seen) return asked ? '' : 'いまは「' + WALL_NAMES[seen.way] + '」';
    if (!asked && seen.why === 'room' && foamed(p, livery, frame)) return '断熱フォームの下に隠れています';
    return {
      craft: 'ロケットのタンクだけに見えます',
      sections: '途中に断面のあるタンクには出ません',
      slim: '太さ 0.9 m より細いタンクには出ません',
      foil: '金色の断熱材に包まれていて見えません',
      room: '機名やマークをよけると、出す場所がありません。タンクを長くするか、マークを動かします'
    }[seen.why];
  }

  const own = () => find();
  /** The sections between the ends: one of them at a time. */
  function between(
    first: BodyShape,
    now: () => BodyShape,
    set: (change: (s: BodyShape) => BodyShape) => void
  ) {
    const all = first.sections ?? [],
      room = roomForSection(first);
    shownSection = Math.min(shownSection, all.length - 1);
    if (all.length)
      choice(
        element,
        '途中の断面',
        all.map((_, i) => [String(i), String(i + 1)] as const),
        String(Math.max(0, shownSection)),
        i => {
          shownSection = Number(i);
          built = '';
          update();
        }
      );
    const i = Math.max(0, shownSection),
      at = () => now().sections?.[i],
      change = (part: (s: Station) => Partial<Station>) =>
        set(s => {
          const old = s.sections?.[i];
          return old ? withSection(s, i, part(old)) : s;
        });
    if (all.length) {
      row(
        element,
        '位置',
        '%',
        [2, 98, 1],
        () => (at()?.at ?? 0) * 100,
        v => change(() => ({at: v / 100}))
      );
      row(
        element,
        '太さ',
        'm',
        [0.2, 10, 0.025],
        () => at()?.w ?? 0,
        v => change(s => ({w: v, h: (v * s.h) / s.w})),
        true
      );
      row(
        element,
        '高さの割合',
        '%',
        [40, 200, 1],
        () => ((at()?.h ?? 1) / (at()?.w ?? 1)) * 100,
        v => change(s => ({h: (s.w * v) / 100}))
      );
      row(
        element,
        '角ばり',
        '%',
        [0, 100, 1],
        () => squareness(at()?.n ?? 2) * 100,
        v => change(() => ({n: exponentOf(v / 100)}))
      );
      row(
        element,
        '上下',
        'm',
        [-4, 4, 0.01],
        () => at()?.shift?.[1] ?? 0,
        v => change(s => ({shift: [s.shift?.[0] ?? 0, v]}))
      );
      choice(
        element,
        'つながり',
        [
          ['smooth', 'なめらか'],
          ['edge', '角を立てる']
        ] as const,
        all[i].crease ? 'edge' : 'smooth',
        to => {
          const s = now();
          applyShape(
            id,
            {
              ...s,
              sections: (s.sections ?? []).map((q, k) => {
                const {crease: _, ...plain} = q;
                return k !== i ? q : to === 'edge' ? {...plain, crease: true as const} : plain;
              })
            },
            options()
          );
        }
      );
    }
    const line = document.createElement('div');
    line.className = 'shapeButtons';
    if (room !== null)
      button(line, '＋ 途中の断面', 'くびれや背のふくらみを作る断面を足します。形はそのままです', () => {
        const s = now(),
          to = roomForSection(s);
        if (to === null) return;
        shownSection = (s.sections ?? []).filter(q => q.at < to).length;
        applyShape(id, withStation(s, stationAt(s, to)), options());
      });
    if (!document.body.classList.contains('touch'))
      button(line, '輪郭を引く O', 'つながった胴体ぜんぶの輪郭を、横と上から引いて直します', () =>
        hooks.outline()
      );
    if (all.length)
      button(line, 'この断面をなくす', 'となりの断面どうしを、なめらかにつなぎます', () =>
        applyShape(id, withoutStation(now(), i), options())
      );
    element.append(line);
  }
  /** The fillet between a body and the side it is mounted on. */
  function weld(now: () => BodyShape, set: (change: (s: BodyShape) => BodyShape) => void) {
    row(
      element,
      '付け根の丸み',
      'm',
      [0, 1.5, 0.01],
      () => weldRadius(now()),
      v => set(s => ({...s, fillet: v})),
      true
    );
  }
  /** The open mouth of an air intake at a body's front end. */
  function mouth(
    line: HTMLElement,
    first: BodyShape,
    now: () => BodyShape,
    set: (change: (s: BodyShape) => BodyShape) => void
  ) {
    button(
      line,
      first.intake ? '口をふさぐ' : '空気を取り入れる',
      first.intake ? '平らな端にもどします' : '前の端を、ジェットの空気取り入れ口として開きます',
      () => {
        const {intake: open, ...rest} = now();
        applyShape(id, open ? rest : {...rest, intake: {rake: 0.2}}, options());
      }
    ).disabled = !!first.caps?.front || (first.use !== 'tank' && first.use !== 'empty');
    if (first.intake)
      row(
        element,
        '口の傾き',
        '°',
        [-55, 55, 1],
        () => (now().intake?.rake ?? 0) / DEGREE,
        v => set(s => ({...s, intake: {rake: v * DEGREE}}))
      );
  }
  /** The doors of a hold. */
  function doors(now: () => BodyShape, set: (change: (s: BodyShape) => BodyShape) => void) {
    const change = (part: Partial<Bay>) => set(s => (s.bay ? {...s, bay: {...s.bay, ...part}} : s)),
      bay = (key: keyof Bay) => now().bay?.[key] ?? 0;
    row(
      element,
      '扉のうしろ',
      '%',
      [4, 66, 1],
      () => bay('from') * 100,
      v => change({from: v / 100})
    );
    row(
      element,
      '扉の前',
      '%',
      [34, 96, 1],
      () => bay('to') * 100,
      v => change({to: v / 100})
    );
    row(
      element,
      '扉の広さ',
      '°',
      [29, 83, 1],
      () => bay('half') / DEGREE,
      v => change({half: v * DEGREE})
    );
  }

  // ── Shells ─────────────────────────────────────────────────────────────────────────────────────
  function shell(first: ShellShape) {
    const now = (): ShellShape => {
        const s = shape();
        return s?.kind === 'shell' ? s : first;
      },
      set = (change: (s: ShellShape) => ShellShape, more: EditOptions = {}) => {
        const s = editStart?.kind === 'shell' ? editStart : now();
        editStart = s;
        previewShape(id, change(s), options(more));
      };
    row(
      element,
      '長さ',
      'm',
      [0.1, 20, 0.05],
      () => now().length,
      v => set(s => ({...s, length: v})),
      true
    );
    row(
      element,
      {interstage: 'エンジンを囲む高さ', skirt: '底板までの奥行き', fairing: '肩の長さ'}[first.form],
      'm',
      [0, 12, 0.05],
      () => now().inset,
      v => set(s => ({...s, inset: v})),
      true
    );
    if (first.nose) {
      row(
        element,
        '先の長さ',
        'm',
        [0.1, 12, 0.05],
        () => now().nose?.length ?? 0,
        v =>
          set(s => (s.nose ? {...s, length: s.length + v - s.nose.length, nose: {...s.nose, length: v}} : s)),
        true
      );
      row(
        element,
        '先の丸み',
        '%',
        [0, 100, 1],
        () => (now().nose?.blunt ?? 0) * 100,
        v => set(s => (s.nose ? {...s, nose: {...s.nose, blunt: v / 100}} : s))
      );
    }
    sections(first, now, set, first.form === 'fairing' ? ['胴の太さ', '付け根'] : ['前の端', 'うしろの端']);
  }

  // ── Covers (lane E) ────────────────────────────────────────────────────────────────────────────
  function cover(first: CoverShape) {
    const now = (): CoverShape => {
        const s = shape();
        return s?.kind === 'cover' ? s : first;
      },
      set = (change: Partial<CoverShape>) => {
        const s = editStart?.kind === 'cover' ? editStart : now();
        editStart = s;
        previewShape(id, {...s, ...change}, options());
      },
      {length, width, height} = SHAPE_LIMITS.cover,
      metres = (
        label: string,
        key: 'length' | 'width' | 'height' | 'front' | 'rear',
        to: number,
        step = 0.01
      ) =>
        row(
          element,
          label,
          'm',
          [{length: length[0], width: width[0], height: height[0], front: 0, rear: 0}[key], to, step],
          () => now()[key],
          v => set({[key]: v}),
          true
        );
    metres('長さ', 'length', length[1], 0.05);
    metres('幅', 'width', width[1]);
    metres('高さ', 'height', height[1]);
    metres('前の先細り', 'front', 6, 0.05);
    metres('うしろの先細り', 'rear', 6, 0.05);
  }

  // ── Wings ──────────────────────────────────────────────────────────────────────────────────────
  function wing(wingId: string, first: WingShape, only: string | null = null) {
    const now = (): WingShape => {
        const s = parts().find(p => p.id === wingId)?.shape;
        return s?.kind === 'wing' ? s : first;
      },
      set = (change: (s: WingShape) => WingShape) => {
        const s = editStart?.kind === 'wing' ? editStart : now();
        editStart = s;
        previewShape(wingId, change(s), options());
      };
    if (!only) {
      const {lying} = wingAngles(parts().find(p => p.id === wingId) ?? {r: [0, 0, 0]}),
        angle = (key: 'dihedral' | 'incidence') => {
          const p = parts().find(q => q.id === wingId);
          return p ? wingAngles(p)[key] / DEGREE : 0;
        };
      row(
        element,
        '長さ',
        'm',
        [0.2, 30, 0.05],
        () => now().span,
        v => set(s => keepLead(s, {span: v})),
        true
      );
      row(
        element,
        '付け根の幅',
        'm',
        [0.1, 15, 0.05],
        () => now().root,
        v => set(s => keepLead(s, {root: v})),
        true
      );
      row(
        element,
        '先の幅',
        'm',
        [0.1, 15, 0.05],
        () => now().tip,
        v => set(s => keepLead(s, {tip: v})),
        true
      );
      row(
        element,
        '後退角',
        '°',
        [-25, 70, 1],
        () => leadOf(now()) / DEGREE,
        v => set(s => ({...s, sweep: sweepFor(v * DEGREE, s)}))
      );
      if (lying) {
        if (Math.abs(angle('dihedral')) < 60)
          row(
            element,
            '上反角',
            '°',
            [-30, 60, 0.5],
            () => angle('dihedral'),
            (v, start) => previewTurn(wingId, {dihedral: (v - start) * DEGREE}, linked())
          );
        row(
          element,
          '取付角',
          '°',
          [-10, 15, 0.5],
          () => angle('incidence'),
          (v, start) => previewTurn(wingId, {incidence: (v - start) * DEGREE}, linked())
        );
      }
      row(
        element,
        '厚さ',
        '%',
        [3, 20, 0.5],
        () => now().thick[0] * 100,
        v => set(s => ({...s, thick: [v / 100, (v / 100) * (s.thick[1] / s.thick[0])]}))
      );
      row(
        element,
        '反り',
        '%',
        [-5, 8, 0.5],
        () => now().camber * 100,
        v => set(s => ({...s, camber: v / 100}))
      );
      row(
        element,
        '付け根の丸み',
        'm',
        [0, 1.5, 0.05],
        () => now().fillet,
        v => set(s => ({...s, fillet: v}))
      );
      if ((lying || first.fill) && !first.film)
        row(
          element,
          '翼の中の燃料',
          '%',
          [0, 100, 1],
          () => (now().fill ?? 0) * 100,
          v => set(s => ({...s, fill: v / 100}))
        );
      choice(
        element,
        '造り',
        [
          ['normal', '標準'],
          ['light', '軽飛行機'],
          ...(first.section ? [] : ([['film', '膜と太陽電池']] as const))
        ] as const,
        first.film ? 'film' : first.light ? 'light' : 'normal',
        as => {
          const {light: _light, film: _film, fill, ...rest} = now();
          applyShape(
            wingId,
            {
              ...rest,
              // (Film holds no fuel.)
              ...(as !== 'film' && fill !== undefined && {fill}),
              ...(as === 'light' && {light: true as const}),
              ...(as === 'film' && {film: true as const})
            },
            options()
          );
        }
      );
      choice(
        element,
        '先の形',
        [
          ['round', '丸'],
          ['cut', '切り落とし'],
          ['raked', '流し']
        ] as const,
        first.tipStyle,
        tipStyle => applyShape(wingId, {...now(), tipStyle}, options())
      );
      choice(
        element,
        '動き',
        [
          ['fixed', '固定'],
          ['all', '全体が動く'],
          ['trim', 'トリム']
        ] as const,
        first.moves ?? 'fixed',
        moves => {
          const {moves: _, ...rest} = now();
          applyShape(wingId, {...rest, ...(moves !== 'fixed' && {moves})}, options());
        }
      );
      if (!first.cuts.length)
        choice(
          element,
          '付け根と断面',
          [
            ['foil', 'なめらか'],
            ['wedge', 'ボルト留め']
          ] as const,
          first.section ?? 'foil',
          to => {
            const {section: _, ...rest} = now();
            applyShape(wingId, {...rest, ...(to === 'wedge' && {section: 'wedge' as const})}, options());
          }
        );
      if (lying && !first.moves)
        choice(
          element,
          'スポイラー',
          [
            ['none', 'なし'],
            ['fitted', 'あり']
          ] as const,
          first.spoilers ? 'fitted' : 'none',
          to => {
            const {spoilers: _, ...rest} = now();
            applyShape(wingId, {...rest, ...(to === 'fitted' && {spoilers: true as const})}, options());
          }
        );
    }
    for (const {key, role} of first.cuts) {
      if (only && key !== only) continue;
      const box = document.createElement('fieldset'),
        title = document.createElement('legend'),
        select = document.createElement('select'),
        drop = document.createElement('button'),
        cut = () => now().cuts.find(c => c.key === key),
        change = (part: Partial<Cut>) =>
          set(s => ({
            ...s,
            cuts: s.cuts.map(c => (c.key === key ? limitCut(s, {...c, ...part}) : c))
          }));
      box.className = 'shapeCut';
      for (const [value, text] of Object.entries(ROLE_NAMES)) select.add(new Option(text, value));
      select.value = role;
      select.setAttribute('aria-label', '動翼の役目');
      select.onchange = () => {
        const s = now(),
          to = s.cuts.map(c =>
            c.key === key ? {...c, role: isRole(select.value) ? select.value : c.role} : c
          );
        applyShape(wingId, {...s, cuts: to}, options());
      };
      drop.type = 'button';
      drop.textContent = '×';
      drop.title = 'この動翼をなくす';
      drop.setAttribute('aria-label', drop.title);
      drop.onclick = () => {
        const s = now();
        applyShape(wingId, {...s, cuts: s.cuts.filter(c => c.key !== key)}, options());
      };
      title.append(select, drop);
      box.append(title);
      row(
        box,
        '内側',
        '%',
        [0, 100, 1],
        () => (cut()?.from ?? 0) * 100,
        v => change({from: v / 100})
      );
      row(
        box,
        '外側',
        '%',
        [0, 100, 1],
        () => (cut()?.to ?? 0) * 100,
        v => change({to: v / 100})
      );
      row(
        box,
        '奥行き',
        '%',
        [8, 50, 1],
        () => (cut()?.chord ?? 0) * 100,
        v => change({chord: v / 100})
      );
      element.append(box);
    }
    if (!only && freeStretch(first))
      button(element, '＋ 動翼を足す', '後縁の空いている所に、もう1枚の動翼を切り出します', () => {
        const s = now(),
          free = freeStretch(s),
          p = parts().find(q => q.id === wingId);
        if (free && p)
          applyShape(wingId, {...s, cuts: [...s.cuts, newCut(p, s, free.from, free.to)]}, options());
      }).className = 'wide';
  }
  /** The shape a pull of a slider began with: every step is made from it, not from the step before. */
  let editStart: PartShape | null = null;

  function build(p: FlightPart) {
    element.replaceChildren();
    rows = [];
    editStart = null;
    if (p.shape?.kind === 'body') body(p.shape);
    else if (p.shape?.kind === 'shell') shell(p.shape);
    else if (p.shape?.kind === 'cover') cover(p.shape);
    else if (p.shape?.kind === 'wing') wing(p.id, p.shape);
    else if (p.shape?.kind === 'cut') {
      const own = parts().find(q => q.id === p.parent);
      if (own?.shape?.kind === 'wing') wing(own.id, own.shape, p.shape.key);
    }
  }
  /** What the rows depend on: with the same signature only the numbers change. */
  function signature(p: FlightPart): string {
    const s = p.shape;
    if (s?.kind === 'body' || s?.kind === 'shell')
      return [
        ...(s.kind === 'body'
          ? [
              s.use,
              !!s.intake,
              s.structure,
              !!s.caps?.front,
              !!s.caps?.rear,
              shownSection,
              s.sections?.map(q => !!q.crease).join('')
            ]
          : [s.form]),
        shownEnd,
        editingShape()
          ? ''
          : JSON.stringify([
              neighbourAt(parts(), p, shownEnd)?.section,
              jointOf(parts(), p, shownEnd),
              s[shownEnd]
            ])
      ].join();
    if (s?.kind === 'wing')
      return [
        s.tipStyle,
        s.moves,
        s.spoilers,
        ...s.cuts.map(c => c.key + c.role),
        wingAngles(p).lying
      ].join();
    if (s?.kind === 'cover') return s.form;
    return s?.kind === 'cut' ? s.role : '';
  }
  function update() {
    const p = find();
    if (!p?.shape) return;
    // While a slider is held its rows stay, whatever the shape becomes.
    if (!editingShape()) {
      editStart = null;
      const next = signature(p);
      if (next !== built) {
        build(p);
        built = next;
      }
    }
    for (const {row, read} of rows) row.set(read());
  }
  update();
  return {element, update};
}
const isRole = (value: string): value is CutRole => Object.hasOwn(ROLE_NAMES, value);
/** A wing changed in plan with its leading edge's sweep held: what the eye takes for the sweep stays. */
export function keepLead(s: WingShape, change: Partial<Pick<WingShape, 'span' | 'root' | 'tip'>>): WingShape {
  const next = limitShape({...s, ...change});
  return next.kind === 'wing' ? {...next, sweep: sweepFor(leadOf(s), next)} : s;
}
