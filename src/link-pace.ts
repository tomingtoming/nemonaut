// When a program may be linked ahead of its need. linkProgram() returns at once, but some drivers (a phone's Mali) stop showing
// pictures for as long as they work on it: 130 ms a program, two seconds for a dozen begun together, and the page's own clock sees
// nothing of it. So one program is under way at a time, the next begins after it is ready and several pictures have come in time,
// and what a link did is judged by the pictures alone. Where links hold them up, no more are made ahead: they wait for the veil
// between two screens (shader-gate.ts), which hides them. Pure.
/** Pictures in time before the next one begins; how many after a link still count as its own. */
const SMOOTH = 8,
  AFTER = 2,
  /** A picture so much later (ms) than usual was held up; and how many times its length it is quiet after that. */
  LATE = 45,
  REST = 25,
  /** Quiet (ms) after the player's last touch, click or key. */
  HANDS_OFF = 2500;
export class LinkPace {
  private last = -1;
  private usual = 17;
  private state: 'free' | 'linking' | 'after' = 'free';
  private left = 0;
  private worst = 0;
  private smooth = 0;
  private restUntil = -Infinity;
  /** Programs made ahead, and those that held pictures up. */
  made = 0;
  stops = 0;
  /** A link is under way, or its last pictures are still awaited: nothing else should make a picture late now. */
  get watching(): boolean {
    return this.state !== 'free';
  }
  /** This driver shows no pictures while it links: twice is no chance. */
  get blocks(): boolean {
    return this.stops >= 2 && this.stops * 2 >= this.made;
  }
  /**
   * Whether a program may begin; `sinceInput`: ms since the player did something. `must`: it will be needed with no veil before it,
   * so it is made even where it holds a picture up, while the hands are off.
   */
  may(now: number, sinceInput: number, must = false): boolean {
    return (
      !this.watching &&
      (must || !this.blocks) &&
      this.smooth >= SMOOTH &&
      now >= this.restUntil &&
      sinceInput >= HANDS_OFF
    );
  }
  begun(): void {
    this.state = 'linking';
    this.worst = 0;
    this.made++;
  }
  ready(): void {
    if (this.state !== 'linking') return;
    this.state = 'after';
    this.left = AFTER;
  }
  /** A picture was given to the screen. */
  picture(now: number): void {
    const gap = this.last < 0 ? this.usual : now - this.last;
    this.last = now;
    if (!this.watching) {
      this.smooth = gap < this.usual + LATE ? this.smooth + 1 : 0;
      this.usual += (Math.min(gap, 50) - this.usual) * 0.1;
      return;
    }
    this.worst = Math.max(this.worst, gap);
    if (this.state === 'linking' || --this.left > 0) return;
    this.state = 'free';
    this.smooth = 0;
    if (this.worst < this.usual + LATE) return;
    this.stops++;
    this.restUntil = now + REST * this.worst;
  }
  /** No pictures were shown for another reason (a hidden page, a change of screen): what comes next is not judged. */
  pause(): void {
    this.last = -1;
    this.smooth = 0;
    this.state = 'free';
  }
}
