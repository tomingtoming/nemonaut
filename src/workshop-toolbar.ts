import {mountSecondView} from './second-view.js';
import {forgetStart, mountStartPlace} from './start-place.js';
// Workshop toolbar, craft I/O and parts catalog: new craft, example
// craft, VAB/SPH bay, markers, edit modes, snap, symmetry, craft JSON save/load/export/import and the catalog
// with categories and search. app.ts calls wireWorkshopToolbar and wireCatalog at their original places.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {examples, exampleGroups} from './examples.js';
import {mountWorkshopSymmetry, type WorkshopSymmetry} from './workshop-symmetry.js';
import {updateDepartureButton} from './departure-mode.js';
import {PARTS, CATEGORIES, preset, typeOnly, type PartType} from './catalog.js';
import {loadCraft, saveCraft, type SavedCraftInput} from './craft-save.js';
import {readSave, saveText} from './paint-save.js';
import {metrics, exampleId} from './metrics.js';
import {shadersPending} from './shader-gate.js';
import {openCraft, openingCraft} from './craft-ahead.js';
import {isStarterCraft} from './beginner-craft.js';
import {orbitCapability} from './orbit-capability.js';
import {askChoice} from './choice-dialog.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, $$, dataValue, notify, errorMessage, showModal} from './ui-common.js';
import {editorMarkers, frame} from './scene.js';
import {THUMBNAIL_PLACEHOLDER, assetThumbnail} from './asset-loader.js';
import {checkpoint, mountUndoList, undo, redo} from './workshop-undo.js';
import {showNodes, cancelPlacement, beginPlacement, dragOut} from './workshop-place.js';
import {leaveOut, mountWorkshopView} from './workshop-view.js';
import {openReferences, referenceSheets} from './reference-picture.js';
import {gearStrip} from './gear-strip.js';
import {engineGhost} from './engine-cover-offer.js';
import {mountShowView} from './show-view.js';
import {mountBuildSteps} from './build-steps.js';
import {SHAPE_CARDS, type ShapeCard} from './shape-cards.js';
import {completeShapes} from './reshape.js';
import {partsPicture} from './part-picture.js';
import {cardWords, finds, inGroup, plain} from './part-search.js';
import {asShown} from './i18n.js';
import {RETIRED, SHAPES_SHELF, formerNames, onShelves, searchText, shapesOnly} from './library-plan.js';
import {isEditMode, setMode} from './workshop-select.js';
import {playerName} from './player-name.js';
const exampleTable: Record<string, string[]> = examples;
/** One line on an example that takes off from the pad: does it reach orbit, and its Δv; '' for the others. */
function orbitLine(k: string): string {
  const orbit = orbitCapability(preset(k), exampleTable[k][3]);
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
export function loadData(data: SavedCraftInput, then: () => void = () => {}) {
  const loaded = loadCraft(data),
    name = typeof data.name === 'string' ? data.name.slice(0, 80) : 'Untitled';
  openCraft(loaded, name, parts => {
    checkpoint();
    state.parts = parts;
    state.aside = [];
    $('#craftName', 'input').value = name;
    cancelPlacement();
    hooks.rebuild();
    frame();
    then();
  });
}
export function setBay(b: string) {
  if (state.flight) return;
  const changed = state.bayMode !== b;
  state.bayMode = b;
  $('#vab', 'button').classList.toggle('active', b === 'vab');
  $('#sph', 'button').classList.toggle('active', b === 'sph');
  if (changed) {
    workshopSymmetry().setBay(b);
    forgetStart();
    $('#environment', 'select').value = b === 'sph' ? 'runway' : 'land';
    updateDepartureButton(document, $('#environment', 'select').value);
  }
  showNodes();
  hooks.updateInfoLater();
}
export function applySnap() {
  const {gizmo} = editorMarkers();
  gizmo.setTranslationSnap($('#snap', 'input').checked ? 0.25 : null);
  gizmo.setRotationSnap($('#snap', 'input').checked ? Math.PI / 12 : null);
}
/** The example craft that are built lying down: they open the horizontal bay. */
const HORIZONTAL_EXAMPLES: readonly string[] = [
  'sport-jet',
  'regional-twin',
  'heavy-lifter',
  'scout-rover',
  'research-ship',
  'research-sub',
  'courier'
];
const loadExample = (k: string): void =>
  openCraft(preset(k), exampleTable[k][0], parts => showExample(k, parts));
function showExample(k: string, parts: typeof state.parts) {
  checkpoint();
  // End any placement first: setBay redraws the attach markers from the parts' scene objects,
  // which the new craft does not have until the rebuild below.
  cancelPlacement();
  state.selected = null;
  state.parts = parts;
  state.aside = [];
  metrics.example(k);
  $('#craftName', 'input').value = exampleTable[k][0];
  setBay(HORIZONTAL_EXAMPLES.includes(k) ? 'sph' : 'vab');
  forgetStart();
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
                  playerName($('#craftName', 'input').value) +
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
  const look = mountShowView();
  mountWorkshopView(look, openReferences);
  mountBuildSteps(look);
  leaveOut(() => [referenceSheets(), engineGhost(), gearStrip()].filter(o => o !== null));
  mountSecondView();
  $('#com', 'button').onclick = () => {
    comMarker.visible = !comMarker.visible;
    $('#com', 'button').classList.toggle('active', comMarker.visible);
  };
  // Touch-only (hidden without body.touch): cancel placement like Esc.
  $('#placementCancel', 'button').onclick = () => setMode('select');
  $('#undo', 'button').onclick = () => undo();
  $('#redo', 'button').onclick = redo;
  mountUndoList();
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
  mountStartPlace();
  $('#environment', 'select').addEventListener('change', hooks.updateInfo);
  $('#export', 'button').onclick = () => {
    // An empty craft would produce a file that 読み込む refuses.
    if (!state.parts.length) {
      notify('まず機体を組み立ててください');
      return;
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([saveText(craftData(), 2)], {type: 'application/json'}));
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
      loadData(readSave(await file.text()), () => {
        metrics.craftFile('import', state.parts.length);
        notify('機体を読み込みました');
      });
    } catch (e) {
      notify(errorMessage(e));
    }
    $('#file', 'input').value = '';
  };
}
/** Pictures of the shape cards, made when they are first shown. */
const cardPictures = new Map<string, string>();
/** Cards whose picture is still to be made, and where it goes. */
const wanted = new Map<ShapeCard, HTMLImageElement>();
let drawing = false;
/** Makes them one a frame once the workshop is on the screen (its light is in them): the list is not held up. */
function drawPictures() {
  if (drawing || !wanted.size) return;
  drawing = true;
  // Lane D: the craft itself goes first: they begin when it has stood there for a moment, and make room for the next picture.
  let quiet = false;
  const next = () => {
    const [entry] = wanted;
    if (!entry) {
      drawing = false;
      return;
    }
    if (state.flight || state.atCenter || state.placing || openingCraft() || shadersPending()) {
      quiet = false;
      setTimeout(next, 300);
      return;
    }
    if (!quiet) {
      quiet = true;
      setTimeout(next, 400);
      return;
    }
    const [card, image] = entry,
      whole = completeShapes([
        {id: 'card', type: card.type, p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0, shape: card.shape}
      ]),
      picture = partsPicture(whole, null, card.look);
    wanted.delete(card);
    cardPictures.set(card.id, picture);
    image.src = picture;
    requestAnimationFrame(next);
  };
  next();
}
/** The card of a part that takes any shape (shape-cards.ts), first in its group. */
function shapeCardButton(card: ShapeCard): HTMLButtonElement {
  const b = document.createElement('button'),
    image = document.createElement('img'),
    name = document.createElement('strong'),
    mark = document.createElement('small');
  b.className = 'partcard shapeCard';
  b.dataset.card = card.id;
  b.dataset.specs = '1';
  b.title = card.desc;
  name.textContent = card.name;
  mark.className = 'partspec';
  mark.textContent = '形を変えられる';
  image.alt = '';
  b.append(image, name, mark);
  const known = cardPictures.get(card.id);
  image.src = known ?? THUMBNAIL_PLACEHOLDER;
  if (!known) wanted.set(card, image);
  drawPictures();
  const take = () => beginPlacement({type: card.type, shape: card.shape}, null, false, card.id);
  b.onclick = take;
  dragOut(b, take);
  return b;
}
/** The group and search the list was last drawn for. */
let shownCategory = '';
export function catalog() {
  const word = $('#search', 'input').value.trim(),
    q = plain(word),
    lean = shapesOnly(),
    group = state.category,
    all = group === 'すべて',
    found = Object.entries(PARTS).filter(
      ([k, d]) =>
        !d.hidden && !(lean && RETIRED.has(k)) && isPartType(k) && finds(searchText(k, asShown), word)
    ),
    shown = found.filter(([k, d]) => all || inGroup(k, d.cat, group)),
    foundCards = SHAPE_CARDS.filter(c =>
      finds(
        `${c.name} ${asShown(c.name)} ${c.words} ${c.id} ${cardWords(c.id)} ${lean ? formerNames(c.id) : ''}`,
        word
      )
    ),
    cards = foundCards.filter(c => all || c.cat === group),
    // A search goes on in the other groups, after the chosen one.
    elsewhere = q && !all ? found.filter(e => !shown.includes(e)) : [],
    cardsElsewhere = q && !all ? foundCards.filter(c => !cards.includes(c)) : [];
  const card = ([k, d]: (typeof shown)[number]) =>
      `<button class="partcard" data-type="${k}" title="${d.desc}"><span class="partcode">${d.code}</span><em>+</em><img src="${assetThumbnail(k)}" alt=""><strong>${d.name}</strong></button>`,
    heading = (text: string) => `<h3 class="partShelf">${text}</h3>`,
    list = $('#parts', 'div');
  list.innerHTML = lean
    ? onShelves(shown, state.bayMode === 'sph')
        .map(row => (row.heading ? heading(row.heading) : '') + row.entries.map(card).join(''))
        .join('')
    : shown.map(card).join('');
  list.prepend(...cards.map(shapeCardButton));
  if (lean && cards.length) list.insertAdjacentHTML('afterbegin', heading(SHAPES_SHELF));
  if (elsewhere.length || cardsElsewhere.length) {
    list.insertAdjacentHTML('beforeend', heading('ほかの分類'));
    list.append(...cardsElsewhere.map(shapeCardButton));
    list.insertAdjacentHTML('beforeend', elsewhere.map(card).join(''));
  }
  $$('.partcard[data-type]', 'button').forEach(b => {
    const take = () => {
      const type = dataValue(b, 'type');
      if (!isPartType(type)) throw Error('不明な部品です: ' + type);
      beginPlacement(typeOnly(type));
    };
    b.onclick = take;
    // Or dragged onto the craft in one go.
    dragOut(b, take);
  });
  $('#catalogCount', 'span').textContent = String(
    shown.length + cards.length + elsewhere.length + cardsElsewhere.length
  );
  // Another group of parts is read from its start (a phone's list runs sideways).
  if (shownCategory !== state.category + q) $('#parts', 'div').scrollTo(0, 0);
  shownCategory = state.category + q;
  if (!found.length && !foundCards.length) nothingFound(word);
}
/** Nothing to show has a reason: the word still in the search field. */
function nothingFound(word: string): void {
  const why = document.createElement('p'),
    clear = document.createElement('button');
  why.className = 'noParts';
  why.textContent = '検索「' + word + '」に合う部品はありません';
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
  // Never by the words on it: in English they are not the group's name.
  $$('#categories button', 'button').forEach(
    (b, i) =>
      (b.onclick = () => {
        state.category = CATEGORIES[i];
        $$('#categories button', 'button').forEach(x => x.classList.toggle('active', x === b));
        catalog();
      })
  );
  $('#search', 'input').oninput = catalog;
  // Enter or Escape gives the keys back to the hall.
  $('#search', 'input').onkeydown = e => {
    if (e.key === 'Enter' || e.key === 'Escape') $('#search', 'input').blur();
  };
}
