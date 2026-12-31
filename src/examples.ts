// The craft of shapes make themselves known to catalog.ts preset().
import './sample-craft.js';
import './practice-craft.js';
import './light-ship.js';
export const examples = {
  'heavy-lifter': [
    'Condor / 44',
    '4発重輸送機',
    '高翼・T尾翼 · 全長52 m · 腹の扉から探査機を空中投下 · 四輪ボギー×4',
    'runway'
  ],
  'moon-expedition': [
    'Halcyon / 45',
    'モナカ往復ロケット',
    '3段式 · 緊急脱出塔 · 覆いの中に着陸船 · 着陸・離陸・カプセル帰還',
    'land'
  ],
  'moon-lander': [
    'Halcyon Lander / 46',
    '2段式着陸船',
    'モナカ周回から · 四脚で着陸 · 下段を残して離陸 · カプセルで帰還',
    'moon-orbit'
  ],
  'oboro-expedition': [
    'Vesper / 55',
    'オボロ探査機',
    '2段式 · 太陽翼の輸送船が半年あまりかけてオボロへ · 耐圧探査機を落とし、中継機として軌道に残る',
    'land'
  ],
  'oboro-probe': [
    'Vesper Probe / 56',
    'オボロへの降下',
    'オボロ周回から · Spaceで探査機を放す · 雲をぬけて降り、あつい地上で観測',
    'oboro-orbit'
  ],
  'scout-rover': [
    'Wayfarer / 47',
    '6輪探査車',
    '6輪駆動・前後4輪操舵 · 小回り7 m · ソーラーパネルと観測マスト',
    'land'
  ],
  'research-ship': [
    'Petrel / 48',
    '調査船',
    '全長25 m · 2軸スクリュー・2枚舵 · 操舵室・クレーン・救助艇',
    'water'
  ],
  'research-sub': [
    'Narwhal / 49',
    '潜水調査船',
    '全長16 m · 透明球の操縦席 · 注排水で潜航 · X舵と覆い付き推進器',
    'water'
  ],
  'space-tug': [
    'Magpie / 50',
    'ランデブーとドッキング',
    '20 km先の相手機に近づいて結合 · 主エンジン・RCS・正面のポート',
    'orbit',
    'rendezvous'
  ],
  'fairing-launcher': [
    'Lodestar / 51',
    '衛星打上げロケット',
    '2段式 · フェアリングの中に軌道タグ · 覆いは上昇中に外す',
    'land'
  ],
  'booster-launcher': [
    'Triton / 52',
    '側面ブースターロケット',
    '3基で離昇 · ブースターが中央へ燃料を送り、空になったら切り離す',
    'land'
  ],
  'crew-ship': [
    'Meridian Ship / 53',
    'モナカへの旅立ち',
    '母星80 kmから · 60秒後に噴射 · モナカのそばを通る',
    'transfer'
  ],
  'crew-return': [
    'Meridian Return / 54',
    'モナカからの帰還',
    'モナカ周回から母星へ · 機械船を切り離し、カプセルで帰る',
    'moon-orbit'
  ],
  'crew-launcher': [
    'Meridian / 41',
    '有人打上げロケット',
    '2段式 · 全長17 m · 軌道投入 · カプセルとパラシュートで帰還',
    'land'
  ],
  'first-rocket': [
    'Skylark / 40',
    '1段式観測ロケット',
    '高度100 kmへ往復 · カプセルを分離してパラシュートで帰還',
    'land'
  ],
  'sport-jet': ['Kestrel / 42', 'スポーツジェット', '単発・単座 · 全長12 m · 後退翼と全遊動尾翼', 'runway'],
  'regional-twin': [
    'Heron / 43',
    'リージョナルジェット',
    '双発・T尾翼 · 全長28 m · 主翼内タンク・フラップ',
    'runway'
  ],
  'electric-plane': [
    'Swift / 58',
    '電動飛行機',
    '無人 · 低く平らに飛んで約3分半 · 電気がへるとゆっくり弱まり、滑空して降りる',
    'runway'
  ],
  'solar-glider': [
    'Albatross / 59',
    'ソーラーグライダー',
    '無人 · 全幅33 m · 日が高いあいだずっと飛べる · 離陸も水平飛行も自動操縦でできる · 翼はとても弱い',
    'runway'
  ],
  hopper: ['Hopper / 24', '精密着陸機', '1段式・四脚 · 発射台から上がり、ねらった所に降りる', 'land'],
  courier: [
    'Courier / 23',
    '観測機運搬ローバー',
    '6輪 · W/Sで走る・A/Dで曲がる・Bで止まる · Spaceで観測機を置く',
    'land'
  ],
  moonlander: [
    'Halcyon Ascent / 18',
    'モナカからの離陸',
    '下段を残して上段で離陸 · モナカ周回へ',
    'moon-surface'
  ],
  reentry: [
    'Entry Lab / 15',
    '大気圏再突入',
    '探査機を耐熱面から突入させる · SAS逆行 · Hでパラシュート',
    'entry'
  ],
  docking: [
    'Docking Lab / 13',
    'ドッキングのやり直し',
    '結合した2機 · 右のパネルで離して、もう一度つなぐ',
    'orbit'
  ],
  rendezvous: [
    'Rendezvous / 12',
    '近づいて止まる',
    'Spaceで2機に分かれる · 相手を目標にしてRCSで近づく',
    'orbit'
  ],
  rcs: ['Attitude Lab / 11', 'RCSの使い方', 'ホイールなし · RでRCS · H/N・J/L・K/Iで動く', 'orbit'],
  twin: ['Gemini / 10', '2機を操る', 'Spaceで2機に分かれる · 操縦を切り替える', 'orbit'],
  recovery: ['Recovery / 09', 'パラシュート降下', '高度1 kmから · Hでパラシュート', 'drop'],
  'cargo-lab': ['Cargo Lab / 36', '貨物を出す', '軌道の輸送船 · 貨物の扉を開く → Spaceで衛星を放つ', 'orbit'],
  'light-ship': [
    'Tern / 57',
    '光で進む船',
    'ウインチリングで2つに分かれ、ケーブルでつながって回る · 回ると船内に重さができます。ほかの得はありません',
    'orbit'
  ]
};
/** The craft a new player starts with (beginner-craft.ts). */
export const BEGINNER_EXAMPLE = 'first-rocket';
export interface ExampleGroup {
  id: string;
  label: string;
  keys: readonly string[];
  /** Shown only to those who have earned its parts (kompeito.ts). */
  earned?: true;
}
export const exampleGroups: readonly ExampleGroup[] = [
  {
    id: 'rocket',
    label: 'ロケット',
    keys: [
      BEGINNER_EXAMPLE,
      'crew-launcher',
      'fairing-launcher',
      'booster-launcher',
      'moon-expedition',
      'oboro-expedition',
      'hopper'
    ]
  },
  {
    id: 'vehicle',
    label: '航空機・ローバー',
    keys: [
      'sport-jet',
      'solar-glider',
      'electric-plane',
      'regional-twin',
      'heavy-lifter',
      'scout-rover',
      'courier'
    ]
  },
  {
    id: 'water',
    label: '船舶',
    keys: ['research-ship', 'research-sub']
  },
  {
    id: 'practice',
    label: '練習',
    keys: [
      'recovery',
      'reentry',
      'rcs',
      'twin',
      'rendezvous',
      'docking',
      'space-tug',
      'cargo-lab',
      'crew-ship',
      'moon-lander',
      'moonlander',
      'crew-return',
      'oboro-probe'
    ]
  },
  {id: 'light', label: '光で進む', keys: ['light-ship'], earned: true}
];
