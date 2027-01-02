// Design library dialogs: the stored designs in this browser, saving
// the workshop design and the launch library of the pad, runway and workshop. Calls up into app.ts through
// app-hooks. No import-time side effects.
import {versionWords} from './design-diff.js';
import {formerCraft} from './workshop-undo.js';
import {offerShow} from './build-steps.js';
import {everyPart} from './late-models.js';
import {transit} from './transition-veil.js';
import {storageKey} from './app-id.js';
import {
  DESIGN_LIBRARY_KEY,
  MAX_DESIGN_LIBRARY_LENGTH,
  readDesignLibrary,
  appendDesign,
  designForLaunch
} from './design-library.js';
import {BEGINNER_NAME, beginnerRocket} from './beginner-craft.js';
import type {FlightPart} from './core.js';
import {readSave, saveText} from './paint-save.js';
import {loadCraft} from './craft-save.js';
import {partsPicture} from './part-picture.js';
import {designDresser} from './workshop-livery.js';
import {ownDesignName} from './design-name.js';
import {updateDepartureButton} from './departure-mode.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify, reportFailure, showModal} from './ui-common.js';
import {playerName} from './player-name.js';
export function loadDesigns(): import('./design-library.js').DesignLibrary {
  const raw = localStorage.getItem(DESIGN_LIBRARY_KEY);
  if (raw) {
    if (raw.length > MAX_DESIGN_LIBRARY_LENGTH) throw Error('設計一覧が大きすぎます');
    return readDesignLibrary(readSave(raw));
  }
  const legacy = localStorage.getItem(storageKey('craft'));
  if (!legacy) return readDesignLibrary({version: 1, designs: []});
  const old = readSave(legacy);
  return appendDesign(
    {version: 1, designs: []},
    {
      name: typeof old.name === 'string' ? old.name : '以前の保存',
      parts: loadCraft(old),
      bay: 'vab',
      environment: 'land'
    },
    'legacy',
    0
  );
}
/** A new name, which the craft wears too. */
function rename(name: string) {
  const field = $('#craftName', 'input');
  if (field.value !== name) hooks.checkpoint();
  field.value = name;
  field.dispatchEvent(new Event('change'));
}
export function saveDesign() {
  try {
    // A changed sample is saved under a name of its own, so that the list does not hold two different
    // craft both called like the sample.
    const typed = $('#craftName', 'input').value,
      name = ownDesignName(typed, state.parts, $('#environment', 'select').value);
    if (name !== typed) rename(name);
    const library = appendDesign(loadDesigns(), {
      name,
      parts: state.parts,
      bay: state.bayMode,
      environment: $('#environment', 'select').value
    });
    localStorage.setItem(DESIGN_LIBRARY_KEY, saveText(library));
    if (state.atCenter) hooks.refreshCenter();
    notify(
      (name !== typed ? '見本機と区別するため「' + playerName(name) + '」の名前にしました · ' : '') +
        '設計一覧に新しい版を保存しました · ' +
        library.designs.length +
        '件'
    );
    offerShow();
    return true;
  } catch (e) {
    notify('保存できませんでした：' + errorMessage(e));
    return false;
  }
}
/** A name nobody gave: that of an empty hall. */
const unnamed = (name: string) => /^(untitled\b.*|無題.*)?$/i.test(name.trim());
/** Saves the design; asks for its name first when it has none. `then`: what goes on once it is saved. */
export function requestSave(then: () => void = () => {}): void {
  if (!state.parts.length || !unnamed($('#craftName', 'input').value)) {
    if (saveDesign()) then();
    return;
  }
  showModal(
    '<h2>名前を付けて保存</h2><form id="nameForm"><input id="nameInput" maxlength="80" autocomplete="off" aria-label="機体の名前" placeholder="機体の名前"><button class="primary">保存</button></form>'
  );
  const field = $('#nameInput', 'input');
  field.focus();
  $('#nameForm', 'form').onsubmit = e => {
    e.preventDefault();
    const name = field.value.trim();
    if (!name) {
      field.focus();
      return;
    }
    rename(name);
    $('#modal', 'dialog').close();
    if (saveDesign()) then();
  };
}
/** Pictures of the saved designs, by the id of their version. */
const pictures = new Map<string, string>();
/** Makes the missing pictures one a frame while the list is open. */
function drawDesigns(
  wanted: {id: string; name: string; parts: () => FlightPart[]; image: HTMLImageElement}[]
) {
  const next = async () => {
      const one = wanted.shift();
      if (!one) return;
      if (!one.image.isConnected) return;
      try {
        const parts = one.parts(),
          picture = pictures.get(one.id) ?? (await partsPicture(parts, designDresser(parts, one.name)));
        pictures.set(one.id, picture);
        one.image.src = picture;
        one.image.hidden = false;
      } catch (e) {
        // A design from before the shapes that no longer loads keeps its words without a picture.
        console.warn(e);
      }
      after();
    },
    // (One at a time, with a few pictures of the hall between them.)
    after = () => setTimeout(() => void next(), 80);
  after();
}
export function openLaunchLibrary(facility: string) {
  try {
    const library = loadDesigns();
    showModal(
      '<div class="eyebrow">LAUNCH OPERATIONS</div><h2>' +
        (facility === 'workshop' ? '保存した設計' : facility === 'pad' ? '発射台' : '滑走路') +
        '</h2><p>保存した設計の版を選びます。作業中の設計は保持されます。</p><button id="saveDraftToLibrary">作業中の設計を一覧に保存</button><div id="launchDesignRows"></div>'
    );
    $('#saveDraftToLibrary', 'button').onclick = () => {
      if (state.parts.length) requestSave(() => openLaunchLibrary(facility));
      else {
        const message = document.createElement('p');
        message.textContent =
          '保存できませんでした。機体が空でないか、ブラウザの保存容量を確認してください。';
        $('#launchDesignRows', 'div').prepend(message);
      }
    };
    const list = $('#launchDesignRows', 'div');
    if (!library.designs.length) {
      const empty = document.createElement('p');
      empty.textContent = 'まだ保存した設計がありません。上のボタンで現在の設計を保存できます。';
      list.append(empty);
      if (facility === 'pad') {
        // The first building most people press: a rocket that can come home is one more press away.
        const row = document.createElement('article'),
          name = document.createElement('strong'),
          info = document.createElement('p'),
          go = document.createElement('button');
        row.className = 'facilityRow';
        name.textContent = '見本ロケット ' + BEGINNER_NAME;
        info.textContent = 'まっすぐ宇宙まで上がり、パラシュートで帰ってこられる機体です。最初の飛行にどうぞ';
        go.className = 'primary';
        go.textContent = '見本ロケットで出発';
        go.onclick = () =>
          void transit('発射台へ移動中…', launchSample, go, [...everyPart(), ...beginnerRocket()]);
        row.append(name, info, go);
        list.append(row);
      }
    }
    // What was worked on in this visit goes on with its history; a saved version begins anew.
    const today = facility === 'workshop' ? formerCraft() : [];
    if (today.length) {
      const heading = (text: string) => {
        const h = document.createElement('h3');
        h.textContent = text;
        list.append(h);
      };
      heading('続きから（元に戻す・やり直すも、そのまま使えます）');
      for (const craft of today) {
        const row = document.createElement('article'),
          name = document.createElement('strong'),
          info = document.createElement('p'),
          go = document.createElement('button');
        row.className = 'facilityRow goOn';
        name.textContent = craft.name;
        info.textContent = craft.parts + '部品' + (craft.last ? ' · 最後にしたこと：' + craft.last : '');
        go.className = 'primary';
        go.textContent = '続きから';
        go.onclick = () => {
          $('#modal', 'dialog').close();
          craft.open();
        };
        row.append(name, info, go);
        list.append(row);
      }
      if (library.designs.length) heading('保存した版（保存したときの形で開きます）');
    }
    const wanted: Parameters<typeof drawDesigns>[0] = [];
    for (const [place, design] of [...library.designs.entries()].reverse()) {
      const row = document.createElement('article');
      row.className = 'facilityRow';
      const name = document.createElement('strong'),
        info = document.createElement('p'),
        button = document.createElement('button');
      name.textContent = playerName(design.name);
      info.textContent =
        design.parts.length +
        '部品 · ' +
        design.bay.toUpperCase() +
        ' · ' +
        (design.savedAt ? new Date(design.savedAt).toLocaleString() : '以前の保存');
      const before = library.designs.slice(0, place).findLast(d => d.name === design.name),
        differs = document.createElement('p');
      if (before) differs.textContent = '前の版から：' + versionWords(before.parts, design.parts);
      else differs.hidden = true;
      button.textContent =
        facility === 'workshop' ? '設計を読み込む' : facility === 'pad' ? '発射台から出発' : '滑走路から出発';
      button.onclick = () => {
        if (facility === 'workshop') {
          if (state.flight) return;
          $('#modal', 'dialog').close();
          hooks.loadData({...design, version: library.version, partFrame: library.partFrame}, () => {
            hooks.setBay(design.bay);
            $('#environment', 'select').value = design.environment;
            updateDepartureButton(document, design.environment);
            hooks.persistWorkspace();
          });
        } else
          void transit(
            facility === 'pad' ? '発射台へ移動中…' : '滑走路へ移動中…',
            () => launchStoredDesign(library, design.id, facility),
            button,
            [...everyPart(), ...design.parts]
          );
      };
      const image = document.createElement('img');
      image.className = 'designPicture';
      image.alt = '';
      image.hidden = true;
      row.classList.add('designRow');
      row.append(image, name, info, differs, button);
      list.append(row);
      wanted.push({
        id: design.id,
        name: design.name,
        parts: () => loadCraft({...design, version: library.version, partFrame: library.partFrame}),
        image
      });
    }
    // (The space centre has no picture of the hall's light to draw them in.)
    if (!state.atCenter) drawDesigns(wanted);
  } catch (e) {
    reportFailure('設計一覧を開けませんでした：' + errorMessage(e));
  }
}
function launchSample() {
  try {
    hooks.launchAdditional({name: BEGINNER_NAME, parts: beginnerRocket(), environment: 'land', bay: 'vab'});
  } catch (e) {
    reportFailure(errorMessage(e));
  }
}
function launchStoredDesign(
  library: import('./design-library.js').DesignLibrary,
  id: string,
  facility: string
) {
  try {
    hooks.launchAdditional(designForLaunch(library, id, facility));
  } catch (e) {
    reportFailure(errorMessage(e));
  }
}
