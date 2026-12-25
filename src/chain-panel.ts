// The list of the planned burns, over the planner of the map: number and colour of each as on the map, what it
// does, when, its Δv and the orbit it leads to; a press selects it (its numbers below, its handles on the map),
// × takes it out. Under it what all of them take against what the craft has, and the two ways to fly them, as
// MechJeb's "Execute next node" and "Execute all nodes". It is there while there is more than one plan.
import {Vector3} from 'three';
import {PRIMARY, referenceBody, type CelestialBody} from './celestial.js';
import {named, namedPlace} from './body-names.js';
import {passAhead} from './moon-leaving.js';
import {element, setText, setTitle, signatureChanged} from './dom.js';
import type {OrbitState} from './celestial.js';
import type {Flight} from './core.js';
import {craftDeltaV} from './chain-flight.js';
import {acrossText} from './moon-mission.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import {chainOf} from './maneuver-chain.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';
import type {PlannerOperation} from './maneuver-operations.js';
import {followEncounter} from './moon-encounter.js';
import {passText} from './moon-panel.js';
import {altitudeText, untilText} from './map-rows.js';
import {formatDuration} from './orbit-plan.js';
import {planStyle} from './plan-style.js';

const KINDS: Record<PlannerOperation, string> = {
  circularize: '円軌道にする',
  apoapsis: '遠点を変更',
  periapsis: '近点を変更',
  both: '遠点と近点を変更',
  inclination: '傾斜角を変更',
  plane: '目標と軌道面を合わせる'
};
/** The moon about which a capture is burnt. */
export const moonOfCapture = (node: Pick<ManeuverNodeRecord, 'position' | 'capture'>): CelestialBody =>
  referenceBody(new Vector3(...node.position), node.capture?.midTime ?? 0);
/** What a plan does, as the planner's list calls it. */
export const planKind = (node: ManeuverNodeRecord): string =>
  node.departure
    ? node.departure.body === PRIMARY.id
      ? '母星へ帰る'
      : named('モナカへ移る', node.departure.body)
    : node.capture
      ? named('モナカ周回に入る', moonOfCapture(node))
      : node.returnPlan
        ? '母星へ帰る'
        : node.rendezvous
          ? '目標へのマニューバ'
          : node.goal
            ? KINDS[node.goal.operation]
            : '手動の噴射';
export interface ChainRow {
  /** 0: the vessel's own plan, which burns next; the later ones follow. */
  index: number;
  number: number;
  kind: string;
  burnIn: number;
  deltaV: number;
  orbit: OrbitState | null;
  refusal: string;
  estimate: boolean;
  /** It is a burn into orbit about a world, which goes on with the next stage by itself. */
  capture?: boolean;
  done: boolean;
  /** Part of it is burnt. */
  begun: boolean;
  selected: boolean;
}
export interface ChainPanelHooks {
  select(index: number): void;
  remove(index: number): void;
  clear(): void;
  run(all: boolean): void;
  stop(): void;
  undo(): void;
  /** Opens the form for a plan after the last one. */
  add(): void;
}
export interface ChainPanel {
  /** `rows`: null while there is one plan or none. `back`: the plans that can be put back for some seconds. */
  update(
    f: Flight,
    rows: readonly ChainRow[] | null,
    back: {deltaV: number; burnIn: number; seconds: number; count: number} | null,
    flying: boolean
  ): void;
}
/** Where a plan leads, in a line. */
function leadsTo(o: OrbitState): string {
  const pass = passAhead(o);
  if (pass?.enter != null) return namedPlace('モナカ最接近 ', pass.body) + passText(pass);
  return o.energy >= 0 ? '脱出軌道' : 'Ap ' + altitudeText(o.apoapsis) + ' / Pe ' + altitudeText(o.periapsis);
}
export function mountChainPanel(panel: HTMLElement, hooks: ChainPanelHooks): ChainPanel {
  const box = document.createElement('div'),
    heading = document.createElement('p'),
    list = document.createElement('ol'),
    note = document.createElement('small'),
    sum = document.createElement('p'),
    buttons = document.createElement('div'),
    undoRow = document.createElement('div'),
    undoText = document.createElement('small');
  const button = (id: string, text: string, tip: string, act: () => void, className = '') => {
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.textContent = text;
    b.title = tip;
    b.className = className;
    b.onclick = () => {
      act();
      b.blur();
    };
    return b;
  };
  const next = button(
      'executeNext',
      '次のマニューバを実行',
      '次のマニューバだけを自動噴射します。終わると止まり、その次のマニューバは残ります',
      () => hooks.run(false)
    ),
    all = button(
      'executeAll',
      'すべて実行',
      '残りのマニューバを順に全部噴射します。1つ終わるごとに、次のマニューバを実際の軌道から計算し直します',
      () => hooks.run(true),
      'primary'
    ),
    halt = button(
      'stopAll',
      '停止',
      '自動噴射を止めます。スロットルは0%、残りのマニューバはそのままです',
      () => hooks.stop(),
      'danger'
    ),
    clear = button('clearAll', 'すべて削除', 'マニューバを全部消します。15秒以内なら戻せます', () =>
      hooks.clear()
    ),
    undo = button(
      'undoManeuver',
      '元のマニューバに戻す',
      '置き換えたり消したりする前のマニューバに戻します',
      () => hooks.undo()
    ),
    more = button('addPlan', '続きを作る', '最後のマニューバのあとに、次の噴射を計画します', () =>
      hooks.add()
    ),
    warp = autoWarpToggle(document);
  box.id = 'planChain';
  heading.className = 'chainTitle';
  list.setAttribute('aria-label', 'マニューバの一覧');
  note.className = 'chainNote';
  sum.className = 'chainSum';
  buttons.className = 'planButtons chainButtons';
  buttons.append(next, all, halt);
  const foot = document.createElement('div');
  foot.className = 'chainFoot';
  foot.append(warp, more, clear);
  undoRow.className = 'planRetime';
  undoRow.append(undo, undoText);
  const body = document.createElement('div');
  body.append(heading, list, note, sum, buttons, foot);
  box.append(body, undoRow);
  body.hidden = undoRow.hidden = true;
  panel.querySelector('summary')?.after(box);
  /** The rows keep their elements: a press is never lost to a rebuild. */
  const rowOf = () => {
    const item = document.createElement('li'),
      pick = document.createElement('button'),
      mark = document.createElement('b'),
      kind = document.createElement('span'),
      time = document.createElement('span'),
      dv = document.createElement('span'),
      to = document.createElement('small'),
      drop = document.createElement('button');
    pick.type = drop.type = 'button';
    pick.className = 'chainPick';
    drop.className = 'chainDrop';
    drop.textContent = '×';
    mark.className = 'chainMark';
    kind.className = 'chainKind';
    const line = document.createElement('div');
    line.className = 'chainLine';
    line.append(to, dv);
    pick.append(mark, kind, time, line);
    item.append(pick, drop);
    pick.onclick = () => {
      hooks.select(Number(item.dataset.index));
      pick.blur();
    };
    drop.onclick = () => {
      hooks.remove(Number(item.dataset.index));
      drop.blur();
    };
    return {item, pick, mark, kind, time, dv, to, drop};
  };
  let rows: ReturnType<typeof rowOf>[] = [];
  return {
    update(f, plans, back, flying) {
      undoRow.hidden = !back;
      if (back)
        setText(
          undoText,
          (back.count > 1 ? '前のマニューバ（' + back.count + '件）：Δv ' : '前のマニューバ：Δv ') +
            back.deltaV.toFixed(1) +
            ' m/s · ' +
            (back.burnIn < 0 ? '予定時刻は過ぎています' : '予定時刻まで ' + formatDuration(back.burnIn)) +
            ' · 戻せるのはあと ' +
            Math.ceil(back.seconds) +
            '秒'
        );
      body.hidden = !plans;
      if (!plans) return;
      const {last, note: moved} = chainOf(f);
      if (signatureChanged(list, String(plans.length))) {
        rows = plans.map(rowOf);
        list.replaceChildren(...rows.map(r => r.item));
      }
      const left = plans.filter(p => !p.done);
      setText(heading, 'これからのマニューバ ' + left.length);
      for (const [i, p] of plans.entries()) {
        const r = rows[i];
        if (!r) continue;
        r.item.dataset.index = String(p.index);
        r.item.classList.toggle('selected', p.selected);
        r.pick.setAttribute('aria-pressed', String(p.selected));
        r.mark.style.background = p.done ? '' : planStyle(p.number).color;
        setText(r.mark, p.done ? '✓' : String(p.number));
        setText(r.kind, p.kind);
        setText(
          r.time,
          p.done
            ? '完了'
            : p.refusal
              ? '—'
              : p.begun
                ? flying || f.throttle > 0
                  ? '噴射中'
                  : '途中で停止'
                : p.burnIn >= 0
                  ? 'あと ' + untilText(p.burnIn)
                  : '時刻超過'
        );
        setText(r.dv, p.done || p.refusal ? '—' : p.deltaV.toFixed(1) + ' m/s');
        setText(
          r.to,
          p.refusal
            ? 'できません：' + p.refusal
            : (p.estimate ? '推定 ' : '') + (p.orbit ? leadsTo(p.orbit) : '—')
        );
        r.to.dataset.tone = p.refusal ? 'warn' : '';
        r.time.dataset.tone = !p.done && !p.begun && p.burnIn < 0 ? 'warn' : '';
        setTitle(
          r.pick,
          p.estimate
            ? named(
                'モナカの重力圏に入るまでは推定です。入ったところで、実際の軌道から計算し直します',
                p.orbit?.body
              )
            : '選ぶと、下にこのマニューバの数字、地図に調整の丸を出します'
        );
        const tip = 'マニューバ ' + p.number + ' を消す';
        setTitle(r.drop, tip);
        r.drop.setAttribute('aria-label', tip);
        r.drop.hidden = p.done;
      }
      // Missed: the ways on are with its numbers below; from the list it can only be burnt late.
      const late = left.find(p => p.index === 0 && !p.begun && p.burnIn < 0 && !f.maneuver?.onAlignment);
      setText(next, late ? '今すぐ噴射' : '次のマニューバを実行');
      setText(all, late ? '今すぐ噴射して続ける' : 'すべて実行');
      all.classList.toggle('primary', !late);
      setText(
        note,
        [
          late && !flying
            ? 'マニューバ ' +
              late.number +
              ' の時刻を過ぎました。' +
              (late.selected ? '' : 'そのマニューバを選ぶと、') +
              '別の時刻に移せます'
            : '',
          moved,
          // A finished plan still in the list says it itself.
          last && !plans.some(p => p.done)
            ? 'マニューバ ' +
              last.number +
              ' は完了：' +
              leadsTo(last.orbit) +
              (last.planned.bodyId === last.orbit.bodyId &&
              last.planned.energy < 0 &&
              followEncounter(last.orbit)?.enter == null
                ? '（予定 ' +
                  altitudeText(last.planned.apoapsis) +
                  ' / ' +
                  altitudeText(last.planned.periapsis) +
                  '）'
                : '')
            : ''
        ]
          .filter(Boolean)
          .join('\n')
      );
      const wanted = left.reduce((n, p) => n + (p.refusal ? 0 : p.deltaV), 0),
        has = craftDeltaV(f),
        partial = left.some(p => p.refusal),
        crossing = left.find(p => p.capture && !p.refusal),
        before = left.reduce((n, p) => n + (crossing && p.index < crossing.index ? p.deltaV : 0), 0);
      setText(
        sum,
        '合計 Δv ' +
          Math.round(wanted) +
          (partial ? ' m/s以上' : ' m/s') +
          ' / 機体の残り ' +
          Math.round(has) +
          ' m/s' +
          (wanted > has ? '：足りません' : crossing ? acrossText(f, crossing.deltaV, before) : '')
      );
      sum.dataset.tone = wanted > has ? 'warn' : '';
      setTitle(
        sum,
        '機体の残りは、残っている全部の段の合計（真空・損失なしの参考値）。上の「残りΔv」と同じです'
      );
      next.hidden = flying;
      all.hidden = clear.hidden = plans.length < 2;
      more.hidden = element(document, '#planCreator', 'details').open;
      if (flying) all.hidden = true;
      halt.hidden = !flying;
    }
  };
}
