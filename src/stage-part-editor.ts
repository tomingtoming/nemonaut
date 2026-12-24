// What the stage box adds for a first-timer (ksp-layout.ts calls these): a word under each stage icon,
// and, for the part selected in the workshop, two buttons that move it (with its symmetric copies) one
// stage earlier or later. Plain structure from existing classes; the look belongs to style.css.
import type {PartShape} from './shape.js';
import {spec, type PartType} from './catalog.js';
import {partName} from './shape-names.js';
const captions = {engine: '点火', separate: '分離', chute: '傘'};
/** The word under a stage icon. */
export function stageActionCaption(kind: keyof typeof captions): HTMLElement {
  const caption = document.createElement('small');
  caption.textContent = captions[kind];
  return caption;
}
/** The row that moves the selected part to the stage before or after `stage`. */
export function stagePartEditor(
  parts: readonly {id: string; type: PartType; shape: PartShape | undefined; symmetryGroup?: string | null}[],
  id: string,
  stage: number,
  onStagePart: (ids: readonly string[], stage: number) => void,
  onStageInsert: ((ids: readonly string[], at: number) => void) | null = null
): HTMLElement {
  const part = parts.find(p => p.id === id);
  if (!part) throw Error('段の部品が見つかりません: ' + id);
  const ids = part.symmetryGroup
      ? parts.filter(p => p.symmetryGroup === part.symmetryGroup).map(p => p.id)
      : [id],
    copies = ids.length,
    editor = document.createElement('div'),
    name = document.createElement('small');
  editor.className = 'stagePartEdit';
  editor.setAttribute('role', 'group');
  editor.setAttribute('aria-label', '選んだ部品の段を変える');
  name.textContent = partName(part) + (copies > 1 ? ' ×' + copies : '');
  editor.append(name);
  for (const [direction, label, title] of [
    [1, '↑ あとで', '選んだ部品を、ひとつあとの段へ移す'],
    [-1, '↓ さきに', '選んだ部品を、ひとつさきの段へ移す']
  ] as const) {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.dataset.stageStep = String(direction);
    b.disabled = stage + direction < 0 || stage + direction > 9;
    b.onclick = () => onStagePart([id], stage + direction);
    editor.append(b);
  }
  if (onStageInsert) {
    const b = document.createElement('button');
    b.textContent = '＋ 新しい段';
    b.title = '選んだ部品だけの段を、この段のすぐあとに作る';
    b.setAttribute('aria-label', b.title);
    b.onclick = () => onStageInsert(ids, stage + 1);
    editor.append(b);
  }
  return editor;
}
