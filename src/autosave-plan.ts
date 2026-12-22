// When the autosave runs. Pure: the caller looks at the game once a second and passes what it sees.
//   signature  changes whenever there is anything new to save (the flight's clock, the workshop draft);
//   events     changes when something happened that is worth saving soon (a stage fired, parts were lost,
//              the craft landed or broke up, the piloted vessel or the number of vessels changed).
// A save is due every `interval` of real time while the signature differs from the saved one, and `settle`
// after an event (so that the moment after staging is saved, not the frame of it), but never within
// `gap` of the last save. Every save counts, also the game saves at screen changes.
export interface AutosaveTimes {
  interval: number;
  settle: number;
  gap: number;
}
/** Milliseconds of real time. */
export const AUTOSAVE_TIMES: AutosaveTimes = {interval: 30000, settle: 2000, gap: 5000};
export class AutosavePlan {
  readonly times: AutosaveTimes;
  #signature = '';
  #events = '';
  #at = -Infinity;
  #eventAt: number | null = null;
  #notBefore = -Infinity;
  constructor(times: AutosaveTimes = AUTOSAVE_TIMES) {
    this.times = times;
  }
  /** True when the state with this signature is the one last saved. */
  isSaved(signature: string): boolean {
    return signature === this.#signature;
  }
  /** Looks at the game at `now`; true when a save is due. */
  due(now: number, signature: string, events: string): boolean {
    if (signature === this.#signature) {
      this.#eventAt = null;
      return false;
    }
    if (events === this.#events) this.#eventAt = null;
    else this.#eventAt ??= now;
    if (now < this.#notBefore) return false;
    const since = now - this.#at;
    if (since >= this.times.interval) return true;
    return this.#eventAt !== null && now - this.#eventAt >= this.times.settle && since >= this.times.gap;
  }
  /** A save of this state was written at `now`. */
  saved(now: number, signature: string, events: string): void {
    this.#signature = signature;
    this.#events = events;
    this.#at = now;
    this.#eventAt = null;
  }
  /** A save failed at `now`: the next one waits a full interval, whatever happens meanwhile. */
  failed(now: number): void {
    this.#at = now;
    this.#notBefore = now + this.times.interval;
  }
}
