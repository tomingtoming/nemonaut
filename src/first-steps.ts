// The first two minutes. A first visit (nothing flown, recorded, held or saved) gets a short path at
// the space center: its button puts a rocket that can come home in the VAB (beginner-craft.ts), so open it,
// depart, throttle up, ignite, and follow the prompts home.
export const FIRST_STEPS = [
  [
    '組立棟（VAB）を開く',
    '帰ってこられる見本ロケット Pioneer Home が組み上がっています。真上に上がって戻る機体で、軌道には届きません。軌道へは「見本機を開く」の「軌道投入 ✓」の機体で。'
  ],
  ['右上の「出発」', '発射台に機体が置かれ、飛行が始まります。'],
  [
    'Zで全開、Spaceで点火',
    '落ちはじめたら Space でカプセルを切り離し、もう一度 Space でパラシュート。画面のヒントが次のキーを教えます。'
  ]
];
// The same three steps for a touch screen: the third names the on-screen buttons, not keys.
export const FIRST_STEPS_TOUCH = [
  FIRST_STEPS[0],
  FIRST_STEPS[1],
  [
    '「全推力」を押して「次段」で点火',
    '落ちはじめたら「次段」でカプセルを切り離し、もう一度「次段」でパラシュート。画面のヒントが次の操作を教えます。'
  ]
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
  const touch = host.ownerDocument.body.classList.contains('touch');
  for (const [step = '', detail = ''] of (touch ? FIRST_STEPS_TOUCH : FIRST_STEPS).map(s => s ?? [])) {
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
