// The winch ring for the player (tether.ts): a button on the goal line of a craft that carries one, up in space. A press
// does all of it by itself, to 1 g or as much as the craft can have, and the same button brings the halves together again;
// a second, small one lets the player choose the weight, stop and go on. While the ship is parted the line tells the weight,
// the turn, the cable and the pull. And its part in the picture: the parts of the crew half where cables and hinge have
// them, and a camera that stands off as the cables run.
import * as T from 'three';
import {askChoice, type Choice} from './choice-dialog.js';
import type {Flight} from './core.js';
import {canControl} from './fleet.js';
import {spec} from './catalog.js';
import {untilText} from './map-rows.js';
import {partRotation} from './aero.js';
import {setText} from './dom.js';
import {
  WEIGHTS,
  bringTogether,
  crewPose,
  goOut,
  haltTether,
  heaviestPlan,
  part,
  partedText,
  reelAnyway,
  ringOf,
  tetherMoves,
  tetherOf,
  tetherPlan,
  tetherReading,
  type TetherPlan,
  type TetherReading
} from './tether.js';
import {errorMessage, notify} from './ui-common.js';
import {CLOSED, showWinch} from './winch-show.js';

const NAMES = ['モナカの重さ', 'ラムネの半分', 'ラムネの重さ'],
  /** Below this width (px) three buttons do not stand in two rows with their whole names. */
  NARROW = 480,
  /** On rails nothing runs: up to this warp every step is flown. */
  STEPPED = 50;
const g = (v: number): string => v.toFixed(2) + ' g',
  turns = (rate: number): string => ((rate * 60) / (2 * Math.PI)).toFixed(1) + ' 回転/分';
export interface TetherPanel {
  readonly buttons: readonly HTMLButtonElement[];
  /** What the goal line says while the craft is parted; null otherwise. */
  progress(): string | null;
  /** With the other instruments; whether a button shows. */
  update(f: Flight): boolean;
  /** Before the steps of a picture: no engine lights on a parted craft, and the player is told why. */
  hold(f: Flight): void;
  /** Why this warp is refused now; '' when it is not. */
  warpRefusal(f: Flight, level: number): string;
}
export function mountTetherPanel(
  root: Document,
  current: () => Flight | null,
  {sync, claim}: {sync(): void; claim(): void}
): TetherPanel {
  const make = (id: string): HTMLButtonElement => {
      const b = root.createElement('button');
      b.id = id;
      b.type = 'button';
      b.hidden = true;
      return b;
    },
    go = make('tetherGo'),
    more = make('tetherMore');
  let toldAt = -Infinity,
    phase = '';
  const start = (f: Flight, plan: TetherPlan): void => {
    if (f !== current()) return;
    try {
      claim();
      part(f, plan.weight);
      notify(
        '分かれて回ります：船内の重さ ' +
          g(plan.weight) +
          ' · 推進剤 ' +
          Math.ceil(plan.up) +
          ' kg · ' +
          untilText(plan.takes)
      );
    } catch (e) {
      notify(errorMessage(e), 'warn');
    }
    sync();
  };
  /** Every weight with what it costs; those that cannot be had with what they lack. */
  const ask = (f: Flight): void => {
    const plans = WEIGHTS.map((weight, i) => ({name: NAMES[i], plan: tetherPlan(f, weight)})),
      open = plans.filter(p => !p.plan.refusal);
    if (!open.length) {
      notify(plans[0].plan.refusal, 'warn');
      return;
    }
    const choices: Choice[] = open.map(({name, plan}, i) => ({
      label: name + '（' + g(plan.weight) + '）',
      primary: i === open.length - 1,
      run: () => start(f, plan)
    }));
    askChoice(
      '2つに分かれて、綱でつながって回りますか？',
      [
        '床に押しつけられる力が、重さになります。居住側は半回転して、床が外を向きます。',
        ...plans.map(
          ({name, plan}) =>
            name +
            '：' +
            (plan.refusal ||
              '推進剤 ' +
                Math.ceil(plan.up) +
                ' kg（止める分 ' +
                Math.ceil(plan.back) +
                ' kg も残します。いま ' +
                Math.floor(plan.has) +
                ' kg）· ' +
                untilText(plan.takes) +
                ' · ' +
                turns(plan.rate))
        ),
        '分かれているあいだ、エンジンと姿勢の操縦は使えません。いつでも止めたり、もどしたりできます。'
      ],
      [...choices, {label: 'やめる'}]
    );
  };
  const again = (f: Flight): void => {
    askChoice(
      'まだ回っていますが、巻き取りますか？',
      [
        'リングの推進剤がなくなり、回転を止めきれませんでした。',
        '綱が短くなるほど速く回り、強く引っぱられます。綱が切れるかもしれません。'
      ],
      [
        {label: 'それでも巻き取る', danger: true, run: () => f === current() && reelAnyway(f)},
        {label: 'やめる'}
      ]
    );
  };
  // The one button: out to the best weight there is, and back.
  go.onclick = () => {
    const f = current();
    go.blur();
    if (!f) return;
    const t = tetherOf(f);
    if (t && t.halted && t.dry) again(f);
    else if (t) bringTogether(f);
    else {
      const plan = heaviestPlan(f);
      if (plan.refusal) notify(plan.refusal, 'warn');
      else start(f, plan);
    }
    sync();
  };
  // Beside it, for who wants more: another weight, stop, go on.
  more.onclick = () => {
    const f = current();
    more.blur();
    if (!f) return;
    if (!tetherOf(f)) ask(f);
    else if (tetherMoves(f)) haltTether(f);
    else goOut(f);
    sync();
  };
  const doing = (r: TetherReading): string =>
      r.halted
        ? r.dry
          ? '推進剤切れ'
          : '止めています'
        : r.phase === 'pay'
          ? '綱をくり出し中'
          : r.phase === 'spin'
            ? '回しています'
            : r.phase === 'slow'
              ? '回転を止めています'
              : r.phase === 'reel'
                ? r.turn > 0
                  ? '向きをもどしています'
                  : '巻き取り中'
                : r.dry
                  ? '推進剤切れ'
                  : '回っています',
    show = (b: HTMLButtonElement, text: string) => {
      if (b.hidden !== !text) b.hidden = !text;
      setText(b, text);
    };
  return {
    buttons: [go, more],
    progress() {
      const f = current(),
        r = f && tetherReading(f);
      if (!r) return null;
      return (
        doing(r) +
        (r.rate ? ' · 船内の重さ ' + g(r.weight) : '') +
        // (Short, for a phone: how long the cables are is news only while they run.)
        (r.phase === 'steady' ? '' : ' · 綱 ' + r.paid.toFixed(0) + ' m') +
        (r.rate ? ' · ' + turns(r.rate) + ' · 張り ' + (r.pull / 1000).toFixed(0) + ' kN' : '')
      );
    },
    update(f) {
      const t = tetherOf(f),
        // Its switches follow what the ring does with them.
        now = t ? t.phase + t.halted : '';
      if (now !== phase) {
        phase = now;
        sync();
      }
      if (!t) {
        const body = f.orbit?.body,
          high =
            !!f.orbit &&
            !!body &&
            !f.landed &&
            f.orbit.altitude > Math.max(1000, body.atmosphereTop) &&
            canControl(f);
        show(go, high && ringOf(f) ? '2つに分かれて回る' : '');
        show(more, go.hidden ? '' : innerWidth < NARROW ? '重さ ▾' : '重さをえらぶ');
        return !go.hidden;
      }
      const moves = tetherMoves(f),
        inward = t.aim === 'in';
      show(go, !inward ? 'もとにもどす' : moves ? '' : t.dry ? '巻き取る' : 'もとにもどす');
      show(more, moves ? '止める' : t.halted && !inward ? 'つづける' : '');
      return true;
    },
    hold(f) {
      const why = f.throttle > 0 ? partedText(f) : '';
      if (!why) return;
      f.throttle = 0;
      if (performance.now() - toldAt < 5000) return;
      toldAt = performance.now();
      notify(why, 'warn');
      sync();
    },
    warpRefusal: (f, level) =>
      level > STEPPED && tetherMoves(f) ? '綱とリングが動いているあいだは ' + STEPPED + '倍まで' : ''
  };
}

/** What stood where before it was parted, to be put back once. */
const parted = new WeakSet<Flight>();
const turned = new T.Quaternion(),
  own = new T.Quaternion(),
  euler = new T.Euler();
/** Puts the drawn parts of the crew half where cables and hinge have them; after the poses of the craft were set. */
export function updateTether(f: Flight, objects: ReadonlyMap<string, T.Object3D>): void {
  const now = crewPose(f);
  if (!now) {
    if (!parted.delete(f)) return;
    showWinch(objects.get(ringOf(f)?.id ?? ''), CLOSED);
    for (const p of f.parts) {
      const o = objects.get(p.id);
      o?.position.fromArray(p.p);
      o?.quaternion.copy(partRotation(p));
    }
    return;
  }
  parted.add(f);
  const ring = tetherReading(f);
  if (ring) showWinch(objects.get(ring.ring), ring);
  turned.setFromRotationMatrix(now.matrix);
  for (const [id, home] of now.home) {
    const o = objects.get(id);
    if (!o) continue;
    o.position.fromArray(home.p).applyMatrix4(now.matrix);
    o.quaternion.copy(turned).multiply(own.setFromEuler(euler.set(...home.r)));
  }
}
/** The length of the craft as it is drawn (m): the view stands off by as much more as that grows. */
export class TetherView {
  private craft: Flight | null = null;
  private long = 0;
  /** How much further off than the cables ask for the way out has put it; the way in takes that back. */
  private extra = 1;
  /** By how much the distance of the camera changes since the last picture. */
  step(f: Flight, distance: number): number {
    const r = tetherReading(f),
      was = this.craft === f ? this.long : 0;
    if (!r && !was) return 1;
    const whole = f.parts.reduce((sum, p) => (r && p.id === r.ring ? sum : sum + spec(p).size[1]), 0),
      long = whole + (r?.paid ?? 0);
    this.craft = r ? f : null;
    this.long = r ? long : 0;
    // Going out it wants more room than closed: both halves are to be seen between the instruments.
    if (was && r && long > was && r.paid > 10) {
      const by = Math.max(long / was, Math.min(1.02, (2.2 * long) / distance));
      this.extra *= (by * was) / long;
      return by;
    }
    if (was && long < was) {
      const back = this.extra ** ((was - long) / Math.max(was - whole, 1e-6));
      this.extra /= back;
      return long / was / back;
    }
    // (Seen for the first time with its cables out, after a load: taken to be as far off as the way out would put it.)
    if (!was) this.extra = r && r.paid > 10 ? Math.max(1, distance / (1.5 * long)) : 1;
    // (A craft that is seen parted for the first time, loaded so, is stood off from at once by whoever aims the view.)
    return was ? long / was : 1;
  }
}
