// The player's own drawing or photograph behind the craft, to build along: one for the side and one for the plan, each
// with its size, place and strength. The pictures are kept in this browser's own database and are never sent anywhere:
// nothing here talks to a server, and a saved or shared craft does not mention them. No import-time side effects.
import * as T from 'three';
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {
  REFERENCE_LIMITS,
  REFERENCE_SIDES,
  readReference,
  referenceAxes,
  referenceOver,
  squareOn,
  type Reference,
  type ReferenceSide
} from './reference-plane.js';
import {sceneCore} from './scene.js';
import {showing} from './hall-light.js';
import {notify} from './ui-common.js';
import {faceView} from './workshop-view.js';

const STORE = 'pictures',
  /** Longest side it is kept with (px). */
  LARGEST = 2048;
const titleOf = (side: ReferenceSide): string =>
  side === 'side' ? '横から' : state.bayMode === 'sph' ? '上から' : '正面から';
interface Sheet {
  mesh: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  aspect: number;
  set: Reference;
}
const sheets = new Map<ReferenceSide, Sheet>();
let group: T.Group | null = null;
/** What the photo leaves out. */
export const referenceSheets = (): T.Object3D | null => group;

// ── The browser's own database ───────────────────────────────────────────────────────────────────
const done = <V>(r: IDBRequest<V>): Promise<V> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? Error('IndexedDB'));
  });
async function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const open = indexedDB.open(storageKey('reference'), 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  return (await done(open)).transaction(STORE, mode).objectStore(STORE);
}
const settingsKey = (side: ReferenceSide) => storageKey('reference-' + side);
function keepSettings(side: ReferenceSide) {
  const sheet = sheets.get(side);
  try {
    if (sheet) localStorage.setItem(settingsKey(side), JSON.stringify(sheet.set));
    else localStorage.removeItem(settingsKey(side));
  } catch {
    // Kept for this visit only.
  }
}
function storedSettings(side: ReferenceSide): Reference | null {
  try {
    return readReference(JSON.parse(localStorage.getItem(settingsKey(side)) ?? 'null'));
  } catch {
    return null;
  }
}

// ── The sheets in the hall ───────────────────────────────────────────────────────────────────────
function remove(side: ReferenceSide) {
  const sheet = sheets.get(side);
  if (!sheet) return;
  sheet.mesh.removeFromParent();
  sheet.mesh.geometry.dispose();
  sheet.mesh.material.map?.dispose();
  sheet.mesh.material.dispose();
  sheets.delete(side);
}
/** The picture made no larger than needed, as a canvas; its data about place and camera stays behind. */
async function drawn(image: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(image),
    k = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height)),
    canvas = document.createElement('canvas'),
    pen = canvas.getContext('2d');
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  if (!pen) throw Error('canvas');
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}
function hang(side: ReferenceSide, canvas: HTMLCanvasElement) {
  const {scene, craftRoot} = sceneCore(),
    aspect = canvas.width / canvas.height,
    map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const before = sheets.get(side)?.set ?? storedSettings(side),
    mesh = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({map, transparent: true, depthWrite: false, side: T.DoubleSide, fog: false})
    );
  remove(side);
  if (!group) {
    group = new T.Group();
    scene.add(group);
  }
  group.add(mesh);
  sheets.set(side, {
    mesh,
    aspect,
    set: before ?? referenceOver(new T.Box3().setFromObject(craftRoot), side, state.bayMode === 'sph', aspect)
  });
}
const toViewer = new T.Vector3();
/** Every frame: where the sheets stand, and how strongly they show from where the camera is. */
export function updateReferences(): void {
  const here = !state.flight && !state.atCenter;
  if (here) recall();
  else if (panel) closeWindow();
  if (!group) return;
  group.visible = here && !showing();
  if (!group.visible) return;
  const {camera, controls} = sceneCore(),
    lying = state.bayMode === 'sph';
  toViewer.copy(camera.position).sub(controls.target).normalize();
  for (const [side, {mesh, aspect, set}] of sheets) {
    const [right, up, out] = referenceAxes(side, lying),
      share = squareOn(toViewer.dot(out)),
      {material} = mesh;
    mesh.visible = set.shown && share > 0.01;
    if (!mesh.visible) continue;
    mesh.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, out));
    mesh.position.set(0, 0, 0).addScaledVector(right, set.x).addScaledVector(up, set.y);
    mesh.scale.set(set.wide * (set.turned ? -1 : 1), set.wide / aspect, 1);
    material.opacity = set.seen * share;
    if (material.depthTest === set.over) {
      material.depthTest = !set.over;
      material.needsUpdate = true;
    }
    mesh.renderOrder = set.over ? 18 : 0;
  }
}

// ── The window ───────────────────────────────────────────────────────────────────────────────────
let panel: FloatingWindow | null = null,
  side: ReferenceSide = 'side',
  loaded: Promise<void> | null = null;
/** The pictures of earlier visits. */
const load = (): Promise<void> =>
  (loaded ??= (async () => {
    for (const s of REFERENCE_SIDES)
      try {
        const kept: unknown = await done((await store('readonly')).get(s));
        if (kept instanceof Blob && !sheets.has(s)) hang(s, await drawn(kept));
      } catch {
        // No database (a private window): pictures last as long as the page.
      }
  })());
async function take(file: Blob) {
  const to = side;
  let canvas: HTMLCanvasElement;
  try {
    canvas = await drawn(file);
  } catch {
    notify('この絵は開けませんでした（PNG・JPEG・WebPを選んでください）');
    return;
  }
  hang(to, canvas);
  keepSettings(to);
  fill();
  look();
  canvas.toBlob(
    image => {
      if (!image) return;
      store('readwrite')
        .then(s => done(s.put(image, to)))
        .catch(() => notify('絵はこのページを閉じるまで使えます（ブラウザに置けませんでした）'));
    },
    'image/webp',
    0.92
  );
}
function forget() {
  const from = side;
  remove(from);
  keepSettings(from);
  fill();
  store('readwrite')
    .then(s => done(s.delete(from)))
    .catch(() => undefined);
}
const look = () => faceView(side === 'side' ? 'side' : state.bayMode === 'sph' ? 'top' : 'front');
function fill() {
  if (!panel) return;
  const {content} = panel,
    sheet = sheets.get(side),
    tabs = document.createElement('div'),
    pick = document.createElement('button'),
    file = document.createElement('input'),
    note = document.createElement('p'),
    rows: HTMLElement[] = [];
  tabs.className = 'referenceTabs';
  for (const s of REFERENCE_SIDES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = titleOf(s);
    b.setAttribute('aria-pressed', String(s === side));
    b.onclick = () => {
      side = s;
      fill();
      look();
    };
    tabs.append(b);
  }
  file.type = 'file';
  file.accept = 'image/*';
  file.hidden = true;
  file.onchange = () => {
    const [chosen] = file.files ?? [];
    if (chosen) void take(chosen);
  };
  pick.type = 'button';
  pick.className = 'referencePick';
  pick.textContent = sheet ? '別の絵にする…' : '絵をえらぶ…';
  pick.onclick = () => file.click();
  note.textContent =
    '三面図や写真を機体のうしろに置き、なぞって作れます。絵はこのブラウザの中だけに置き、どこにも送りません。';
  if (sheet) {
    const {set} = sheet,
      changed = () => keepSettings(side);
    const slider = (
      label: string,
      [least, most]: readonly [number, number],
      step: number,
      read: () => number,
      write: (v: number) => void,
      unit: string,
      /** The slider's own scale: fine at its low end. */
      curve = false
    ) => {
      const row = document.createElement('label'),
        name = document.createElement('span'),
        input = document.createElement('input'),
        out = document.createElement('output'),
        to = (v: number) => (curve ? Math.log(v) : v),
        from = (v: number) => (curve ? Math.exp(v) : v),
        tell = () => {
          out.textContent = unit === '%' ? Math.round(read() * 100) + '%' : read().toFixed(2) + ' m';
        };
      name.textContent = label;
      input.type = 'range';
      input.min = String(to(least));
      input.max = String(to(most));
      input.step = curve ? '0.002' : String(step);
      input.value = String(to(read()));
      input.oninput = () => {
        write(T.MathUtils.clamp(Math.round(from(Number(input.value)) / step) * step, least, most));
        tell();
        changed();
      };
      tell();
      row.append(name, input, out);
      rows.push(row);
    };
    const [px, py] = [set.x, set.y],
      near = (at: number, [least, most]: readonly [number, number]) => {
        const reach = Math.max(3, 0.6 * set.wide);
        return [Math.max(least, at - reach), Math.min(most, at + reach)] as const;
      };
    slider(
      '横幅',
      REFERENCE_LIMITS.wide,
      0.01,
      () => set.wide,
      v => (set.wide = v),
      'm',
      true
    );
    slider(
      '左右',
      near(px, REFERENCE_LIMITS.place),
      0.01,
      () => set.x,
      v => (set.x = v),
      'm'
    );
    slider(
      '上下',
      near(py, REFERENCE_LIMITS.place),
      0.01,
      () => set.y,
      v => (set.y = v),
      'm'
    );
    slider(
      '濃さ',
      REFERENCE_LIMITS.seen,
      0.01,
      () => set.seen,
      v => (set.seen = v),
      '%'
    );
    for (const [key, label] of [
      ['shown', '見せる'],
      ['over', '機体の手前に重ねる'],
      ['turned', '左右を反転']
    ] as const) {
      const row = document.createElement('label'),
        input = document.createElement('input');
      row.className = 'referenceCheck';
      input.type = 'checkbox';
      input.checked = set[key];
      input.onchange = () => {
        set[key] = input.checked;
        changed();
      };
      row.append(input, label);
      rows.push(row);
    }
    const buttons = document.createElement('div');
    buttons.className = 'referenceTabs';
    for (const [label, run] of [
      [
        '機体に合わせる',
        () => {
          const fit = referenceOver(
            new T.Box3().setFromObject(sceneCore().craftRoot),
            side,
            state.bayMode === 'sph',
            sheet.aspect
          );
          Object.assign(set, {wide: fit.wide, x: fit.x, y: fit.y});
          changed();
          fill();
        }
      ],
      ['この絵を消す', forget]
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = run;
      buttons.append(b);
    }
    rows.push(buttons);
  }
  content.replaceChildren(tabs, pick, file, ...rows, note);
  panel.clamp();
}
export function openReferences(): void {
  if (panel) {
    panel.front();
    return;
  }
  panel = floatingWindow(document.body, {
    title: '下絵',
    x: document.documentElement.clientWidth - 300,
    y: 112,
    onClose: closeWindow
  });
  panel.element.classList.add('referenceWindow');
  fill();
  void load().then(fill);
}
/** Brings back the pictures of earlier visits, when the workshop is first entered with any kept. */
let recalled = false;
function recall() {
  if (recalled) return;
  recalled = true;
  if (!loaded && REFERENCE_SIDES.some(s => storedSettings(s))) void load();
}
/** The window goes with the workshop. */
function closeWindow() {
  panel?.remove();
  panel = null;
}
