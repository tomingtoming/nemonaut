import {wheelArrows} from './wheel-arrows.js';
import {mountSecondView} from './second-view.js';
import {forgetStart, mountStartPlace} from './start-place.js';
// Workshop toolbar, craft I/O and parts catalog: new craft, example
// craft, VAB/SPH bay, markers, edit modes, snap, symmetry, craft JSON save/load/export/import and the catalog
// with categories and search. app.ts calls wireWorkshopToolbar and wireCatalog at their original places.
// Calls up into app.ts through app-hooks. No import-time side effects.
import {examples, exampleGroups} from './examples.js';
import {mountWorkshopSymmetry, type WorkshopSymmetry} from './workshop-symmetry.js';
import {updateDepartureButton} from './departure-mode.js';
import {PARTS, preset, spec, typeOnly, type PartType} from './catalog.js';
import {loadCraft, saveCraft, type SavedCraftInput} from './craft-save.js';
import {readSave, saveText} from './paint-save.js';
import {metrics, exampleId} from './metrics.js';
import {shadersPending} from './shader-gate.js';
import {openCraft, openingCraft} from './craft-ahead.js';
import {isStarterCraft} from './beginner-craft.js';
import {orbitCapability} from './orbit-capability.js';
import {heightStraightUp} from './shot.js';
import {height} from './flight-result.js';
import {askChoice} from './choice-dialog.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, $$, dataValue, notify, errorMessage, showModal} from './ui-common.js';
import {editorMarkers, frame} from './scene.js';
import {partPicture, shapePicture} from './card-pictures.js';
import {layCraftAside, mountUndoList, offerFormer, undo, redo} from './workshop-undo.js';
import {showNodes, cancelPlacement, beginPlacement, dragOut, placeAgain} from './workshop-place.js';
import {leaveOut, mountWorkshopView} from './workshop-view.js';
import {openReferences, referenceSheets} from './reference-picture.js';
import {alongOutline} from './goes-along.js';
import {gearStrip} from './gear-strip.js';
import {adoptSymmetryBar, aimSymmetry} from './symmetry-field.js';
import {engineGhost} from './engine-cover-offer.js';
import {mountShowView} from './show-view.js';
import {mountBuildSteps} from './build-steps.js';
import {SHAPE_CARDS, type ShapeCard} from './shape-cards.js';
import {completeShapes} from './reshape.js';
import {cardWords, finds, plain} from './part-search.js';
import {asShown} from './i18n.js';
import {endNews, HIDDEN_PARTS, hasKompeito, kompeitoNews, seenOnShelf, unseenOnShelf} from './kompeito.js';
import {
  ALL,
  BUTTONS,
  RETIRED,
  buttonsFor,
  formerNames,
  onShelves,
  placeOf,
  placeOfCard,
  searchText,
  shapesOnly,
  under
} from './library-plan.js';
import {shelfSign} from './shelf-signs.js';
import {isEditMode, setMode} from './workshop-select.js';
import {playerName} from './player-name.js';
const exampleTable: Record<string, string[]> = examples;
/** One line on an example that takes off from the pad: how far it goes, and its Δv; '' for the others. */
function orbitLine(k: string): string {
  const parts = preset(k),
    orbit = orbitCapability(parts, exampleTable[k][3]);
  if (!orbit) return '';
  const reaches = orbit.verdict === 'enough',
    up = orbit.verdict === 'short' ? heightStraightUp(parts) : Infinity;
  return (
    `<em class="exampleOrbit" data-reaches="${reaches}">${reaches ? '軌道まで' : up < Infinity ? '高度 ' + height(up) + ' まで' : '空の途中まで'}` +
    `${orbit.verdict === 'drag' ? ' · 風を受ける所が大きい' : ''} · Δv ${Math.round(orbit.have).toLocaleString()} m/s</em>`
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
    layCraftAside();
    state.parts = parts;
    state.aside = [];
    state.selected = null;
    $('#craftName', 'input').value = name;
    cancelPlacement();
    hooks.rebuild();
    frame();
    notify('「' + playerName(name) + '」を開きました · ' + parts.length + '部品');
    then();
    offerFormer();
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
  'electric-plane',
  'solar-glider',
  'scout-rover',
  'research-ship',
  'research-sub',
  'courier'
];
const loadExample = (k: string): void =>
  openCraft(preset(k), exampleTable[k][0], parts => showExample(k, parts));
function showExample(k: string, parts: typeof state.parts) {
  layCraftAside();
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
  notify('「' + exampleTable[k][0] + '」を開きました · ' + parts.length + '部品');
  offerFormer();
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
          .filter(g => !g.earned || hasKompeito(localStorage))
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
        '</div><button type="button" id="fromNothing">見本を使わず、はじめから作る</button>'
    );
    $('#fromNothing', 'button').onclick = () => {
      $('#modal', 'dialog').close();
      $('#newCraft', 'button').click();
    };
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
                '残したいときは、先に「保存」を押してください（保存しなくても、このページを閉じるまでは「前の機体に戻る」でもどれます）。'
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
    layCraftAside();
    state.parts = [];
    state.aside = [];
    state.selected = null;
    cancelPlacement();
    $('#craftName', 'input').value = 'Untitled / 01';
    hooks.rebuild();
    frame();
    notify('床を空けました');
    offerFormer();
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
    $('#symmetryAxis', 'button'),
    $('#symmetryTarget', 'small'),
    placeAgain
  );
  adoptSymmetryBar(symmetry);
  $('#vab', 'button').onclick = () => setBay('vab');
  $('#sph', 'button').onclick = () => {
    setBay('sph');
    offerAircraftSamples();
  };
  const look = mountShowView();
  mountWorkshopView(look, openReferences);
  mountBuildSteps(look);
  leaveOut(() =>
    [referenceSheets(), engineGhost(), gearStrip(), alongOutline(), wheelArrows()].filter(o => o !== null)
  );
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
  image.loading = 'lazy';
  image.src = shapePicture(card.id);
  b.append(image, name, mark);
  const take = () => beginPlacement({type: card.type, shape: card.shape}, null, false, card.id);
  b.onclick = take;
  dragOut(b, take);
  return b;
}
/** The group and search the list was last drawn for. */
let shownCategory = '',
  /** The heading the list is narrowed to under its button; null: all of them. */
  narrowed: string | null = null,
  /** The hall whose order the buttons stand in. */
  buttonsOf = '',
  /** The card of the part that comes next, and whether the group was opened for one (first-build.ts). */
  nextCard: string | null = null,
  opened = false,
  /** What the first shelf was last drawn for. */
  shelfFor = '';
/** What one begins with, in either hall. */
const BEGIN: Readonly<Record<string, {cards: readonly string[]; types: readonly PartType[]}>> = {
  vab: {cards: [], types: ['capsule', 'capsuleWide', 'probe']},
  sph: {cards: ['deck', 'hull'], types: ['cockpitFighter', 'lightCabin']}
};
const begins = (): boolean => !state.parts.some(p => spec(p).control);
const shelfKey = (): string =>
  [state.bayMode, begins(), [...HIDDEN_PARTS].some(earned), ...justCome()].join();
/** The first shelf comes and goes with the part that commands; what one looks at in the list stays where it is. */
export function keepShelf(): void {
  if (state.placing) return;
  if (unseenOnShelf(localStorage) && justCome().length && !state.flight && !state.atCenter) {
    // What has come is shown, whatever was looked at before.
    showGroup(ALL);
    $('#search', 'input').value = '';
    catalog();
    $('#parts', 'div').scrollTo(0, 0);
    seenOnShelf(localStorage);
    return;
  }
  if (shelfFor === shelfKey()) return;
  const list = $('#parts', 'div'),
    {scrollTop, scrollHeight} = list;
  catalog();
  if (scrollTop) list.scrollTop = scrollTop + list.scrollHeight - scrollHeight;
}
/** Marks the part (or card) that comes next, and opens its button where the player has asked to be led; null: none is meant. */
export function openShelf(card: string | null, lead: boolean): void {
  const group = lead && card ? ((placeOfCard(card) ?? placeOf(card))?.button ?? ALL) : null;
  nextCard = card;
  const to = group ?? (opened ? ALL : null);
  opened = group !== null;
  if (to && !$('#search', 'input').value && (state.category !== to || narrowed)) {
    showGroup(to);
    catalog();
  }
  markNext(group !== null);
  // (The cards have their height only once their pictures are there.)
  if (group !== null && card) setTimeout(() => nextCard === card && markNext(true), 400);
}
function markNext(show: boolean): void {
  let first: HTMLElement | null = null;
  for (const b of $$('#parts .partcard', 'button')) {
    const on = nextCard !== null && (b.dataset.card ?? b.dataset.type) === nextCard;
    b.classList.toggle('nextPart', on);
    if (on) first ??= b;
  }
  if (!show || !first) return;
  const list = $('#parts', 'div'),
    a = list.getBoundingClientRect(),
    r = first.getBoundingClientRect();
  if (r.top < a.top || r.bottom > a.bottom || r.left < a.left || r.right > a.right)
    list.scrollBy(r.left - a.left - 8, r.top - a.top - 8);
}
function showGroup(name: string): void {
  state.category = name;
  narrowed = null;
  markGroup();
}
function markGroup(): void {
  for (const b of $$('#categories [data-shelf]', 'button')) {
    const on = b.dataset.shelf === state.category;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
}
/** The buttons in the order of the hall. */
function drawButtons(): void {
  if (buttonsOf === state.bayMode) return;
  buttonsOf = state.bayMode;
  // (On a phone the filters stand among the buttons.)
  $('#parts', 'div').before($('#shelfFilters', 'div'));
  $('#categories', 'div').replaceChildren(
    ...[{id: 'all', name: ALL, short: ALL}, ...buttonsFor(state.bayMode === 'sph')].map(
      ({id, name, short}) => {
        const b = document.createElement('button'),
          word = document.createElement('span');
        b.type = 'button';
        // Never by the words on it: in English they are not the group's name.
        b.dataset.shelf = name;
        b.title = name;
        b.setAttribute('aria-label', name);
        b.innerHTML = shelfSign(id);
        word.textContent = short;
        b.append(word);
        b.onclick = () => {
          aimSymmetry(null);
          showGroup(name);
          opened = false;
          // One wants to see the group, not what was looked for before.
          $('#search', 'input').value = '';
          catalog();
        };
        return b;
      }
    )
  );
  markGroup();
}
/** The headings under the pressed button as small filters; none where there is only one. */
function drawFilters(rows: readonly {heading: string; short: string}[]): void {
  const box = $('#shelfFilters', 'div'),
    touch = document.body.classList.contains('touch');
  box.hidden = state.category === ALL || rows.length < 2;
  // On a phone they stand in the strip of buttons, behind the one that is pressed: a second row would cost the cards.
  if (touch)
    $$('#categories [data-shelf]', 'button')
      .find(b => b.classList.contains('active'))
      ?.after(box);
  else $('#parts', 'div').before(box);
  box.replaceChildren(
    ...rows.map(({heading, short}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.heading = heading;
      b.textContent = short;
      b.setAttribute('aria-pressed', String(narrowed === heading));
      b.onclick = () => {
        narrowed = narrowed === heading ? null : heading;
        catalog();
        $$('#shelfFilters button', 'button')
          .find(o => o.dataset.heading === heading)
          ?.focus({preventScroll: true});
      };
      return b;
    })
  );
}
/** On a phone the pressed button comes to the left edge, so that its filters are in sight. */
function pressedIntoSight(): void {
  if (!document.body.classList.contains('touch')) return;
  const strip = $('#categories', 'div'),
    pressed = strip.querySelector('.active');
  if (pressed)
    strip.scrollLeft += pressed.getBoundingClientRect().left - strip.getBoundingClientRect().left - 34;
}
/** Three parts stand on the shelf for whoever has fetched what they need (kompeito.ts); nothing here says so before. */
function earned(type: string): boolean {
  try {
    return HIDDEN_PARTS.has(type) && hasKompeito(localStorage);
  } catch {
    return false;
  }
}
/** Those that came with the last flight, for as long as they are news: they stand first, and marked. */
function justCome(): string[] {
  try {
    return kompeitoNews(localStorage) ? [...HIDDEN_PARTS].filter(k => k in PARTS) : [];
  } catch {
    return [];
  }
}
/** All tyres look alike: which of them turn by themselves is said under the picture; so is what nobody has seen before. */
const wheelWord = (d: (typeof PARTS)[PartType]): string =>
  d.poweredWheel
    ? '<small class="wheelWord">自分で回って走る</small>'
    : d.grains
      ? `<small class="wheelWord">${d.thrust ? '光で進むらしい' : d.generator ? '電気ができるらしい' : '中に光る粒'}</small>`
      : '';
export function catalog() {
  // A name that is no button, from before they were named anew, shows everything.
  if (state.category !== ALL && !BUTTONS.some(b => b.name === state.category)) showGroup(ALL);
  const word = $('#search', 'input').value.trim(),
    q = plain(word),
    lean = shapesOnly(),
    group = state.category,
    all = group === ALL,
    aircraft = state.bayMode === 'sph',
    offered = Object.entries(PARTS).filter(
      ([k, d]) => (!d.hidden || earned(k)) && !(lean && RETIRED.has(k)) && isPartType(k)
    ),
    headings = all
      ? []
      : onShelves(
          offered,
          SHAPE_CARDS.map(c => c.id),
          aircraft
        ).filter(row => row.button === group);
  if (!headings.some(row => row.heading === narrowed)) narrowed = null;
  drawButtons();
  drawFilters(headings);
  const found = offered.filter(([k]) => isPartType(k) && finds(searchText(k, asShown), word)),
    shown = found.filter(([k]) => under(placeOf(k), group, narrowed)),
    foundCards = SHAPE_CARDS.filter(c =>
      finds(
        `${c.name} ${asShown(c.name)} ${c.words} ${c.id} ${cardWords(c.id)} ${lean ? formerNames(c.id) : ''}`,
        word
      )
    ),
    cards = foundCards.filter(c => under(placeOfCard(c.id), group, narrowed)),
    // A search goes on in the other groups, after the chosen one.
    elsewhere = q && !all ? found.filter(e => !shown.includes(e)) : [],
    cardsElsewhere = q && !all ? foundCards.filter(c => !cards.includes(c)) : [];
  const fresh = justCome();
  const card = ([k, d]: (typeof shown)[number]) =>
      `<button class="partcard${fresh.includes(k) ? ' justCome' : ''}" data-type="${k}" title="${d.desc}"><span class="partcode">${d.code}</span><em>+</em><img loading="lazy" src="${partPicture(k)}" alt=""><strong>${d.name}</strong>${wheelWord(d)}</button>`,
    heading = (text: string) => `<h3 class="partShelf">${text}</h3>`,
    list = $('#parts', 'div');
  if (lean) {
    list.replaceChildren();
    for (const row of onShelves(
      shown,
      cards.map(c => c.id),
      aircraft
    )) {
      list.insertAdjacentHTML('beforeend', heading(row.heading));
      list.append(...cards.filter(c => row.cards.includes(c.id)).map(shapeCardButton));
      list.insertAdjacentHTML('beforeend', row.entries.map(card).join(''));
    }
  } else {
    list.innerHTML = shown.map(card).join('');
    list.prepend(...cards.map(shapeCardButton));
  }
  shelfFor = shelfKey();
  if (lean && all && !q && begins()) {
    const {cards: first, types} = BEGIN[state.bayMode] ?? {cards: [], types: []},
      shelf = document.createElement('template');
    shelf.innerHTML = heading('はじめに置く部品') + types.map(t => card([t, PARTS[t]])).join('');
    list.prepend(shelf.content);
    list.firstElementChild?.after(
      ...first.flatMap(id => {
        const c = SHAPE_CARDS.find(c => c.id === id);
        return c ? [shapeCardButton(c)] : [];
      })
    );
  }
  const come = all && !q ? shown.filter(([k]) => fresh.includes(k)) : [];
  if (come.length) list.insertAdjacentHTML('afterbegin', heading('見慣れない部品') + come.map(card).join(''));
  if (elsewhere.length || cardsElsewhere.length) {
    list.insertAdjacentHTML('beforeend', heading('ほかの分類'));
    list.append(...cardsElsewhere.map(shapeCardButton));
    list.insertAdjacentHTML('beforeend', elsewhere.map(card).join(''));
  }
  $$('.partcard[data-type]', 'button').forEach(b => {
    const take = () => {
      const type = dataValue(b, 'type');
      if (!isPartType(type)) throw Error('不明な部品です: ' + type);
      if (HIDDEN_PARTS.has(type)) endNews(localStorage);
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
  const now = [state.category, narrowed, q].join('|');
  if (shownCategory !== now) $('#parts', 'div').scrollTo(0, 0);
  if (shownCategory.split('|')[0] !== state.category) pressedIntoSight();
  shownCategory = now;
  if (!found.length && !foundCards.length) nothingFound(word);
  markNext(false);
}
/** Nothing to show has a reason: the word still in the search field. */
function nothingFound(word: string): void {
  const why = document.createElement('p'),
    clear = document.createElement('button');
  why.className = 'noParts';
  why.textContent = '検索「' + word + '」に合う部品はありません';
  clear.type = 'button';
  clear.className = 'noParts';
  clear.textContent = '検索をやめて「' + (narrowed ?? state.category) + '」を全部見る';
  clear.onclick = () => {
    $('#search', 'input').value = '';
    catalog();
  };
  $('#parts', 'div').replaceChildren(why, clear);
}
export function wireCatalog() {
  const wipe = document.createElement('button');
  wipe.type = 'button';
  wipe.id = 'searchClear';
  wipe.textContent = '×';
  wipe.title = '検索をやめる';
  wipe.setAttribute('aria-label', wipe.title);
  wipe.onclick = () => {
    $('#search', 'input').value = '';
    catalog();
    wipe.blur();
  };
  $('#search', 'input').after(wipe);
  $('#search', 'input').oninput = catalog;
  // What one looks for is put on next: the keys of the symmetry are for that.
  $('#search', 'input').onfocus = () => aimSymmetry(null);
  // Enter takes the first of what was found into the hand; it and Escape give the keys back to the hall.
  $('#search', 'input').onkeydown = e => {
    if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    const field = $('#search', 'input');
    field.blur();
    if (e.key === 'Enter' && field.value.trim())
      document.querySelector<HTMLElement>('#parts .partcard')?.click();
  };
}
