// The catalogue's cards for parts that take any shape: starting points of one family of bodies and one of wings,
// each with a name that says what it is for. What is placed is an ordinary shaped part; the card leaves no trace.
import type {PictureLook} from './part-picture.js';
import type {CATEGORIES, PartType} from './catalog.js';
import {COVER_FORMS} from './shape-spec.js';
import {
  normalizeShape,
  type BodyShape,
  type Cut,
  type PartShape,
  type Section,
  type WingShape
} from './shape.js';

export interface ShapeCard {
  id: string;
  type: PartType;
  name: string;
  cat: (typeof CATEGORIES)[number];
  desc: string;
  shape: PartShape;
  /** How its picture is taken. */
  look?: PictureLook;
  /** More words it is found by. */
  words: string;
}
const round = (d: number): Section => ({w: d, h: d, n: 2}),
  body = (length: number, front: Section, rear: Section, more: Partial<BodyShape>): PartShape =>
    normalizeShape({kind: 'body', length, front, rear, use: 'empty', ...more}),
  RAD = Math.PI / 180,
  /** `lead`: the sweep of the leading edge in degrees, as one sees it. */
  wing = (
    span: number,
    root: number,
    tip: number,
    lead: number,
    cuts: readonly (readonly [Cut['role'], number, number, number])[],
    more: Partial<WingShape> = {}
  ): PartShape =>
    normalizeShape({
      kind: 'wing',
      span,
      root,
      tip,
      sweep: Math.atan(Math.tan(lead * RAD) - (root - tip) / (4 * span)),
      thick: [0.1, 0.08],
      camber: 0,
      hand: 1,
      tipStyle: 'round',
      fillet: Math.round(root * 8) / 100,
      cuts: cuts.map(([role, from, to, chord], i) => ({key: 'c' + (i + 1), role, from, to, chord})),
      ...more
    });
export const SHAPE_CARDS: readonly ShapeCard[] = [
  {
    id: 'tank',
    type: 'shapedBody',
    name: 'タンク',
    cat: '燃料',
    desc: '長さも前後の太さも変えられる燃料タンク。付ける相手の太さに自動で合います。',
    shape: body(2, round(1.25), round(1.25), {use: 'tank'}),
    words: 'tank fuel ねんりょう'
  },
  {
    id: 'fuselage',
    type: 'shapedBody',
    name: '胴体',
    cat: '構造',
    desc: '飛行機の胴体。断面を丸から四角へ、高さと幅も別々に変えられます。燃料は入りません。',
    shape: body(2.5, round(1.25), {w: 1.6, h: 1.4, n: 2.6}, {}),
    words: 'fuselage body どうたい'
  },
  {
    id: 'deck',
    type: 'shapedBody',
    name: '操縦室つき機首',
    cat: '指令',
    desc: '窓のある操縦室と機首がひとつになった胴体。どんな太さの飛行機にも合います。',
    shape: body(2.6, {w: 1.05, h: 1.02, n: 2.1}, round(1.25), {
      use: 'cabin',
      caps: {front: {length: 1.35, blunt: 0.6, droop: 0.12}},
      shift: [0, -0.1]
    }),
    look: {turn: [1, 0, 0.45]},
    words: 'cockpit flight deck コックピット 機首'
  },
  {
    id: 'nose',
    type: 'shapedBody',
    name: '先端',
    cat: '構造',
    desc: 'とがった先端。長さ・丸み・垂れを変えられます。うしろに付けるとテールになります。',
    shape: body(1.7, round(1.25), round(1.25), {caps: {front: {length: 1.6, blunt: 0.35, droop: 0}}}),
    words: 'nose cone ノーズ コーン'
  },
  {
    id: 'tail',
    type: 'shapedBody',
    name: '尾部',
    cat: '構造',
    desc: '細くなって上へ持ち上がる、飛行機のうしろの胴体。',
    shape: body(3.2, round(1.25), round(0.5), {
      shift: [0, -0.3],
      caps: {rear: {length: 0.45, blunt: 0.8, droop: 0}}
    }),
    words: 'tail cone テール'
  },
  {
    id: 'adapter',
    type: 'shapedBody',
    name: 'つなぎ（太さ変更）',
    cat: '構造',
    desc: '太さの違う部品のあいだに入れる円すい。両端の太さと長さを変えられます。',
    shape: body(0.8, round(1.25), round(1.875), {}),
    words: 'adapter アダプター 異径'
  },
  {
    id: 'interstage',
    type: 'shapedShell',
    name: '段間部',
    cat: '構造',
    desc: '段と段のあいだの筒。エンジンの下に付けると、上の段の太さと高さに合わせてエンジンを囲みます。ステージで分離します。',
    shape: normalizeShape({
      kind: 'shell',
      form: 'interstage',
      length: 1.35,
      front: round(1.25),
      rear: round(1.25),
      inset: 1.05
    }),
    look: {light: 1.1},
    words: 'interstage decoupler だんかん 分離'
  },
  {
    id: 'skirt',
    type: 'shapedShell',
    name: 'エンジンスカート',
    cat: '構造',
    desc: '第1段の足もとを囲む裾。エンジンは中の底板に付きます。',
    shape: normalizeShape({
      kind: 'shell',
      form: 'skirt',
      length: 0.8,
      front: round(1.25),
      rear: round(1.4),
      inset: 0.35
    }),
    look: {light: 1.1},
    words: 'engine skirt すそ boattail'
  },
  {
    id: 'fairing',
    type: 'shapedShell',
    name: 'フェアリング',
    cat: '構造',
    desc: '荷物を包む先端。左右2枚が一度に付き、ステージで開いて捨てます。荷物が収まる長さと太さに変えられます。',
    shape: normalizeShape({
      kind: 'shell',
      form: 'fairing',
      length: 4,
      front: round(1.7),
      rear: round(1.25),
      inset: 0.55,
      nose: {length: 1.9, blunt: 0.35, droop: 0}
    }),
    words: 'fairing payload 衛星 先端'
  },
  {
    id: 'bay',
    type: 'shapedBody',
    name: '荷室',
    cat: '構造',
    desc: '上に開く扉の付いた胴体。床に荷物や装置を載せられます。',
    shape: body(3, round(1.875), round(1.875), {use: 'bay', bay: {from: 0.1, to: 0.9, half: 1.15}}),
    look: {turn: [-0.35, 0.5, -0.9]},
    words: 'cargo bay doors かもつ 貨物'
  },
  // Lane F: a light aircraft's parts. They weigh a third of the others and bear a fraction of their load.
  {
    id: 'lightTail',
    type: 'shapedBody',
    name: '軽飛行機の胴体',
    cat: '構造',
    desc: '尾部へ絞る、薄い板の軽い胴体。熱と高速には耐えません。',
    shape: body(4, round(1.25), {w: 0.3, h: 0.46, n: 2}, {shift: [0, -0.3], light: true}),
    words: 'light aircraft tail boom 軽飛行機 テール'
  },
  // Lane F: hulls that weigh and lie in the water as a ship's do.
  {
    id: 'hull',
    type: 'shapedBody',
    name: '船体',
    cat: '船舶',
    desc: '水に浮く船の胴。重心が低く、甲板室を載せても倒れません。前を丸く閉じると船首になります。',
    shape: body(
      7,
      {w: 1.9, h: 1.7, n: 3.4},
      {w: 2, h: 1.6, n: 3.6},
      {use: 'hull', caps: {front: {length: 3, blunt: 0.35, droop: -0.35}}}
    ),
    words: 'ship boat hull ふね 船 船首 bow'
  },
  {
    id: 'dive',
    type: 'shapedBody',
    name: '潜水艦の船体',
    cat: '船舶',
    desc: '注水すると潜り、排水すると浮く船体。中に注排水タンクがあります。',
    shape: body(6, round(2), round(2), {use: 'dive', caps: {front: {length: 1.4, blunt: 0.9, droop: 0}}}),
    words: 'submarine pressure hull せんすい もぐる'
  },
  {
    id: 'trunk',
    type: 'shapedBody',
    name: '空気取り入れ口',
    cat: '空力',
    desc: '胴体の横に沿わせる、口の開いた胴。前はジェットの空気取り入れ口、うしろは細く閉じます。',
    shape: body(
      3.4,
      {w: 0.62, h: 0.8, n: 3.2},
      {w: 0.55, h: 0.62, n: 2.8},
      {
        intake: {rake: 0.35},
        caps: {rear: {length: 1.7, blunt: 0.35, droop: 0}}
      }
    ),
    look: {turn: [0.95, 0, 0.35]},
    words: 'intake duct インテーク trunk'
  },
  {
    id: 'wing',
    type: 'shapedWing',
    name: '主翼',
    cat: '空力',
    desc: '長さ・後退角・先細りを変えられる主翼。フラップとエルロン付き。動翼は後縁に描き足せます。',
    shape: wing(
      3.6,
      2.2,
      1,
      28,
      [
        ['flap', 0.06, 0.52, 0.25],
        ['aileron', 0.56, 0.94, 0.26]
      ],
      {camber: 0.01}
    ),
    words: 'wing しゅよく'
  },
  {
    id: 'delta',
    type: 'shapedWing',
    name: 'デルタ翼',
    cat: '空力',
    desc: '三角の主翼。後縁の内側に昇降舵、外側にエルロンが付いています。',
    shape: wing(
      3,
      4.2,
      0.5,
      52,
      [
        ['elevator', 0.06, 0.48, 0.14],
        ['aileron', 0.52, 0.92, 0.22]
      ],
      {thick: [0.05, 0.05], tipStyle: 'cut'}
    ),
    words: 'wing delta さんかく'
  },
  {
    id: 'tailplane',
    type: 'shapedWing',
    name: '水平尾翼',
    cat: '空力',
    desc: '昇降舵の付いた水平尾翼。',
    shape: wing(1.8, 1.3, 0.75, 25, [['elevator', 0.05, 0.94, 0.35]], {thick: [0.09, 0.08]}),
    words: 'wing tailplane stabilizer elevator すいへい'
  },
  {
    id: 'fin',
    type: 'shapedWing',
    name: '垂直尾翼',
    cat: '空力',
    desc: '方向舵の付いた垂直尾翼。胴体の上に付けます。',
    shape: wing(1.9, 2, 1, 42, [['rudder', 0.06, 0.92, 0.32]], {thick: [0.08, 0.07], tipStyle: 'cut'}),
    words: 'fin rudder すいちょく'
  },
  {
    id: 'canard',
    type: 'shapedWing',
    name: '動く翼（カナード）',
    cat: '空力',
    desc: '機首の横に付ける、全体が動く小さな翼。',
    shape: wing(1.1, 0.95, 0.4, 45, [], {moves: 'all', thick: [0.06, 0.05], tipStyle: 'cut', fillet: 0}),
    words: 'wing canard 前翼'
  },
  {
    id: 'rocketFin',
    type: 'shapedWing',
    name: 'ロケットのフィン',
    cat: '空力',
    desc: 'ロケットの足もとに付ける固定の小翼。対称 ×4 で並べます。',
    shape: wing(0.95, 1.4, 0.65, 40, [], {thick: [0.07, 0.06], tipStyle: 'cut', section: 'wedge'}),
    words: 'fin フィン'
  },
  {
    id: 'movingFin',
    type: 'shapedWing',
    name: '動くフィン',
    cat: '空力',
    desc: '全体が動いて舵になるロケットのフィン。上昇中の姿勢を空気の力で支えます。対称 ×4 で並べます。',
    shape: wing(1.1, 1.3, 0.6, 38, [], {
      moves: 'all',
      thick: [0.07, 0.06],
      tipStyle: 'cut',
      fillet: 0,
      section: 'wedge'
    }),
    words: 'moving steerable grid fin 可動'
  },
  // Lane E: add-ons that take the hull's curve.
  {
    id: 'spine',
    type: 'shapedCover',
    name: '背びれカバー',
    cat: '装備',
    desc: '胴体の背に沿って走る低い峰。配管や配線を覆い、操縦室と尾翼をひとつの線につなぎます。',
    shape: COVER_FORMS.spine,
    words: 'spine dorsal fairing せびれ 背中 カバー'
  },
  {
    id: 'blister',
    type: 'shapedCover',
    name: 'アンテナのふくらみ',
    cat: '装備',
    desc: '胴体に貼りつく小さなふくらみ。アンテナやカメラの覆いに見える飾りです。',
    shape: COVER_FORMS.blister,
    words: 'blister antenna radome ふくらみ こぶ カバー'
  },
  {
    id: 'duct',
    type: 'shapedCover',
    name: '配線ダクト',
    cat: '装備',
    desc: '機体の外を通る配線の覆い。長さを変えて、段の端から端まで通せます。',
    shape: COVER_FORMS.duct,
    words: 'duct cable raceway conduit はいせん 配管 カバー'
  },
  {
    id: 'strake',
    type: 'shapedCover',
    name: 'ストレーキ',
    cat: '装備',
    desc: '胴体から低く張り出す細長い板。機首から翼の付け根へ続く線を作ります。飾りなので揚力は生みません。',
    shape: COVER_FORMS.strake,
    words: 'strake chine すじ 板 カバー'
  },
  {
    id: 'lightWing',
    type: 'shapedWing',
    name: '軽飛行機の主翼',
    cat: '空力',
    desc: '重さが普通の翼の3分の1の、長い主翼。秒速95 mを超える急な引き起こしで折れます。',
    shape: wing(
      5.3,
      1.6,
      1.15,
      2,
      [
        ['flap', 0.06, 0.5, 0.24],
        ['aileron', 0.54, 0.95, 0.24]
      ],
      {thick: [0.13, 0.12], camber: 0.02, light: true}
    ),
    words: 'light aircraft wing セスナ 軽飛行機'
  },
  {
    id: 'solarWing',
    type: 'shapedWing',
    name: '太陽電池の翼',
    cat: '空力',
    desc: 'うすい膜を骨に張り、上の面に太陽電池を並べた、とても軽い翼。1 m²で約2 kg、日が真上なら1 m²あたり0.29 EC/sを発電。とても弱く、秒速26 mを超えて強く引き起こすと折れます。',
    shape: wing(12, 2.2, 1.3, 1.5, [['aileron', 0.6, 0.96, 0.2]], {
      thick: [0.14, 0.12],
      camber: 0.03,
      film: true
    }),
    look: {light: 2.2},
    words: 'solar wing glider 太陽電池 ソーラー グライダー 膜'
  }
];
export const shapeCard = (id: string): ShapeCard | undefined => SHAPE_CARDS.find(c => c.id === id);
