import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeTranslator, currentLanguage, translateTree} from '../dist/i18n.js';
import {extract} from '../tools/i18n-extract.mjs';

const JA = /[぀-ヿ㐀-鿿！-｠]/;
test('longest keys win and concatenated text translates piece by piece', () => {
  const t = makeTranslator({
    モナカ: 'Monaka',
    モナカ周回: 'Monaka orbit',
    '残り ': 'Remaining ',
    ' · 開始まで ': ' · starts in ',
    秒: ' s'
  });
  assert.equal(t('モナカ周回へ'), 'Monaka orbitへ', 'longest key at the same position');
  assert.equal(t('残り 4.25 m/s · 開始まで 50.6秒'), 'Remaining 4.25 m/s · starts in 50.6 s');
  assert.equal(t('Pioneer / 01'), 'Pioneer / 01', 'text without Japanese is untouched');
  assert.equal(makeTranslator({})('モナカ'), 'モナカ');
});
test('language comes from the saved choice, else the browser language', () => {
  const store = v => ({getItem: () => v});
  assert.equal(currentLanguage(store(null), 'ja-JP'), 'ja');
  assert.equal(currentLanguage(store(null), 'en-US'), 'en');
  assert.equal(currentLanguage(store('ja'), 'en-US'), 'ja');
  assert.equal(currentLanguage(store('en'), 'ja'), 'en');
  assert.equal(
    currentLanguage(
      {
        getItem() {
          throw Error('blocked');
        }
      },
      'fr'
    ),
    'en'
  );
});
test('a page whose localStorage property throws (site data blocked) still gets a language', () => {
  // Chrome and Firefox throw a SecurityError from the window.localStorage getter itself when the
  // site may not store data; app.ts calls currentLanguage() with no arguments at start-up.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    }
  });
  try {
    assert.equal(currentLanguage(undefined, 'en-US'), 'en');
    assert.equal(currentLanguage(undefined, 'ja'), 'ja');
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete globalThis.localStorage;
  }
});
test('text nodes and labels translate; typed input values do not', () => {
  const t = makeTranslator({保存: 'Save', 機体名: 'Craft name'});
  const text = {nodeType: 3, data: '保存'},
    attrs = {'aria-label': '機体名'};
  const button = {
    nodeType: 1,
    tagName: 'BUTTON',
    childNodes: [text],
    getAttribute: a => attrs[a] ?? null,
    setAttribute: (a, v) => {
      attrs[a] = v;
    }
  };
  const input = {
    nodeType: 1,
    tagName: 'INPUT',
    value: '保存',
    childNodes: [],
    getAttribute: () => null,
    setAttribute() {
      throw Error('inputs are skipped');
    }
  };
  translateTree(
    {nodeType: 1, tagName: 'DIV', childNodes: [button, input], getAttribute: () => null, setAttribute() {}},
    t
  );
  assert.equal(text.data, 'Save');
  assert.equal(attrs['aria-label'], 'Craft name');
  assert.equal(input.value, '保存');
});
test('the English dictionary covers every Japanese string, has no Japanese in values and no stale keys', async () => {
  const en = JSON.parse(readFileSync(new URL('../dist/i18n/en.json', import.meta.url), 'utf8')),
    found = await extract();
  assert.deepEqual(
    Object.entries(en)
      .filter(([, v]) => JA.test(v))
      .map(([k]) => k),
    [],
    'Japanese left in values'
  );
  assert.deepEqual(
    Object.keys(en).filter(k => !found.has(k)),
    [],
    'stale keys: the source text changed'
  );
  assert.deepEqual(
    [...found.keys()].filter(k => !(k in en)),
    [],
    'untranslated: add these to src/i18n/en.json'
  );
});
test('extraction reads nested template pieces and open tags, and skips comments', async () => {
  const {mkdtempSync, writeFileSync, rmSync} = await import('node:fs'),
    {tmpdir} = await import('node:os'),
    path = await import('node:path'),
    {pathToFileURL} = await import('node:url');
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-'));
  try {
    writeFileSync(
      path.join(dir, 'a.js'),
      '// "コメント"\nconst x=`外 ${ok?`内側 ${n}`:\'\'} 後<input aria-label="位置 ${i}">`;'
    );
    writeFileSync(path.join(dir, 'index.html'), '<p>本文</p>');
    const found = await extract(pathToFileURL(dir + path.sep));
    assert.deepEqual([...found.keys()].sort(), ['位置 ', '内側 ', '外 ', ' 後', '本文'].sort());
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
test('sentences of the hall put together from pieces read as English, with one and with many', () => {
  const t = makeTranslator(JSON.parse(readFileSync(new URL('../src/i18n/en.json', import.meta.url)))),
    said = {
      '1部品 × 2組 → ＋2部品': '1 part × 2 sets → +2 parts',
      '7部品 × 3組 → ＋21部品': '7 parts × 3 sets → +21 parts',
      '押すと、いちばん下に、長さ 0.9 m のフィンを4枚': 'Press: Four 0.9 m fins at the bottom',
      '押すと、下のフィンを 1.50 倍に': 'Press: The lower fins 1.50 times as large',
      '下のフィンを 1.50 倍に：変えました（Ctrl+Z で戻せます）':
        'The lower fins 1.50 times as large: changed (Ctrl+Z undoes it)',
      選んだ1部品: 'Selected: 1 part',
      '対称の数を 3 にしました · 31 → 38部品': 'Copies in the set: 3 · 31 → 38 parts',
      '削除 · 4部品': 'Delete · 4 parts',
      '1 部品を取り外しました': '1 part removed',
      '「タンク」なら収まります': '“Tank” would fit',
      'タンク を端に取り付けました · 1部品 × 2組で ＋2部品 · 対称の組からは外れました':
        'Tank attached on the end · 1 part × 2 sets: +2 parts · no longer part of its symmetric set',
      '「タンク」 前後 -3.17 m': '“Tank” Lengthways -3.17 m'
    };
  for (const [ja, en] of Object.entries(said)) assert.equal(t(ja), en);
});
