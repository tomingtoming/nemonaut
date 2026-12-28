import {ICE_MOON, MOON} from './bodies.js';
import {
  flapControl,
  spoilerControl,
  stabilizerTrimLabel,
  stageKey,
  sasKey,
  cameraFrameKey,
  throttleKeys,
  attitudeKeyLabel,
  translationKeyLabel,
  throttleAdjustLabel,
  armChutes,
  toggleRcs,
  landingGear,
  solarWings,
  wheelBrake,
  axisLabel,
  pitchKeys,
  yawKeys
} from './flight-keyboard.js';
// 「? 操作」: the full list of keys for the workshop and for flight in the #modal dialog, with
// the touch gestures and on-screen buttons instead on a touch device. The part-dependent subset is in
// 「この機体で使える操作」 (vessel-controls-panel.ts). Static text only; no import-time side effects.
import {$, showModal} from './ui-common.js';
import {HELP_TOPICS} from './help-topics.js';

type Rows = readonly (readonly [string, string])[];
const WORKSHOP_KEYS: Rows = [
  ['クリック', '部品を選ぶ / 部品カードの次に、付ける所をクリックして置く'],
  ['Shift+クリック', '置いたあとも同じ部品を手に残す'],
  [
    '付く場所',
    'タンクやエンジンは端に、翼や車輪は側面に付く。積みたい端の光る丸、端の面、そのすぐ先のどれを指してもよい'
  ],
  ['水色の線', '中央・水平・45°・端のそろう所に引き寄せたしるし'],
  [
    '1 / 2 / 3 / 4',
    '選ぶ・置く / 動かす（G）/ 回す / 形。形は、胴体なら列の輪郭（O、もう一度で別の向き、Esc で終わる）、翼や尾翼ならその寸法'
  ],
  ['Alt を押しながら', '引き寄せをやめて、指した所にそのまま置く（分離リングやタンクも側面に置ける）'],
  [
    'W / S · A / D · Q / E',
    '手に持った部品と、選んだ部品の向き：前後に倒す · その場で回す · 横に傾ける（Shiftで細かく）'
  ],
  [
    '「形を変えられる」部品',
    'タンク・胴体・先端・翼など。選ぶと出る印を引いて形を変える：矢印＝長さ、輪＝太さ、輪の上の点＝幅・高さ・角ばり、ひし形＝ずらす（翼では長さと後退角）'
  ],
  [
    '翼の後縁の点線を引く',
    'エルロン・フラップ・昇降舵・方向舵を描き足す。役目は場所で決まり、設定窓で変えられる'
  ],
  [
    '選んだ胴体に出る細い輪の＋',
    'そこに断面を足す。くびれ・背のふくらみ・絞りが1つの部品で作れる。Shift+クリックで角を立てる。消すのは、形（4）で点の上の Delete'
  ],
  ['形を引いているあいだ', 'Alt で引き寄せなし・隣はそのまま、Shift で細かく、Esc で元に戻す'],
  ['部品をドラッグ', '付いている部品ごと外して動かす。何もない所で放すと、わきに置く'],
  [
    'Alt+クリック · Ctrl+D',
    '付いている部品と塗装ごと写しを手に取る。元と同じ対称で始まる。何もない所をクリックすると、わきに置く'
  ],
  ['Ctrl+X', '付いている部品ごと外して、わきに置く。すぐ Esc か「もどす」で元の所へ、Ctrl+V で手に取る'],
  ['Ctrl+C / Ctrl+V', '写しを取る / 手に取る'],
  ['手に持って Space', '取ったときの向きに戻す'],
  ['部品一覧に放す', '棚にしまう。棚の絵から、どの機体にも付けられる'],
  ['Esc', '手に持った部品を元の所へ戻す / 選択に戻る'],
  ['何もない所を左ドラッグ · 右ドラッグ', '視点を回す'],
  ['ホイール', '視点を拡大縮小'],
  ['中ドラッグ', '視点を平行移動'],
  ['Shift+1 / 2 / 3 / 4 / 5 · テンキー', '横・上・正面・ななめ・下から見る（もう一度押すと反対側から）'],
  ['部品をダブルクリック', 'その部品を中心に見る'],
  ['F', 'いまの角度のまま機体全体を表示'],
  ['H', 'パネルをかくす / 戻す'],
  ['F1', '写真をとる：パネルや印のない絵をPNGで保存'],
  ['Shift+L', '機体をながめる（1 / 2 / 3 で光をかえる、R で回す・止める、P で写真）'],
  ['部品を右クリック', '部品を選んで設定窓を開く（飛行中は操作窓）'],
  ['段のアイコンをドラッグ', '別の段へ移す。段と段のあいだに放すと新しい段になる'],
  ['分離リングの「燃料通過」', '入にすると分離リングを越えて燃料が流れ、外側のタンクから先に消費'],
  ['設定窓の「アクショングループ」', '部品の操作に番号を割り当てる。飛行中、その番号のキーでまとめて作動'],
  ['M / L', '重心 / 空力点を出す・かくす'],
  [
    'X / Shift+X',
    '対称の数を増やす / 減らす。対称の部品を選んでいれば、その組の数。何も選んでいなければ、次に置く部品の数（下の帯に出る）'
  ],
  ['R / C', '軸対称・鏡面の切替 / 矢印で動かすときの刻み（0.25 m・15°）'],
  ['V', '対称に並べる中心を切替：機体の中心軸 / 付ける相手の部品の軸'],
  [
    'Delete / ⌫',
    '選んだ部品を、付いている部品ごと削除。対称の組はいっしょに（1つだけなら「この1つだけ削除」）'
  ],
  [
    'Ctrl+Z / Ctrl+Y · Ctrl+Shift+Z',
    '元に戻す / やり直す。別の機体を開いたあとは「前の機体に戻る」で、履歴ごと戻る'
  ],
  ['Ctrl+S / Ctrl+O', '保存 / 保存した設計を開く'],
  ['/ · ?', '部品を探す / この一覧を開く'],
  [
    '矢印 / PageUp / PageDown',
    '選んだ部品を 5 cm ずつ動かす（Shift 1 cm、Ctrl 25 cm）。何も選んでいなければ視点を回す'
  ],
  ['PageUp · PageDown', '視点を拡大縮小']
];
const FLIGHT_KEYS: Rows = [
  [stageKey, 'エンジン始動 / 次段'],
  [axisLabel(throttleKeys), '全推力 / 推力0'],
  [throttleAdjustLabel, '推力を上げる / 下げる'],
  [
    attitudeKeyLabel,
    'ピッチ · ヨー · ロール（姿勢制御・操舵面）。W で機首下げ、A で左、D で右、Q で左、E で右'
  ],
  [sasKey.slice(3), 'SAS（姿勢保持）'],
  [
    `${axisLabel(pitchKeys)} · ${axisLabel(yawKeys)}`,
    '動力付きの車輪で前後・操舵（Spaceは要らない。ブレーキは自動で解除）'
  ],
  [flapControl.code.slice(3), 'フラップを1段展開（3段の次は格納）'],
  [
    spoilerControl.code.slice(3),
    'スポイラー：格納 → 待機（接地・推力0で自動展開）→ 展開（スピードブレーキ）。大気の外でRCSを入れている間は、後ろへ動くキー'
  ],
  [stabilizerTrimLabel, '水平安定板トリム：機首上げ / 機首下げ（旅客機。SAS・自動操縦の間は自動）'],
  [wheelBrake.code.slice(3), wheelBrake.action],
  [landingGear.code.slice(3), 'ランディングギアの出し入れ（接地中は格納できない）'],
  [solarWings.code.slice(3), '太陽翼をひらく / たたむ（たたむと発電しない。風の強い所ではたたんでおく）'],
  [toggleRcs.code.slice(3), toggleRcs.action],
  [
    translationKeyLabel,
    'RCSで平行移動：前後 · 左右 · 上下（ナビボールの上が K）。前後の H / N は、RCSを入れて大気の外にいる間だけ'
  ],
  [
    armChutes.code.slice(3),
    'パラシュート待機（大気の外でRCSを入れている間は、前へ動くキー。待機はボタンで）'
  ],
  ['1 〜 9 · 0', 'アクショングループを作動（割り当ては部品の設定窓・操作窓）'],
  ['CapsLock', '精密操縦（姿勢操作を25%に）'],
  ['P', '一時停止'],
  [', / .', '時間倍率を下げる / 上げる'],
  ['/', '時間倍率を1倍へ戻す'],
  ['M', '軌道マップ'],
  [
    cameraFrameKey.slice(3),
    '視点を替える：機体の全体 → 真後ろから → もどる。機体の全体では、車・船・飛行機は後ろから進む向きを、高い所では下の天体も写す。真後ろからは機体といっしょに回り、画面の左・上がナビボールとキーの左・上になる（ポート基準の並進ではポートの後ろから）。ドラッグか矢印キーで止まる'
  ],
  ['矢印キー / ドラッグ（左・右）', '視点を回す'],
  ['ホイール / PageUp · PageDown', '視点を拡大縮小'],
  ['軌道マップで 矢印キー / ドラッグ', 'マップを回す・傾ける（PageUp · PageDown / ホイールで拡大縮小）'],
  [
    '軌道マップで Tab / Shift+Tab',
    '次の / 前の天体・機体を地図の中心に表示。操縦中の機体、いまいる天体、その外へ、の順（残骸は飛ばす）'
  ],
  ['軌道マップで Enter', 'キーボードでボタンへ移る。そこでは Tab で次のボタンへ、Esc で地図へ戻る'],
  ['[ · ]', '前の / 次の機体へ操縦を切り替える（操縦できる機体を近い順に）'],
  [
    '軌道マップで 他の機体をクリック / [ · ]',
    '機体を選ぶ：操縦の切り替え · 目標にする · ここを中心に表示（Escで選択解除）'
  ],
  ['F1', '写真をとる：いま見えている景色を、計器なしのPNGで保存（軌道マップでも）'],
  ['F2', '計器をかくして景色だけにする（F2 か Esc でもどす。軌道マップでも）'],
  ['F5 / F9', '飛行保存 / 飛行復帰']
];
const WORKSHOP_TOUCH: Rows = [
  ['タップ', '部品を選ぶ'],
  ['部品カード → タップ', '取付位置に仮置き。もう一度タップで決定、「取消」でやめる'],
  ['1本指ドラッグ', '視点を回す'],
  ['2本指', '拡大縮小 · 平行移動'],
  ['長押し', '部品の設定窓：動かす・複製・棚へ・削除・塗装'],
  ['「形を変えられる」部品', '選ぶと出る印を指で引くか、長押しの設定窓のつまみで形を変える'],
  ['「自由に置く」', '引き寄せをやめて、タップした所にそのまま置く'],
  [
    '設定窓の「アクショングループ」',
    '部品の操作に番号を割り当てる。飛行中、左の番号つきボタンでまとめて作動'
  ],
  ['下のツールバー', '移動 · 回転 · 対称 · スナップ'],
  ['「機体」/「付ける部品」', '対称に並べる中心を切替：機体の中心軸 / 付ける相手の部品の軸'],
  ['↶ / ↷', '元に戻す / やり直す']
];
const FLIGHT_TOUCH: Rows = [
  ['「次段」', 'エンジン始動 / 次段'],
  ['「全推力」「推力0」', '全推力 / 推力0。細かくは推力のつまみ'],
  ['「姿勢」スティック · ↺↻', 'ピッチ · ヨー · ロール'],
  ['「走行」スティック', '動力付きの車輪で前後・操舵（「次段」は要らない。ブレーキは自動で解除）'],
  ['「BRAKE」「SAS」「RCS」', 'ブレーキ · 姿勢保持 · RCS の切替'],
  ['「FLAP」', 'フラップを1段展開（3段の次は格納）'],
  ['「ギア上げ」「ギア下げ」', 'ランディングギアの出し入れ（ギアのある機体だけ。接地中は格納できない）'],
  ['「SAS方向」', '順行・逆行などの向きを選ぶ'],
  ['「RCS並進」ボタン', 'RCSで平行移動（RCSを入れると出る）'],
  ['部品を長押し', '部品の操作窓'],
  ['左の番号つきボタン', 'アクショングループを作動（割り当てた機体だけに出る）'],
  ['画面をドラッグ · 2本指', '視点を回す · 拡大'],
  [
    '「⊙」',
    '視点を替える：機体の全体 → 真後ろから → もどる。真後ろからは機体といっしょに回る（ドラッグで止まる）'
  ],
  ['「軌道マップ」', 'ピンチで拡大、ダブルタップで中心へ'],
  ['「軌道マップ」で他の機体をタップ', '機体を選ぶ：操縦の切り替え · 目標にする · ここを中心に表示'],
  ['「飛行」の「写真をとる」', 'いま見えている景色を、計器なしのPNGで保存'],
  ['「飛行」の「計器をかくす」', '景色だけにする。画面をタップするともどる'],
  ['「Ⅱ」', '一時停止']
];
const grid = (rows: Rows) =>
  '<div class="helpgrid">' + rows.map(([k, v]) => `<b>${k}</b><span>${v}</span>`).join('') + '</div>';

/** The rows 「この機体で使える操作」 shows right now (read from the panel: the same words, no second list). */
function currentCraftRows(root: ParentNode = document): string {
  const escape = (text: string) =>
    text.replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
  const cells = [...root.querySelectorAll('#vesselControls dl > dt, #vesselControls dl > dd')];
  let html = '';
  for (let i = 0; i + 1 < cells.length; i += 2)
    html += `<b>${escape(cells[i + 1]?.textContent ?? '')}</b><span>${escape(cells[i]?.textContent ?? '')}</span>`;
  return html ? '<h3 id="help-craft">この機体で使える操作</h3><div class="helpgrid">' + html + '</div>' : '';
}
/** The sections' names as buttons at the top: the list is several screens long. */
function jumps(sections: readonly (readonly [string, string])[]): string {
  return (
    '<nav class="helpJumps" aria-label="操作の項目">' +
    sections.map(([id, label]) => `<button type="button" data-help="${id}">${label}</button>`).join('') +
    '</nav>'
  );
}
/** The flight stands still while the help covers it (flight-pause.ts hold); absent outside a flight. */
type Hold = (on: boolean) => void;
/**
 * Opens the controls list: while flying the current craft's own controls come first, then every flight
 * control (the common ones first), the autopilots, SAS, the navball, time warp and the map, then the
 * workshop; touch names on a touch device.
 */
export function openHelp({touch, flying, hold}: {touch: boolean; flying: boolean; hold?: Hold}): void {
  const workshop = '<h3 id="help-workshop">組立棟</h3>' + grid(touch ? WORKSHOP_TOUCH : WORKSHOP_KEYS),
    topics = HELP_TOPICS.map(t => `<h3 id="help-${t.id}">${t.title}</h3>` + grid(t.rows(touch))).join(''),
    flight = '<h3 id="help-flight">飛行</h3>' + grid(touch ? FLIGHT_TOUCH : FLIGHT_KEYS) + topics;
  const sections: (readonly [string, string])[] = [
    ['flight', '飛行'],
    ['ascent', '自動投入'],
    ['burn', '自動噴射'],
    ['landing', '自動着陸'],
    ['sas', 'SAS'],
    ['marks', 'ナビボール'],
    ['target', '目標'],
    ['moon', MOON.name],
    ['icemoon', ICE_MOON.name],
    ['warp', '時間倍率'],
    ['map', '軌道マップ']
  ];
  sections.splice(flying ? sections.length : 0, 0, ['workshop', '組立棟']);
  showModal(
    '<div class="helpTop"><h2>操作</h2>' +
      jumps(sections) +
      '</div>' +
      (flying
        ? '<p class="helpHeld">この画面を開いている間、飛行は止まっています。閉じると続きます。</p>'
        : '') +
      (flying
        ? currentCraftRows() + flight + workshop
        : '<p>飛行中は「この機体で使える操作」に、今の機体で使える操作だけが出ます。</p>' +
          workshop +
          flight) +
      '<p><small>匿名の利用統計を集めています（入力した名前や機体の設計は送りません）。止めるには、アドレスの末尾に ?metrics=off を付けて一度開いてください。</small></p>'
  );
  const modal = $('#modal', 'dialog');
  // A heading jumped to stops below the title and the chapters, which stay where they are (style.css).
  const row = modal.querySelector<HTMLElement>('.helpTop');
  if (row) modal.style.setProperty('--help-jumps', row.offsetHeight + 8 + 'px');
  for (const button of modal.querySelectorAll<HTMLButtonElement>('.helpJumps button'))
    button.onclick = () =>
      modal.querySelector('#help-' + button.dataset.help)?.scrollIntoView({block: 'start'});
  if (!flying || !hold) return;
  hold(true);
  modal.addEventListener('close', () => hold(false), {once: true});
}
export function wireHelp(button: HTMLElement, hold: Hold, body: HTMLElement = document.body): void {
  button.onclick = () =>
    openHelp({touch: body.classList.contains('touch'), flying: body.classList.contains('flying'), hold});
}
