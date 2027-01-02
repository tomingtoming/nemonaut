// English display. The UI text is written in Japanese in the code; with English selected, every
// text node, the title/aria-label/placeholder attributes, the document title and canvas text are
// rewritten through dist/i18n/en.json, whose keys are the Japanese source strings (literal pieces
// of concatenations, so dynamic text such as "残り 4.25 m/s" translates piece by piece).
// Japanese display (the default for Japanese browsers) changes nothing.
import {storageKey} from './app-id.js';
import {withBodyNames} from './body-names.js';
import {aroundNames, markPlayerNames, plainName} from './player-name.js';
import {steadyJson} from './steady-fetch.js';

export type Language = 'ja' | 'en';
export type Translator = (text: string) => string;
export interface TranslationOptions {
  document?: Document;
  language?: Language;
  fetchJson?: (url: URL) => Promise<Record<string, string>>;
}
// The walk reads Text.data on text nodes and the attribute API on elements, after checking nodeType.
interface TextLike {
  data: string;
}
interface ElementLike {
  tagName: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}
const isTextNode = <N extends Node>(node: N): node is N & TextLike => node.nodeType === 3;
const isElementNode = <N extends Node>(node: N): node is N & ElementLike => node.nodeType === 1;
type CanvasTextMethod = (this: CanvasRenderingContext2D, text: string, ...rest: never[]) => unknown;
const JA = /[぀-ヿ㐀-鿿！-｠]/;
export const LANG_KEY = storageKey('lang');
const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'label'];
// Labels on form fields translate; the value/content of a field the player types in does not, nor does a name
// the player gave where the game shows it (player-name.ts).
const SKIP = new Set(['SCRIPT', 'STYLE']),
  FIELDS = new Set(['TEXTAREA', 'INPUT']);

// `storage` left out means the page's localStorage. Reading that property itself throws where the browser
// blocks site data (SecurityError), so it is read inside the try like any other storage failure.
export function currentLanguage(
  storage?: Storage | null,
  navigatorLanguage: string | null | undefined = globalThis.navigator?.language
): Language {
  try {
    const v = (storage === undefined ? globalThis.localStorage : storage)?.getItem(LANG_KEY);
    if (v === 'ja' || v === 'en') return v;
  } catch {}
  return String(navigatorLanguage || 'ja')
    .toLowerCase()
    .startsWith('ja')
    ? 'ja'
    : 'en';
}
export function setLanguage(language: Language, storage?: Storage): void {
  try {
    (storage ?? globalThis.localStorage).setItem(LANG_KEY, language);
  } catch {}
  globalThis.location?.reload();
}
/** What pieces put together leave wrong in English: one of a thing, and the corner brackets round a name. */
const tidy = (text: string): string =>
  text
    .replace(/(?<![\d.,])1 (part|piece|set|fin|wheel|stage)s\b/g, '1 $1')
    .replace(/「([^「」"”]*)["”」]/g, '“$1”')
    .replaceAll('、', ', ');
// Longest keys first, so "モナカ周回" wins over "モナカ" at the same position.
export function makeTranslator(dictionary: Record<string, string>): Translator {
  const words = new Map(Object.entries(dictionary));
  // 「部品 · 」 beside 「部品」 says nothing more, and would take the dot from a phrase that begins with it.
  for (const [k, v] of words)
    if (k.endsWith(' · ') && words.get(k.slice(0, -3)) + ' · ' === v) words.delete(k);
  const keys = [...words.keys()].filter(k => JA.test(k)).sort((a, b) => b.length - a.length);
  if (!keys.length) return (s: string) => s;
  const pattern = new RegExp(keys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'),
    cache = new Map<string, string>();
  const one = (text: string) => {
    if (!JA.test(text)) return text;
    let out = cache.get(text);
    if (out !== undefined) return out;
    out = tidy(
      text.replace(pattern, (m, at: number) => {
        const word = words.get(m) ?? m;
        // 「2部品」: a heading's word after a number is an ordinary one.
        return /\d/.test(text[at - 1] ?? '') && /^[A-Z][a-z]/.test(word)
          ? ' ' + word[0].toLowerCase() + word.slice(1)
          : word;
      })
    );
    if (cache.size > 20000) cache.clear();
    cache.set(text, out);
    return out;
  };
  return (text: string) => (typeof text === 'string' ? aroundNames(text, one) : text);
}
let shownAs: Translator = text => text;
/** A text of the game as the player reads it: what is searched for is what stands on the screen. */
export const asShown = (text: string): string => shownAs(text);
export function translateTree(root: Node, translate: Translator): void {
  const walk = (node: Node) => {
    if (isTextNode(node)) {
      const t = translate(node.data);
      if (t !== node.data) node.data = t;
      return;
    }
    if (!isElementNode(node) || SKIP.has(node.tagName)) return;
    for (const a of ATTRIBUTES) {
      const v = node.getAttribute(a);
      if (v) {
        const t = translate(v);
        if (t !== v) node.setAttribute(a, t);
      }
    }
    if (FIELDS.has(node.tagName)) return;
    for (const child of node.childNodes) walk(child);
  };
  walk(root);
}
export async function installTranslation({
  document: doc = globalThis.document,
  language = currentLanguage(),
  fetchJson = (url: URL) => steadyJson(url.href)
}: TranslationOptions = {}): Promise<Translator | null> {
  if (language !== 'en' || !doc) return null;
  doc.documentElement.lang = 'en';
  markPlayerNames(true);
  const translate = makeTranslator(
    withBodyNames(await fetchJson(new URL('./i18n/en.json', import.meta.url)))
  );
  shownAs = translate;
  translateTree(doc.documentElement, translate);
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'characterData') translateTree(r.target, translate);
      else if (r.type === 'attributes') translateTree(r.target, translate);
      else for (const n of r.addedNodes) translateTree(n, translate);
    }
  }).observe(doc.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRIBUTES
  });
  // Canvas labels (maps, navball, part windows) are drawn, not in the DOM.
  const proto: Record<'fillText' | 'strokeText' | 'measureText', CanvasTextMethod> | undefined =
    globalThis.CanvasRenderingContext2D?.prototype;
  if (proto)
    for (const name of ['fillText', 'strokeText', 'measureText'] as const) {
      const original = proto[name];
      proto[name] = function (text: string, ...rest: never[]) {
        return original.call(this, plainName(translate(String(text))), ...rest);
      };
    }
  return translate;
}
