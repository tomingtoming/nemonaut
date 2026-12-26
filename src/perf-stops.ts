// What the measured round of `?perf` notes of a picture that came late: when, how long, and what the page asked of the
// graphics driver in it. A phone's stop cannot be looked into from elsewhere; this says at least what it was about.
import {frameParts} from './frame-parts.js';
/** A picture later than this (ms) after the one before is a stop. */
const LATE = 100;
/** The calls that can hold a driver up, by the short name that is printed. */
const CALLS = {
  linkProgram: 'link',
  getProgramParameter: 'ask',
  getProgramInfoLog: 'ask',
  getShaderParameter: 'ask',
  getActiveUniform: 'ask',
  getUniformLocation: 'ask',
  getActiveAttrib: 'ask',
  getAttribLocation: 'ask',
  checkFramebufferStatus: 'ask',
  getError: 'ask',
  texImage2D: 'tex',
  texSubImage2D: 'tex',
  texImage3D: 'tex',
  texSubImage3D: 'tex',
  bufferData: 'buf',
  generateMipmap: 'mip',
  readPixels: 'read',
  getBufferSubData: 'read',
  finish: 'wait',
  clientWaitSync: 'wait'
} as const;
const SHORT: ReadonlySet<string> = new Set([...Object.values(CALLS), 'face', 'draw', 'multi']);
interface Stop {
  /** Since the view began, and how long, ms. */
  at: number;
  long: number;
  /** Of the page's own thread, ms. */
  busy: number;
  done: Map<string, {times: number; ms: number}>;
  /** Parts of the frame loop and of the drawing in it, each without what is inside it, ms. */
  parts: Map<string, number>;
}
/** What the browser says of a long frame: whose turn of the page's thread it was, and how much of it went into laying the page out. */
interface Turn {
  start: number;
  end: number;
  who: string;
  ms: number;
}
const number = (o: object, key: string): number => {
  const v: unknown = Reflect.get(o, key);
  return typeof v === 'number' ? v : 0;
};
const text = (o: object, key: string): string => {
  const v: unknown = Reflect.get(o, key);
  return typeof v === 'string' ? v : '';
};
/** The turns of a long animation frame (Long Animation Frames API), and the layout after them. */
export function turnsOf(entry: PerformanceEntry): Turn[] {
  const scripts: unknown = Reflect.get(entry, 'scripts'),
    turns: Turn[] = [],
    end = entry.startTime + entry.duration;
  if (Array.isArray(scripts))
    for (const s of scripts) {
      if (typeof s !== 'object' || s === null) continue;
      const file = text(s, 'sourceURL').replace(/^.*\/|\.js.*$/g, ''),
        start = number(s, 'startTime'),
        ms = number(s, 'duration'),
        laid = number(s, 'forcedStyleAndLayoutDuration');
      turns.push({
        start,
        end: start + ms,
        ms,
        who:
          `${file}.${text(s, 'sourceFunctionName') || text(s, 'invokerType') || '?'}` +
          (laid > 20 ? `(layout ${Math.round(laid)})` : '')
      });
    }
  const layout = number(entry, 'styleAndLayoutStart');
  if (layout > 0) turns.push({start: layout, end, ms: end - layout, who: 'page layout'});
  return turns;
}
/** Something whose time is taken as a part of its own: a method of an object. */
export interface Inside {
  of: object;
  key: string;
  name: string;
}
function both(
  a: Pick<Stop, 'done' | 'parts'>,
  b: Pick<Stop, 'done' | 'parts'>
): Pick<Stop, 'done' | 'parts'> {
  const done = new Map(a.done),
    parts = new Map(a.parts);
  for (const [name, n] of b.done) {
    const had = done.get(name) ?? {times: 0, ms: 0};
    done.set(name, {times: had.times + n.times, ms: had.ms + n.ms});
  }
  for (const [name, ms] of b.parts) add(parts, name, ms);
  return {done, parts};
}
const add = (to: Map<string, number>, name: string, ms: number) => to.set(name, (to.get(name) ?? 0) + ms);
/** Watches the pictures of one view; `end` gives its line for the table: the longest stops, or '' without any. */
export function watchStops(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  inside: readonly Inside[] = []
): {end(): string} {
  // (Of every context of the page: the thumbnails and the space center have their own, and one driver serves them all.)
  const all: object = Object.getPrototypeOf(gl),
    began = performance.now(),
    stops: Stop[] = [];
  let done: Stop['done'] = new Map(),
    parts: Stop['parts'] = new Map(),
    /** What was done from the picture before the last one to that: a frame that takes long shows in the time of the next. */
    before: Pick<Stop, 'done' | 'parts'> = {done: new Map(), parts: new Map()},
    busy = 0,
    last = began,
    frame = 0,
    /** The part of the loop that runs, and since when; what the methods inside it have taken of it. */
    part = '',
    since = 0,
    within = 0;
  const note = (name: string, ms: number) => {
      const n = done.get(name) ?? {times: 0, ms: 0};
      n.times++;
      n.ms += ms;
      done.set(name, n);
    },
    was: {of: object; key: string; own: unknown; had: boolean}[] = [],
    put = (of: object, key: string, make: (own: (...args: unknown[]) => unknown) => unknown) => {
      const own: unknown = Reflect.get(of, key);
      if (typeof own !== 'function') return;
      was.push({of, key, own, had: Object.hasOwn(of, key)});
      Reflect.set(
        of,
        key,
        make(function (this: unknown, ...args: unknown[]): unknown {
          return Reflect.apply(own, this, args);
        })
      );
    },
    wrap = (of: object, key: string, name: string | ((args: readonly unknown[]) => string | null)) =>
      put(
        of,
        key,
        own =>
          function (this: unknown, ...args: unknown[]) {
            const t = performance.now(),
              result = own.apply(this, args),
              called = typeof name === 'string' ? name : name(args);
            if (called) note(called, performance.now() - t);
            return result;
          }
      );
  const known: Readonly<Record<string, string>> = CALLS;
  // Every call there is: one that stands and waits for the driver may be any of them.
  for (const key of Object.getOwnPropertyNames(all)) {
    const own = Object.getOwnPropertyDescriptor(all, key);
    if (key === 'constructor' || typeof own?.value !== 'function') continue;
    wrap(
      all,
      key,
      key === 'framebufferTexture2D'
        ? ([, , target]) =>
            typeof target === 'number' &&
            target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X &&
            target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z
              ? 'face'
              : key
        : /^draw(Elements|Arrays)/.test(key)
          ? 'draw'
          : (known[key] ?? key)
    );
  }
  const several: unknown = gl.getExtension('WEBGL_multi_draw');
  if (typeof several === 'object' && several !== null) {
    const of: object = Object.getPrototypeOf(several);
    for (const key of Object.getOwnPropertyNames(of)) if (/^multiDraw/.test(key)) wrap(of, key, 'multi');
  }
  // The parts of the loop, and what is inside them.
  frameParts.mark = name => {
    const now = performance.now();
    if (part) add(parts, part, now - since - within);
    part = name;
    since = now;
    within = 0;
  };
  for (const {of, key, name} of inside)
    put(
      of,
      key,
      own =>
        function (this: unknown, ...args: unknown[]) {
          const t = performance.now(),
            before = within;
          within = 0;
          const result = own.apply(this, args),
            ms = performance.now() - t;
          add(parts, name, ms - within);
          within = before + ms;
          return result;
        }
    );
  const tasks =
    typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes.includes('longtask')
      ? new PerformanceObserver(list => {
          for (const e of list.getEntries()) busy += e.duration;
        })
      : null;
  tasks?.observe({entryTypes: ['longtask']});
  const turns: Turn[] = [],
    frames =
      typeof PerformanceObserver === 'function' &&
      PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')
        ? new PerformanceObserver(list => {
            for (const e of list.getEntries()) turns.push(...turnsOf(e));
          })
        : null;
  frames?.observe({entryTypes: ['long-animation-frame']});
  /** The longest turn within a stop. */
  const whose = ({at, long}: Stop): string => {
    const from = began + at,
      [most] = turns
        .map(t => ({who: t.who, ms: Math.min(t.end, from + long + 60) - Math.max(t.start, from - 20)}))
        .filter(t => t.ms > 30)
        .sort((a, b) => b.ms - a.ms);
    return most ? ` ${most.who} ${Math.round(most.ms)}` : '';
  };
  const picture = (now: number) => {
    if (now - last > LATE)
      stops.push({at: last - began, long: now - last, busy, ...both(before, {done, parts})});
    last = now;
    busy = 0;
    before = {done, parts};
    done = new Map();
    parts = new Map();
    frame = requestAnimationFrame(picture);
  };
  frame = requestAnimationFrame(picture);
  return {
    end() {
      cancelAnimationFrame(frame);
      tasks?.disconnect();
      frames?.disconnect();
      frameParts.mark = null;
      for (const {of, key, own, had} of was.reverse())
        if (had) Reflect.set(of, key, own);
        else Reflect.deleteProperty(of, key);
      return stops
        .sort((a, b) => b.long - a.long)
        .slice(0, 6)
        .sort((a, b) => a.at - b.at)
        .map(
          s =>
            `${(s.at / 1000).toFixed(1)}s ${Math.round(s.long)}` +
            (s.busy ? ` js${Math.round(s.busy)}` : '') +
            whose(s) +
            // (A part of a tenth of the stop and more.)
            [...s.parts]
              .filter(([, ms]) => ms > Math.max(20, 0.1 * s.long))
              .sort((a, b) => b[1] - a[1])
              .map(([name, ms], i) => `${i ? ' ' : ' ['}${name} ${Math.round(ms)}`)
              .join('')
              .replace(/^ \[.*/, '$&]') +
            // What has no short name shows only where it took long.
            [...s.done]
              .filter(([name, n]) => SHORT.has(name) || n.ms > 20)
              .sort((a, b) => b[1].ms - a[1].ms)
              .slice(0, 4)
              .map(([name, n]) => ` ${name}${n.times}/${Math.round(n.ms)}`)
              .join('')
        )
        .join('\n  ');
    }
  };
}
