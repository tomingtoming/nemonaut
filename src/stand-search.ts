// The stand under the craft in the workshop, looked for between the frames: a good one takes many tries, and no part that is
// put down may wait for that. Until the new one is found the old one stays, unless the craft has grown into it or let go of it.
// Pure: who calls gives the frames and the clock.
import type {Part} from './catalog.js';
import {findingBeams, onDeck, stillHolds, type Beam, type StandKind} from './craft-stand.js';
import {finish} from './livery-layout.js';
import {coveredOn, type Worn} from './pad-room.js';

/** What a stand is for: all that it depends on. */
export interface StandFor {
  parts: readonly Part[];
  worn: Worn | null;
  kind: StandKind;
  deck: number;
}
/** How long (ms) it is looked for in one frame. */
const SLICE = 4;
export class StandSearch {
  /** The last stand that was found, and what for. */
  private found: (StandFor & {beams: readonly Beam[]}) | null = null;
  private wanted: StandFor | null = null;
  private work: Generator<void, Beam[]> | null = null;
  private armed = false;
  /** What stands there now. */
  beams: readonly Beam[] = [];
  constructor(
    private readonly at: {
      /** Calls once at the next frame. */
      frame: (then: () => void) => void;
      now: () => number;
      /** Nobody sees the hall: the search rests until it is asked for again. */
      away: () => boolean;
      /** Another stand is there. */
      show: () => void;
    }
  ) {}
  /** `settled`: everything the craft wears is in its place; until then it is not worth looking. */
  ask(want: StandFor, settled = true): readonly Beam[] {
    const {wanted, found} = this,
      same =
        wanted?.parts === want.parts &&
        wanted.worn === want.worn &&
        wanted.kind === want.kind &&
        wanted.deck === want.deck;
    if (!same) {
      this.wanted = want;
      this.work = null;
      // Nothing to look for, or the first of all: it is there with the hall.
      if (!found || want.kind === 'own' || want.kind === 'none') this.take(finish(this.search(want)));
      else
        this.beams =
          found.kind === want.kind && stillHolds(found.beams, found.parts, want.parts)
            ? onDeck(found.beams, found.deck, want.deck)
            : [];
    }
    if (settled && this.wanted && this.found !== this.wanted) {
      this.work ??= this.search(this.wanted);
      this.arm();
    }
    return this.beams;
  }
  private search({parts, worn, kind, deck}: StandFor) {
    return findingBeams(parts, kind, deck, coveredOn(parts, worn));
  }
  private take(beams: readonly Beam[]) {
    if (!this.wanted) return;
    this.found = {...this.wanted, beams};
    this.wanted = this.found;
    this.work = null;
    this.beams = beams;
  }
  private arm() {
    if (this.armed) return;
    this.armed = true;
    this.at.frame(() => {
      this.armed = false;
      this.turn();
    });
  }
  private turn() {
    const {work, at} = this;
    if (!work || at.away()) return;
    const end = at.now() + SLICE;
    do {
      const step = work.next();
      if (!step.done) continue;
      this.take(step.value);
      at.show();
      return;
    } while (at.now() < end);
    this.arm();
  }
}
