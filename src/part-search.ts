// Finding a part by the word a player has for it: everyday names beside the catalogue's, hiragana for katakana, and
// several words at once. The words are never shown. Pure.
import type {PartType} from './catalog.js';

/** Everyday words (Japanese and English) → the parts they mean, beside what their names already say. */
const EVERYDAY: readonly (readonly [words: string, parts: readonly PartType[]])[] = [
  ['傘 落下傘 らっかさん パラシュート chute canopy', ['parachute']],
  [
    'ライト 照明 電灯 ランプ サーチライト 灯り あかり light lamp searchlight',
    ['floodlight', 'searchlight', 'strobe', 'navLightRed', 'navLightGreen', 'navLightWhite', 'shipMast']
  ],
  [
    '航空灯 翼端灯 舷灯 点滅 beacon strobe navigation',
    ['navLightRed', 'navLightGreen', 'navLightWhite', 'strobe']
  ],
  [
    '液体燃料ロケット liquid rocket engine',
    [
      'engineSeaSmall',
      'engine',
      'engineSeaMedium',
      'engineSeaLarge',
      'engineSeaXL',
      'engineCluster',
      'engineVacSmall',
      'engineVacMedium',
      'engineVacLarge',
      'engineVacXL'
    ]
  ],
  ['まる 球 丸いタンク sphere ball', ['tankSphere']],
  ['手すり 柵 さく 欄干 rail fence', ['railing']],
  ['アンカー いかり 錨 anchor', ['anchorPocket', 'windlass']],
  ['ボート 救命 救命艇 ゴムボート lifeboat', ['rescueBoat']],
  ['ブリッジ 船橋 舵輪 操舵 bridge helm', ['wheelhouse', 'deckhouse']],
  ['ドーム 窓 アクリル dome window', ['bowResearch']],
  ['ロボットアーム 腕 うで マニピュレーター arm', ['armFolded', 'bowResearch']],
  ['原子力電池 RTG generator', ['powerUnit']],
  [
    '舵 かじ 操縦翼面 動翼 control surface',
    [
      'elevator',
      'lightElevator',
      'aileron',
      'rudder',
      'lightRudder',
      'fin',
      'elevatorLarge',
      'aileronLarge',
      'rudderLarge',
      'flaperonLarge',
      'propellerLarge',
      'rudderSpade',
      'sternPlane'
    ]
  ],
  [
    '尾翼 羽 はね tail',
    ['stabilizer', 'stabilizerThin', 'lightTailplane', 'lightFin', 'stabilizerLarge', 'tailplaneLarge']
  ],
  ['羽 はね 翼 つばさ', ['wing', 'wingStraight', 'lightWing', 'wingMid', 'wingDelta', 'wingLarge']],
  [
    'タイヤ 車輪 くるま 脚 あし 着陸装置 ギア tyre tire landing gear undercarriage',
    [
      'nosegear',
      'lightNosegear',
      'maingear',
      'lightMaingear',
      'wheel',
      'roverWheel',
      'gearNoseLight',
      'gearMainLight',
      'gearNoseTwin',
      'gearMainTwin',
      'gearNoseHeavy',
      'gearBogie',
      'nosegearLarge',
      'maingearLarge'
    ]
  ],
  ['足 あし 脚 着陸 leg', ['landingLeg', 'landerLeg', 'landerLegSmall']],
  [
    '切り離し 切離し きりはなし 段 デカップラー separator stage',
    [
      'decouplerSmall',
      'decoupler',
      'decouplerLarge',
      'decouplerXL',
      'decouplerXXL',
      'radialDecoupler',
      'radialDecouplerPush'
    ]
  ],
  ['電池 でんち 電気 power', ['battery', 'powerUnit']],
  ['太陽電池 太陽光 発電 でんき power', ['solar', 'solarDeck', 'solarLarge', 'solarArray']],
  [
    '通信 つうしん 皿 さら communication radio',
    ['dishSmall', 'dishLarge', 'dishPost', 'whipAntenna', 'bladeAntenna', 'satDome']
  ],
  [
    '人 乗員 操縦席 運転席 pilot crew seat',
    [
      'capsule',
      'capsuleEarly',
      'capsuleWide',
      'cockpit',
      'lightCabin',
      'cockpitFighter',
      'transportCockpit',
      'cockpitLarge',
      'marineCabin'
    ]
  ],
  ['無人 コンピューター computer unmanned', ['probe', 'probeDeep']],
  [
    'プロペラ スクリュー 船 推進器 screw boat ship',
    ['propeller', 'propellerLarge', 'screwLarge', 'screwShrouded']
  ],
  ['姿勢制御 スラスター 噴射 thruster', ['rcs']],
  [
    '姿勢 しせい 姿勢制御 ホイール 向き 回す SAS ジャイロ reaction wheel gyro torque attitude',
    ['reactionWheelSmall', 'reactionWheel', 'reactionWheelLarge']
  ],
  ['耐熱 遮熱 再突入 reentry', ['heatShield', 'heatShieldSmall', 'heatShieldLarge']],
  ['固体燃料 補助 ブースター booster', ['srbSmall', 'srbMedium', 'srbLarge']],
  ['ジェットエンジン 飛行機 aircraft', ['jet', 'jetAfterburner', 'transportJet', 'jetLarge']],
  ['梯子 階段 足場 登る ladder steps rungs climb', ['ladder', 'porch', 'rungs', 'rungsShort']],
  ['柱 棒 ぼう 梁 strut beam', ['boom1', 'boom2', 'boom4', 'girder', 'truss', 'boosterBrace']],
  ['床 板 いた 甲板 floor plate', ['deckPanel']],
  [
    '船 ふね 舟 ship boat hull',
    ['hullBow', 'hullStern', 'hullMid', 'hullLarge', 'deckhouse', 'wheelhouse', 'keel', 'marineFrame']
  ],
  [
    '潜水艦 submarine',
    [
      'pressureHull',
      'bowResearch',
      'bowSonar',
      'sternSub',
      'sail',
      'sailLarge',
      'sternPlane',
      'screwShrouded',
      'ballast',
      'ballastLarge'
    ]
  ],
  ['浮き うき float', ['pontoon', 'floatSmall']],
  ['おもり 重り weight', ['keel']],
  ['放熱 冷却 cooling', ['radiator', 'radiatorLarge']],
  ['結合 連結 docking', ['dockingPort', 'dockingPortSmall']]
];
/** Everyday words for the cards of any shape (shape-cards.ts). */
const CARDS: Readonly<Record<string, string>> = {
  tank: '燃料 ねんりょう',
  fuselage: '胴 ボディ body',
  tail: 'しっぽ',
  nose: '鼻 とんがり 円錐',
  wing: '羽 はね つばさ 舵 エルロン フラップ',
  delta: '羽 はね つばさ',
  tailplane: '舵 かじ エレベーター 尾翼 羽',
  fin: '舵 かじ ラダー 尾翼 羽',
  canard: '舵 かじ 羽',
  rocketFin: '羽 はね 尾翼',
  movingFin: '舵 かじ 羽 はね',
  fairing: 'カバー ノーズ',
  interstage: '切り離し 段 デカップラー',
  trunk: '吸気口 ダクト',
  bay: '扉 ドア'
};
/** Where else a part is looked for, beside its own group. */
const ALSO_IN = new Map<string, string>([
  ['propeller', '推進'],
  ['propellerLarge', '推進'],
  ['screwLarge', '推進'],
  ['screwShrouded', '推進']
]);
const words = new Map<string, string>();
for (const [text, parts] of EVERYDAY)
  for (const type of parts) words.set(type, (words.get(type) ?? '') + ' ' + text);
/** Lower case, full-width letters as half-width, hiragana as katakana: what is typed and what is searched. */
export const plain = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u3041-\u3096]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
export const wordsOf = (type: string): string => words.get(type) ?? '';
export const cardWords = (card: string): string => CARDS[card] ?? '';
/** Whether everything asked for is in the text. */
export function finds(text: string, asked: string): boolean {
  const all = plain(text);
  return plain(asked)
    .split(/\s+/)
    .every(word => all.includes(word));
}
export const inGroup = (type: string, cat: string, group: string): boolean =>
  cat === group || ALSO_IN.get(type) === group;
