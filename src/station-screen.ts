// The tracking station, a screen of its own over the space centre: the map of all craft (station-map.ts) and beside it, on
// a phone under it, their list by body with what can be done with each. Entered behind the veil from the centre, from a
// departure that is blocked and from a flight whose time another craft holds up; time stands still in it. The page's part
// is made when it is first opened. Calls up into app.ts through app-hooks. No import-time side effects.
import {hooks} from './app-hooks.js';
import {state} from './app-state.js';
import {
  QUICK_PICKS,
  cleanupCounts,
  cleanupOf,
  guarded,
  picked,
  pressRow,
  type QuickPick
} from './cleanup-choice.js';
import {isCameraKey} from './camera-up.js';
import {renameParked} from './craft-rename.js';
import {onNothing} from './flight-keyboard.js';
import {bodyChooser} from './map-body-choice.js';
import {clockText, mapRows} from './map-rows.js';
import {craftStop} from './map-round.js';
import {cycleSelection} from './map-select.js';
import {nameField} from './name-field.js';
import {formatDuration} from './orbit-plan.js';
import {formatAltitude} from './orbit-readout.js';
import {mountStationMap, type MapCraft, type StationMap} from './station-map.js';
import {STATES, groupRows, holdWords, isDebris, kindWord, nextEvent, whereWords} from './station-rows.js';
import {confirmCleanup, confirmRecovery, recoveryUndo, undoRecovery} from './tracking-recovery.js';
import {transit} from './transition-veil.js';
import {$, errorMessage} from './ui-common.js';
import {formatUniversalTime} from './universal-time.js';
import {selectWorldVessel, worldTrackingList, type WorldTrackingRow} from './world-operations.js';

type Row = WorldTrackingRow & {id: string; position: NonNullable<WorldTrackingRow['position']>} & {
  orbit: NonNullable<WorldTrackingRow['orbit']>;
};
const onMap = (r: WorldTrackingRow): r is Row => !!r.id && !!r.position && !!r.orbit;
/** So many craft make a search worth its room. */
const LONG = 8;
interface Station {
  open(focusId: string | null): void;
  close(): void;
}
let station: Station | null = null;
/** Opens the station behind the veil, with this craft (by its id, or one of its parts') chosen. */
export function openTracking(focusId: string | null = null, control: Element | null = null): void {
  void transit(
    '追跡施設へ移動中…',
    () => {
      $('#modal', 'dialog').close();
      if (!state.atCenter) hooks.showCenter();
      try {
        (station ??= build()).open(focusId);
      } catch (e) {
        closeStation();
        $('#centerNotice', 'p').textContent = '追跡施設を開けませんでした：' + errorMessage(e);
      }
    },
    control,
    []
  );
}
/** Leaves it, for the space centre that lies under it or for a flight. */
export function closeStation(): void {
  station?.close();
}
const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = ''
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  if (e instanceof HTMLButtonElement) e.type = 'button';
  return e;
};
function build(): Station {
  const root = make('section', ''),
    head = make('header', 'stationHead'),
    back = make('button', 'stationBack', '宇宙センターへ'),
    title = make('h1', '', '追跡施設'),
    clock = make('p', 'stationClock'),
    field = make('div', 'stationField'),
    canvas = make('canvas'),
    tools = make('div', 'stationTools'),
    bodies = bodyChooser(),
    whole = make('button', '', '全体'),
    nearer = make('button', 'stationZoom', '＋'),
    farther = make('button', 'stationZoom', '−'),
    choices = make('div', 'stationChoices'),
    side = make('aside', 'stationSide'),
    grip = make('button', 'stationGrip'),
    bar = make('div', 'stationBar'),
    count = make('h2'),
    many = make('button', 'stationMany', 'まとめて片づける'),
    search = make('input', 'stationSearch'),
    cleaning = make('div', 'stationCleaning'),
    notice = make('p', 'stationNotice'),
    holding = make('button', 'stationHolding'),
    list = make('div', 'stationList');
  let rows: Row[] = [],
    selected: string | null = null,
    /** Bodies whose debris is unfolded. */
    unfolded = new Set<string>(),
    query = '',
    /** The craft ticked for clearing away; null while nothing is cleared. */
    chosen: Set<string> | null = null,
    /** The craft in the order they are listed, and the last one ticked. */
    order: string[] = [],
    last: number | null = null;
  root.id = 'station';
  root.style.setProperty('--sheet', '50dvh');
  root.hidden = true;
  root.setAttribute('aria-label', '追跡施設');
  const key = make('kbd', '', 'Esc');
  back.append(' ', key);
  canvas.setAttribute('aria-label', 'すべての機体の軌道と位置。機体は一覧からも選べます。');
  whole.title = '母星とすべての衛星';
  nearer.title = '近づく';
  farther.title = '離れる';
  for (const b of [nearer, farther]) b.setAttribute('aria-label', b.title);
  choices.hidden = true;
  side.setAttribute('aria-label', '機体の一覧');
  grip.setAttribute('aria-label', '一覧を広げる');
  many.title = '回収や片づけを、選んだ機体にいちどに行います';
  search.type = 'search';
  search.placeholder = '名前・場所・ようすで探す';
  search.setAttribute('aria-label', '機体を探す');
  search.autocomplete = 'off';
  notice.setAttribute('role', 'status');
  head.append(back, title, clock);
  tools.append(bodies, whole, nearer, farther);
  field.append(canvas, tools, choices);
  bar.append(count, search, many);
  side.append(grip, bar, holding, cleaning, notice, list);
  root.append(head, field, side);
  document.body.append(root);

  const map: StationMap = mountStationMap(canvas, {
    onPick(ids, at) {
      choices.hidden = true;
      if (ids.length > 1) offer(ids, at);
      else choose(ids.at(0) ?? null);
    },
    above: () => tools.offsetTop + tools.offsetHeight,
    covered: () => {
      const host = canvas.getBoundingClientRect();
      return [tools, choices]
        .filter(e => !e.hidden)
        .map(e => e.getBoundingClientRect())
        .filter(r => r.width > 0)
        .map(r => ({
          left: r.left - host.left,
          top: r.top - host.top,
          right: r.right - host.left,
          bottom: r.bottom - host.top
        }));
    }
  });
  const rowOf = (id: string | null) => rows.find(r => r.id === id);
  /** The craft that lie on each other on the map, by name, beside that place. */
  const offer = (ids: readonly string[], at: {x: number; y: number}) => {
    choices.replaceChildren(
      ...rows
        .filter(r => ids.includes(r.id))
        .map(r => {
          const b = make('button', '', r.vesselName);
          b.onclick = () => {
            choices.hidden = true;
            choose(r.id, true);
          };
          return b;
        })
    );
    choices.hidden = false;
    const {width, height} = choices.getBoundingClientRect();
    choices.style.left = Math.max(8, Math.min(at.x + 14, canvas.clientWidth - width - 8)) + 'px';
    choices.style.top = Math.max(8, Math.min(at.y - 12, canvas.clientHeight - height - 8)) + 'px';
    map.draw();
  };
  /** Chooses a craft: marked on both sides, its details open. `centre`: the map goes there. */
  const choose = (id: string | null, centre = false) => {
    // (The whole list, or only its strip, would hide one of the two that a choice is about.)
    if (id !== null && upright.matches && root.dataset.sheet !== 'half') {
      setSheet('half');
      centre = true;
    }
    selected = id;
    const row = rowOf(id);
    if (row && isDebris(row)) unfolded.add(row.bodyId);
    if (row && query && !order.includes(row.id)) search.value = query = '';
    showMap();
    map.select(id, centre);
    showList();
    tellFocus();
    reveal();
  };
  /** The open row comes into sight, whole if it can, its name first. */
  const reveal = () => {
    const row = list.querySelector<HTMLElement>('.stationRow.open'),
      name = row?.parentElement?.querySelector<HTMLElement>('.stationBody');
    if (!row || !name) return;
    const box = list.getBoundingClientRect(),
      r = row.getBoundingClientRect(),
      top = box.top + name.offsetHeight;
    if (r.top < top) list.scrollTop += r.top - top;
    else if (r.bottom > box.bottom) list.scrollTop += Math.min(r.top - top, r.bottom - box.bottom);
  };
  const tellFocus = () => {
    const {focus} = map;
    bodies.value = focus.startsWith(craftStop('')) || focus === 'system' ? '' : focus;
    bodies.classList.toggle('chosen', !!bodies.value);
    whole.setAttribute('aria-pressed', String(focus === 'system'));
  };
  const look = (at: string) => {
    map.look(at);
    tellFocus();
    showGroup(at);
  };
  /** The craft at a body that is looked at come to the top of the list. */
  const showGroup = (body: string) => {
    const part = list.querySelector<HTMLElement>(`[data-body="${body}"]`);
    if (part) list.scrollTop = part.offsetTop - list.offsetTop;
  };
  const showMap = () => {
    const listed = new Set(
      groupRows(rows, query).flatMap(g => [
        ...g.craft.map(r => r.id),
        ...(unfolded.has(g.bodyId) || query ? g.debris.map(r => r.id) : [])
      ])
    );
    map.show(
      rows.map((r): MapCraft => ({
        id: r.id,
        name: r.vesselName,
        color: STATES[r.state][1],
        position: r.position,
        orbit: r.orbit,
        still: !['orbit', 'flying', 'falling'].includes(r.state),
        small: isDebris(r),
        aside: !listed.has(r.id)
      })),
      rows.at(0)?.universalTime ?? state.universalTime
    );
  };
  /** Reads the world anew: after a craft was taken away, came back or got another name. */
  const read = () => {
    const found = worldTrackingList(state.parkedWorld, {includeOrbit: true});
    if (!found.every(onMap)) throw Error('軌道図の位置情報がありません');
    rows = found;
    if (selected && !rowOf(selected)) selected = null;
    if (chosen) chosen = new Set([...chosen].filter(id => rowOf(id)));
  };
  const show = () => {
    showMap();
    map.select(selected);
    // (First: while craft are chosen the rows are laid out otherwise.)
    showBar();
    showList();
  };
  const changed = () => {
    read();
    show();
  };

  // ── The list ──
  const details = (r: Row): HTMLElement => {
    const box = make('div', 'stationDetails');
    const facts = mapRows([
      ['orbit', '近点 / 遠点'],
      ['altitude', '高度'],
      ['speed', '速さ'],
      ['time', '飛行時間'],
      ['parts', '部品']
    ]);
    const flies = ['orbit', 'flying', 'falling'].includes(r.state),
      far = (m: number) => formatAltitude(m).join(' ').trim();
    facts.show('orbit', flies);
    facts.show('altitude', flies);
    facts.show('speed', flies);
    facts.set('orbit', far(r.periapsis) + ' / ' + far(r.apoapsis));
    facts.set('altitude', far(r.altitude));
    facts.set('speed', r.speed.toFixed(0) + ' m/s');
    facts.set('time', clockText(r.time));
    facts.set('parts', String(r.parts));
    box.append(facts.element);
    for (const burn of r.pendingBurns)
      box.append(
        make(
          'p',
          burn.overdue ? 'stationWarn' : '',
          burn.overdue
            ? burn.label + 'の予定時刻を過ぎています。操縦を再開して、立て直すか消してください'
            : burn.label + 'の噴射まで ' + formatDuration(burn.time - r.universalTime)
        )
      );
    const actions = make('div', 'stationActions');
    for (const [observe, label] of [
      [false, '操縦を再開'],
      [true, '観察を再開']
    ] as const) {
      const button = make('button', observe !== r.controllable ? 'primary' : '', label);
      button.disabled = !observe && !r.controllable;
      if (button.disabled) button.title = '制御装置のない機体・損傷した機体は操縦できません';
      button.onclick = () => resume(r, observe, button);
      actions.append(button);
    }
    const away = make('button', '', r.recovery.action);
    away.title = r.recovery.reason;
    away.onclick = () => confirmRecovery(r, changed);
    actions.append(away);
    box.append(actions);
    return box;
  };
  const resume = (r: Row, observe: boolean, control: HTMLElement) => {
    try {
      if (!state.parkedWorld) throw Error('保存された世界がありません');
      const selection = selectWorldVessel(state.parkedWorld, r.id, {observe});
      void transit(
        observe ? '機体の観察を再開しています…' : '飛行を再開しています…',
        () => {
          close();
          try {
            hooks.resumeFromCenter(selection);
          } catch (e) {
            $('#centerNotice', 'p').textContent = errorMessage(e);
          }
        },
        control
      );
    } catch (e) {
      say(errorMessage(e));
    }
  };
  const rowElement = (r: Row): HTMLElement => {
    const item = make('article', 'stationRow'),
      pick = make('button', 'stationPick'),
      open = r.id === selected && !chosen,
      ticked = !!chosen?.has(r.id),
      [word, color] = STATES[r.state],
      event = nextEvent(r),
      holds = holdWords(r),
      name = make('span', 'stationName'),
      about = make('span', 'stationAbout', [kindWord(r), whereWords(r)].filter(Boolean).join(' · ')),
      next = make('span', 'stationNext' + (event?.late ? ' late' : ''), event?.text ?? '');
    item.dataset.vessel = r.id;
    item.classList.toggle('open', open);
    item.classList.toggle('chosen', ticked);
    item.style.setProperty('--state', color);
    name.append(make('b', '', r.vesselName));
    if (r.active) name.append(make('i', '', '操作中'));
    if (r.crewed) name.append(make('i', '', '有人'));
    pick.append(name, make('span', 'stationState', word), about, next);
    if (holds) pick.append(make('span', 'stationHold', '時間加速は50倍まで：' + holds));
    if (chosen) {
      const box = make('input');
      box.type = 'checkbox';
      box.checked = ticked;
      box.tabIndex = -1;
      box.setAttribute('aria-hidden', 'true');
      pick.prepend(box);
      pick.setAttribute('role', 'checkbox');
      pick.setAttribute('aria-checked', String(ticked));
      item.classList.toggle('guarded', guarded(r));
    } else pick.setAttribute('aria-expanded', String(open));
    pick.onclick = e => {
      if (chosen) {
        const at = order.indexOf(r.id);
        // (The tick itself has not turned yet: the list is made anew.)
        chosen = pressRow(chosen, order, at, !chosen.has(r.id), e.shiftKey ? last : null);
        last = at;
        show();
      } else choose(r.id === selected ? null : r.id, r.id !== selected);
      refocus(r.id, e);
    };
    item.append(pick);
    if (open) {
      const pencil = nameField(
        (id, text) => {
          if (renameParked(id, text)) changed();
        },
        {keepFocus: true}
      );
      pencil.show(r.id, r.vesselName);
      pencil.element.classList.add('stationRename');
      item.append(pencil.element, details(r));
    }
    return item;
  };
  /** The list was made anew under the keyboard: its place is kept. A press of the mouse leaves the keys to the map. */
  const refocus = (id: string, e: MouseEvent) => {
    if (e.detail === 0)
      list
        .querySelector<HTMLElement>(`[data-vessel="${CSS.escape(id)}"] .stationPick`)
        ?.focus({preventScroll: true});
  };
  const showList = () => {
    const top = list.scrollTop,
      groups = groupRows(rows, query);
    order = [];
    list.replaceChildren();
    for (const g of groups) {
      const part = make('section'),
        ticks = [...g.craft, ...g.debris].filter(r => chosen?.has(r.id)).length,
        name = make('button', 'stationBody', g.name),
        total = g.craft.length + g.debris.length;
      part.dataset.body = g.bodyId;
      name.append(make('small', '', total + '機' + (ticks ? ' · ' + ticks + '機を選択' : '')));
      name.title = '地図の中心にする';
      name.onclick = () => look(g.bodyId);
      part.append(name, ...g.craft.map(rowElement));
      order.push(...g.craft.map(r => r.id));
      if (g.debris.length) {
        const fold = make('button', 'stationFold', '破片'),
          open = unfolded.has(g.bodyId) || !!query,
          ticked = g.debris.filter(r => chosen?.has(r.id)).length;
        fold.append(make('small', '', g.debris.length + '個' + (ticked ? ' · ' + ticked + '個を選択' : '')));
        if (!open && g.debris.some(r => r.holds)) fold.append(make('em', '', '時間加速は50倍まで'));
        fold.setAttribute('aria-expanded', String(open));
        fold.disabled = !!query;
        fold.onclick = () => {
          if (!unfolded.delete(g.bodyId)) unfolded.add(g.bodyId);
          show();
        };
        part.append(fold);
        if (open) {
          part.append(...g.debris.map(rowElement));
          order.push(...g.debris.map(r => r.id));
        }
      }
      list.append(part);
    }
    if (!groups.length)
      list.append(
        make(
          'p',
          'stationEmpty',
          rows.length
            ? 'あてはまる機体はありません。'
            : '進行中の飛行はありません。VAB/SPHで機体を作って出発してください。'
        )
      );
    list.scrollTop = top;
    placePencil();
  };
  /** The pencil that changes the name stands behind it. */
  const placePencil = () => {
    const pencil = list.querySelector<HTMLElement>('.stationRename'),
      name = list.querySelector<HTMLElement>('.stationRow.open .stationName b');
    if (pencil && name)
      pencil.style.setProperty('--behind', name.offsetLeft + name.offsetWidth - name.scrollLeft + 'px');
  };
  const say = (text: string) => {
    notice.textContent = text;
    notice.hidden = !text;
  };
  /** What stands over the list: how many there are, clearing away, and what can be taken back. */
  const showBar = () => {
    clock.replaceChildren(
      make('span', '', '通算 ' + clockText(state.universalTime)),
      make('span', '', '時間は止まっています')
    );
    clock.title = formatUniversalTime(state.universalTime);
    count.textContent = rows.length ? rows.length + '機' : '';
    many.hidden = !!chosen || rows.length < 2;
    const held = rows.filter(r => r.holds).length;
    holding.hidden = !held || !!chosen;
    holding.textContent = '時間加速を50倍までに抑えている機体 ' + held;
    search.hidden = rows.length < LONG;
    say('');
    const undo = recoveryUndo();
    if (undo !== null) {
      const button = make('button', '', '直前の回収・片づけを取り消す');
      button.onclick = () => {
        undoRecovery();
        changed();
      };
      notice.append(make('span', '', undo + '。再開・追加出発・再読込するまでは取り消せます。'), button);
      notice.hidden = false;
    }
    root.classList.toggle('choosing', !!chosen);
    cleaning.hidden = !chosen;
    if (!chosen) return;
    const ticks = chosen,
      plan = cleanupOf(rows, ticks),
      go = make('button', 'primary', cleanupCounts(plan) || '片づける'),
      stop = make('button', '', 'やめる'),
      picks = make('div', 'stationPicks');
    go.disabled = !plan.items.length;
    go.onclick = () =>
      confirmCleanup(plan, bodiesOf(ticks), () => {
        chosen = null;
        changed();
      });
    stop.onclick = stopChoosing;
    picks.setAttribute('role', 'group');
    picks.setAttribute('aria-label', 'まとめて選ぶ');
    for (const [pick, label] of QUICK_PICKS) picks.append(quick(pick, label, ticks));
    const none = make('button', '', '選択をはずす');
    none.disabled = !plan.items.length;
    none.onclick = () => {
      chosen = new Set();
      last = null;
      show();
    };
    picks.append(none);
    cleaning.replaceChildren(
      make('b', '', plan.items.length ? plan.items.length + '機を選択' : '機体を選んでください'),
      go,
      stop,
      picks
    );
  };
  /** 「ラムネ 5機・モナカ 2機」: where the ticked craft are. */
  const bodiesOf = (ticks: ReadonlySet<string>) =>
    groupRows(rows)
      .map(g => ({name: g.name, n: [...g.craft, ...g.debris].filter(r => ticks.has(r.id)).length}))
      .filter(g => g.n)
      .map(g => g.name + ' ' + g.n + '機')
      .join('・');
  const quick = (pick: QuickPick, label: string, ticks: ReadonlySet<string>): HTMLButtonElement => {
    const which = picked(rows, pick),
      on = which.length > 0 && which.every(id => ticks.has(id)),
      button = make('button', '', label + ' ' + which.length);
    button.disabled = !which.length;
    if (pick !== 'all') button.title = '操作中の機体は入りません';
    button.setAttribute('aria-pressed', String(on));
    button.onclick = () => {
      // Pressed again it lets go of them.
      const next = new Set(ticks);
      for (const id of which)
        if (on) next.delete(id);
        else next.add(id);
      chosen = next;
      last = null;
      show();
      cleaning
        .querySelectorAll<HTMLElement>('.stationPicks button')
        [QUICK_PICKS.findIndex(([p]) => p === pick)]?.focus();
    };
    return button;
  };
  const stopChoosing = () => {
    chosen = null;
    show();
    many.focus();
  };
  many.onclick = () => {
    chosen = new Set();
    last = null;
    show();
    cleaning.querySelector<HTMLElement>('.stationPicks button:not(:disabled)')?.focus();
  };
  // From one of them to the next.
  holding.onclick = () => {
    const next = cycleSelection(
      rows.filter(r => r.holds).map(r => r.id),
      selected,
      1
    );
    if (next) choose(next, true);
  };
  search.oninput = () => {
    query = search.value;
    showMap();
    showList();
  };
  bodies.onchange = () => {
    if (bodies.value) look(bodies.value);
    bodies.blur();
  };
  whole.onclick = () => look('system');
  nearer.onclick = () => map.zoom(1);
  farther.onclick = () => map.zoom(-1);
  back.onclick = () => leave();
  // ── The sheet on an upright phone: a strip, half of the screen, or all of it; pulled by its grip or pressed ──
  const heights = () => {
      const all = root.clientHeight - head.offsetHeight;
      return {low: grip.offsetHeight + (chosen ? cleaning : bar).offsetHeight, half: all * 0.58, tall: all};
    },
    setSheet = (to: 'low' | 'half' | 'tall') => {
      root.dataset.sheet = to;
      root.style.setProperty('--sheet', Math.round(heights()[to]) + 'px');
      grip.setAttribute('aria-label', to === 'tall' ? '一覧をせまくする' : '一覧を広げる');
    },
    upright = matchMedia('(orientation:portrait) and (max-width:700px)');
  let pulled: {from: number; height: number; moved: boolean} | null = null;
  grip.addEventListener('pointerdown', e => {
    pulled = {from: e.clientY, height: side.offsetHeight, moved: false};
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', e => {
    if (!pulled) return;
    const up = pulled.from - e.clientY;
    pulled.moved ||= Math.abs(up) > 6;
    if (!pulled.moved) return;
    const {low, tall} = heights();
    root.style.setProperty('--sheet', Math.max(low, Math.min(tall, pulled.height + up)) + 'px');
  });
  grip.addEventListener('pointercancel', () => {
    pulled = null;
    setSheet('half');
  });
  grip.addEventListener('pointerup', e => {
    const up = pulled?.moved ? pulled.from - e.clientY : 0,
      now = side.offsetHeight,
      {low, half, tall} = heights();
    if (!pulled?.moved) return;
    // On to the next place in the direction of the pull, once it is more than a twitch.
    if (up > 30) setSheet(now > half + 10 ? 'tall' : 'half');
    else if (up < -30) setSheet(now < half - 10 ? 'low' : 'half');
    else setSheet(Math.abs(now - low) < 60 ? 'low' : Math.abs(now - tall) < 60 ? 'tall' : 'half');
  });
  grip.onclick = () => {
    const pull = pulled?.moved;
    pulled = null;
    if (!pull) setSheet(root.dataset.sheet === 'half' ? 'tall' : 'half');
  };
  addEventListener('resize', () => {
    if (root.hidden) return;
    const {sheet} = root.dataset;
    setSheet(sheet === 'low' || sheet === 'tall' ? sheet : 'half');
    placePencil();
  });
  // The mouse leaves the keys to the map: the focus it puts on a button would keep Tab and the arrows from it.
  root.addEventListener('click', e => {
    if (e.detail > 0 && e.target instanceof Element) {
      const button = e.target.closest('button');
      if (button && !button.closest('.nameField')) button.blur();
    }
  });

  // ── The keyboard ──
  const onKey = (e: KeyboardEvent) => {
    if (root.hidden || $('#modal', 'dialog').open || document.body.dataset.transit) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement,
      free = onNothing(e.target);
    if (e.code === 'Escape') {
      // (A name being typed answers by itself.)
      if (e.target instanceof HTMLInputElement && e.target !== search) return;
      e.preventDefault();
      if (!choices.hidden) {
        choices.hidden = true;
        map.draw();
      } else if (e.target === search && query) {
        search.value = query = '';
        show();
      } else if (chosen) stopChoosing();
      else if (!free && e.target instanceof HTMLElement) e.target.blur();
      else leave();
      return;
    }
    if (typing) return;
    if (e.code === 'Tab' && free) {
      e.preventDefault();
      if (e.repeat) return;
      const stop = map.round(e.shiftKey ? -1 : 1),
        row = rows.find(r => craftStop(r.id) === stop);
      if (row) choose(row.id);
      else {
        tellFocus();
        showGroup(stop);
      }
      return;
    }
    if (['Enter', 'NumpadEnter'].includes(e.code) && free) {
      e.preventDefault();
      (
        list.querySelector<HTMLElement>('.stationRow.open .stationActions .primary') ??
        list.querySelector<HTMLElement>('.stationPick')
      )?.focus();
      return;
    }
    if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      const id = cycleSelection(order, selected, e.key === ']' ? 1 : -1);
      if (id) choose(id, true);
      return;
    }
    // In the list the arrows go from craft to craft, elsewhere they turn the map.
    if (!free && ['ArrowUp', 'ArrowDown'].includes(e.code)) {
      const stops = [...list.querySelectorAll<HTMLElement>('button:not(:disabled)')],
        at = stops.findIndex(s => s === e.target);
      if (at >= 0) {
        e.preventDefault();
        stops[at + (e.code === 'ArrowDown' ? 1 : -1)]?.focus();
        return;
      }
    }
    if (isCameraKey(e.code)) {
      e.preventDefault();
      map.key(e.code, true);
    }
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', e => map.key(e.code, false));
  addEventListener('blur', () => map.releaseKeys());

  const close = () => {
    root.hidden = true;
    state.atStation = false;
    document.body.classList.remove('at-station');
    map.releaseKeys();
    choices.hidden = true;
    chosen = null;
  };
  const leave = () => {
    close();
    document.title = 'Nemonaut · 宇宙センター';
    $('#spaceCenter', 'section').hidden = false;
    state.centerView?.resize();
    hooks.refreshCenter();
    $('#centerTracking', 'button').focus({preventScroll: true});
  };
  return {
    open(focusId) {
      selected = null;
      unfolded = new Set();
      search.value = query = '';
      chosen = null;
      read();
      const row = rows.find(r => r.id === focusId || r.anchorPartId === focusId);
      selected = (row ?? rows.find(r => r.active) ?? rows.at(0))?.id ?? null;
      if (row && isDebris(row)) unfolded.add(row.bodyId);
      root.hidden = false;
      state.atStation = true;
      document.body.classList.add('at-station');
      $('#spaceCenter', 'section').hidden = true;
      document.title = 'Nemonaut · 追跡施設';
      setSheet('half');
      show();
      if (row) map.select(row.id, true);
      else look(rowOf(selected)?.bodyId ?? 'planet');
      tellFocus();
      reveal();
    },
    close
  };
}
