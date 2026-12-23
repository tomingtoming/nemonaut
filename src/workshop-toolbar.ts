// Workshop toolbar, craft I/O and parts catalog: new craft, example
// craft, VAB/SPH bay, markers, edit modes, snap, symmetry, craft JSON save/load/export/import and the catalog
// with categories and search. app.ts calls wireWorkshopToolbar and wireCatalog at their original places.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {examples, exampleGroups, beginnerExample, BEGINNER_EXAMPLE} from './examples.js';
import {mountWorkshopSymmetry, type WorkshopSymmetry} from './workshop-symmetry.js';
import {updateDepartureButton} from './departure-mode.js';
import {PARTS, CATEGORIES, preset, type PartType} from './catalog.js';
import {loadCraft, saveCraft, type SavedCraftInput} from './craft-save.js';
import {metrics, exampleId} from './metrics.js';
import {isStarterCraft, beginnerRocket} from './beginner-craft.js';
import {orbitCapability} from './orbit-capability.js';
import {askChoice} from './choice-dialog.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, $$, dataValue, notify, errorMessage, showModal} from './ui-common.js';
import {editorMarkers, frame} from './scene.js';
import {assetThumbnail} from './asset-loader.js';
import {checkpoint, undo, redo} from './workshop-undo.js';
import {showNodes, cancelPlacement, beginPlacement, dragOut} from './workshop-place.js';
import {mountWorkshopView} from './workshop-view.js';
import {isEditMode, setMode} from './workshop-select.js';
const exampleTable: Record<string, string[]> = {...examples, [BEGINNER_EXAMPLE]: beginnerExample};
const exampleParts = (k: string) => (k === BEGINNER_EXAMPLE ? beginnerRocket() : preset(k));
/** One line on an example that takes off from the pad: does it reach orbit, and its Δv; '' for the others. */
function orbitLine(k: string): string {
  const orbit = orbitCapability(exampleParts(k), exampleTable[k][3]);
  if (!orbit) return '';
  const reaches = orbit.verdict === 'enough';
  return (
    `<em class="exampleOrbit" data-reaches="${reaches}">${reaches ? '軌道投入 ✓' : '軌道には届かない ✗'}` +
    `${orbit.verdict === 'drag' ? ' · 空気抵抗が大きい' : ''} · Δv ${Math.round(orbit.have).toLocaleString()} m/s</em>`
  );
}
let symmetry: WorkshopSymmetry | null = null;
export function workshopSymmetry(): WorkshopSymmetry {
  if (!symmetry) throw Error('対称配置の操作がまだ作られていません');
  return symmetry;
}
function isPartType(type: string): type is PartType {
  return Object.hasOwn(PARTS, type);
}
function craftData() {
  return saveCraft(state.parts, $('#craftName', 'input').value);
}
export function loadData(data: SavedCraftInput) {
  const loaded = loadCraft(data);
  checkpoint();
  state.parts = loaded;
  state.aside = [];
  $('#craftName', 'input').value = typeof data.name === 'string' ? data.name.slice(0, 80) : 'Untitled';
  cancelPlacement();
  hooks.rebuild();
  frame();
}
export function setBay(b: string) {
  if (state.flight) return;
  const changed = state.bayMode !== b;
  state.bayMode = b;
  $('#vab', 'button').classList.toggle('active', b === 'vab');
  $('#sph', 'button').classList.toggle('active', b === 'sph');
  if (changed) {
    workshopSymmetry().setBay(b);
    $('#environment', 'select').value = b === 'sph' ? 'runway' : 'land';
  }
  showNodes();
  hooks.updateInfo();
}
export function applySnap() {
  const {gizmo} = editorMarkers();
  gizmo.setTranslationSnap($('#snap', 'input').checked ? 0.25 : null);
  gizmo.setRotationSnap($('#snap', 'input').checked ? Math.PI / 12 : null);
}
/** The example craft that are built lying down: they open the horizontal bay. */
const HORIZONTAL_EXAMPLES: readonly string[] = [
  'plane',
  'transport',
  'transport-cargo',
  'boat',
  'sub',
  'plane-large',
  'boat-large',
  'sub-large',
  'rover',
  'courier'
];
function loadExample(k: string) {
  checkpoint();
  // End any placement first: setBay redraws the attach markers from the parts' scene objects,
  // which the new craft does not have until the rebuild below.
  cancelPlacement();
  state.selected = null;
  state.parts = exampleParts(k);
  state.aside = [];
  metrics.example(k);
  $('#craftName', 'input').value = exampleTable[k][0];
  setBay(HORIZONTAL_EXAMPLES.includes(k) ? 'sph' : 'vab');
  $('#environment', 'select').value = exampleTable[k][3];
  $('#targetPractice', 'select').value = exampleTable[k][4] === 'rendezvous' ? 'rendezvous' : '';
  updateDepartureButton(document, $('#environment', 'select').value);
  hooks.rebuild();
  frame();
}
/** Work that a sample would replace: a craft that is neither a starter nor an untouched sample. */
function hasOwnWork(): boolean {
  return (
    state.parts.length > 0 &&
    !isStarterCraft(state.parts) &&
    exampleId(state.parts, $('#environment', 'select').value) === 'custom'
  );
}
/** The sample dialog on one group's tab (default: the group of the current bay), with an optional first line. */
export function openExamples(first?: string, intro = '') {
  if (state.flight) return;
  let group = first ?? (state.bayMode === 'sph' ? 'vehicle' : 'rocket');
  function render() {
    const selectedGroup = exampleGroups.find(g => g.id === group);
    if (!selectedGroup) throw Error('見本機の種類が見つかりません: ' + group);
    showModal(
      '<h2>見本機</h2><p class="exampleIntro"></p><nav class="exampleGroups" aria-label="見本機の種類">' +
        exampleGroups
          .map(
            g => `<button data-example-group="${g.id}" aria-pressed="${g.id === group}">${g.label}</button>`
          )
          .join('') +
        '</nav><div class="examplegrid">' +
        selectedGroup.keys
          .map(k => {
            const v = exampleTable[k];
            return `<button data-example="${k}"><b>${v[1]}</b><span>${v[0]}<br>${v[2]}</span>${orbitLine(k)}</button>`;
          })
          .join('') +
        '</div>'
    );
    $('.exampleIntro', 'p').textContent = intro;
    $('.exampleIntro', 'p').hidden = !intro;
    $$('[data-example-group]', 'button').forEach(
      b =>
        (b.onclick = () => {
          group = dataValue(b, 'exampleGroup');
          render();
        })
    );
    $$('[data-example]', 'button').forEach(
      b =>
        (b.onclick = () => {
          const k = dataValue(b, 'example');
          $('#modal', 'dialog').close();
          // A sample replaces the craft being built: ask first when that craft is the player's own work.
          if (!hasOwnWork()) loadExample(k);
          else
            askChoice(
              '作りかけの機体を見本機と入れかえますか？',
              [
                'いまの機体「' +
                  $('#craftName', 'input').value +
                  '」は見本機「' +
                  exampleTable[k][0] +
                  '」に置きかわります。',
                '残したいときは、先に「保存」を押してください（入れかえた直後なら Ctrl+Z でもどせます）。'
              ],
              [{label: '入れかえる', primary: true, run: () => loadExample(k)}, {label: 'やめる'}]
            );
        })
    );
  }
  render();
}
/**
 * The horizontal bay opened with the untouched starter rocket standing in it: offer the aircraft samples,
 * since a rocket is not what this bay is for.
 */
export function offerAircraftSamples() {
  if (state.flight || state.atCenter || !isStarterCraft(state.parts)) return;
  openExamples(
    'vehicle',
    '横組立棟（SPH）は、飛行機やローバーを作る場所です。まずは見本機を開いて飛ばしてみましょう。'
  );
}
export function wireWorkshopToolbar() {
  const {comMarker} = editorMarkers();
  $('#newCraft', 'button').onclick = () => {
    if (state.flight) return;
    checkpoint();
    state.parts = [];
    state.aside = [];
    state.selected = null;
    cancelPlacement();
    $('#craftName', 'input').value = 'Untitled / 01';
    hooks.rebuild();
    frame();
    notify(
      document.body.classList.contains('touch')
        ? '左の一覧から最初の部品を選び、画面をタップすると中央に置けます'
        : '左の一覧から最初の部品を選び、画面をクリックすると中央に置けます'
    );
  };
  $('#examples', 'button').onclick = () => openExamples();
  $('#trim', 'input').oninput = () => {
    const trim = $('#trim', 'input');
    if (state.flight) state.flight.trim = +trim.value / 100;
    $('#trimVal', 'b').textContent = trim.value + '%';
  };
  symmetry = mountWorkshopSymmetry(
    $('#symmetry', 'select'),
    $('#symmetryMode', 'button'),
    $('#symmetryAxis', 'button')
  );
  $('#vab', 'button').onclick = () => setBay('vab');
  $('#sph', 'button').onclick = () => {
    setBay('sph');
    offerAircraftSamples();
  };
  mountWorkshopView();
  $('#com', 'button').onclick = () => {
    comMarker.visible = !comMarker.visible;
    $('#com', 'button').classList.toggle('active', comMarker.visible);
  };
  // Touch-only (hidden without body.touch): cancel placement like Esc.
  $('#placementCancel', 'button').onclick = () => setMode('select');
  $('#undo', 'button').onclick = undo;
  $('#redo', 'button').onclick = redo;
  $$('[data-mode]', 'button').forEach(
    b =>
      (b.onclick = () => {
        const next = dataValue(b, 'mode');
        if (!isEditMode(next)) throw Error('不明な編集モードです: ' + next);
        setMode(next);
      })
  );
  $('#snap', 'input').onchange = applySnap;
  applySnap();
  $('#environment', 'select').onchange = hooks.updateInfo;
  $('#export', 'button').onclick = () => {
    // An empty craft would produce a file that JSON読込 refuses.
    if (!state.parts.length) {
      notify('まず機体を組み立ててください');
      return;
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(craftData(), null, 2)], {type: 'application/json'})
    );
    a.href = url;
    a.download = ($('#craftName', 'input').value.replace(/[^\p{L}\p{N}_-]/gu, '_') || 'craft') + '.json';
    a.click();
    metrics.craftFile('export', state.parts.length);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  $('#import', 'button').onclick = () => {
    if (!state.flight) $('#file', 'input').click();
  };
  $('#file', 'input').onchange = async () => {
    try {
      const files = $('#file', 'input').files;
      if (!files) throw Error('ファイルを読み込めません');
      const file = files[0];
      if (!file) return;
      if (file.size > 1000000) throw Error('機体ファイルが大きすぎます');
      loadData(JSON.parse(await file.text()));
      metrics.craftFile('import', state.parts.length);
      notify('機体を読み込みました');
    } catch (e) {
      notify(errorMessage(e));
    }
    $('#file', 'input').value = '';
  };
}
/** The group and search the list was last drawn for. */
let shownCategory = '';
export function catalog() {
  const word = $('#search', 'input').value.trim(),
    q = word.toLowerCase(),
    found = Object.entries(PARTS).filter(
      ([k, d]) => !d.hidden && `${d.name} ${d.code} ${k}`.toLowerCase().includes(q)
    ),
    shown = found.filter(([, d]) => state.category === 'すべて' || state.category === d.cat);
  $('#parts', 'div').innerHTML = shown
    .map(
      ([k, d]) =>
        `<button class="partcard" data-type="${k}" title="${d.desc}"><span class="partcode">${d.code}</span><em>+</em><img src="${assetThumbnail(k)}" alt=""><strong>${d.name}</strong></button>`
    )
    .join('');
  $$('.partcard', 'button').forEach(b => {
    const take = () => {
      const type = dataValue(b, 'type');
      if (!isPartType(type)) throw Error('不明な部品です: ' + type);
      beginPlacement(type);
    };
    b.onclick = take;
    // Or dragged onto the craft in one go.
    dragOut(b, take);
  });
  // Another group of parts is read from its top.
  if (shownCategory !== state.category + q) $('#parts', 'div').scrollTop = 0;
  shownCategory = state.category + q;
  // Nothing to show has a reason: the word still in the search field, here or everywhere.
  if (!shown.length) nothingFound(word, found.length);
}
function nothingFound(word: string, elsewhere: number): void {
  const why = document.createElement('p'),
    clear = document.createElement('button');
  why.className = 'noParts';
  why.textContent =
    '検索「' +
    word +
    (elsewhere
      ? '」に合う部品は「' + state.category + '」にはありません（ほかの分類に ' + elsewhere + ' 個）'
      : '」に合う部品はありません');
  clear.type = 'button';
  clear.className = 'noParts';
  clear.textContent = '検索をやめて「' + state.category + '」を全部見る';
  clear.onclick = () => {
    $('#search', 'input').value = '';
    catalog();
  };
  $('#parts', 'div').replaceChildren(why, clear);
}
export function wireCatalog() {
  $('#categories', 'div').innerHTML = CATEGORIES.map(
    c => `<button ${c === state.category ? 'class="active"' : ''}>${c}</button>`
  ).join('');
  $$('#categories button', 'button').forEach(
    b =>
      (b.onclick = () => {
        state.category = b.textContent;
        $$('#categories button', 'button').forEach(x => x.classList.toggle('active', x === b));
        catalog();
      })
  );
  $('#search', 'input').oninput = catalog;
}
