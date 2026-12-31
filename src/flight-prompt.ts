// What the flight HUD says beyond its instruments (shown by ui-chrome.ts): the next key of a launch or
// take-off while it matters, and the warnings a pilot must not miss. Pure: no DOM, no state.
import type {HeatClock} from './heat-clock.js';
import {untilText} from './map-rows.js';
export interface PromptInput {
  /** The first stage has fired. */
  started: boolean;
  landed: boolean;
  crashed: boolean;
  controllable: boolean;
  throttle: number;
  /** The vessel has an engine. */
  thrust: boolean;
  /** The wheel brake is on and the vessel has wheels. */
  braked: boolean;
  touch: boolean;
  /** It drives by its wheels and has no engine. */
  car?: boolean;
  /** None of its engines is fed by a tank: they will not light. */
  unfed?: boolean;
  /** It has driven. */
  driven?: boolean;
}
export interface Prompt {
  /** The key (or, on touch, the on-screen button) to press. */
  key: string;
  text: string;
  level?: 'warn';
}
/** An engine that no fuel reaches, before it is lit and after. */
export const UNFED = '火がつきません：エンジンに燃料が届いていません · 戻って、燃料タンクをつなぐ';
/** The next step of a launch or take-off while the vessel still stands on the ground; null otherwise. */
export function flightPrompt(i: PromptInput): Prompt | null {
  if (i.crashed || !i.controllable || !i.landed) return null;
  // (Nothing to light: what one needs is where the keys are.)
  if (!i.thrust)
    return i.car && !i.driven
      ? {
          key: '',
          text: i.touch ? '「走行」スティックで走る · BRAKEで止まる' : 'W 走る · A D 曲がる · B 止まる'
        }
      : null;
  if (i.unfed)
    return {
      key: i.touch ? '' : 'Esc',
      text: UNFED,
      level: 'warn'
    };
  if (!i.started)
    return i.throttle === 0
      ? {key: i.touch ? '全推力' : 'Z', text: 'スロットル全開'}
      : {key: i.touch ? '次段' : 'Space', text: 'エンジン点火'};
  if (i.braked && i.throttle > 0) return {key: i.touch ? 'BRAKE' : 'B', text: 'ブレーキ解除'};
  return null;
}
/** The craft spins fast under the pilot's own keys: fine steering is one key away. */
export function spinWarning(touch: boolean): Prompt & {level: 'warn'} {
  return {
    key: touch ? '精密操縦' : 'CapsLock',
    text: touch ? '回転が速い：効きを4分の1に' : '回転が速い：精密操縦で効きを4分の1に',
    level: 'warn'
  };
}
export interface AlertInput {
  started: boolean;
  landed: boolean;
  crashed: boolean;
  thrust: boolean;
  fuelRatio: number;
  heat: 'ok' | 'warning' | 'over';
  /** How long the electronics last in hot air (heat-clock.ts); null elsewhere. */
  clock?: HeatClock | null;
  /** The hottest part's share of its limit while the air heats the craft (thermal-info.ts); null otherwise. */
  entry?: {share: number; name: string} | null;
  /** The store of electricity (attitude-state.ts); null without one. */
  battery?: {empty: boolean; low: boolean; stored: number; capacity: number} | null;
  /** Why the charge falls (power-report.ts), '' while it lasts. */
  drain?: string;
  /** The generator holds back so as not to overheat the craft (grain-power.ts). */
  heldBack?: boolean;
  /** The batteries still hold plenty: it is how much they give at a time that limits the propellers. */
  plenty?: boolean;
  /** The electric propellers get less than they are told to take (electric-motor.ts). */
  starved?: boolean;
  /** … and most of what they get is being made at this moment. */
  sunFed?: boolean;
  /** Wings beyond their stall angle, on a vessel flown as an aircraft and off the ground. */
  stalled: boolean;
  /** Played by touch: the stick, not a key. */
  touch?: boolean;
  /** Open solar wings stand in too strong a wind (solar-wings.ts). */
  wind?: boolean;
}
export interface Alert {
  level: 'info' | 'warn' | 'danger';
  text: string;
  title?: string;
}
/** Warnings a pilot must not miss; most severe first. */
export function flightAlerts(i: AlertInput): Alert[] {
  const alerts: Alert[] = [];
  if (i.crashed) return alerts;
  if (i.clock) {
    const {left, air, inside, cold} = i.clock;
    alerts.push({
      level: left < 60 ? 'danger' : left < 300 ? 'warn' : 'info',
      text: '熱の限界 あと ' + untilText(Math.max(0, Math.floor(left))),
      title:
        'まわりの空気は ' +
        Math.round(air) +
        ' K。電子機器はいま ' +
        Math.round(inside) +
        ' Kで、400 Kになると止まります' +
        (cold === null ? '' : '。蓄冷材の残り ' + Math.round(cold * 100) + '%')
    });
  }
  if (i.heat === 'over') alerts.push({level: 'danger', text: '機内温度 限界'});
  if (i.entry) {
    const share = Math.round(i.entry.share * 100);
    alerts.push({
      level: share >= 90 ? 'danger' : share >= 70 ? 'warn' : 'info',
      text: '空気の熱 ' + share + '%',
      title:
        'いちばん熱い部品（' +
        i.entry.name +
        '）が、こわれる温度までどこまで熱くなったか。100%でこわれます。熱シールドの面を進む方へ'
    });
  }
  if (i.wind)
    alerts.push({
      level: 'warn',
      text: '太陽翼に強い風',
      title: 'ひらいた太陽翼が強い風を受けています。空気のある所ではたたみましょう'
    });
  if (i.stalled)
    alerts.push({
      level: 'danger',
      text: i.touch ? '失速 · スティックをはなして機首を下げる' : '失速 · Sをはなして機首を下げる',
      title: '翼が空気に当たる角度が大きすぎて、持ち上げる力をなくしています。速さがあっても起こります'
    });
  if (i.thrust && i.started && i.fuelRatio <= 0) alerts.push({level: 'danger', text: '燃料切れ'});
  else if (i.thrust && i.started && i.fuelRatio < 0.1)
    alerts.push({level: 'warn', text: '全段の燃料 残り ' + Math.max(1, Math.round(i.fuelRatio * 100)) + '%'});
  // Without a cell for the electricity one chip says how much is left and why.
  const why = i.battery && i.drain ? i.drain.replace(/^電力：/, ' · ') : '';
  if (i.battery?.empty) alerts.push({level: 'danger', text: '電力切れ' + why});
  else if (i.battery?.low)
    alerts.push({
      level: 'warn',
      text:
        (why ? '電力 ' : '電力 残り ') + Math.round((i.battery.stored / i.battery.capacity) * 100) + '%' + why
    });
  if (i.drain && !(i.battery?.empty || i.battery?.low)) alerts.push({level: 'warn', text: i.drain});
  if (i.starved && i.sunFed)
    alerts.push({
      level: 'info',
      text: 'いま作る電気だけで飛んでいます',
      title:
        'バッテリーは残り1割で、これは姿勢を保つために残します。プロペラは、太陽電池などがいま作る電気だけで回っています。スロットルを下げるとたまります'
    });
  else if (i.starved && i.plenty && !i.heldBack)
    alerts.push({
      level: 'info',
      text: 'プロペラは、いま出せる電気をぜんぶ使っています',
      title:
        '電池はまだ十分にあります。いちどに取り出せる電気には上限があり、残りがへるほど小さくなります。スロットルを少し下げると消えます'
    });
  else if (i.starved)
    alerts.push({
      level: 'warn',
      text: i.heldBack
        ? '発電機の熱が限界 · プロペラが弱まっています'
        : '電気が足りない · プロペラが弱まっています',
      title: i.heldBack
        ? '発電機は、機体が熱くなりすぎないところまでしか発電しません。プロペラはその電気で回っています。ラジエーターを増やすか、すずしい高い所へ'
        : 'プロペラは、いま作っている電気と、バッテリーの残り1割より上のぶんで回ります。1割は姿勢を保つために残します。スロットルを下げるとたまります'
    });
  // (Where the charge falls that line says it.)
  if (i.heldBack && !i.drain && !i.starved)
    alerts.push({
      level: 'info',
      text: '発電機が熱い · 弱めています',
      title:
        '機体が熱くなりすぎないよう、発電機が自分で発電を減らしています。ラジエーターを増やすと、もっと発電できます'
    });
  // (The clock says it better.)
  if (i.heat === 'warning' && !i.clock) alerts.push({level: 'warn', text: '機内温度 上昇'});
  return alerts;
}
