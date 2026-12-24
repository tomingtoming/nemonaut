import {storageKey} from './app-id.js';
import {saveKind, isSaveKind} from './app-id.js';
import {
  gameRecord,
  validateGame,
  writeGame,
  type SavedGame,
  type CenteredGame,
  type WorkshopDraft
} from './game-save.js';
import {readSave, saveText} from './paint-save.js';
import {worldFromFlight} from './world-save.js';
import type {SavedFlight} from './flight-save.js';

/** `removeItem` is used when the storage has it (a browser's always does). */
export type GameStorage = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;
/** Storage whose keys can be listed and removed: what backup retention and a game-file import need. */
export type KeyedStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export const GAME_KEY = storageKey('game-v1');
/**
 * The autosave: the flight in progress and the workshop draft as they were a moment ago, written
 * without the full check a game save gets (that check loads every vessel into the physics engine, far too
 * slow to do during a flight). It is checked when it is read instead, and it counts only on top of the game
 * save it was taken after (`base`); every game save removes it. See readAutosave.
 */
export const AUTOSAVE_KEY = storageKey('game-autosave-v1');
/** The quick save of one flight (F5/F9, quick-save.ts). */
export const QUICK_SAVE_KEY = storageKey('flight-v1');
export const MAX_SAVE_LENGTH = 4000000,
  MAX_QUICK_SAVE_LENGTH = 2000000;
// Another tab of the game shares this storage. Each storage remembers the save texts (game and autosave)
// this page last read or wrote; a write finding different text there would replace another tab's newer
// progress, so it is refused.
const known = new WeakMap<GameStorage, {game: string | null; autosave: string | null}>();
export class StaleSaveError extends Error {
  constructor() {
    super('別のタブでゲームが保存されています');
    this.name = 'StaleSaveError';
  }
}
/** True when the save text in storage is not the one this page last read or wrote. */
export function storedGameChanged(
  storage: GameStorage,
  current: string | null = storage.getItem(GAME_KEY)
): boolean {
  const last = known.get(storage);
  return !!last && (last.game !== current || last.autosave !== storage.getItem(AUTOSAVE_KEY));
}
export function readStoredGame(storage: GameStorage): CenteredGame | null {
  const raw = storage.getItem(GAME_KEY);
  known.set(storage, {game: raw, autosave: storage.getItem(AUTOSAVE_KEY)});
  if (raw === null) return null;
  if (raw.length > MAX_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  return validateGame(readSave(raw));
}
export function writeStoredGame(storage: GameStorage, value: SavedGame): void {
  const serialized = saveText(writeGame(value));
  if (serialized.length > MAX_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  if (storedGameChanged(storage)) throw new StaleSaveError();
  // localStorage.setItem is atomic: a failed write leaves the previous save in place.
  storage.setItem(GAME_KEY, serialized);
  // The game save is now the newest state: an autosave taken before it is not needed any more.
  let autosave = storage.getItem(AUTOSAVE_KEY);
  if (autosave !== null && storage.removeItem) {
    storage.removeItem(AUTOSAVE_KEY);
    autosave = null;
  }
  known.set(storage, {game: serialized, autosave});
}
/** A short fingerprint of a save text (FNV-1a over its characters, with its length). */
function textMark(text: string | null): string {
  if (text === null) return 'none';
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return text.length + ':' + (h >>> 0).toString(16);
}
export interface AutosaveInput {
  /** The record of the flight in progress (flight-save.ts saveFlight, with its meta); null in the workshop. */
  flight: SavedFlight | null;
  /** The workshop draft, parts in the editing frame as the editor holds them. */
  workshop: WorkshopDraft;
}
/**
 * Writes the autosave. Cheap on purpose: the record is stored as it is, unchecked. Refused like a game
 * save when another tab has saved since this page read (StaleSaveError); a failed write leaves the
 * previous autosave and the game save in place.
 */
export function writeAutosave(storage: GameStorage, {flight, workshop}: AutosaveInput): void {
  const game = storage.getItem(GAME_KEY);
  if (storedGameChanged(storage, game)) throw new StaleSaveError();
  const serialized = saveText({
    kind: saveKind('autosave'),
    version: 1,
    base: textMark(game),
    flight,
    workshop
  });
  if (serialized.length > MAX_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  storage.setItem(AUTOSAVE_KEY, serialized);
  known.set(storage, {game, autosave: serialized});
}
/**
 * The game as the stored autosave continues it: `game` (what readStoredGame returned for this storage)
 * with the autosaved flight as its world and the autosaved draft. null when there is no autosave;
 * throws when there is one that cannot be used (not taken after this game save, or it fails the checks
 * every save gets when read) — the caller then goes on with `game` and may say so.
 */
export function readAutosave(storage: GameStorage, game: CenteredGame | null): CenteredGame | null {
  const raw = storage.getItem(AUTOSAVE_KEY);
  if (raw === null) return null;
  if (raw.length > MAX_SAVE_LENGTH) throw Error('保存データが大きすぎます');
  const value: {kind?: unknown; version?: unknown; base?: unknown} & Partial<AutosaveInput> = readSave(raw);
  if (
    !isSaveKind(value?.kind, 'autosave') ||
    value.version !== 1 ||
    value.base !== textMark(storage.getItem(GAME_KEY))
  )
    throw Error('自動保存が現在のゲーム保存と対応していません');
  const world = value.flight
    ? worldFromFlight(value.flight)
    : (game?.world ?? worldFromFlight(null, {universalTime: 0}));
  // Time does not run backwards: an autosave from before the game save's clock is not its continuation.
  if (game && world.universalTime < game.world.universalTime)
    throw Error('自動保存が現在のゲーム保存より古い時刻です');
  return gameRecord({world, draft: value.workshop});
}
/** Copies the text under `source` to a new `<source>-backup-<stamp>` key; null when there is nothing to copy. */
export function backupStoredText(
  storage: GameStorage,
  source: string,
  stamp: number = Date.now()
): string | null {
  const raw = storage.getItem(source);
  if (raw === null) return null;
  let key = source + '-backup-' + stamp,
    index = 1;
  while (storage.getItem(key) !== null) key = source + '-backup-' + stamp + '-' + index++;
  storage.setItem(key, raw);
  return key;
}
export function backupStoredGame(storage: GameStorage, stamp: number = Date.now()): string | null {
  return backupStoredText(storage, GAME_KEY, stamp);
}
/** The backup keys of `source` in this storage, oldest first (by the time stamp in the key, then its counter). */
export function storedBackups(storage: KeyedStorage, source: string = GAME_KEY): string[] {
  const prefix = source + '-backup-',
    found: {key: string; stamp: number; index: number}[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const match = /^(\d+)(?:-(\d+))?$/.exec(key.slice(prefix.length));
    if (match) found.push({key, stamp: Number(match[1]), index: Number(match[2] ?? 0)});
  }
  return found.sort((a, b) => a.stamp - b.stamp || a.index - b.index).map(f => f.key);
}
/**
 * Removes all but the newest `keep` backups of `source`, so that backups cannot fill the browser's
 * storage (about 5 million characters for the whole site). Returns the removed keys.
 */
export function pruneStoredBackups(storage: KeyedStorage, keep: number, source: string = GAME_KEY): string[] {
  const all = storedBackups(storage, source),
    removed = all.slice(0, Math.max(0, all.length - Math.max(0, keep)));
  for (const key of removed) storage.removeItem(key);
  return removed;
}
