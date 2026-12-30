// The whole game as one file: the game save (world and workshop draft), the saved designs, the quick
// save and the settings worth carrying to another browser. Pure: storage is passed in, no DOM.
//   readGameFile(text)   checks a file completely with the validators the game itself reads storage with;
//                        nothing is written. The file is untrusted input.
//   applyGameFile(...)   keeps the current game and designs as backups (newest BACKUPS_KEPT each), then
//                        replaces them; a failure on the way puts every key back as it was.
//   listBackups(...)     the backups in the browser, one entry per moment; readBackup checks one,
//                        restoreBackup puts one back through applyGameFile, backupFiles writes one out.
// A bare game save (the text under GAME_KEY, as an older build stores it) is accepted as a file too.
import {readSave, saveText} from './paint-save.js';
import {saveKind, isSaveKind} from './app-id.js';
import {validateGame, type CenteredGame, type SavedGame} from './game-save.js';
import {
  GAME_KEY,
  AUTOSAVE_KEY,
  QUICK_SAVE_KEY,
  MAX_SAVE_LENGTH,
  MAX_QUICK_SAVE_LENGTH,
  backupStoredText,
  pruneStoredBackups,
  storedBackups,
  type KeyedStorage
} from './game-storage.js';
import {
  DESIGN_LIBRARY_KEY,
  MAX_DESIGN_LIBRARY_LENGTH,
  readDesignLibrary,
  type DesignLibrary,
  type DesignLibraryInput
} from './design-library.js';
import {worldFromFlight} from './world-save.js';
import type {SavedFlight} from './flight-save.js';
import {LANG_KEY, type Language} from './i18n.js';
import {hasKompeito, KOMPEITO_KEY} from './kompeito.js';
import {AUTO_WARP_KEY} from './auto-warp.js';
import {AUDIO_KEY, audioSettings, type AudioSettings, type AudioSettingsInput} from './game-audio.js';

export const GAME_FILE_FORMAT = saveKind('game-file'),
  GAME_FILE_VERSION = 1,
  /** Characters. The three stores a file carries, at their own limits, plus the wrapper. */
  MAX_GAME_FILE_LENGTH = MAX_SAVE_LENGTH + MAX_DESIGN_LIBRARY_LENGTH + MAX_QUICK_SAVE_LENGTH + 10000,
  /** Bytes: a file larger than this is refused before it is read (UTF-8 takes up to 3 bytes a character). */
  MAX_GAME_FILE_BYTES = MAX_GAME_FILE_LENGTH * 3,
  /** Backups kept of the game and of the design library, each: the newest ones. */
  BACKUPS_KEPT = 3;

/** What a checked file holds; `designs`, `quickSave`, `language` and `audio` are null when it has none. */
export interface GameFileContent {
  /** The build that wrote the file ('' for a bare game save). */
  build: string;
  /** ISO time the file was written ('' when unknown). */
  exportedAt: string;
  game: CenteredGame;
  designs: DesignLibrary | null;
  quickSave: SavedFlight | null;
  language: Language | null;
  audio: AudioSettings | null;
  /** Automatic time warp (auto-warp-ui.ts); null in a file written before it was carried. */
  autoWarp: boolean | null;
  /** What was brought home (kompeito.ts); it is never taken away by a file. */
  kompeito: boolean;
}
export interface GameFileSummary {
  universalTime: number;
  vessels: number;
  designs: number | null;
  quickSave: boolean;
}
export const gameFileSummary = (
  c: Pick<GameFileContent, 'game' | 'designs' | 'quickSave'>
): GameFileSummary => ({
  universalTime: c.game.world.universalTime,
  vessels: c.game.world.vessels.length,
  designs: c.designs ? c.designs.designs.length : null,
  quickSave: !!c.quickSave
});

/** What a file's JSON is read as. Nothing here is trusted: the validators check every field they use. */
interface GameFileInput {
  kind?: unknown;
  format?: unknown;
  version?: unknown;
  build?: unknown;
  exportedAt?: unknown;
  game?: SavedGame | null;
  designs?: DesignLibraryInput | null;
  quickSave?: SavedFlight | null;
  settings?: {
    language?: unknown;
    audio?: AudioSettingsInput | null;
    autoWarp?: unknown;
    kompeito?: unknown;
  } | null;
}
/** For JSON.parse: a "__proto__" key in the text is dropped, never assigned. */
const plain = (key: string, value: unknown): unknown => (key === '__proto__' ? undefined : value);
const isRecord = (v: unknown): v is object => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * The file text for what `storage` holds now. The caller saves the running game first. Stored text that
 * is not JSON cannot be put in a file and throws; nothing else is checked here (readGameFile does that).
 */
export function writeGameFile(
  storage: Pick<Storage, 'getItem'>,
  {build, now = new Date()}: {build: string; now?: Date}
): string {
  const stored = (key: string, unreadable: string): unknown => {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    try {
      const value: unknown = JSON.parse(raw, plain);
      return value;
    } catch {
      throw Error(unreadable);
    }
  };
  const game = stored(GAME_KEY, 'ブラウザ内のゲームの保存を読めないため、書き出せません');
  if (game === null) throw Error('書き出すゲームの保存がありません');
  const language = storage.getItem(LANG_KEY),
    autoWarp = storage.getItem(AUTO_WARP_KEY);
  let audio: AudioSettings | null = null;
  try {
    const raw = storage.getItem(AUDIO_KEY);
    if (raw !== null) audio = audioSettings(JSON.parse(raw));
  } catch {}
  let quickSave: unknown = null;
  try {
    quickSave = stored(QUICK_SAVE_KEY, '');
  } catch {}
  return JSON.stringify({
    format: GAME_FILE_FORMAT,
    version: GAME_FILE_VERSION,
    build,
    exportedAt: now.toISOString(),
    game,
    designs: stored(DESIGN_LIBRARY_KEY, 'ブラウザ内の設計一覧を読めないため、書き出せません'),
    quickSave,
    settings: {
      language: language === 'ja' || language === 'en' ? language : null,
      audio,
      autoWarp: autoWarp === null ? null : autoWarp === '1',
      ...(hasKompeito(storage) && {kompeito: true})
    }
  });
}

/**
 * Checks a game file and returns its content as the game's own validators rebuild it. Throws, with a
 * message for the player, on anything it cannot accept; storage is not involved.
 */
export function readGameFile(source: string): GameFileContent {
  if (typeof source !== 'string' || source.length > MAX_GAME_FILE_LENGTH)
    throw Error('ファイルが大きすぎます');
  let data: GameFileInput | null;
  try {
    data = readSave(source);
  } catch {
    throw Error('ファイルを読めません（JSONではありません）');
  }
  if (!isRecord(data)) throw Error('Nemonautのゲームファイルではありません');
  // A bare game save, as it lies in the browser's storage.
  if (isSaveKind(data.kind, 'game')) {
    const bare: SavedGame = readSave(source);
    return {
      build: '',
      exportedAt: '',
      game: checkedGame(bare),
      designs: null,
      quickSave: null,
      language: null,
      audio: null,
      autoWarp: null,
      kompeito: false
    };
  }
  if (data.format !== GAME_FILE_FORMAT) throw Error('Nemonautのゲームファイルではありません');
  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    throw Error('ゲームファイルの版が不正です');
  if (version > GAME_FILE_VERSION)
    throw Error(
      'このファイルは新しい版のNemonautで書き出されています。ページを再読み込みして最新版で読み込んでください'
    );
  const settings = isRecord(data.settings) ? data.settings : null,
    language = settings?.language,
    exportedAt = text(data.exportedAt, 40);
  return {
    build: text(data.build, 40),
    exportedAt: Number.isFinite(Date.parse(exportedAt)) ? exportedAt : '',
    game: checkedGame(data.game),
    designs: data.designs === null || data.designs === undefined ? null : checkedDesigns(data.designs),
    quickSave:
      data.quickSave === null || data.quickSave === undefined ? null : checkedQuickSave(data.quickSave),
    language: language === 'ja' || language === 'en' ? language : null,
    audio: isRecord(settings?.audio) ? audioSettings(settings.audio) : null,
    autoWarp: typeof settings?.autoWarp === 'boolean' ? settings.autoWarp : null,
    kompeito: settings?.kompeito === true
  };
}
function checkedGame(value: SavedGame | null | undefined): CenteredGame {
  if (!isRecord(value)) throw Error('ファイルにゲームの保存がありません');
  let game: CenteredGame;
  try {
    game = validateGame(value);
  } catch (e) {
    throw Error('ファイルのゲームを読めません：' + (e instanceof Error ? e.message : String(e)));
  }
  if (JSON.stringify(game).length > MAX_SAVE_LENGTH) throw Error('ファイルのゲームが大きすぎます');
  return game;
}
function checkedDesigns(value: DesignLibraryInput): DesignLibrary {
  if (!isRecord(value)) throw Error('ファイルの設計一覧を読めません');
  try {
    return readDesignLibrary(value);
  } catch (e) {
    throw Error('ファイルの設計一覧を読めません：' + (e instanceof Error ? e.message : String(e)));
  }
}
function checkedQuickSave(value: SavedFlight): SavedFlight {
  if (!isRecord(value)) throw Error('ファイルの飛行保存を読めません');
  if (JSON.stringify(value).length > MAX_QUICK_SAVE_LENGTH) throw Error('ファイルの飛行保存が大きすぎます');
  try {
    // Loaded as a flight and written back, as F9 would; the record itself is stored as it came.
    worldFromFlight(value);
  } catch (e) {
    throw Error('ファイルの飛行保存を読めません：' + (e instanceof Error ? e.message : String(e)));
  }
  return value;
}

/** The current game could not be kept as a backup (storage full): nothing was replaced. */
export class BackupFailedError extends Error {
  constructor() {
    super('現在のゲームをブラウザ内に退避できませんでした（保存容量の不足）');
    this.name = 'BackupFailedError';
  }
}
/**
 * Copies `source` to a backup key. When the storage is full, older backups (the game's first, then the
 * designs') are given up one by one to make room, never one of `made`; without room even then,
 * BackupFailedError.
 */
function backup(
  storage: KeyedStorage,
  source: string,
  stamp: number,
  made: readonly string[],
  held: readonly string[] = []
): string | null {
  for (;;) {
    try {
      return backupStoredText(storage, source, stamp);
    } catch {
      const oldest = [
        ...storedBackups(storage, GAME_KEY),
        ...storedBackups(storage, DESIGN_LIBRARY_KEY)
      ].find(key => !made.includes(key) && !held.includes(key));
      if (oldest === undefined) throw new BackupFailedError();
      storage.removeItem(oldest);
    }
  }
}
/**
 * Replaces the stored game with the file's content. The file's designs, quick save, language and sound
 * settings replace the stored ones where the file has them; what the file lacks stays as it is.
 * `keepBackup: false` replaces without keeping the current game (the player's choice after
 * BackupFailedError). On any failure every key is put back and the error is thrown. Backups older than
 * the newest BACKUPS_KEPT are removed afterwards.
 * `consume`: backup keys this content was read from (restoreBackup). They are never given up for room, and
 * they are removed once the replace has succeeded, before the others are counted: what they held is the
 * game now, so the backup just made takes their place instead of pushing another backup out.
 */
export function applyGameFile(
  storage: KeyedStorage,
  content: GameFileContent,
  {
    stamp = Date.now(),
    keepBackup = true,
    consume = []
  }: {stamp?: number; keepBackup?: boolean; consume?: readonly string[]} = {}
): {backups: string[]} {
  const game = saveText(content.game),
    next: [key: string, value: string][] = [];
  if (content.designs) next.push([DESIGN_LIBRARY_KEY, saveText(content.designs)]);
  if (content.quickSave) next.push([QUICK_SAVE_KEY, saveText(content.quickSave)]);
  if (content.language) next.push([LANG_KEY, content.language]);
  if (content.audio) next.push([AUDIO_KEY, JSON.stringify(content.audio)]);
  if (content.autoWarp !== null) next.push([AUTO_WARP_KEY, content.autoWarp ? '1' : '0']);
  if (content.kompeito) next.push([KOMPEITO_KEY, '1']);
  const before = new Map<string, string | null>(
      [GAME_KEY, AUTOSAVE_KEY, ...next.map(([key]) => key)].map(key => [key, storage.getItem(key)])
    ),
    backups: string[] = [];
  const undo = () => {
    for (const key of backups) storage.removeItem(key);
    for (const [key, value] of before) {
      try {
        if (value === null) storage.removeItem(key);
        else if (storage.getItem(key) !== value) storage.setItem(key, value);
      } catch {}
    }
  };
  try {
    if (keepBackup)
      for (const [key, value] of [[GAME_KEY, game], ...next.filter(([key]) => key === DESIGN_LIBRARY_KEY)]) {
        // What is not changed needs no copy.
        if (before.get(key) === value) continue;
        const kept = backup(storage, key, stamp, backups, consume);
        if (kept) backups.push(kept);
      }
    // Written past the other-tab guard on purpose: the player chose to replace whatever is stored. This
    // page must not save again before it has read the new game (the caller reloads).
    storage.setItem(GAME_KEY, game);
    // An autosave belongs to the game it was taken in.
    storage.removeItem(AUTOSAVE_KEY);
    for (const [key, value] of next) storage.setItem(key, value);
  } catch (e) {
    undo();
    throw e;
  }
  for (const key of consume) storage.removeItem(key);
  pruneStoredBackups(storage, BACKUPS_KEPT, GAME_KEY);
  pruneStoredBackups(storage, BACKUPS_KEPT, DESIGN_LIBRARY_KEY);
  return {backups};
}

/**
 * One backup as the player sees it: the game and the design library set aside at the same moment (an
 * import keeps both under one time stamp), or either alone.
 */
export interface StoredBackup {
  /** The part of the keys after `-backup-`: the time stamp, with a counter when two share it. */
  id: string;
  /** When it was made (milliseconds, as Date.now gives). */
  stamp: number;
  gameKey: string | null;
  designsKey: string | null;
}
/** The backups in `storage`, newest first. */
export function listBackups(storage: KeyedStorage): StoredBackup[] {
  const entries = new Map<string, StoredBackup>(),
    entry = (key: string, source: string): StoredBackup => {
      const id = key.slice(source.length + '-backup-'.length);
      let found = entries.get(id);
      if (!found) entries.set(id, (found = {id, stamp: parseInt(id, 10), gameKey: null, designsKey: null}));
      return found;
    };
  for (const key of storedBackups(storage, GAME_KEY)) entry(key, GAME_KEY).gameKey = key;
  for (const key of storedBackups(storage, DESIGN_LIBRARY_KEY))
    entry(key, DESIGN_LIBRARY_KEY).designsKey = key;
  const index = (b: StoredBackup) => Number(b.id.split('-')[1] ?? 0);
  return [...entries.values()].sort((a, b) => b.stamp - a.stamp || index(b) - index(a));
}
/** What a backup holds; a part it does not have is null. */
export interface BackupContent {
  game: CenteredGame | null;
  designs: DesignLibrary | null;
}
function backupText(storage: Pick<Storage, 'getItem'>, key: string, max: number): string {
  const raw = storage.getItem(key);
  if (raw === null) throw Error('バックアップが見つかりません（別のタブで削除された可能性があります）');
  if (raw.length > max) throw Error('バックアップが大きすぎます');
  return raw;
}
// JSON.parse gives `any`, as everywhere a stored text is read; the caller names what it is checked as.
function parsedBackup(raw: string) {
  try {
    return readSave(raw);
  } catch {
    throw Error('JSONではありません');
  }
}
/**
 * Checks a backup with the validators the game reads its own storage with and returns what it holds.
 * Throws, with a message for the player, when any part of it cannot be read; nothing is written.
 */
export function readBackup(storage: Pick<Storage, 'getItem'>, backup: StoredBackup): BackupContent {
  let game: CenteredGame | null = null,
    designs: DesignLibrary | null = null;
  if (backup.gameKey !== null) {
    const raw = backupText(storage, backup.gameKey, MAX_SAVE_LENGTH);
    try {
      const saved: SavedGame | null = parsedBackup(raw);
      if (!isRecord(saved)) throw Error('ゲーム保存の形式が不正です');
      game = validateGame(saved);
    } catch (e) {
      throw Error('バックアップのゲームを読めません：' + (e instanceof Error ? e.message : String(e)));
    }
  }
  if (backup.designsKey !== null) {
    const raw = backupText(storage, backup.designsKey, MAX_DESIGN_LIBRARY_LENGTH);
    try {
      const input: DesignLibraryInput | null = parsedBackup(raw);
      if (!isRecord(input)) throw Error('設計一覧の形式が不正です');
      designs = readDesignLibrary(input);
    } catch (e) {
      throw Error('バックアップの設計一覧を読めません：' + (e instanceof Error ? e.message : String(e)));
    }
  }
  if (!game && !designs) throw Error('バックアップが見つかりません（別のタブで削除された可能性があります）');
  return {game, designs};
}
/**
 * Puts a backup back as the stored game, through applyGameFile: the current game (and the design library,
 * when the backup has one) is kept as a new backup first, and a failure leaves every key as it was. The
 * backup is checked first and refused, with storage untouched, when it cannot be read. A backup of the
 * design library alone leaves the game as it is. The restored backup's own keys are removed on success
 * (the new backup of the replaced game takes their place), so no other backup is lost by restoring.
 */
export function restoreBackup(
  storage: KeyedStorage,
  backup: StoredBackup,
  options: {stamp?: number; keepBackup?: boolean} = {}
): {backups: string[]} {
  const content = readBackup(storage, backup);
  let game = content.game;
  if (!game) {
    const raw = storage.getItem(GAME_KEY);
    try {
      if (raw === null || raw.length > MAX_SAVE_LENGTH) throw Error();
      const saved: SavedGame = readSave(raw);
      game = validateGame(saved);
    } catch {
      throw Error('現在のゲームの保存を読めないため、設計一覧だけのバックアップは戻せません');
    }
  }
  return applyGameFile(
    storage,
    {
      build: '',
      exportedAt: '',
      game,
      designs: content.designs,
      quickSave: null,
      language: null,
      audio: null,
      autoWarp: null,
      kompeito: false
    },
    {...options, consume: [backup.gameKey, backup.designsKey].filter(key => key !== null)}
  );
}
/** Removes a backup (both of its parts). */
export function deleteBackup(storage: KeyedStorage, backup: StoredBackup): void {
  for (const key of [backup.gameKey, backup.designsKey]) if (key !== null) storage.removeItem(key);
}
/** A file a backup is written out as. */
export interface BackupFile {
  /** 'game-file': a game file as writeGameFile makes it (it can be imported); otherwise the stored text of one part as it is. */
  kind: 'game-file' | 'game' | 'designs';
  text: string;
  /** The text is JSON. */
  json: boolean;
}
/**
 * The file(s) for a backup: one game file, in the format of a normal export, when the backup holds a game
 * and all of it can be read; otherwise the stored text of each part exactly as it is, so that data the
 * game cannot read can still be taken out of the browser.
 */
export function backupFiles(
  storage: Pick<Storage, 'getItem'>,
  backup: StoredBackup,
  {build, now = new Date()}: {build: string; now?: Date}
): BackupFile[] {
  let readable = false;
  try {
    readable = !!readBackup(storage, backup).game;
  } catch {}
  if (readable)
    return [
      {
        kind: 'game-file',
        json: true,
        text: writeGameFile(
          {
            getItem: key =>
              key === GAME_KEY && backup.gameKey !== null
                ? storage.getItem(backup.gameKey)
                : key === DESIGN_LIBRARY_KEY && backup.designsKey !== null
                  ? storage.getItem(backup.designsKey)
                  : null
          },
          {build, now}
        )
      }
    ];
  const files: BackupFile[] = [];
  for (const [kind, key] of [
    ['game', backup.gameKey],
    ['designs', backup.designsKey]
  ] as const) {
    const text = key === null ? null : storage.getItem(key);
    if (text === null) continue;
    let json = true;
    try {
      JSON.parse(text);
    } catch {
      json = false;
    }
    files.push({kind, text, json});
  }
  if (!files.length) throw Error('バックアップが見つかりません（別のタブで削除された可能性があります）');
  return files;
}
