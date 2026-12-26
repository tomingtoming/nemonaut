// The shelf under the part library: sub-assemblies kept with a picture and a name in this browser, to be put
// on any craft again. Stored apart from the game save; what is read back is checked part by part as a craft
// file is, and an entry that fails is left out. app.ts calls mountShelf after the catalogue.
import {storageKey} from './app-id.js';
import type {PartBranch} from './assembly-branch.js';
import {spec} from './catalog.js';
import {partName} from './shape-names.js';
import {MAX_SHELF_LENGTH, SHELF_LIMIT, readShelf, type ShelfItem} from './part-shelf-store.js';
import {neverFlown} from './flown.js';
import {saveText} from './paint-save.js';
import {partsPicture} from './part-picture.js';
import {randomId} from './random-id.js';
import {state} from './app-state.js';
import {$, errorMessage, notify} from './ui-common.js';
import {carryBranch, dragOut} from './workshop-place.js';
import {playerName} from './player-name.js';

const KEY = storageKey('shelf-v1');
let items: ShelfItem[] = [];
function store(next: ShelfItem[]) {
  const text = saveText(next.map(i => ({...i, branch: {...i.branch, parts: neverFlown(i.branch.parts)}})));
  if (text.length > MAX_SHELF_LENGTH) throw Error('棚がいっぱいです。使わないものを棚から消してください');
  localStorage.setItem(KEY, text);
  items = next;
  render();
}
/** Keeps a sub-assembly: its root's name and part count name it until the player renames it. */
export async function shelve(branch: PartBranch): Promise<void> {
  try {
    if (items.length >= SHELF_LIMIT) throw Error('棚がいっぱいです。使わないものを棚から消してください');
    const root = branch.parts.find(p => p.id === branch.rootId);
    if (!root) throw Error('部品のまとまりが不正です');
    const name = partName(root) + (branch.parts.length > 1 ? ' ほか' + (branch.parts.length - 1) : '');
    // (Taken while it is on its way: kept first of all.)
    const kept = structuredClone(branch),
      picture = await partsPicture(kept.parts);
    store([{id: randomId(), name, branch: kept, picture}, ...items]);
    show(true);
    notify('棚にしまいました：' + name);
  } catch (e) {
    notify(errorMessage(e));
  }
}
let body: HTMLElement | null = null,
  head: HTMLButtonElement | null = null;
function show(open: boolean) {
  if (!body || !head) return;
  body.hidden = !open;
  head.setAttribute('aria-expanded', String(open));
}
function render() {
  if (!body || !head) return;
  const count = head.querySelector('b');
  if (count) count.textContent = String(items.length);
  document.getElementById('shelf')?.classList.toggle('empty', !items.length);
  if (!items.length) {
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.textContent = '機体から部品をつかんで、この一覧に放すと、付いている部品ごとしまっておけます。';
    body.replaceChildren(hint);
    return;
  }
  body.replaceChildren(
    ...items.map(item => {
      const card = document.createElement('article'),
        take = document.createElement('button'),
        image = document.createElement('img'),
        name = document.createElement('input'),
        drop = document.createElement('button');
      card.className = 'shelfCard';
      take.type = drop.type = 'button';
      take.className = 'shelfTake';
      take.title = 'クリックで手に取る（機体の上へ引き出してもよい）';
      take.setAttribute('aria-label', playerName(item.name) + ' を手に取る');
      if (item.picture) image.src = item.picture;
      image.alt = '';
      image.draggable = false;
      take.append(image);
      const carry = () => {
        if (!state.flight && !state.atCenter) carryBranch(item.branch);
      };
      take.onclick = carry;
      dragOut(take, carry);
      name.value = item.name;
      name.maxLength = 80;
      name.setAttribute('aria-label', '棚の部品の名前');
      name.onchange = () => {
        const next = name.value.trim() || item.name;
        try {
          store(items.map(i => (i.id === item.id ? {...i, name: next} : i)));
        } catch (e) {
          notify(errorMessage(e));
        }
      };
      drop.className = 'shelfDrop';
      drop.textContent = '×';
      drop.title = '棚から消す';
      drop.setAttribute('aria-label', playerName(item.name) + ' を棚から消す');
      drop.onclick = () => {
        const before = items;
        store(items.filter(i => i.id !== item.id));
        notify('棚から消しました：' + playerName(item.name));
        // Undo is for the craft: a second thought about the shelf has its own way back.
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'shelfBack';
        back.textContent = '「' + playerName(item.name) + '」を棚に戻す';
        back.onclick = () => store(before);
        body?.prepend(back);
      };
      card.append(take, name, drop);
      return card;
    })
  );
}
export function mountShelf(): void {
  const library = $('#library', 'aside'),
    shelf = document.createElement('section'),
    word = document.createElement('span');
  shelf.id = 'shelf';
  shelf.className = 'empty';
  shelf.setAttribute('aria-label', '部品の棚');
  head = document.createElement('button');
  head.type = 'button';
  head.className = 'shelfHead';
  word.textContent = '棚';
  head.append(word, document.createElement('b'));
  head.title = 'まとまりごとしまった部品';
  body = document.createElement('div');
  body.className = 'shelfBody';
  head.onclick = () => show(!!body?.hidden);
  shelf.append(head, body);
  library.append(shelf);
  try {
    items = readShelf(localStorage.getItem(KEY));
  } catch {
    items = [];
  }
  render();
  show(false);
}
