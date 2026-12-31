// 「折れる速さ」「離陸」「喫水」 beside the figures of the workshop: what the design will do in the air, on the runway and
// in the water (craft-figures.ts), each a button that shows on the craft what it speaks of. Worked out in a pause of
// the building, not at every step of a drag. No import-time side effects.
import * as T from 'three';
import {spec, PARTS} from './catalog.js';
import {usesAxialControls} from './command-frame.js';
import {bodyDrag, createBodyAerodynamics} from './body-drag.js';
import {
  crookedWheels,
  stanceOf,
  fouledScrews,
  liftOffOf,
  rudderStrengthOf,
  steersInWater,
  sidesOf,
  slowestOf,
  strengthOf,
  afloatOf,
  weightOf,
  yawHoldOf,
  type Waterline
} from './craft-figures.js';
import {checkpoint} from './workshop-undo.js';
import {hooks} from './app-hooks.js';
import {followStart} from './start-place.js';
import {editorMarkers, objects, sceneCore, selectionOverlays} from './scene.js';
import {partName} from './shape-names.js';
import {airCheck, lopsided, WINGLESS} from './aero-panel.js';
import {crabWheels, heldStraight} from './wheel-steer.js';
import {follow} from './follow-edit.js';
import {climbing} from './aero-stability.js';
import {tellFindings} from './craft-findings.js';
import {finAside, single, underEngine} from './foresight.js';
import {neutralPoint} from './aero.js';
import {DRIFTS, GRAVE, LATE, ROUND, STEADY, stanceAil, takeOffAil} from './plane-ails.js';
import {cureOf, thickened, withCure, type Cure} from './fin-cure.js';
import {firstThatBears, reckoned} from './reckoning.js';
import {shootsNow} from './shoots-now.js';
import type {FlightPart} from './core.js';
import {showGearStrip} from './gear-strip.js';
import {gearCure, gearCureWords} from './gear-cure.js';
import {gearRoom} from './gear-room.js';
import {skinSurroundings} from './part-visuals.js';
import {tailRoom} from './gear-zone.js';
import {showParts} from './show-parts.js';
import {OBORO, PRIMARY} from './bodies.js';
import {VESSEL_COLLISION} from './vessel-collision.js';
import {named} from './body-names.js';
import {groundTime, landsWith, touchdownSpeed} from './heat-clock.js';
import {isElectric} from './electric-motor.js';
import {builtLight} from './shape.js';
import {staysUpInSteps} from './electric-range.js';
import {startAtMoon} from './flight-environments.js';
import {lastingPower, ratedPower} from './grain-power.js';
import {formatDuration} from './orbit-plan.js';
import {freeView} from './workshop-free-view.js';
import {state} from './app-state.js';
import {$, notify} from './ui-common.js';

/** Quiet time (ms) after the last change before the figures are worked out. */
const PAUSE = 220,
  /** No wing breaks and no jet pulls on beyond this (m/s): not worth a warning. */
  STRONG = 400,
  /** No ship goes faster than this (m/s). */
  SHIP = 30;
type Line =
  | 'strength'
  | 'air'
  | 'runway'
  | 'wheels'
  | 'sides'
  | 'yaw'
  | 'gear'
  | 'water'
  | 'rudder'
  | 'heat'
  | 'made'
  | 'stays';
interface Told {
  value: string;
  note: string;
  bad: boolean;
  /** What it is about (foresight.ts). */
  id?: string;
  /** For the one verdict (craft-findings.ts): how bad, and the parts it speaks of. */
  grave?: number;
  parts?: readonly string[];
}
const NAMES: Readonly<Record<Line, string>> = {
  strength: '折れる速さ',
  air: '上昇',
  runway: '離陸',
  wheels: '曲がる',
  sides: '左右',
  yaw: '向き',
  gear: '脚をしまう所',
  water: '喫水',
  rudder: '舵',
  heat: '熱い地上',
  made: '発電機',
  stays: '電気で飛べる時間'
};
const STANDS: Readonly<Record<string, readonly [value: string, note: string] | undefined>> = {
  tailheavy: ['尻もちをつく', '主脚をうしろへ動かす'],
  noseheavy: ['前にのめる', '前脚を前へ動かす'],
  narrow: ['横に倒れやすい', '左右の車輪の間をひろげる']
};
let cell: HTMLElement | null = null,
  timer = 0,
  weakest = '',
  /** The rudder or fin that the line 「舵」 speaks of, and whether it stands in a screw. */
  rudder = '',
  fouled = false,
  floating: Waterline | null = null,
  surface: T.Mesh | null = null,
  wantsWater = false,
  /** The legs the line 「脚をしまう所」 speaks of. */
  cramped: readonly string[] = [],
  /** What there is to say of legs that show and do no harm: only to one who asks. */
  outside = '';
const lines = new Map<Line, {button: HTMLButtonElement; now: string; before: string}>();
const degrees = (rad: number) => Math.round((rad * 180) / Math.PI) + '°';

function mount(): HTMLElement {
  if (cell) return cell;
  const made = document.createElement('div');
  made.id = 'craftWill';
  made.hidden = true;
  for (const [line, title, show] of [
    [
      'strength',
      '海面の空気の中で、これより速いときに操縦桿をいっぱいに引くと翼が折れる速さ。押すと、いちばん先に折れる翼を示します。',
      showWeakest
    ],
    [
      'air',
      'まっすぐ上がるあいだ、空気が機体を倒す力と、舵とエンジンの首振りが支える力をくらべます。押すと、書いてあるとおりに変えます。',
      cureAir
    ],
    [
      'runway',
      '操縦桿を引いて滑走路を離れるおよその速さ（フラップなし）。押すと、重心と空力中心を示します。',
      () => {
        if (straighten()) return;
        // It sits on its tail or its nose, or does not get off: the strip shows where the wheels belong.
        if (lines.get('runway')?.button.classList.contains('warn')) {
          showGearStrip();
          return;
        }
        const {comMarker, aeroMarker} = editorMarkers(),
          on = !(comMarker.visible && aeroMarker.visible);
        comMarker.visible = aeroMarker.visible = on;
      }
    ],
    [
      'wheels',
      '前とうしろの車輪が同じ向きに切れると、車は曲がらずに横へ動きます。矢印は、A を押したときの各車輪の向き。押すと、うしろの車輪の操舵を切ります。',
      steerInFront
    ],
    [
      'sides',
      '左右の翼が支える力のちがい。つり合わないと、まっすぐ飛んでいてもひとりでに傾きます。押すと、左右の翼を示します。',
      () => showParts(levelWings())
    ],
    [
      'yaw',
      '機首が風のほうへ戻る力と、横へ振れる力をくらべます。負けると、滑走でも空でも機体が回ります。押すと、垂直尾翼を示します。',
      showFin
    ],
    [
      'gear',
      '折りたたんだ車輪と脚が、付いている翼や胴体の中におさまるか。少しはみ出すだけなら、上の面がなめらかにふくらみます。押すと、おさまらない脚を示します。',
      () => {
        showParts(cramped);
        if (outside) notify(outside);
      }
    ],
    [
      'water',
      '静かな水に浮かべたときの水面と傾き。押すと、水面を機体に重ねて示します。',
      () => {
        wantsWater = !wantsWater;
        drawSurface();
      }
    ],
    [
      'rudder',
      '水中でこれより速いときに舵をいっぱいに切ると、舵かひれが折れる速さ。スクリューに当たる舵も知らせます。押すと、その部品を示します。',
      showRudder
    ],
    [
      'heat',
      '熱い空気の惑星オボロに降りたあと、電子機器が熱で止まるまでの時間。切り離す段をのぞいた、降りる部分で計算します。長い旅で冷えて着くと、もっと長くなります。押すと、その部分を示します。',
      () => showParts(landsWith(state.parts).map(p => p.id))
    ],
    [
      'made',
      'この機体で、発電機がずっと出しつづけられる電力。発電すると熱が出るので、機体の表面とラジエーターが宇宙へ逃がせるぶんまでしか出しません。日なたで、作った電力をぜんぶ使うとして計算します。押すと、発電機を示します。',
      () => showParts(state.parts.filter(p => spec(p).generator).map(p => p.id))
    ],
    [
      'stays',
      'いちばん電気を使わない速さで、地上近くをまっすぐ飛びつづけたときの目安。バッテリーは残り1割まで使い、太陽電池は半分の発電とします。離陸と上昇は電気をずっと多く使うので、そのぶん短くなります。押すと、電動プロペラを示します。',
      () => showParts(state.parts.filter(isElectric).map(p => p.id))
    ]
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.innerHTML = '<span></span><b></b><small></small>';
    const label = button.querySelector('span');
    if (label) label.textContent = NAMES[line];
    button.onclick = show;
    made.append(button);
    lines.set(line, {button, now: '', before: ''});
  }
  const figures = $('#viewport>.metrics', 'div');
  figures.append(made);
  // They grow a line while a part is held: the hint of the placing stays under them.
  new ResizeObserver(() => {
    const {metrics} = freeView();
    if (metrics && state.placing)
      $('#placement', 'div').style.setProperty('--under-metrics', metrics + 8 + 'px');
  }).observe(figures);
  return (cell = made);
}
/** "Before → now" speaks of the last edit alone, and for a few seconds. */
const TOLD = 6000;
let seen = '',
  forget = 0;
function tell(line: Line, told: Told | null, edited: boolean) {
  const own = lines.get(line);
  if (!own) return;
  own.button.hidden = !told;
  if (edited) own.before = '';
  if (told?.value !== own.now) {
    if (edited && told) own.before = own.now;
    own.now = told?.value ?? '';
  }
  if (!told) return;
  const [value, note] = [own.button.querySelector('b'), own.button.querySelector('small')];
  if (value) value.textContent = (own.before ? own.before + ' → ' : '') + told.value;
  if (note) note.textContent = told.note;
  own.button.classList.toggle('warn', told.bad);
}
/** Turns the wheels straight that stand crooked; false: none does. */
export function straighten(): boolean {
  const crooked = new Map(crookedWheels(state.parts).map(w => [w.id, w.angle]));
  if (!crooked.size) return false;
  checkpoint();
  state.parts = state.parts.map(p => {
    const angle = crooked.get(p.id);
    if (angle === undefined) return p;
    const e = new T.Euler().setFromQuaternion(
      new T.Quaternion()
        .setFromAxisAngle(new T.Vector3(0, 1, 0), -angle)
        .multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r)))
    );
    return {...p, r: [e.x, e.y, e.z]};
  });
  hooks.rebuild();
  notify('車輪をまっすぐにしました（Ctrl+Z で戻せます）');
  return true;
}
/** What a craft is, for the cure that was worked out for it: choosing a part makes no other craft of it. */
const craftKey = (parts: readonly FlightPart[]): string =>
  JSON.stringify(parts.map(p => [p.id, p.p, p.r, p.shape]));
/** The craft whose cure was asked for before it was known. */
let wanted = '';
/** One press on the advice for a rocket that would tumble does what it says. */
export function cureAir(): void {
  const [under] = underEngine(state.parts),
    one = under && single(state.parts, under);
  if (one) {
    checkpoint();
    state.parts = one;
    hooks.rebuild();
    notify('下のエンジンだけにしました（Ctrl+Z で戻せます）');
    return;
  }
  const craft = craftKey(state.parts);
  if (cured?.craft !== craft) {
    wanted = craft;
    seekCure(craft);
    notify('変え方を調べています。見つかりしだい、変えます');
    return;
  }
  const {cure} = cured,
    made = withCure(state.parts, cure);
  if (!made) {
    showParts(cured.parts);
    notify(
      'ひと押しで変えられる所はありませんでした。まっすぐ上げたいなら、上を軽く細くするか、下の段を軽く'
    );
    return;
  }
  checkpoint();
  state.parts = made;
  hooks.rebuild();
  notify(cureWords(cure) + '：変えました（Ctrl+Z で戻せます）');
}
/** What the cure of a rocket that would tumble is, in the same words wherever it is spoken of. */
const cureWords = (cure: Cure): string =>
  cure.kind === 'larger'
    ? '下のフィンを ' + cure.times.toFixed(2) + ' 倍に' + (cure.thick ? '、厚く' : '')
    : cure.kind === 'four'
      ? (cure.instead.length ? '下のフィンを、長さ ' : 'いちばん下に、長さ ') +
        cure.span.toFixed(1) +
        (cure.instead.length ? ' m の4枚と取り替える' : ' m のフィンを4枚') +
        (cure.rest ? '、上の段のフィンを ' + cure.rest.times.toFixed(2) + ' 倍に' : '') +
        (cure.thick ? '（厚め）' : '')
      : cure.kind === 'weaker'
        ? 'エンジンを、弱い「' + partName({type: cure.type, shape: undefined}) + '」に'
        : '上を軽く細くするか、下の段を軽く';
/** What helps the rocket on the bench, once it is known; null: not yet, or nothing that one press could do. */
export function airOffer(): {words: string; label: string} | null {
  if (cured?.craft !== craftKey(state.parts) || cured.cure.kind === 'none') return null;
  return {
    words: cureWords(cured.cure),
    label: cured.cure.kind === 'weaker' ? '入れ替える' : '変える'
  };
}
/** Whether that is still being looked for. */
export const airPending = (): boolean => cured?.craft !== craftKey(state.parts);
/** One press for a car that goes sideways: only the wheels in front turn. */
function steerInFront(): void {
  const crab = crabWheels(state.parts);
  if (!crab.length) {
    notify('もう前輪だけで曲がります');
    return;
  }
  checkpoint();
  state.parts = heldStraight(state.parts, crab);
  hooks.rebuild();
  notify('前輪だけで曲がるようにしました（Ctrl+Z で戻せます）');
}
const nameOf = (id: string): string => {
  const p = state.parts.find(q => q.id === id);
  return p ? partName(p) : '翼';
};
/** The level surfaces beside the body. */
const levelWings = () =>
  state.parts
    .filter(
      p =>
        spec(p).wing &&
        p.shape?.kind !== 'cut' &&
        Math.abs(p.p[0]) > 0.05 &&
        Math.abs(new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...p.r)).y) > 0.6
    )
    .map(p => p.id);
const gear = () => state.parts.filter(p => spec(p).wheel).map(p => p.id);
/** Whether every folding leg has room where it hangs; null where all have, or none folds. */
function stowageOf(): Told | null {
  const {parts} = state,
    tight = parts.flatMap(p => {
      if (!spec(p).leg) return [];
      const room = gearRoom(p, parts, skinSurroundings);
      return room.over || room.beside
        ? [{id: p.id, room, on: parts.find(q => q.id === p.parent)?.shape?.kind}]
        : [];
    });
  cramped = tight.map(t => t.id);
  outside = '';
  if (!tight.length) return null;
  const wing = tight.some(t => t.on === 'wing'),
    high = tight.some(t => t.room.over),
    // What would help the worst of them; where nothing does, it is told as it is, and no warning is made of it.
    [worst] = tight.filter(t => t.on === 'wing').sort((a, b) => b.room.over - a.room.over),
    leg = worst && parts.find(p => p.id === worst.id),
    cure = leg ? gearCure(leg, parts, skinSurroundings) : null;
  if (cure) {
    const {text, helps} = gearCureWords(cure);
    return helps
      ? {value: high ? '翼が薄い' : 'はみ出す', note: text, bad: true, grave: 30, parts: cramped}
      : ((outside = text), {value: '翼から出る', note: '見た目だけ', bad: false});
  }
  return {
    value: high ? (wing ? '翼が薄い' : '胴体が薄い') : 'はみ出す',
    note: high
      ? wing
        ? '翼を厚くするか、小さい脚にするか、胴体へ付ける'
        : '胴体を太くするか、小さい脚にする'
      : wing
        ? '翼のふちから離す'
        : '胴体の端から離す',
    bad: true,
    grave: 30,
    parts: cramped
  };
}
/** The upright surfaces, the largest first. */
function finOf(): string[] {
  const up = (p: (typeof state.parts)[number]) =>
    Math.abs(new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...p.r)).y);
  return state.parts
    .filter(p => spec(p).wing && up(p) < 0.6 && p.shape?.kind !== 'cut')
    .sort((a, b) => (spec(b).wing ?? 0) - (spec(a).wing ?? 0))
    .map(p => p.id);
}
/** The fin that holds the nose into the wind, or word that there is none. */
function showFin() {
  const [first] = finOf(),
    fin = state.parts.find(p => p.id === first);
  if (!fin) {
    notify('垂直尾翼がありません。胴体のうしろの上に「垂直尾翼」を付けてください');
    return;
  }
  hooks.select(fin.id);
  notify('この垂直尾翼を大きくするか、うしろへ離すと、向きが安定します');
}
function showRudder() {
  const p = state.parts.find(p => p.id === rudder);
  if (!p) {
    notify('この船には舵がありません');
    return;
  }
  hooks.select(p.id);
  notify(
    fouled
      ? '「' + partName(p) + '」がスクリューの回る所に入っています。後ろへ離してください'
      : 'いちばん先に折れるのは「' + partName(p) + '」。速い船には「吊り下げ舵」が丈夫です'
  );
}
function showWeakest() {
  const {camera} = sceneCore(),
    first = state.parts.find(p => p.id === weakest),
    // Of a pair the one nearer to the viewer.
    [part] = state.parts
      .filter(p => p === first || (first?.symmetryGroup && p.symmetryGroup === first.symmetryGroup))
      .sort(
        (a, b) =>
          camera.position.distanceTo(new T.Vector3(...a.p)) -
          camera.position.distanceTo(new T.Vector3(...b.p))
      ),
    object = part && objects.get(part.id),
    {clash} = selectionOverlays();
  if (!object || !part) {
    notify('この機体には、折れるおそれのある翼がありません');
    return;
  }
  clash.visible = true;
  clash.setFromObject(object);
  notify(
    'いちばん先に折れるのは「' +
      partName(part) +
      (builtLight(part)
        ? '」。軽い作りなので、長さや厚さでは変わりません。速いときは、ゆっくり引きます'
        : '」。厚くするか、短くすると強くなります')
  );
  setTimeout(() => {
    if (!state.placing) clash.visible = false;
  }, 4000);
}
/** The water as the craft lies in it. */
function drawSurface() {
  const {scene, craftRoot} = sceneCore(),
    on = wantsWater && !!floating && !state.flight && !state.atCenter;
  lines.get('water')?.button.setAttribute('aria-pressed', String(on));
  if (!on || !floating) {
    if (surface) surface.visible = false;
    return;
  }
  if (!surface) {
    surface = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({
        color: '#37a3d8',
        transparent: true,
        opacity: 0.32,
        side: T.DoubleSide,
        depthWrite: false
      })
    );
    surface.name = 'design-waterline';
    surface.renderOrder = 18;
    scene.add(surface);
  }
  const box = new T.Box3().setFromObject(craftRoot),
    size = box.getSize(new T.Vector3()),
    middle = box.getCenter(new T.Vector3());
  surface.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), floating.up);
  surface.position.copy(middle).addScaledVector(floating.up, floating.level - middle.dot(floating.up));
  surface.scale.set(size.x + 3, size.z + 3, 1);
  surface.visible = true;
}
/** For one who shoots: it was flown straight up through the thick air, and held (shot-judge.ts). What another climb would do to it is nothing to him. */
const fliesStraight = (parts: readonly FlightPart[]): boolean => {
  const verdict = shootsNow() ? reckoned(parts)?.verdict : null;
  return !!verdict?.best && !verdict.rough && verdict.best.late !== undefined;
};
/** Seconds as one says them: to the ten, from three minutes on to the half minute. */
const tidy = (seconds: number): number => {
  const step = seconds < 180 ? 10 : 30;
  return Math.round(seconds / step) * step;
};
/** Works all of it out, in steps between which the hall is drawn (after-edit.ts). */
function* work(): Generator<void, void> {
  const parts = state.parts,
    host = mount();
  if (state.flight || state.atCenter) return;
  const start = $('#environment', 'select'),
    before = start.value;
  followStart();
  // The checks of the panel speak of the place it starts from.
  if (start.value !== before) hooks.updateInfo();
  const rocket = usesAxialControls(parts, PARTS),
    winged = !rocket && parts.some(p => spec(p).wing && !spec(p).controlAxis),
    afloat = parts.some(p => spec(p).cat === '船舶') || $('#environment', 'select').value === 'water';
  const climb = rocket && $('#environment', 'select').value === 'land' ? yield* climbing(parts) : null,
    tumbles = !!climb && !airCheck(parts, climb)[0] && !fliesStraight(parts);
  // How long it works on the hot planet: for a craft that is made for it, or one that starts there.
  const hot = parts.some(p => spec(p).vault) || $('#environment', 'select').value.startsWith(OBORO.id);
  const crab = crabWheels(parts),
    lands = landsWith(parts),
    // Of what is dropped on the way nothing cools it.
    lasting = lastingPower(ratedPower(lands) ? lands : parts),
    made: Told | null =
      lasting && lasting.rate < lasting.rated - 0.5
        ? {
            value: Math.round(lasting.rate) + ' EC/s まで',
            note: '熱を逃がしきれない · ラジエーターを足すと増える',
            bad: false
          }
        : null;
  host.hidden = !parts.length || (!winged && !afloat && !tumbles && !hot && !crab.length && !made);
  if (host.hidden) {
    tellFindings('will', [], parts);
    floating = null;
    drawSurface();
    return;
  }
  const weight = weightOf(parts),
    craft = craftKey(parts),
    edited = craft !== seen;
  seen = craft;
  let strength: Told | null = null,
    air: Told | null = null,
    runway: Told | null = null,
    stays: Told | null = null,
    yaw: Told | null = null,
    sides: Told | null = null,
    stowage: Told | null = null,
    water: Told | null = null,
    steering: Told | null = null,
    heat: Told | null = null;
  if (hot) {
    const lasts = groundTime(parts, OBORO),
      down = landsWith(parts),
      fast = down.some(p => spec(p).thrust) ? 0 : touchdownSpeed(parts, OBORO);
    heat =
      fast > VESSEL_COLLISION.impactSpeed
        ? {
            value: '着地でこわれる',
            note:
              '秒速 ' +
              Math.round(fast) +
              (down.some(p => spec(p).parachute)
                ? ' m。パラシュートを足すと遅くなる'
                : ' m。パラシュートで遅くなる'),
            bad: true,
            grave: 50
          }
        : lasts === null
          ? {value: '何時間も', note: named('モナカの地上', OBORO), bad: false}
          : lasts > 0
            ? {
                value: '約 ' + formatDuration(Math.round(lasts / 10) * 10),
                note: named('モナカの地上', OBORO),
                bad: lasts < 120
              }
            : {value: '降りる前に止まる', note: '電子機器が熱で止まる', bad: true, grave: 50};
  }
  if (tumbles) {
    air = {
      value: '転倒する',
      note: cured?.craft === craft ? cured.note : '変え方を調べています…',
      bad: true,
      id: 'tumbles',
      grave: 58
    };
    const [under] = underEngine(parts);
    // (No fin is the answer to that.)
    if (under) {
      air.note = 'エンジンの下に、もう1つエンジンが付いています · 押すと、下の1つだけに';
      air.parts = [under.id];
    } else if (cured?.craft !== craft) seekCure(craft);
    else air.parts = cured.parts;
  }
  if (winged) {
    yield;
    const both = sidesOf(parts, weight);
    if (both && lopsided(both) && slowestOf(parts, weight) <= WINGLESS)
      sides = {
        value: both.offset > 0 ? '右へ傾く' : '左へ傾く',
        note: '左 ' + both.left.toFixed(1) + ' / 右 ' + both.right.toFixed(1) + ' m² · 左右の翼をそろえる',
        bad: true,
        id: 'sides',
        grave: 76,
        parts: levelWings()
      };
    const s = strengthOf(parts, weight),
      body = createBodyAerodynamics(parts, true);
    if (s) {
      weakest = s.weakest;
      strength =
        s.speed > STRONG
          ? {value: 'じょうぶ', note: '', bad: false}
          : {
              value: Math.round(s.speed) + ' m/s',
              note:
                '「' +
                nameOf(s.weakest) +
                '」が先に折れる' +
                (s.speed >= 220
                  ? ''
                  : builtLight(parts.find(p => p.id === s.weakest))
                    ? ' · 急に引いたとき。軽い作りなので、短くしても変わらない'
                    : ' · 厚く短くすると強い'),
              bad: s.speed < 220
            };
    }
    try {
      yield;
      const crooked = Math.max(0, ...crookedWheels(parts).map(w => Math.abs(w.angle))),
        stance = stanceOf(parts, weight),
        hold = yawHoldOf(parts, weight, (flow, density, sound) =>
          bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com)
        );
      if (hold !== null && hold < STEADY)
        yaw = {
          value: hold < ROUND ? 'ぐるりと回る' : '向きがふらつく',
          note: '垂直尾翼が小さい',
          bad: true,
          id: 'yaw',
          grave: hold < ROUND ? GRAVE.yaw : DRIFTS,
          parts: finOf()
        };
      // It holds the nose, but pulls to its own side.
      const aside = finAside(parts);
      if (aside && !yaw)
        yaw = {
          value: '片側へ曲がる',
          note: '垂直尾翼が片側に寄っている',
          bad: true,
          id: 'finAside',
          grave: 77,
          parts: [aside.id]
        };
      yield;
      const air = (flow: T.Vector3, density: number, sound: number) =>
          bodyDrag(body, new T.Quaternion(), flow, density, sound, weight.com),
        off = liftOffOf(parts, weight, air),
        ail = takeOffAil({
          off,
          margin: neutralPoint(parts, weight.com, air)?.staticMargin ?? null,
          room: tailRoom(parts)
        }),
        powered = parts.some(p => spec(p).thrust);
      // (Without an engine it goes nowhere, and nobody need know how.)
      runway =
        off === null
          ? null
          : ail === 'margin' && powered
            ? {
                value: '宙返りする',
                note: '主翼が前にあり、浮くと機首が上がりつづける',
                bad: true,
                id: 'margin',
                grave: GRAVE.margin
              }
            : off === 'none'
              ? powered
                ? {
                    value: 'できない',
                    note:
                      ail === 'scrapes'
                        ? '脚が短く、機首を上げると尾をこする'
                        : '翼か尾翼の力より、機体が重い',
                    bad: true,
                    id: ail ?? 'nolift',
                    grave: GRAVE.nolift
                  }
                : {value: 'できない', note: 'エンジンがない', bad: true}
              : {
                  value: '約' + Math.round(off.speed / 5) * 5 + ' m/s',
                  note: off.speed > LATE && off.limit === 'nose' ? '機首が上がりにくい' : '',
                  bad: off.speed > LATE,
                  id: off.limit === 'nose' ? 'late' : 'slow',
                  grave: GRAVE.late
                };
      if (runway && crooked)
        runway = {
          value: 'まっすぐ走れない',
          note:
            '車輪が ' + (crooked / (Math.PI / 180)).toFixed(1) + '° 横を向いている · 押すとまっすぐにする',
          bad: true,
          id: 'crooked',
          grave: 66,
          parts: crookedWheels(parts).map(w => w.id)
        };
      // (What throws it about in the air is told first; the wheels are put right with it.)
      else if (runway?.id !== 'margin') {
        const stands = stanceAil(stance),
          told = stands && STANDS[stands];
        if (stands && told && (runway || stands !== 'narrow'))
          runway = {
            value: told[0],
            note: told[1],
            bad: true,
            id: stands,
            grave: GRAVE[stands],
            parts: gear()
          };
      }
      if (parts.some(isElectric)) {
        yield;
        const at = startAtMoon($('#environment', 'select').value),
          world = at?.place === 'surface' ? at.moon : PRIMARY,
          up = yield* staysUpInSteps(parts, weight, body, world);
        const byDay = up?.sunFrom != null && up.sunFrom > 0;
        stays = up && {
          value: byDay
            ? '日中ずっと'
            : up.seconds === null
              ? 'ずっと'
              : '約 ' + formatDuration(Math.max(10, tidy(up.seconds))),
          note: byDay
            ? '太陽が ' +
              Math.ceil(up.sunFrom ?? 0) +
              '° より上のとき · 使う ' +
              up.draw.toFixed(0) +
              ' / 作る ' +
              up.noon.toFixed(0) +
              ' EC/s'
            : '秒速 ' +
              Math.round(up.speed) +
              ' m · 使う ' +
              up.draw.toFixed(0) +
              ' / 作る ' +
              up.made.toFixed(0) +
              ' EC/s' +
              (world === PRIMARY ? '' : ' · ' + named('モナカの地上', world)),
          bad: !byDay && up.seconds !== null && up.seconds < 60
        };
      }
    } finally {
      body.dispose();
    }
  }
  const wheels: Told | null = crab.length
    ? {value: '横へ動くだけ', note: '押すと、前輪だけで曲がる', bad: true, id: 'crab', grave: 63, parts: crab}
    : null;
  stowage = stowageOf();
  floating = null;
  if (afloat) {
    yield;
    const w = yield* afloatOf(parts, weight);
    yield;
    if (w === 'sinks') water = {value: '沈む', note: '水が支えるより重い', bad: true, id: 'sinks', grave: 78};
    else if (w) {
      floating = w;
      const over = w.heel > 0.6;
      water = {
        value: over ? 'ひっくり返る' : '浮く',
        note: w.dry.length
          ? 'スクリューが水の上'
          : over
            ? '重心を下げるか、幅を広げる'
            : '横 ' + degrees(w.heel) + ' · 前後 ' + degrees(w.trim),
        bad: over || w.dry.length > 0 || w.heel > 0.09,
        id: over ? 'capsizes' : w.dry.length ? 'dry' : 'leans',
        grave: over ? 76 : w.dry.length ? 70 : 35,
        parts: w.dry
      };
      const r = rudderStrengthOf(parts, weight, w),
        [clash] = fouledScrews(parts);
      rudder = clash?.part ?? r?.weakest ?? '';
      fouled = !!clash;
      const screws = parts.some(p => spec(p).thrust && spec(p).thrustMedium === 'water');
      if (clash)
        steering = {
          value: 'スクリューに当たる',
          note: '舵を後ろへ離す',
          bad: true,
          id: 'fouled',
          grave: 56,
          parts: [clash.part]
        };
      else if (screws && !steersInWater(parts, weight, w))
        steering = {
          value: 'ない',
          note: '「吊り下げ舵」をスクリューの後ろへ付ける',
          bad: true,
          id: 'rudderless',
          grave: 52
        };
      else if (r)
        steering =
          r.speed > SHIP
            ? {value: 'じょうぶ', note: '', bad: false}
            : {value: Math.round(r.speed) + ' m/s', note: 'いっぱいに切ると折れる', bad: r.speed < 15};
    }
  }
  tell('strength', strength, edited);
  tell('air', air, edited);
  tellFindings(
    'will',
    (
      [
        ['air', air],
        ['runway', runway],
        ['wheels', wheels],
        ['sides', sides],
        ['yaw', yaw],
        ['gear', stowage],
        ['water', water],
        ['rudder', steering],
        ['heat', heat]
      ] as const
    ).flatMap(([line, told]) =>
      told?.bad && told.grave
        ? [
            {
              text: NAMES[line] + '：' + told.value + (told.note ? ' · ' + told.note : ''),
              id: told.id ?? '',
              grave: told.grave,
              parts: told.parts ?? [],
              ...(line === 'runway' && {gear: true as const})
            }
          ]
        : []
    ),
    parts
  );
  tell('runway', runway, edited);
  tell('wheels', wheels, edited);
  tell('sides', sides, edited);
  tell('yaw', yaw, edited);
  tell('gear', stowage, edited);
  tell('water', water, edited);
  tell('rudder', steering, edited);
  tell('heat', heat, edited);
  tell('made', winged && parts.some(isElectric) ? null : made, edited);
  tell('stays', stays, edited);
  if (edited) {
    clearTimeout(forget);
    forget = window.setTimeout(() => {
      for (const {button, now} of lines.values()) {
        const value = button.querySelector('b');
        if (value) value.textContent = now;
      }
    }, TOLD);
  }
  drawSurface();
}
/** The cure of a rocket that would tumble, for the craft it was worked out for. */
let cured: {
    craft: string;
    note: string;
    parts: readonly string[];
    cure: Cure;
  } | null = null,
  seeking = 0;
function seekCure(craft: string) {
  clearTimeout(seeking);
  const {parts} = state,
    search = cureOf(parts),
    step = () => {
      if (state.flight || (state.parts !== parts && craftKey(state.parts) !== craft)) return;
      const next = search.next();
      if (!next.done) {
        seeking = window.setTimeout(step, 30);
        return;
      }
      // It has to hold it and to bear being laid over as well: one that would break is made thicker, before it is offered.
      const cures = next.value.kind === 'none' ? [] : [next.value, ...thickened(next.value)],
        made = cures.map(cure => withCure(parts, cure)).filter(p => p !== null);
      firstThatBears(made.length === cures.length ? made : made.slice(0, 1), first => {
        if (state.parts !== parts && craftKey(state.parts) !== craft) return;
        settle(cures[first < 0 ? cures.length - 1 : first] ?? next.value, first < 0 && cures.length > 0);
      });
    },
    settle = (cure: Cure, weak: boolean) => {
      cured = {
        craft,
        cure,
        note:
          (cure.kind === 'none' ? '' : '押すと、') +
          cureWords(cure) +
          (weak ? ' · それでも、大きく寝かせると折れそう' : ''),
        parts:
          cure.kind === 'larger'
            ? cure.fins
            : cure.kind === 'four'
              ? [cure.at]
              : cure.kind === 'weaker'
                ? [cure.engine]
                : []
      };
      follow.later('will', work);
      if (wanted === craft) cureAir();
      wanted = '';
    };
  seeking = window.setTimeout(step, 60);
}
/** The craft has changed, or its stand: the figures follow when the building pauses. */
export function updateCraftWill(): void {
  clearTimeout(timer);
  if (state.flight || state.atCenter) {
    if (cell) cell.hidden = true;
    if (surface) surface.visible = false;
    return;
  }
  timer = window.setTimeout(() => follow.later('will', work), PAUSE);
}
