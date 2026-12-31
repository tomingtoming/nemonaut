// The sound files (assets/sounds, made by tools/sounds.mjs) and how they come: nothing before the player's first press,
// then two at a time beside the page, first what is needed where he is. No import-time side effects.

export interface SoundFile {
  /** Length of the loop of a steady sound (s). */
  loop?: number;
  /** What it is encoded with, where not 64. */
  kbps?: number;
}
export const FILES = {
  'engine-liquid': {loop: 6.56},
  'engine-solid': {loop: 6.56},
  'engine-hull': {loop: 6.56, kbps: 48},
  jet: {loop: 6.56},
  propeller: {loop: 6.56},
  rcs: {loop: 1.56},
  wind: {loop: 6.56},
  entry: {loop: 6.56},
  wheels: {loop: 4.56},
  ship: {loop: 6.56},
  underwater: {loop: 8.56, kbps: 48},
  hall: {loop: 10.56, kbps: 56},
  pad: {loop: 10.56, kbps: 56},
  ignition: {},
  shutdown: {},
  'separation-a': {},
  'separation-b': {},
  'separation-vacuum': {},
  'burst-large': {},
  'burst-small': {},
  'burst-vacuum': {},
  'crash-a': {},
  'crash-b': {},
  'tear-b': {},
  touchdown: {},
  'tyre-touch': {},
  splash: {},
  'chute-open': {},
  gear: {},
  dock: {},
  pick: {},
  'place-a': {},
  'place-b': {},
  'place-c': {},
  remove: {},
  switch: {}
} satisfies Record<string, SoundFile>;
export type SoundName = keyof typeof FILES;
const table: Record<SoundName, SoundFile> = FILES;
export const loopOf = (name: SoundName): number => table[name].loop ?? 0;
/** What a steady sound has of its own end before it, and of its beginning after it (s): tools/sounds.mjs. */
export const WRAP = 0.2;
/** Where a loop begins in the decoded file (s): past what the codec has put there, before what it may have cut. */
export const LOOP_FROM = 0.1;
export const urlOf = (name: SoundName): string => './assets/sounds/' + name + '.mp3';

const HALL: readonly SoundName[] = ['pick', 'place-b', 'place-a', 'place-c', 'remove', 'hall', 'switch'],
  /** Of every flight, those of its first seconds first. */
  FLIGHT: readonly SoundName[] = [
    'separation-a',
    'crash-a',
    'wind',
    'burst-large',
    'burst-small',
    'engine-hull',
    'separation-b',
    'crash-b',
    'tear-b',
    'separation-vacuum',
    'burst-vacuum'
  ];
export type EngineKind = 'liquid' | 'solid' | 'jet' | 'propeller' | 'electric' | 'light';
/** What a craft carries that sounds. */
export interface Sounding {
  engines: ReadonlySet<EngineKind>;
  wheels: boolean;
  rcs: boolean;
  chute: boolean;
  gear: boolean;
  ship: boolean;
}
export type SoundPlace = 'hall' | 'flight' | 'center';
const OF_ENGINE: Record<EngineKind, readonly SoundName[]> = {
  liquid: ['ignition', 'engine-liquid', 'shutdown'],
  solid: ['ignition', 'engine-solid'],
  jet: ['jet'],
  propeller: ['propeller'],
  electric: ['propeller'],
  light: ['engine-solid']
};
/** All files in the order in which they are fetched: for where the player is and the craft he has there. */
export function loadingOrder(place: SoundPlace, craft: Sounding | null): SoundName[] {
  const own: SoundName[] = [
      ...[...(craft?.engines ?? [])].flatMap(kind => OF_ENGINE[kind]),
      ...(craft?.engines.has('jet') ||
      craft?.engines.has('propeller') ||
      craft?.engines.has('electric') ||
      craft?.ship
        ? []
        : (['pad'] as const)),
      ...(craft?.wheels ? (['wheels', 'tyre-touch'] as const) : []),
      ...(craft?.ship ? (['ship', 'underwater', 'splash'] as const) : []),
      ...(craft?.rcs ? (['rcs'] as const) : []),
      ...(craft?.gear ? (['gear'] as const) : [])
    ],
    late: SoundName[] = craft?.chute ? ['chute-open', 'splash', 'entry'] : [],
    flight = [...own, ...FLIGHT, ...late],
    all: SoundName[] = place === 'flight' ? [...flight, 'switch', ...HALL] : [...HALL, ...flight];
  return [...new Set([...all, ...names])];
}
const isName = (s: string): s is SoundName => Object.hasOwn(FILES, s);
const names: readonly SoundName[] = Object.keys(FILES).filter(isName);

export interface LoaderUses<B> {
  fetch(name: SoundName): Promise<ArrayBuffer>;
  /** Off the page's thread, as decodeAudioData does it. */
  decode(data: ArrayBuffer): Promise<B>;
  ready(name: SoundName, sound: B): void;
}
/** Tries for one file before it is given up; the computed noise stands in for it then. */
const TRIES = 3;
/** Fetches what is asked for, two at a time, and decodes one after another. */
export class SoundLoader<B> {
  private order: readonly SoundName[] = [];
  private readonly tried = new Map<SoundName, number>();
  private readonly begun = new Set<SoundName>();
  private open = 0;
  private decoding: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly uses: LoaderUses<B>,
    private readonly atOnce = 2
  ) {}
  /** What is wanted from now on, the most needed first; what is under way goes on. */
  want(order: readonly SoundName[]): void {
    this.order = order;
    this.next();
  }
  private next(): void {
    while (this.open < this.atOnce) {
      const name = this.order.find(n => !this.begun.has(n) && (this.tried.get(n) ?? 0) < TRIES);
      if (!name) return;
      this.begun.add(name);
      this.open++;
      void this.bring(name).finally(() => {
        this.open--;
        this.next();
      });
    }
  }
  private async bring(name: SoundName): Promise<void> {
    try {
      const data = await this.uses.fetch(name),
        sound = this.decoding.then(() => this.uses.decode(data));
      this.decoding = sound.catch(() => {});
      this.uses.ready(name, await sound);
    } catch {
      // Tried again behind the others.
      this.tried.set(name, (this.tried.get(name) ?? 0) + 1);
      this.begun.delete(name);
      this.order = [...this.order.filter(n => n !== name), name];
    }
  }
}
