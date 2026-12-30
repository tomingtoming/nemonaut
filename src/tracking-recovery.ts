// Taking craft out of the parked world: recovery and clearing away with the question before, the undo after, and the
// result of the flight. Asked for in the tracking station (station-screen.ts), at a departure and after a flight.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {Vector3} from 'three';
import {referenceBody} from './celestial.js';
import {broughtHome} from './kompeito-ui.js';
import {noteSince} from './test-flight.js';
import {worldTrackingList, retireWorldVessels} from './world-operations.js';
import {cleanupDone, cleanupQuestion, namesLine, type Cleanup} from './cleanup-choice.js';
import type {RetireMode} from './vessel-recovery.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {metrics} from './metrics.js';
import {$, errorMessage, showModal} from './ui-common.js';
import {recoveryResult, type RecoveryResult} from './recovery-result.js';
/** The one question before many craft go: the numbers, and by name the one in control and the crewed ones. */
export function confirmCleanup(plan: Cleanup, where: string, after: () => void) {
  showModal(
    '<div class="eyebrow">MISSION OPERATIONS</div><h2 id="retireTitle"></h2><div id="retireNames"></div><p id="retireSummary">選んだ機体だけを飛行一覧から外します。保存設計と他の機体は保持します。直後にまとめて取り消せますが、再開・追加出発・再読込後は取り消せません。</p><div class="choiceActions"><button id="confirmRetire" class="danger">実行</button><button id="cancelRetire">戻る</button></div>'
  );
  $('#retireTitle', 'h2').textContent = cleanupQuestion(plan);
  // Those that are not in sight in the list are counted too.
  const places = document.createElement('p');
  places.textContent = where;
  $('#retireNames', 'div').append(places);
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
  $('#cancelRetire', 'button').onclick = () => $('#modal', 'dialog').close();
  run.onclick = () => {
    run.disabled = true;
    run.textContent = '片づけています…';
    // A hundred craft take a moment: the words are on screen first.
    requestAnimationFrame(() =>
      setTimeout(() => {
        try {
          retireAllParked(plan.items, cleanupDone(plan));
          hooks.refreshCenter();
          $('#modal', 'dialog').close();
          after();
        } catch (e) {
          $('#retireSummary', 'p').textContent = errorMessage(e);
          run.textContent = '実行';
          run.disabled = false;
        }
      })
    );
  };
}
/** What was taken away last and can still be brought back, in words; null when nothing can. */
export function recoveryUndo(): string | null {
  const undo = state.recoveryUndo;
  return undo && JSON.stringify(state.parkedWorld) === undo.after ? undo.message : null;
}
/** Brings it back. */
export function undoRecovery(): void {
  if (!state.recoveryUndo || recoveryUndo() === null) return;
  const after = state.parkedWorld;
  state.parkedWorld = structuredClone(state.recoveryUndo.before);
  if (!hooks.persistWorkspace()) {
    state.parkedWorld = after;
    return;
  }
  state.recoveryUndo = null;
  hooks.refreshCenter();
}
/** The question before one craft goes; `after`: it is gone. */
export function confirmRecovery(
  item: Pick<import('./world-operations.js').WorldTrackingRow, 'id' | 'name' | 'parts' | 'recovery'>,
  after: () => void
) {
  showModal(
    '<div class="eyebrow">MISSION OPERATIONS</div><h2 id="retireTitle"></h2><p id="retireSummary"></p><p>この機体だけを飛行一覧から外します。保存設計と他の機体は保持します。直後に取り消せますが、再開・追加出発・再読込後は取り消せません。</p><button id="confirmRetire">実行</button><button id="cancelRetire">戻る</button>'
  );
  $('#retireTitle', 'h2').textContent = item.recovery.recoverable ? '回収しますか？' : '片づけますか？';
  $('#retireSummary', 'p').textContent = item.name + ' · ' + item.parts + '部品 · ' + item.recovery.reason;
  $('#cancelRetire', 'button').onclick = () => $('#modal', 'dialog').close();
  $('#confirmRetire', 'button').onclick = () => {
    try {
      if (item.id === undefined) throw Error('機体の識別子がありません');
      const result = item.recovery.recoverable ? recoveredFlight(item.id) : null;
      retireParked(item.id, item.recovery.recoverable ? 'recover' : 'terminate');
      hooks.refreshCenter();
      if (result) showRecovery(result);
      else $('#modal', 'dialog').close();
      after();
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
  for (const {id} of items)
    noteSince(
      state.lastLaunch,
      before.vessels.find(v => v.vesselId === id)?.parts ?? [],
      'このあと別の機体を回収・片づけしたので、もう戻せません'
    );
  metrics.milestones(result.world.history.slice(world.history.length));
  // (Only at home: a craft may be recovered from the Moon as well.)
  const grains = items
    .map((item, i) =>
      item.mode === 'recover' && result.removed[i].bodyId === 'planet'
        ? broughtHome(before.vessels.find(v => v.vesselId === item.id)?.parts ?? [])
        : null
    )
    .find(line => line);
  const message =
    grains ??
    said ??
    result.removed[0].name + (items[0].mode === 'recover' ? ' を回収しました' : ' を片づけました');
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
    const result = recoveryResult(vessel, world.universalTime, world.history, localStorage),
      grains = referenceBody(new Vector3(...vessel.pos), world.universalTime).id === 'planet';
    return result && {...result, brought: grains ? broughtHome(vessel.parts) : null};
  } catch {
    // The result is a word of thanks: whatever is wrong with it must not hold up the recovery.
    return null;
  }
}
/** The result of a flight whose craft has just been recovered. */
export function showRecovery(result: RecoveryResult): void {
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
  const brought = document.createElement('p');
  brought.className = 'broughtHome';
  brought.textContent = result.brought ?? '';
  brought.hidden = !result.brought;
  actions.className = 'choiceActions';
  close.className = 'primary';
  close.textContent = 'とじる';
  close.onclick = () => $('#modal', 'dialog').close();
  actions.append(close);
  body.append(band, title, deed, brought, table(result.steps), table(result.figures), actions);
  // The name comes first: on a low screen the button lies under it.
  close.focus({preventScroll: true});
}
/** Whether this craft of the parked world stands or floats still and whole, so that it can be recovered. */
export const canRecoverParked = (id: string): boolean =>
  worldTrackingList(state.parkedWorld).some(row => row.id === id && row.recovery.recoverable);
