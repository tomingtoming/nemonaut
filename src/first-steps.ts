// The first two minutes. A first visit (nothing flown, recorded, held or saved) gets a short path at
// the space center: the VAB already holds the example rocket, so open it, depart, throttle up, ignite.
export const FIRST_STEPS = [
  ['組立棟（VAB）を開く', '見本ロケット Pioneer が組み上がっています。部品は左の一覧から足せます。'],
  ['右上の「出発」', '発射台に機体が置かれ、飛行が始まります。'],
  ['Zで全開、Spaceで点火', 'Xでスロットルを切り、WASDQEで姿勢を変えます。「? 操作」に全キーがあります。']
];
export function isFirstVisit({historyCount = 0, vesselCount = 0, designCount = 0} = {}) {
  return !historyCount && !vesselCount && !designCount;
}
// The first ignition with the throttle at 0 lights the engines without thrust, so nothing seems to happen.
// On touch the hint names the on-screen buttons (touch-flight.ts) instead of the keys. A craft without a
// thrust part (wheels only) has no throttle to raise, so it gets no hint.
export function ignitionHint({
  firstStage,
  throttle,
  touch = false,
  thrust = true,
  braked = false
}: {
  firstStage: boolean;
  throttle: number;
  touch?: boolean;
  thrust?: boolean;
  /** The wheel brake is on: the start keeps it, so the first stage says how to release it. */
  braked?: boolean;
}): string {
  const brake =
    firstStage && braked ? (touch ? 'ブレーキ中です。BRAKEボタンで解除' : 'ブレーキ中です。Bで解除') : '';
  if (!firstStage || throttle !== 0 || !thrust) return brake;
  const throttleHint = touch
    ? 'スロットル0%です。「全推力」で全開、「推力0」で停止'
    : 'スロットル0%です。Zで全開、Xで停止';
  return brake ? throttleHint + ' · ' + brake : throttleHint;
}
export function renderFirstSteps(
  host: HTMLElement,
  {visible, onStart}: {visible: boolean; onStart: () => void}
): void {
  host.hidden = !visible;
  if (!visible) return;
  const title = document.createElement('h2'),
    list = document.createElement('ol'),
    start = document.createElement('button');
  title.textContent = 'はじめての方へ';
  list.className = 'centerGuide';
  for (const [step, detail] of FIRST_STEPS) {
    const row = document.createElement('li'),
      b = document.createElement('b'),
      span = document.createElement('span');
    b.textContent = step;
    span.textContent = detail;
    row.append(b, span);
    list.append(row);
  }
  start.className = 'primary';
  start.textContent = '組立棟で見本ロケットを開く';
  start.onclick = onStart;
  host.replaceChildren(title, list, start);
}
