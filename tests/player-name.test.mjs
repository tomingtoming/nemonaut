import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeTranslator} from '../dist/i18n.js';
import {withBodyNames} from '../dist/body-names.js';
import {markPlayerNames, plainName, playerName} from '../dist/player-name.js';
import {launchWorld, retireWorldVessel, worldTrackingList} from '../dist/world-operations.js';
import {worldFromFlight} from '../dist/world-save.js';
import {coastBlockerText} from '../dist/flight-hud.js';
import {clearCard} from '../dist/map-select.js';
import {preset} from '../dist/catalog.js';

const en = makeTranslator(
    withBodyNames(JSON.parse(readFileSync(new URL('../dist/i18n/en.json', import.meta.url), 'utf8')))
  ),
  shown = text => plainName(en(text));
/** In the English display; the switch belongs to the page, not to one test. */
const inEnglish = run => {
  markPlayerNames(true);
  try {
    run();
  } finally {
    markPlayerNames(false);
  }
};
test('The Japanese display marks nothing', () => {
  assert.equal(playerName('モナカ探検'), 'モナカ探検');
  assert.equal(playerName(''), '');
  assert.equal(playerName(null), '');
});
test('In English a name stays as it was typed and the sentence round it is translated', () =>
  inEnglish(() => {
    assert.equal(shown(playerName('モナカ探検')), 'モナカ探検');
    assert.equal(
      shown('操縦中：' + playerName('機体') + ' · 25部品'),
      en('操縦中：') + '機体' + en(' · 25部品')
    );
    assert.equal(shown('追跡：' + playerName('保存')), en('追跡：') + '保存');
    // Translated again (the page looks at its own changes): nothing changes.
    const once = en('追跡：' + playerName('モナカ'));
    assert.equal(en(once), once);
    assert.equal(playerName(playerName('モナカ')), playerName('モナカ'));
    // What the game adds for a piece is the game's word.
    assert.equal(shown(playerName('モナカ / 分離 2 / 残骸 1')), 'モナカ' + en(' / 分離 2 / 残骸 1'));
    assert.doesNotMatch(shown(playerName('接続先 · Magpie')), /接続先/);
  }));
test('Lists, notices and warnings keep the name; the saved world never carries the marks', () =>
  inEnglish(() => {
    let world = worldFromFlight(null, {universalTime: 0});
    world = launchWorld(world, {parts: preset('rover'), name: 'モナカ探検', environment: 'land'});
    const [row] = worldTrackingList(world);
    assert.equal(shown('1. ' + row.name), '1. モナカ探検' + en(' / 操作中'));
    const {removed, world: after} = retireWorldVessel(world, world.activeVesselId, 'terminate');
    assert.equal(shown(removed.name + ' を片づけました'), 'モナカ探検' + en(' を片づけました'));
    assert.doesNotMatch(JSON.stringify([world, after]), /[\u2068\u2069]/);
    const text = coastBlockerText({vesselId: 'x', vesselName: 'モナカ探検', reason: '', code: 'thrust'});
    assert.match(shown(text), /モナカ探検/);
    assert.doesNotMatch(shown(text).replace('モナカ探検', ''), /[ぁ-ん]/);
  }));
test('The reason of a small thrust is translated as a whole', () => {
  assert.equal(en('0.6秒（推力10%・短い噴射のため）'), '0.6s (thrust 10%, short burn)');
});
test('A card on the map keeps off the warp panel and above the keyboard', () => {
  const strip = {left: 8, top: 110, right: 400, bottom: 310},
    card = {left: 60, top: 260, width: 260, height: 180};
  // A phone upright: under it. On its side: beside it.
  assert.deepEqual(clearCard(card, {width: 412, bottom: 900, strip}), {left: 60, top: 316});
  assert.deepEqual(clearCard(card, {width: 900, bottom: 400, strip}), {left: 406, top: 212});
  assert.deepEqual(clearCard({...card, top: 500}, {width: 412, bottom: 900, strip}), {left: 60, top: 500});
  // The field ends 52 px below the card's top; the keyboard leaves 480 px.
  assert.deepEqual(clearCard({...card, top: 500}, {width: 412, bottom: 480, strip}, 52), {
    left: 60,
    top: 420
  });
});
