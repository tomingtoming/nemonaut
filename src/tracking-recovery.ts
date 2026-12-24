// Tracking station and vessel recovery: the tracking dialog with the
// map of the parked world's vessels, observation and control, recovery/termination with its undo.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {transit} from './transition-veil.js';
import {mountTrackingMap, TRACKING_COLORS} from './tracking-map.js';
import {selectWorldVessel, worldTrackingList, retireWorldVessels} from './world-operations.js';
import {
  QUICK_PICKS,
  cleanupCounts,
  cleanupDone,
  cleanupOf,
  cleanupQuestion,
  guarded,
  namesLine,
  picked,
  pressRow,
  type Cleanup
} from './cleanup-choice.js';
import type {RetireMode} from './vessel-recovery.js';
import {formatDuration} from './orbit-plan.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {nameField} from './name-field.js';
import {renameParked} from './craft-rename.js';
import {metrics} from './metrics.js';
import {$, errorMessage, showModal} from './ui-common.js';
import {recoveryResult, type RecoveryResult} from './recovery-result.js';
import {playerName} from './player-name.js';
function hasMapOrbit<R extends {position?: unknown; segments?: unknown}>(
  row: R
): row is R & {position: NonNullable<R['position']>; segments: NonNullable<R['segments']>} {
  return (
    row.position !== undefined && row.position !== null && row.segments !== undefined && row.segments !== null
  );
}
/** `chosen`: open for choosing what to clear away, with these craft ticked. */
export function openTracking(focusId: string | null = null, chosen: ReadonlySet<string> | null = null) {
  try {
    const rows = worldTrackingList(state.parkedWorld, {includeOrbit: true});
    if (!rows.every(hasMapOrbit)) throw Error('軌道図の位置情報がありません');
    showModal(
      '<div class="eyebrow">TRACKING STATION</div><h2>追跡施設</h2><p>機体を選んで操縦・観察を再開します。選択するまでは時間が停止しています。</p><div id="trackingMapHost"></div><div id="trackingRows"></div>'
    );
    $('#modal', 'dialog').classList.add('trackingDialog');
    const list = $('#trackingRows', 'div'),
      map = mountTrackingMap($('#trackingMapHost', 'div'), rows, id => {
        for (const row of list.querySelectorAll('article'))
          row.classList.toggle('selectedVessel', row.dataset.vessel === id);
      });
    appendRecoveryUndo(list);
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.textContent = '進行中の飛行はありません。VAB/SPHで機体を作って出発してください。';
      list.append(empty);
      return;
    }
    const choice = rows.length > 1 ? mountCleanup(list, rows) : null;
    for (const [index, item] of rows.entries()) {
      const row = document.createElement('article');
      row.className = 'facilityRow' + (index === 0 ? ' selectedVessel' : '');
      row.dataset.vessel = String(item.id);
      row.style.setProperty('--vessel-color', TRACKING_COLORS[index % TRACKING_COLORS.length]);
      const name = document.createElement('strong'),
        description = document.createElement('p');
      const field = nameField(
          (id, chosen) => {
            if (!renameParked(id, chosen)) return;
            const next = playerName(chosen);
            item.name = item.name.replace(item.vesselName, () => next);
            item.vesselName = next;
            showName();
            // The line under the map says it too.
            map.refresh();
          },
          {keepFocus: true}
        ),
        showName = () =>
          field.show(
            String(item.id),
            item.vesselName,
            index + 1 + '. ',
            item.name.slice(item.vesselName.length)
          );
      showName();
      name.append(field.element);
      // The card itself selects the vessel on the map (its buttons act on it).
      const select = () => {
        map.select(item.id);
        for (const other of list.querySelectorAll('article'))
          other.classList.toggle('selectedVessel', other === row);
      };
      row.addEventListener('click', e => {
        if (!(e.target instanceof Element && e.target.closest('button,input'))) select();
      });
      description.textContent =
        item.parts +
        '部品 · 高度 ' +
        (item.altitude / 1000).toFixed(2) +
        ' km · 軌道速度 ' +
        item.speed.toFixed(1) +
        ' m/s · 地表 ' +
        item.surfaceSpeed.toFixed(1) +
        ' m/s · T+ ' +
        item.time.toFixed(1) +
        's · ' +
        item.status;
      row.append(name, description);
      choice?.add(row, index);
      for (const burn of item.pendingBurns) {
        const note = document.createElement('p');
        note.textContent =
          burn.label +
          ' · UT ' +
          burn.time.toFixed(1) +
          ' s · ' +
          (burn.overdue
            ? '予定時刻を過ぎています。操縦を再開して再計画・削除を確認'
            : '噴射まで ' + formatDuration(burn.time - item.universalTime));
        row.append(note);
      }
      const actions = document.createElement('div');
      actions.className = 'facilityActions';
      row.append(actions);
      for (const [observe, label] of [
        [false, '操縦を再開'],
        [true, '観察を再開']
      ] as const) {
        const button = document.createElement('button');
        button.textContent = label;
        button.disabled = !observe && !item.controllable;
        // One primary action per vessel: fly it when it can be flown, watch it otherwise.
        if (observe !== item.controllable) button.className = 'primary';
        button.onclick = () => {
          try {
            const world = state.parkedWorld,
              id = item.id;
            if (!world) throw Error('保存された世界がありません');
            if (id === undefined) throw Error('機体の識別子がありません');
            const selection = selectWorldVessel(world, id, {observe});
            void transit(
              observe ? '機体の観察を再開しています…' : '飛行を再開しています…',
              () => {
                try {
                  $('#modal', 'dialog').close();
                  hooks.resumeFromCenter(selection);
                } catch (e) {
                  $('#centerNotice', 'p').textContent = errorMessage(e);
                }
              },
              button
            );
          } catch (e) {
            $('#centerNotice', 'p').textContent = errorMessage(e);
          }
        };
        actions.append(button);
      }
      const retire = document.createElement('button');
      retire.textContent = item.recovery.action;
      retire.onclick = () => confirmRecovery(item);
      actions.append(retire);
      list.append(row);
      if (item.id === focusId || item.anchorPartId === focusId) {
        select();
        row.scrollIntoView({block: 'center'});
      }
    }
    if (chosen) choice?.open(chosen);
  } catch (e) {
    $('#centerNotice', 'p').textContent = '追跡一覧を開けませんでした：' + errorMessage(e);
  }
}
type Rows = ReturnType<typeof worldTrackingList>;
/**
 * Clearing away many at once: the bar over the list that stays in sight, a tick on every row while craft are
 * chosen (the whole row is pressed for it), and the quick picks.
 */
function mountCleanup(list: HTMLElement, rows: Rows) {
  const ids = rows.map(r => String(r.id)),
    boxes: HTMLInputElement[] = [],
    bar = document.createElement('div'),
    start = document.createElement('button'),
    count = document.createElement('b'),
    go = document.createElement('button'),
    stop = document.createElement('button'),
    picks = document.createElement('div');
  let chosen = new Set<string>(),
    last: number | null = null;
  bar.className = 'cleanupBar';
  start.type = go.type = stop.type = 'button';
  start.className = 'cleanupStart';
  start.textContent = 'まとめて片づける';
  start.title = '回収や片づけを、選んだ機体にいちどに行います';
  count.setAttribute('role', 'status');
  go.className = 'primary';
  stop.textContent = 'やめる';
  picks.className = 'cleanupPicks';
  picks.setAttribute('role', 'group');
  picks.setAttribute('aria-label', 'まとめて選ぶ');
  const quick = QUICK_PICKS.map(([pick, label]) => {
      const button = document.createElement('button'),
        which = picked(rows, pick);
      button.type = 'button';
      button.textContent = label + ' ' + which.length;
      button.disabled = !which.length;
      if (pick !== 'all') button.title = '操作中の機体は入りません';
      button.onclick = () => {
        // Pressed again it lets go of them.
        const on = !which.every(id => chosen.has(id));
        for (const id of which) {
          if (on) chosen.add(id);
          else chosen.delete(id);
        }
        last = null;
        show();
      };
      picks.append(button);
      return {button, which};
    }),
    none = document.createElement('button');
  none.type = 'button';
  none.textContent = '選択をはずす';
  none.onclick = () => {
    chosen.clear();
    last = null;
    show();
  };
  picks.append(none);
  bar.append(start, count, go, stop, picks);
  list.append(bar);
  const show = () => {
    const plan = cleanupOf(rows, chosen),
      open = list.classList.contains('choosing');
    start.hidden = open;
    count.hidden = go.hidden = stop.hidden = picks.hidden = !open;
    count.textContent = plan.items.length ? plan.items.length + '機を選択' : '機体を選んでください';
    go.textContent = cleanupCounts(plan) || '片づける';
    go.disabled = !plan.items.length;
    none.disabled = !plan.items.length;
    for (const {button, which} of quick)
      button.setAttribute('aria-pressed', String(which.length > 0 && which.every(id => chosen.has(id))));
    for (const [i, box] of boxes.entries()) {
      box.checked = chosen.has(ids[i]);
      box.closest('article')?.classList.toggle('chosen', box.checked);
    }
  };
  const open = (with_: Iterable<string> = []) => {
    chosen = new Set([...with_].filter(id => ids.includes(id)));
    last = null;
    list.classList.add('choosing');
    show();
    // Upright on a phone the list lies under the map.
    if (document.body.classList.contains('touch')) bar.scrollIntoView({block: 'start'});
  };
  start.onclick = () => {
    open();
    quick.find(q => !q.button.disabled)?.button.focus();
  };
  stop.onclick = () => {
    list.classList.remove('choosing');
    show();
    start.focus();
  };
  go.onclick = () => confirmCleanup(cleanupOf(rows, chosen), chosen);
  show();
  return {
    open,
    add(row: HTMLElement, index: number) {
      const item = rows[index],
        box = document.createElement('input'),
        tags = document.createElement('small');
      box.type = 'checkbox';
      box.className = 'cleanupTick';
      box.setAttribute('aria-label', item.name + ' を選ぶ');
      boxes[index] = box;
      row.prepend(box);
      if (guarded(item)) {
        tags.className = 'cleanupTag';
        tags.textContent = [item.active ? '操作中' : '', item.crewed ? '有人' : '']
          .filter(Boolean)
          .join(' · ');
        row.append(tags);
      }
      // While craft are chosen the whole row is the tick: neither its name nor the map answers.
      row.addEventListener(
        'click',
        e => {
          if (!list.classList.contains('choosing')) return;
          e.stopPropagation();
          if (e.target !== box) e.preventDefault();
          const on = e.target === box ? box.checked : !box.checked;
          chosen = pressRow(chosen, ids, index, on, e.shiftKey ? last : null);
          last = index;
          show();
        },
        true
      );
    }
  };
}
/** The one question before many craft go: the numbers, and by name the one in control and the crewed ones. */
function confirmCleanup(plan: Cleanup, chosen: ReadonlySet<string>) {
  showModal(
    '<div class="eyebrow">MISSION OPERATIONS</div><h2 id="retireTitle"></h2><div id="retireNames"></div><p id="retireSummary">選んだ機体だけを飛行一覧から外します。保存設計と他の機体は保持します。直後にまとめて取り消せますが、再開・追加出発・再読込後は取り消せません。</p><div class="choiceActions"><button id="confirmRetire" class="danger">実行</button><button id="cancelRetire">戻る</button></div>'
  );
  $('#retireTitle', 'h2').textContent = cleanupQuestion(plan);
  for (const [label, names] of [
    ['操作中の機体', plan.active],
    ['有人の機体', plan.crewed]
  ] as const) {
    if (!names.length) continue;
    const line = document.createElement('p');
    line.className = 'cleanupNames';
    line.textContent = namesLine(label, names);
    $('#retireNames', 'div').append(line);
  }
  const run = $('#confirmRetire', 'button');
  $('#cancelRetire', 'button').onclick = () => openTracking(null, chosen);
  run.onclick = () => {
    run.disabled = true;
    run.textContent = '片づけています…';
    // A hundred craft take a moment: the words are on screen first.
    requestAnimationFrame(() =>
      setTimeout(() => {
        try {
          retireAllParked(plan.items, cleanupDone(plan));
          hooks.refreshCenter();
          openTracking();
        } catch (e) {
          $('#retireSummary', 'p').textContent = errorMessage(e);
          run.textContent = '実行';
          run.disabled = false;
        }
      })
    );
  };
}
function appendRecoveryUndo(list: HTMLElement) {
  if (!state.recoveryUndo || JSON.stringify(state.parkedWorld) !== state.recoveryUndo.after) return;
  const text = document.createElement('p'),
    button = document.createElement('button');
  text.setAttribute('role', 'status');
  text.textContent = state.recoveryUndo.message + '。再開・追加出発・再読込するまでは取り消せます。';
  button.textContent = '直前の回収・片づけを取り消す';
  button.onclick = () => {
    if (!state.recoveryUndo || JSON.stringify(state.parkedWorld) !== state.recoveryUndo.after) return;
    const after = state.parkedWorld;
    state.parkedWorld = structuredClone(state.recoveryUndo.before);
    if (!hooks.persistWorkspace()) {
      state.parkedWorld = after;
      return;
    }
    state.recoveryUndo = null;
    hooks.refreshCenter();
    openTracking();
  };
  list.append(text, button);
}
function confirmRecovery(item: import('./world-operations.js').WorldTrackingRow) {
  showModal(
    '<div class="eyebrow">MISSION OPERATIONS</div><h2 id="retireTitle"></h2><p id="retireSummary"></p><p>この機体だけを飛行一覧から外します。保存設計と他の機体は保持します。直後に取り消せますが、再開・追加出発・再読込後は取り消せません。</p><button id="confirmRetire">実行</button><button id="cancelRetire">戻る</button>'
  );
  $('#retireTitle', 'h2').textContent = item.recovery.recoverable ? '回収しますか？' : '片づけますか？';
  $('#retireSummary', 'p').textContent = item.name + ' · ' + item.parts + '部品 · ' + item.recovery.reason;
  $('#cancelRetire', 'button').onclick = () => openTracking();
  $('#confirmRetire', 'button').onclick = () => {
    try {
      if (item.id === undefined) throw Error('機体の識別子がありません');
      const result = item.recovery.recoverable ? recoveredFlight(item.id) : null;
      retireParked(item.id, item.recovery.recoverable ? 'recover' : 'terminate');
      hooks.refreshCenter();
      if (result) showRecovery(result, true);
      else openTracking();
    } catch (e) {
      $('#retireSummary', 'p').textContent = errorMessage(e);
    }
  };
}
/**
 * Takes craft out of the parked world in one step, each with its entry in the operations record, saves the
 * world once and keeps what undoes all of it. Returns what was done, for a message; throws and leaves
 * everything as it was when it cannot.
 */
export function retireAllParked(items: readonly {id: string; mode: RetireMode}[], said?: string): string {
  const world = state.parkedWorld;
  if (!world) throw Error('保存された世界がありません');
  const before = structuredClone(world),
    result = retireWorldVessels(world, items);
  state.parkedWorld = result.world;
  if (!hooks.persistWorkspace()) {
    state.parkedWorld = before;
    throw Error('保存できなかったため機体を保持しました');
  }
  metrics.milestones(result.world.history.slice(world.history.length));
  const message =
    said ?? result.removed[0].name + (items[0].mode === 'recover' ? ' を回収しました' : ' を片づけました');
  state.recoveryUndo = {before, after: JSON.stringify(state.parkedWorld), message};
  return message;
}
/** One craft of them. */
export const retireParked = (id: string, mode: RetireMode): string => retireAllParked([{id, mode}]);
/** What a craft of the parked world brings home when it is recovered now; null when that is no more than a line. */
export function recoveredFlight(id: string): RecoveryResult | null {
  const world = state.parkedWorld,
    vessel = world?.vessels.find(v => v.vesselId === id);
  if (!world || !vessel) return null;
  try {
    return recoveryResult(vessel, world.universalTime, world.history, localStorage);
  } catch {
    // The result is a word of thanks: whatever is wrong with it must not hold up the recovery.
    return null;
  }
}
/** The result of a flight whose craft has just been recovered. `tracking`: asked for in the tracking station. */
export function showRecovery(result: RecoveryResult, tracking = false): void {
  showModal('');
  const body = $('#modalBody', 'div'),
    band = document.createElement('div'),
    title = document.createElement('h2'),
    deed = document.createElement('p'),
    actions = document.createElement('div'),
    close = document.createElement('button'),
    table = (rows: RecoveryResult['steps']) => {
      const list = document.createElement('dl');
      list.className = 'recoveryRows';
      for (const [label, value] of rows) {
        const term = document.createElement('dt'),
          data = document.createElement('dd');
        term.textContent = label;
        data.textContent = value;
        list.append(term, data);
      }
      return list;
    };
  band.className = 'eyebrow';
  band.textContent = '回収完了';
  title.textContent = result.name;
  deed.className = 'recoveryDeed';
  deed.textContent = result.deed;
  actions.className = 'choiceActions';
  close.className = 'primary';
  close.textContent = 'とじる';
  close.onclick = () => $('#modal', 'dialog').close();
  actions.append(close);
  if (tracking) {
    const back = document.createElement('button');
    back.textContent = '追跡施設へもどる';
    back.onclick = () => {
      $('#modal', 'dialog').close();
      openTracking();
    };
    actions.append(back);
  }
  body.append(band, title, deed, table(result.steps), table(result.figures), actions);
  // The name comes first: on a low screen the button lies under it.
  close.focus({preventScroll: true});
}
/** Whether this craft of the parked world stands or floats still and whole, so that it can be recovered. */
export const canRecoverParked = (id: string): boolean =>
  worldTrackingList(state.parkedWorld).some(row => row.id === id && row.recovery.recoverable);
