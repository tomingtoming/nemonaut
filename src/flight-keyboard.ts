export const wheelBrake = {code: 'KeyB', button: 'brake', action: 'ブレーキ'} as const;
export const flapControl = {
  code: 'KeyF',
  button: 'flaps',
  action: 'フラップ',
  capability: 'flapAngles'
} as const;
export const landingGear = {code: 'KeyG', button: 'gear', action: 'ギアの出し入れ'} as const;
export const solarWings = {code: 'KeyY', button: 'solarWings', action: '太陽翼をひらく / たたむ'} as const;
export const spoilerControl = {
  code: 'KeyN',
  button: 'spoilers',
  action: 'スポイラー',
  capability: 'spoilers'
} as const;
/**
 * The trimmable stabilizer's trim switch (stabilizer-trim.ts), held: End trims nose up, Home nose down, as
 * FlightGear binds its elevator trim.
 */
export const stabilizerTrimKeys = ['End', 'Home'] as const;
export const stabilizerTrimLabel = stabilizerTrimKeys.join(' / ');
export const stabilizerTrimControl = {
  readout: 'stabilizerTrim',
  action: '水平安定板トリム（THS）',
  capability: 'trimmable'
} as const;
export const armChutes = {
  code: 'KeyH',
  button: 'armChutes',
  action: 'パラシュート待機',
  capability: 'parachute'
} as const;
export const toggleRcs = {
  code: 'KeyR',
  input: 'rcsEnabled',
  action: 'RCS 入 / 切',
  capability: 'rcsThrust'
} as const;
// W/S and A/D feed both attitude and wheel commands. Equipment switches gate the actuators downstream.
export const pitchKeys = ['KeyW', 'KeyS'] as const;
export const yawKeys = ['KeyA', 'KeyD'] as const;
export const rollKeys = ['KeyQ', 'KeyE'] as const;
// RCS translation on KSP's keys. H and N push only at times (rcs-keys.ts); the touch pad's buttons always do.
export const forwardKeys = ['KeyH', 'KeyN'] as const;
export const forwardButtons = ['RcsAhead', 'RcsBack'] as const;
export const leftKeys = ['KeyJ', 'KeyL'] as const;
export const upKeys = ['KeyK', 'KeyI'] as const;
export const throttleKeys = ['KeyZ', 'KeyX'] as const;
export const throttleUp = {codes: ['ShiftLeft', 'ShiftRight'], label: 'Shift'} as const;
export const throttleDown = {codes: ['KeyC'], label: 'C'} as const;
export const stageKey = 'Space';
export const sasKey = 'KeyT';
// Frames the camera on the craft. F is the flaps in flight, so the workshop's F is V here.
export const cameraFrameKey = 'KeyV';
/**
 * The action group a key fires: the digit row, 1…9 then 0. The numeric keypad is not bound, because
 * NumLock decides whether its keys are digits or navigation.
 */
export function actionGroupKey(code: string): number | null {
  const digit = /^Digit(\d)$/.exec(code);
  return digit ? Number(digit[1]) : null;
}
type AxisKeys = readonly [string, string];
export function keyAxis(held: ReadonlySet<string>, [positive, negative]: AxisKeys): number {
  return Number(held.has(positive)) - Number(held.has(negative));
}
/**
 * The roll command of the held keys: Q rolls left (counter-clockwise seen from behind), E right, as the touch
 * buttons label them and as A/D yaw left/right. A positive roll command turns the craft about its forward
 * (+Z) axis and lifts its +X side, which is the pilot's left: Q, the first key of the pair, is negated.
 */
export function rollCommand(held: ReadonlySet<string>): number {
  return -keyAxis(held, rollKeys);
}
/**
 * The yaw command of the held keys: A turns the nose left, D right, seen with the top of the craft up. The
 * physics turns the nose of an aircraft to the left on a positive command and that of a craft flown along its
 * stack (`rocketAxes`) to the right, so A is negated there. `wheels`: the command steers wheels, which turn
 * left on a positive one whatever the craft. The autopilots do not pass here.
 */
export function yawCommand(held: ReadonlySet<string>, rocketAxes: boolean, wheels = false): number {
  const [left, right] = yawKeys;
  return rocketAxes && !wheels ? keyAxis(held, [right, left]) : keyAxis(held, yawKeys);
}
export function axisLabel(pair: AxisKeys, separator = ' / '): string {
  return pair.map(code => code.slice(3)).join(separator);
}
export const attitudeKeyLabel = [pitchKeys, yawKeys, rollKeys].map(pair => axisLabel(pair, '/')).join(' · ');
export const translationKeyLabel = [forwardKeys, leftKeys, upKeys]
  .map(pair => axisLabel(pair, '/'))
  .join(' · ');
export const throttleAdjustLabel = throttleUp.label + ' / ' + throttleDown.label;
/** Time warp on the keys KSP uses: `.` faster, `,` slower, `/` back to 1×. The value is the step in the list. */
export const warpKeys = {Period: 1, Comma: -1, Slash: 0} as const;
export type WarpKey = keyof typeof warpKeys;
export const isWarpKey = (code: string): code is WarpKey => code in warpKeys;
/** The entry of the warp list a warp key leads to, from the one selected now (`/` goes to the first, 1×). */
export function warpKeyIndex(code: WarpKey, index: number, length: number): number {
  const by = warpKeys[code];
  return by === 0 ? 0 : Math.min(length - 1, Math.max(0, index + by));
}
/** The input types one types into: every letter belongs to them. */
const TYPED = new Set([
  'text',
  'number',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'date',
  'datetime-local',
  'month',
  'time',
  'week'
]);
/** A list whose popup is open. Browsers without `:open` keep the keys of an open popup to themselves. */
export function isPopupOpen(target: object): boolean {
  try {
    return 'matches' in target && typeof target.matches === 'function' && !!target.matches(':open');
  } catch {
    return false;
  }
}
/** What a focused slider uses itself. */
const SLIDER_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Tab',
  // Shortcuts belong to the browser.
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight'
]);
/** What a checkbox or a closed list uses itself, or leaves the control with. */
const CONTROL_KEYS = new Set([...SLIDER_KEYS, 'Space', 'Enter', 'NumpadEnter', 'Escape']);
/**
 * Whether a key pressed on `target` flies the craft. A field one types into and a list with its popup open
 * keep every key; a closed list, a checkbox and a slider keep only what they use themselves, so X cuts the
 * throttle whatever has the focus, and Space fires the next stage right after the ballast slider was set.
 * What a control keeps is named here, not what it lets through: a key bound later flies from everywhere.
 */
export function acceptsFlightKey(target: EventTarget | null, code: string): boolean {
  if (!target) throw Error('キー入力の対象がありません');
  if ('isContentEditable' in target && target.isContentEditable) return false;
  const tag = 'tagName' in target ? target.tagName : undefined;
  if (tag === 'TEXTAREA') return false;
  if (tag === 'INPUT') {
    const type = 'type' in target ? String(target.type) : 'text';
    return !TYPED.has(type) && !(type === 'range' ? SLIDER_KEYS : CONTROL_KEYS).has(code);
  }
  if (tag === 'SELECT') return !CONTROL_KEYS.has(code) && !isPopupOpen(target);
  return true;
}
/** The key was pressed on no control: on the page itself or a picture of it. */
export const onNothing = (target: EventTarget | null): boolean =>
  !target || !('tagName' in target) || ['BODY', 'HTML', 'CANVAS'].includes(String(target.tagName));
/**
 * Whether Tab on the open map goes round its bodies and craft instead of moving the focus: while nothing has the focus,
 * or only the button the mouse has pressed last (`pressed`). A field, a list, and whatever the keyboard has reached keep
 * it. (`:focus-visible` does not tell the two apart: the key itself makes a pressed button match.)
 */
export function tabGoesRound(target: EventTarget | null, pressed: EventTarget | null = null): boolean {
  if (!target || onNothing(target)) return true;
  return target === pressed && acceptsFlightKey(target, 'Tab');
}
