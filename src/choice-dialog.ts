// A question with a few answers in the common dialog (ui-common.ts showModal): a title, plain lines and
// one button per answer. Closing the dialog (×, Esc) answers nothing. Plain structure from existing
// classes; the look belongs to style.css.
import {$, showModal} from './ui-common.js';
export interface Choice {
  label: string;
  /** The answer the dialog suggests. */
  primary?: boolean;
  danger?: boolean;
  run?: () => void;
}
export function askChoice(title: string, lines: readonly string[], choices: readonly Choice[]): void {
  showModal('');
  const body = $('#modalBody', 'div'),
    heading = document.createElement('h2'),
    actions = document.createElement('div');
  heading.textContent = title;
  body.append(heading);
  for (const line of lines) {
    const p = document.createElement('p');
    p.textContent = line;
    body.append(p);
  }
  actions.className = 'choiceActions';
  for (const choice of choices) {
    const b = document.createElement('button');
    b.textContent = choice.label;
    if (choice.primary) b.className = 'primary';
    if (choice.danger) b.className = 'danger';
    b.onclick = () => {
      $('#modal', 'dialog').close();
      choice.run?.();
    };
    actions.append(b);
  }
  body.append(actions);
  actions.querySelector<HTMLButtonElement>('button.primary')?.focus();
}
