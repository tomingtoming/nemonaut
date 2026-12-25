// What the measured round of `?perf` notes of a picture that came late: when, how long, and what the page asked of the
// graphics driver in it. A phone's stop cannot be looked into from elsewhere; this says at least what it was about.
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
type Named = (typeof CALLS)[keyof typeof CALLS] | 'face' | 'draw';
interface Stop {
  /** Since the view began, and how long, ms. */
  at: number;
  long: number;
  /** Of the page's own thread, ms. */
  busy: number;
  done: Partial<Record<Named, {times: number; ms: number}>>;
}
/** Watches the pictures of one view; `end` gives its line for the table: the longest stops, or '' without any. */
export function watchStops(gl: WebGLRenderingContext | WebGL2RenderingContext): {end(): string} {
  // (Of every context of the page: the thumbnails and the space center have their own, and one driver serves them all.)
  const all: object = Object.getPrototypeOf(gl),
    began = performance.now(),
    stops: Stop[] = [];
  let done: Stop['done'] = {},
    busy = 0,
    last = began,
    frame = 0;
  const note = (name: Named, ms: number) => {
      const n = (done[name] ??= {times: 0, ms: 0});
      n.times++;
      n.ms += ms;
    },
    was: [string, unknown][] = [],
    wrap = (key: string, name: Named | ((args: readonly unknown[]) => Named | null)) => {
      const own: unknown = Reflect.get(all, key);
      if (typeof own !== 'function') return;
      was.push([key, own]);
      Reflect.set(all, key, function (this: unknown, ...args: unknown[]) {
        const t = performance.now(),
          result: unknown = Reflect.apply(own, this, args),
          called = typeof name === 'string' ? name : name(args);
        if (called) note(called, performance.now() - t);
        return result;
      });
    };
  for (const [key, name] of Object.entries(CALLS)) wrap(key, name);
  for (const key of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
    wrap(key, 'draw');
  wrap('framebufferTexture2D', ([, , target]) =>
    typeof target === 'number' &&
    target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X &&
    target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z
      ? 'face'
      : null
  );
  const tasks =
    typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes.includes('longtask')
      ? new PerformanceObserver(list => {
          for (const e of list.getEntries()) busy += e.duration;
        })
      : null;
  tasks?.observe({entryTypes: ['longtask']});
  const picture = (now: number) => {
    if (now - last > LATE) stops.push({at: last - began, long: now - last, busy, done});
    last = now;
    busy = 0;
    done = {};
    frame = requestAnimationFrame(picture);
  };
  frame = requestAnimationFrame(picture);
  return {
    end() {
      cancelAnimationFrame(frame);
      tasks?.disconnect();
      for (const [key, value] of was) Reflect.set(all, key, value);
      return stops
        .sort((a, b) => b.long - a.long)
        .slice(0, 6)
        .sort((a, b) => a.at - b.at)
        .map(
          s =>
            `${(s.at / 1000).toFixed(1)}s ${Math.round(s.long)}` +
            (s.busy ? ` js${Math.round(s.busy)}` : '') +
            Object.entries(s.done)
              .sort((a, b) => b[1].ms - a[1].ms)
              .slice(0, 4)
              .map(([name, n]) => ` ${name}${n.times}/${Math.round(n.ms)}`)
              .join('')
        )
        .join('\n  ');
    }
  };
}
