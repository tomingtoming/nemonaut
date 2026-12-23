// The shelf under the part library: sub-assemblies kept with a picture and a name in this browser, to be put
// on any craft again. Stored apart from the game save; what is read back is checked part by part as a craft
// file is, and an entry that fails is left out. app.ts calls mountShelf after the catalogue.
import * as T from 'three';
import {storageKey} from './app-id.js';
import type {PartBranch} from './assembly-branch.js';
import {PARTS} from './catalog.js';
import {MAX_SHELF_LENGTH, SHELF_LIMIT, readShelf, type ShelfItem} from './part-shelf-store.js';
import {partModels} from './part-ghost.js';
import {randomId} from './random-id.js';
import {sceneCore} from './scene.js';
import {state} from './app-state.js';
import {$, errorMessage, notify} from './ui-common.js';
import {carryBranch, dragOut} from './workshop-place.js';

const KEY = storageKey('shelf-v1'),
  PICTURE = {width: 240, height: 160};
let items: ShelfItem[] = [];
function store(next: ShelfItem[]) {
  const text = JSON.stringify(next);
  if (text.length > MAX_SHELF_LENGTH) throw Error('棚がいっぱいです。使わないものを棚から消してください');
  localStorage.setItem(KEY, text);
  items = next;
  render();
}
/** A picture of a sub-assembly on its own, drawn with the main view's renderer into a small sheet. */
function picture(branch: PartBranch): string {
  const {renderer, scene} = sceneCore(),
    {width, height} = PICTURE,
    target = new T.WebGLRenderTarget(width * 2, height * 2, {samples: 4}),
    stage = new T.Scene(),
    model = partModels(branch.parts),
    camera = new T.PerspectiveCamera(28, width / height, 0.05, 500),
    key = new T.DirectionalLight('#fff3e0', 1.6),
    rim = new T.DirectionalLight('#9fd0ff', 1.2),
    before = renderer.getRenderTarget(),
    bytes = new Uint8Array(width * 2 * height * 2 * 4);
  stage.environment = scene.environment;
  stage.environmentIntensity = 0.9;
  key.position.set(5, 7, 4);
  rim.position.set(-5, 4, -6);
  stage.add(model, key, rim, new T.HemisphereLight('#e4f0ff', '#56616c', 0.4));
  const box = new T.Box3().setFromObject(model),
    centre = box.getCenter(new T.Vector3()),
    radius = box.getSize(new T.Vector3()).length() / 2;
  camera.position
    .set(1, 0.45, 1.25)
    .setLength((radius / Math.sin(T.MathUtils.degToRad(14))) * 0.95)
    .add(centre);
  camera.lookAt(centre);
  const clear = renderer.getClearColor(new T.Color()),
    alpha = renderer.getClearAlpha(),
    shadows = renderer.shadowMap.autoUpdate;
  try {
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor('#000', 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(stage, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width * 2, height * 2, bytes);
  } finally {
    renderer.setRenderTarget(before);
    renderer.setClearColor(clear, alpha);
    renderer.shadowMap.autoUpdate = shadows;
    target.dispose();
  }
  const large = document.createElement('canvas'),
    sheet = document.createElement('canvas');
  large.width = width * 2;
  large.height = height * 2;
  sheet.width = width;
  sheet.height = height;
  const pen = large.getContext('2d'),
    out = sheet.getContext('2d');
  if (!pen || !out) return '';
  const image = pen.createImageData(width * 2, height * 2),
    row = width * 2 * 4;
  // Bottom row first, linear light: turned over and encoded for the screen.
  for (let y = 0; y < height * 2; y++)
    for (let x = 0; x < row; x += 4) {
      const from = (height * 2 - 1 - y) * row + x,
        to = y * row + x;
      for (let c = 0; c < 3; c++) image.data[to + c] = 255 * (bytes[from + c] / 255) ** (1 / 2.2);
      image.data[to + 3] = bytes[from + 3];
    }
  pen.putImageData(image, 0, 0);
  const glow = out.createRadialGradient(width / 2, height * 0.45, 4, width / 2, height / 2, width * 0.6);
  glow.addColorStop(0, '#3d5560');
  glow.addColorStop(1, '#141f26');
  out.fillStyle = glow;
  out.fillRect(0, 0, width, height);
  out.imageSmoothingQuality = 'high';
  out.drawImage(large, 0, 0, width, height);
  return sheet.toDataURL('image/jpeg', 0.82);
}
/** Keeps a sub-assembly: its root's name and part count name it until the player renames it. */
export function shelve(branch: PartBranch): void {
  try {
    if (items.length >= SHELF_LIMIT) throw Error('棚がいっぱいです。使わないものを棚から消してください');
    const root = branch.parts.find(p => p.id === branch.rootId);
    if (!root) throw Error('部品のまとまりが不正です');
    const name = PARTS[root.type].name + (branch.parts.length > 1 ? ' ほか' + (branch.parts.length - 1) : '');
    store([{id: randomId(), name, branch, picture: picture(branch)}, ...items]);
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
      take.setAttribute('aria-label', item.name + ' を手に取る');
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
      drop.setAttribute('aria-label', item.name + ' を棚から消す');
      drop.onclick = () => {
        const before = items;
        store(items.filter(i => i.id !== item.id));
        notify('棚から消しました：' + item.name);
        // Undo is for the craft: a second thought about the shelf has its own way back.
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'shelfBack';
        back.textContent = '「' + item.name + '」を棚に戻す';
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
