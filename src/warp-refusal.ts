// Why time acceleration of 10× and more (coasting on rails) is refused right now: the one reason that
// applies, most decisive first, instead of a list of everything that might be wrong. Pure.
export interface WarpInput {
  docking: boolean;
  /** An automatic burn is aligning or about to start (its warp budget is used up). */
  burnDue: boolean;
  /** The automatic burn panel is flying the node. */
  autoBurn: boolean;
  ascent: boolean;
  autopilot: boolean;
  /** A planned capture / return / departure burn starts within a minute. */
  captureSoon: boolean;
  /** The lunar transfer burn starts within 15 s. */
  transferSoon: boolean;
  altitude: number;
  /** The lowest altitude at which coasting is allowed here (the top of the atmosphere, at least 1 km). */
  floor: number;
  throttle: number;
  keys: boolean;
  crashed: boolean;
  touch: boolean;
}
/** The reason, or '' when fast time is allowed. */
export function warpRefusal(i: WarpInput): string {
  if (i.crashed) return '機体がこわれています';
  if (i.docking) return '自動ドッキング中です';
  if (i.ascent) return '自動投入中です';
  if (i.autopilot) return '自動操縦中です';
  if (i.burnDue) return i.autoBurn ? '自動噴射の姿勢合わせ（開始の90秒前から）' : '予定した噴射の時刻です';
  if (i.captureSoon) return '予定した噴射まで1分を切りました';
  if (i.transferSoon) return '月へ向かう噴射まで15秒を切りました';
  if (i.throttle !== 0)
    return (
      'スロットルが ' +
      Math.round(i.throttle * 100) +
      '% です（' +
      (i.touch ? '「推力0」' : 'X') +
      ' で 0% に。燃料が空でも同じです）'
    );
  if (i.keys) return '操縦キーを押しています';
  if (!(i.altitude > i.floor))
    return (
      '高度 ' +
      Math.round(i.floor / 1000) +
      ' km より下では 4× までです（いま ' +
      (i.altitude / 1000).toFixed(1) +
      ' km）'
    );
  return '';
}
