// Esc in flight: the flight stands still and the ways on lie in the middle of the screen, as in KSP. The way back to the
// hall comes with the world as it was before the departure (launch-ui.ts requestRevert). No import-time side effects.
import {state} from './app-state.js';
import {backWay} from './blast-aftermath.js';
import {flightPanels} from './flight-panels.js';
import {
  canRestart,
  downWhole,
  requestLeaveFlight,
  requestRecovery,
  requestRestart,
  requestRevert
} from './launch-ui.js';
import {leftBehind} from './let-go.js';
import {formatDuration} from './orbit-plan.js';
import {isGone} from './gone.js';
import {revertRefusal} from './test-flight.js';
import {$, showModal} from './ui-common.js';

/** The words of the way back, for every place that offers it. */
export const REVERT = '組立棟へ戻って変える（届いた記録は残ります）';
export const KEEP = '機体をここに残して戻る';
export const RECOVER = '機体を回収して戻る';
interface Way {
  id: string;
  label: string;
  /** What it does to this flight. */
  about: string;
  run: () => void;
  /** Why it cannot be had now. */
  refused?: string;
}
function ways(): Way[] {
  const f = state.flight,
    practice = !!state.practiceSession,
    refused = revertRefusal(f, state.lastLaunch),
    ago = f ? 'T+ ' + formatDuration(f.time) : '';
  const list: Way[] = [];
  // A practice is thrown away by leaving it: there is one way to the hall, and nothing that could stay.
  if (!practice && f && downWhole(f))
    list.push({
      id: 'menuRecover',
      label: RECOVER,
      about: 'ぶじに降りた機体を引きとります。滑走路や発射台も空きます',
      run: () => requestRecovery()
    });
  if (practice)
    list.push({
      id: 'menuLeave',
      label: '練習を終えて組立棟へ',
      about: '通常の世界と、出発の前の設計にもどります',
      run: () => requestLeaveFlight()
    });
  else
    list.push({
      id: 'menuRevert',
      label: REVERT,
      about:
        refused || '作った機体の設計はそのまま残ります。消えるのは、飛ばしたこの1機（' + ago + '）だけです',
      run: () => requestRevert(),
      refused
    });
  list.push({
    id: 'menuRestart',
    label: '発射前からやり直す',
    about: refused || '同じ機体で、出発の直前からもう一度',
    run: () => requestRestart(),
    refused
  });
  const undo = backWay();
  if (undo) list.push({id: 'menuBeforeBlast', ...undo});
  if (!practice)
    list.push({
      id: 'menuKeep',
      label: f && isGone(f) ? '組立棟へ' : KEEP,
      about:
        f && isGone(f)
          ? '機体はもうありません。時間はもどしません'
          : '機体はいまの場所に残り、追跡施設から続けられます',
      // (That a craft is lost without its pilot is asked first, as from the flight's own menu.)
      run: () => (f && leftBehind(f)?.urgent ? $('#back', 'button').click() : requestLeaveFlight())
    });
  list.push({
    id: 'menuCenter',
    label: '宇宙センターへ',
    about: practice
      ? '練習はここで終わります'
      : f && isGone(f)
        ? '機体はもうありません。時間はもどしません'
        : '機体はいまの場所に残ります',
    run: () => $('#toCenter', 'button').click()
  });
  return list;
}
export function openFlightMenu(): void {
  const modal = $('#modal', 'dialog');
  if (!state.flight || modal.open) return;
  const {flightPause} = flightPanels();
  showModal('');
  const body = $('#modalBody', 'div'),
    title = document.createElement('h2'),
    list = document.createElement('div'),
    go = document.createElement('button');
  list.id = 'flightWays';
  title.textContent = '一時停止';
  go.className = 'primary';
  go.id = 'menuContinue';
  go.textContent = '続ける';
  go.onclick = () => {
    modal.close();
    if (flightPause.paused) flightPause.set(false);
  };
  list.append(go);
  for (const way of ways()) {
    const button = document.createElement('button'),
      about = document.createElement('small');
    button.id = way.id;
    button.textContent = way.label;
    about.textContent = way.about;
    button.disabled = !!way.refused;
    button.append(about);
    button.onclick = () => {
      modal.close();
      way.run();
    };
    list.append(button);
  }
  body.append(title, list);
  flightPause.hold(true);
  modal.addEventListener('close', () => flightPause.hold(false), {once: true});
  go.focus();
}
/** The way back in the flight's own menu, under the pause and beside the result of a flight. */
export function revertButton(id: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.textContent = REVERT;
  button.title = '作った機体の設計はそのまま残ります。消えるのは、飛ばしたこの1機だけです';
  button.onclick = () => requestRevert(button);
  return button;
}
/** A practice has its own way back, and a flight whose world before is gone has none. */
export const canRevert = (): boolean => !state.practiceSession && canRestart(state.flight);
