// What follows an edit of the craft in the workshop and need not be in its first picture: the figures, the checks, the
// lists of the panels. Each is a piece of work in steps, done in turns of a few milliseconds after the picture that shows
// the edit; asked for again before it is done it begins anew. Pure but for the frames and the clock it is given.
export type Steps = Generator<void, void>;
/** How long (ms) one turn goes on taking steps. */
const TURN = 6;
export class AfterEdit {
  private readonly waiting = new Map<string, () => Steps>();
  private running: {name: string; steps: Steps} | null = null;
  private armed = false;
  private stepping = false;
  constructor(
    private readonly at: {
      /** Calls once, after the next picture. */
      next: (then: () => void) => void;
      now: () => number;
      /** What is told of here is on no screen: it is all dropped. */
      away: () => boolean;
    }
  ) {}
  /** Does this after the next picture, in place of what was asked for under the same name. */
  later(name: string, make: () => Steps): void {
    this.drop(name);
    this.waiting.set(name, make);
    this.arm();
  }
  /** It has been done otherwise, or is not wanted any more. */
  drop(name: string): void {
    this.waiting.delete(name);
    if (this.running?.name !== name) return;
    // What it holds is let go of (`finally`); not from within itself.
    if (!this.stepping) this.running.steps.return();
    this.running = null;
  }
  /** Does all that is left at once: for whoever needs the figures now. */
  finish(): void {
    while (this.step());
  }
  get idle(): boolean {
    return !this.running && !this.waiting.size;
  }
  /** One step; false: nothing is left. */
  private step(): boolean {
    if (!this.running) {
      const [first] = this.waiting;
      if (!first) return false;
      this.waiting.delete(first[0]);
      this.running = {name: first[0], steps: first[1]()};
    }
    const {running} = this;
    // (A step may ask for something itself, or drop what is running.)
    this.stepping = true;
    try {
      if (running.steps.next().done && this.running === running) this.running = null;
    } finally {
      this.stepping = false;
    }
    return true;
  }
  private arm(): void {
    if (this.armed || this.idle) return;
    this.armed = true;
    this.at.next(() => {
      this.armed = false;
      if (this.at.away()) {
        if (this.running) this.drop(this.running.name);
        this.waiting.clear();
        return;
      }
      const end = this.at.now() + TURN;
      while (this.step() && this.at.now() < end);
      this.arm();
    });
  }
}
