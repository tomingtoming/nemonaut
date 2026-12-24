// Names the player gave (craft, saved designs, parts on the shelf) inside the game's own sentences. In English
// the texts on screen are translated piece by piece (i18n.ts), and a Japanese word in a name would be
// translated with them. So whatever puts a name into a text to be shown passes it through playerName(): in the
// English display it is then enclosed in a pair of invisible marks, and the translator leaves what stands
// between them as it is. The marks are Unicode's own for a piece of foreign text (first strong isolate, pop
// directional isolate), so a name written from right to left does not reorder the sentence either. Only texts
// to be shown carry them: never a save, a file or a field one types in (plainName takes them off).
// In the Japanese display nothing is marked. Pure but for that one switch.

const OPEN = '\u2068',
  CLOSE = '\u2069',
  MARKED = /(\u2068[^\u2069]*\u2069)/,
  MARKS = /[\u2068\u2069]/g;
/** The craft a practice flight meets. */
export const PRACTICE_TARGETS = {docking: '接続先 · Magpie', transfer: '移送先 · Magpie'} as const;
/** Names the game itself gives: they are translated like any other text. */
const GIVEN: ReadonlySet<string> = new Set([
  ...Object.values(PRACTICE_TARGETS),
  '名称未設定の機体',
  '以前の保存'
]);
/** What the game puts after the name of a craft for a piece of it (separation-name.ts, fracture.ts). */
const PIECE = /^(.*?)((?: \/ (?:分離|分裂|残骸) \d+)+)$/s;
let marking = false;
/** Set once at the start, by the translation (i18n.ts). */
export function markPlayerNames(on: boolean): void {
  marking = on;
}
/** A name as it goes into a text to be shown; '' stays ''. Marked twice is marked once. */
export function playerName(name: string | null | undefined): string {
  if (!name || !marking) return name ?? '';
  const plain = plainName(name),
    [, stem, piece] = PIECE.exec(plain) ?? [plain, plain, ''];
  return (GIVEN.has(stem) || !stem ? stem : OPEN + stem + CLOSE) + piece;
}
/** The text without the marks. */
export const plainName = (text: string): string => text.replace(MARKS, '');
/** Translates a text except for the names marked in it. */
export function aroundNames(text: string, translate: (piece: string) => string): string {
  if (!text.includes(OPEN)) return translate(text);
  return text
    .split(MARKED)
    .map(piece => (MARKED.test(piece) ? piece : translate(piece)))
    .join('');
}
