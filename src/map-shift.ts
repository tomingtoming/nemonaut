// Shift on the open map. By itself it raises the throttle, and with that ends an autopilot; as the first half of
// Shift+Tab it must do neither. So on the map it waits a moment for the Tab before it counts as the throttle.
// The clock and the timer are given, no import-time side effects.
import {acceptsFlightKey} from './flight-keyboard.js';

/** How long (ms) Shift waits for a Tab; longer while the player is going round the map. */
export const SHIFT_WAIT = 300;
export const ROUND_WAIT = 1000;
/** How long after a Tab the player still counts as going round. */
const ROUND = 3000;
type Key = Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey' | 'target' | 'stopImmediatePropagation'>;
/** A field one types into: Shift makes capitals there. */
const typed = (target: EventTarget | null) => !!target && !acceptsFlightKey(target, 'KeyS');
export interface ShiftClock {
  now(): number;
  /** Calls once after `ms`; the returned call takes it back. */
  after(ms: number, then: () => void): () => void;
}
export class MapShift {
  private waiting: {code: string; key: string; cancel: () => void} | null = null;
  /** The Shift that is held belongs to a Tab, or has become the throttle. */
  private used = false;
  private fired = false;
  private sending = false;
  private lastTab = -Infinity;
  constructor(
    /** Whether the map is open. */
    private readonly open: () => boolean,
    /** Presses the key for the flight after all. */
    private readonly press: (code: string, key: string) => void,
    /** Shift was the throttle already when the Tab came: it is let go of. */
    private readonly release: () => void,
    private readonly clock: ShiftClock
  ) {}
  down(e: Key): void {
    if (this.sending || !this.open()) return;
    if (e.code === 'Tab') {
      this.lastTab = this.clock.now();
      if (this.waiting) this.waiting.cancel();
      this.waiting = null;
      if (!e.shiftKey) return;
      this.used = true;
      this.release();
      return;
    }
    if (!e.code.startsWith('Shift') || typed(e.target)) {
      // Another key with Shift held (a flying key): Shift counts at once.
      this.send();
      return;
    }
    if (this.used || this.waiting) {
      e.stopImmediatePropagation();
      return;
    }
    if (this.fired) return;
    e.stopImmediatePropagation();
    const {code, key} = e;
    this.waiting = {
      code,
      key,
      cancel: this.clock.after(this.clock.now() - this.lastTab < ROUND ? ROUND_WAIT : SHIFT_WAIT, () =>
        this.send()
      )
    };
  }
  up(e: Pick<KeyboardEvent, 'code'>): void {
    if (!e.code.startsWith('Shift')) return;
    // A short press is a short press of the throttle.
    this.send();
    this.used = this.fired = false;
  }
  /** The window lost the keyboard. */
  drop(): void {
    this.waiting?.cancel();
    this.waiting = null;
    this.used = this.fired = false;
  }
  private send(): void {
    const {waiting} = this;
    if (!waiting) return;
    waiting.cancel();
    this.waiting = null;
    this.fired = this.sending = true;
    try {
      this.press(waiting.code, waiting.key);
    } finally {
      this.sending = false;
    }
  }
}
/** To be called before anything else listens to the keyboard. */
export function wireMapShift(open: () => boolean, release: () => void): void {
  const shift = new MapShift(
    open,
    (code, key) =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {code, key, shiftKey: true, bubbles: true, cancelable: true})
      ),
    release,
    {
      now: () => performance.now(),
      after: (ms, then) => {
        const timer = setTimeout(then, ms);
        return () => clearTimeout(timer);
      }
    }
  );
  window.addEventListener('keydown', e => shift.down(e), true);
  window.addEventListener('keyup', e => shift.up(e), true);
  window.addEventListener('blur', () => shift.drop());
}
