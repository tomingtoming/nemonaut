// The save-data dialog of the space centre: writing the whole game to a file and reading one back
// (game-file.ts does the checking and the replacing). Reached from the centre only, where every flight
// is parked and saved. No import-time side effects; app.ts calls wireGameData and showImportNotice.
import {BUILD_ID} from './build-id.js';
import {
  applyGameFile,
  backupFiles,
  deleteBackup,
  gameFileSummary,
  listBackups,
  readBackup,
  restoreBackup,
  readGameFile,
  writeGameFile,
  BackupFailedError,
  BACKUPS_KEPT,
  MAX_GAME_FILE_BYTES,
  type GameFileContent,
  type GameFileSummary,
  type StoredBackup
} from './game-file.js';
import {formatUniversalTime} from './universal-time.js';
import {askChoice} from './choice-dialog.js';
import {loadDesigns} from './design-library-ui.js';
import {AUTOSAVE_KEY, QUICK_SAVE_KEY} from './game-storage.js';
import {storageKey} from './app-id.js';
import {SET_DOWN, craftSetDown} from './set-down.js';
import {state} from './app-state.js';
import {$, errorMessage, showModal} from './ui-common.js';
import {persistWorkspace} from './workspace-ui.js';
import {playerName} from './player-name.js';

const IMPORTED_KEY = storageKey('game-file-imported');
/** The file that is being imported holds craft that were under the ground (set-down.ts). */
let setDownInFile = false;
const describe = (s: GameFileSummary): string =>
  formatUniversalTime(s.universalTime) +
  ' · 機体 ' +
  s.vessels +
  (s.designs === null ? '' : ' · 保存した設計 ' + s.designs + '件') +
  (s.quickSave ? ' · 飛行保存（F5）あり' : '');
function current(): GameFileSummary {
  let designs: number | null = null,
    quickSave = false;
  try {
    designs = loadDesigns().designs.length;
  } catch {}
  try {
    quickSave = localStorage.getItem(QUICK_SAVE_KEY) !== null;
  } catch {}
  return {
    universalTime: state.universalTime,
    vessels: state.parkedWorld?.vessels.length ?? 0,
    designs,
    quickSave
  };
}
const status = (message: string) => {
  const line = document.getElementById('gameDataStatus');
  if (line) line.textContent = message;
};
export function openGameData() {
  showModal(
    '<div class="eyebrow">SAVE DATA</div><h2>セーブデータ</h2><p>ゲームはこのブラウザの中だけに保存されています。ファイルに書き出しておくと、ブラウザのデータが消えたときや、別の端末・ブラウザへ移すときに読み込めます。</p><p id="gameDataNow"></p><div class="choiceActions"><button id="gameExport" class="primary">ゲームを書き出す</button><button id="gameImport">ゲームを読み込む</button></div><p id="gameDataStatus" role="status"></p><small>書き出すもの：飛行中・待機中の全機体と共通時刻、作業中の設計、保存した設計、飛行保存（F5）、言語と音の設定。</small><h3>ブラウザ内のバックアップ</h3><p id="gameBackupsNote"></p><div id="gameBackups" class="backupList"></div>'
  );
  $('#gameDataNow', 'p').textContent = '現在のゲーム：' + describe(current());
  $('#gameExport', 'button').onclick = exportGame;
  $('#gameImport', 'button').onclick = () => $('#gameFile', 'input').click();
  showBackups();
}
// The backups kept in the browser (game-file.ts listBackups): what each holds, and putting one back,
// writing one out or deleting it. Everything read from storage is shown through textContent.
const two = (n: number) => String(n).padStart(2, '0');
const madeAt = (b: StoredBackup) => new Date(b.stamp).toLocaleString();
/** What a backup holds, as one line; `readable` false when the game cannot read it. */
function describeBackup(b: StoredBackup): {line: string; readable: boolean} {
  try {
    const {game, designs} = readBackup(localStorage, b);
    return {
      readable: true,
      line: game
        ? describe(gameFileSummary({game, designs, quickSave: null}))
        : '設計一覧のみ · 保存した設計 ' + (designs?.designs.length ?? 0) + '件'
    };
  } catch (e) {
    return {readable: false, line: '読み込めないデータ（' + errorMessage(e).slice(0, 160) + '）'};
  }
}
function showBackups() {
  const list = $('#gameBackups', 'div'),
    backups = listBackups(localStorage);
  $('#gameBackupsNote', 'p').textContent =
    'ゲームを読み込んだときや、読めない保存を退避したときに、それまでのゲームをここに残します（新しい' +
    BACKUPS_KEPT +
    '件まで）。' +
    (backups.length ? '' : 'いまはありません。');
  list.replaceChildren();
  for (const b of backups) {
    const {line, readable} = describeBackup(b),
      item = document.createElement('article'),
      when = document.createElement('strong'),
      holds = document.createElement('span'),
      actions = document.createElement('div'),
      button = (label: string, run: () => void, danger = false) => {
        const el = document.createElement('button');
        el.textContent = label;
        if (danger) el.className = 'danger';
        el.onclick = run;
        actions.append(el);
      };
    when.textContent = madeAt(b);
    holds.textContent = line;
    actions.className = 'choiceActions';
    if (readable) button('このバックアップに戻す', () => confirmRestore(b, line));
    button('ファイルに書き出す', () => exportBackup(b));
    button('削除', () => confirmDelete(b, line), true);
    item.append(when, holds, actions);
    list.append(item);
  }
}
function download(name: string, text: string, type: string) {
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([text], {type}));
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function exportBackup(b: StoredBackup) {
  try {
    const at = new Date(b.stamp),
      base =
        'nemonaut-backup-' +
        at.getFullYear() +
        two(at.getMonth() + 1) +
        two(at.getDate()) +
        '-' +
        two(at.getHours()) +
        two(at.getMinutes()) +
        two(at.getSeconds()),
      names: string[] = [];
    let whole = false;
    for (const file of backupFiles(localStorage, b, {build: BUILD_ID})) {
      const name = base + (file.kind === 'game-file' ? '' : '-' + file.kind) + (file.json ? '.json' : '.txt');
      whole ||= file.kind === 'game-file';
      download(name, file.text, file.json ? 'application/json' : 'text/plain');
      names.push(name);
    }
    status(
      (whole
        ? 'バックアップをファイルに書き出しました：'
        : 'ゲームファイルにはできないため、ブラウザ内のデータをそのまま書き出しました：') + names.join(' · ')
    );
  } catch (e) {
    status('書き出せませんでした：' + errorMessage(e));
  }
}
function confirmDelete(b: StoredBackup, line: string) {
  askChoice(
    'このバックアップを削除しますか？',
    [
      'バックアップ：' + madeAt(b) + ' · ' + line,
      '削除すると元に戻せません。残しておきたいときは、先に「ファイルに書き出す」でファイルにしてください。'
    ],
    [
      {
        label: '削除する',
        danger: true,
        run: () => {
          let failed = '';
          try {
            deleteBackup(localStorage, b);
          } catch (e) {
            failed = errorMessage(e);
          }
          openGameData();
          status(failed ? '削除できませんでした：' + failed : 'バックアップを削除しました。');
        }
      },
      {label: 'やめる', primary: true, run: openGameData}
    ]
  );
}
function confirmRestore(b: StoredBackup, line: string) {
  askChoice(
    'このバックアップに戻しますか？',
    [
      'バックアップ：' + madeAt(b) + ' · ' + line,
      '現在のゲーム：' + describe(current()),
      '置き換えるもの：' +
        [
          ...(b.gameKey ? ['ゲーム（全機体・共通時刻・作業中の設計）'] : []),
          ...(b.designsKey ? ['保存した設計の一覧'] : [])
        ].join(' · '),
      '現在のゲームは、戻す前にブラウザ内のバックアップへ退避します（このバックアップと入れ替わり、あとで同じ手順で戻せます）。戻したあとページを再読み込みします。'
    ],
    [
      {
        label: 'このバックアップに戻す',
        danger: true,
        run: () => {
          // What is set aside is the game as it is now, stored first as on leaving the page.
          persistWorkspace();
          setDownInFile = false;
          craftSetDown();
          replace(keepBackup => restoreBackup(localStorage, b, {keepBackup}), true, 'restored');
        }
      },
      {label: 'やめる', primary: true, run: openGameData}
    ]
  );
}
function exportGame() {
  try {
    // The file holds what is stored: the running game is stored first, as on leaving the page.
    const fresh = persistWorkspace(),
      now = new Date(),
      two = (n: number) => String(n).padStart(2, '0'),
      a = document.createElement('a'),
      url = URL.createObjectURL(
        new Blob([writeGameFile(localStorage, {build: BUILD_ID, now})], {type: 'application/json'})
      );
    a.href = url;
    a.download =
      'nemonaut-save-' +
      now.getFullYear() +
      two(now.getMonth() + 1) +
      two(now.getDate()) +
      '-' +
      two(now.getHours()) +
      two(now.getMinutes()) +
      '.json';
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    status(
      fresh
        ? 'ゲームをファイルに書き出しました：' + a.download
        : '自動保存が止まっているため、最後に保存できた状態を書き出しました：' + a.download
    );
  } catch (e) {
    status('書き出せませんでした：' + errorMessage(e));
  }
}
async function chosen() {
  const input = $('#gameFile', 'input'),
    file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > MAX_GAME_FILE_BYTES) throw Error('ファイルが大きすぎます');
    status('ファイルを確認しています…');
    const text = await file.text();
    craftSetDown();
    const content = readGameFile(text);
    setDownInFile = craftSetDown() > 0;
    confirmImport(file.name, content);
  } catch (e) {
    // Nothing was written: the dialog stays and says why.
    if (!$('#modal', 'dialog').open || !document.getElementById('gameDataStatus')) openGameData();
    status('読み込めませんでした。何も変更していません：' + errorMessage(e));
  }
}
function confirmImport(name: string, content: GameFileContent) {
  const written = content.exportedAt ? new Date(content.exportedAt).toLocaleString() : '',
    now = current(),
    replaced = [
      'ゲーム（全機体・共通時刻・作業中の設計）',
      ...(content.designs ? ['保存した設計の一覧'] : []),
      ...(content.quickSave ? ['飛行保存（F5）'] : []),
      ...(content.language || content.audio ? ['言語と音の設定'] : [])
    ];
  askChoice(
    'このファイルのゲームに置き換えますか？',
    [
      'ファイル：' +
        playerName(name.slice(0, 80)) +
        (written ? ' · 書き出し ' + written : '') +
        (content.build ? ' · ビルド ' + content.build : ''),
      'ファイルの内容：' + describe(gameFileSummary(content)),
      '現在のゲーム：' + describe(now),
      '置き換えるもの：' + replaced.join(' · '),
      '現在のゲームと設計一覧はブラウザ内に退避します（新しい' +
        BACKUPS_KEPT +
        '件まで保持）。読み込み後にページを再読み込みします。'
    ],
    [
      {
        label: '置き換えて読み込む',
        danger: true,
        run: () => {
          // What is kept as the backup is the stored game save. After a page that ended without one, the
          // centre shows the autosave it continued from, which that save does not hold yet: stored first.
          try {
            if (localStorage.getItem(AUTOSAVE_KEY) !== null) persistWorkspace();
          } catch {}
          replace(keepBackup => applyGameFile(localStorage, content, {keepBackup}), true);
        }
      },
      {label: 'やめる', primary: true, run: openGameData}
    ]
  );
}
/** `apply` replaces the stored game (an imported file, or a backup put back) and returns the backups it made. */
function replace(
  apply: (keepBackup: boolean) => {backups: string[]},
  keepBackup: boolean,
  done: 'imported' | 'restored' = 'imported'
) {
  const refused =
    done === 'restored'
      ? '戻せませんでした。何も変更していません：'
      : '読み込めませんでした。何も変更していません：';
  let kept = false;
  try {
    kept = apply(keepBackup).backups.length > 0;
  } catch (e) {
    if (e instanceof BackupFailedError) {
      askChoice(
        '現在のゲームを退避できません',
        [
          'ブラウザの保存容量が足りず、現在のゲームをブラウザ内に退避できませんでした。まだ何も変更していません。',
          '退避せずに置き換えると、現在のゲームは元に戻せません。先に「ゲームを書き出す」でファイルに残せます。'
        ],
        [
          {label: '退避せずに置き換える', danger: true, run: () => replace(apply, false, done)},
          {label: 'やめる', primary: true, run: openGameData}
        ]
      );
      return;
    }
    openGameData();
    status(refused + errorMessage(e));
    return;
  }
  // The stored game is now the file's. This page still runs the old one: it must not save again (leaving
  // the page saves), so saving stops here and the page starts again from what was stored.
  state.workspaceError = true;
  try {
    sessionStorage.setItem(
      IMPORTED_KEY,
      (done === 'restored' ? 'restored-' : '') +
        (kept ? 'backup' : 'plain') +
        (setDownInFile || craftSetDown() > 0 ? '-setdown' : '')
    );
  } catch {}
  location.reload();
}
/** After the reload that follows an import: says so on the centre. Called once the stored game is restored. */
export function showImportNotice() {
  let imported: string | null = null;
  try {
    imported = sessionStorage.getItem(IMPORTED_KEY);
    sessionStorage.removeItem(IMPORTED_KEY);
  } catch {}
  if (!imported || state.workspaceError) return;
  $('#centerNotice', 'p').textContent =
    (imported.startsWith('restored-')
      ? 'バックアップのゲームに戻しました。'
      : 'ファイルからゲームを読み込みました。') +
    (imported.includes('backup')
      ? '以前のゲームはブラウザ内に退避してあります。「セーブデータ」から戻せます。'
      : '') +
    (imported.endsWith('setdown') ? ' ' + SET_DOWN : '');
}
/** After the start: parked craft that an older game had left under the ground of today stand on it now. */
export function showSetDownNotice() {
  if (!craftSetDown() || state.workspaceError) return;
  const notice = $('#centerNotice', 'p');
  notice.textContent = [notice.textContent, SET_DOWN].filter(Boolean).join(' ');
}
export function wireGameData() {
  $('#centerData', 'button').onclick = openGameData;
  $('#gameFile', 'input').onchange = () => void chosen();
}
