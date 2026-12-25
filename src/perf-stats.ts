// Pure parts of the `?perf` readout (perf-overlay.ts): rolling frame statistics, the browser class and
// the text of a snapshot. No DOM, no three.js.

/** Rolling window of samples (frame intervals or GPU times, ms) stamped with the time they were taken. */
export class RollingSamples {
  private readonly times: number[] = [];
  private readonly values: number[] = [];
  constructor(readonly windowMs = 2000) {}
  add(now: number, value: number): void {
    this.times.push(now);
    this.values.push(value);
    this.trim(now);
  }
  trim(now: number): void {
    let drop = 0;
    while (drop < this.times.length && now - this.times[drop] > this.windowMs) drop++;
    if (drop) {
      this.times.splice(0, drop);
      this.values.splice(0, drop);
    }
  }
  clear(): void {
    this.times.length = this.values.length = 0;
  }
  get count(): number {
    return this.values.length;
  }
  /** Time from the first to the last sample, ms. */
  get span(): number {
    return this.times.length > 1 ? this.times[this.times.length - 1] - this.times[0] : 0;
  }
  /** The q quantile (0..1, nearest rank) of the window, or null when it is empty. */
  quantile(q: number): number | null {
    return quantile(this.values, q);
  }
}
export function quantile(values: readonly number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    rank = Math.ceil(Math.min(Math.max(q, 0), 1) * sorted.length) - 1;
  return sorted[Math.max(rank, 0)];
}
/** Frames per second over a window of frame intervals: frames drawn after the first / time they took. */
export function framesPerSecond(intervals: RollingSamples): number | null {
  return intervals.count > 1 && intervals.span > 0 ? ((intervals.count - 1) * 1000) / intervals.span : null;
}
/** All pictures of a view, not those of its last two seconds: nothing that stood still is forgotten. */
export class Pictures {
  private readonly gaps: number[] = [];
  private whole = 0;
  add(gap: number): void {
    this.gaps.push(gap);
    this.whole += gap;
  }
  clear(): void {
    this.gaps.length = this.whole = 0;
  }
  /** Pictures a second over all of the time. */
  get fps(): number | null {
    return this.whole > 0 ? (this.gaps.length * 1000) / this.whole : null;
  }
  quantile(q: number): number | null {
    return quantile(this.gaps, q);
  }
  /** Time (ms) in pictures that took longer than a tenth of a second. */
  get stood(): number {
    return this.gaps.reduce((sum, gap) => sum + (gap > 100 ? gap : 0), 0);
  }
}

/**
 * Operating system and browser family with the browser's major version, e.g. "Android · Chrome 131 ·
 * mobile". Never the user-agent string itself (no device model, no build numbers).
 */
export function agentClass(userAgent: string, maxTouchPoints = 0): string {
  const ua = userAgent;
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
      ? 'iOS'
      : /CrOS/.test(ua)
        ? 'ChromeOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'other OS';
  const families: [RegExp, string][] = [
    [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/EdgA?\/(\d+)|EdgiOS\/(\d+)/, 'Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/Firefox\/(\d+)|FxiOS\/(\d+)/, 'Firefox'],
    [/CriOS\/(\d+)|Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+)[^ ]* .*Safari/, 'Safari']
  ];
  let browser = 'other browser';
  for (const [pattern, name] of families) {
    const m = pattern.exec(ua);
    if (m) {
      const major = m.slice(1).find(v => v !== undefined);
      browser = major ? `${name} ${major}` : name;
      break;
    }
  }
  const mobile = /Mobi|Android|iPhone|iPad|iPod/.test(ua) || maxTouchPoints > 1;
  return `${os} · ${browser}${mobile ? ' · mobile' : ''}`;
}

/** What the readout shows; null fields are unknown (no frame yet, no GPU timer). */
export type PerfReading = {
  build: string;
  /** Which renderer drew last: the workshop/flight view or the space centre. */
  view: string;
  frameMedian: number | null;
  frameP95: number | null;
  /** Longest frame of the window (a hitch the p95 does not show). */
  frameMax: number | null;
  fps: number | null;
  frames: number;
  windowMs: number;
  /** GPU time of a frame (EXT_disjoint_timer_query_webgl2), or null where the browser has no timer. */
  gpuMedian: number | null;
  gpuP95: number | null;
  gpuTimer: boolean;
  drawCalls: number | null;
  triangles: number | null;
  devicePixelRatio: number;
  pixelRatio: number | null;
  renderScale: number | null;
  /** Drawing buffer of the canvas, px. */
  buffer: [number, number] | null;
  tier: string | null;
  /** Rung of the adaptive governor (0 = full quality) and the number of rungs; null without it. */
  rung: [number, number] | null;
  adaptive: boolean | null;
  screen: [number, number];
  viewport: [number, number];
  agent: string;
  gpu: string | null;
};
const ms = (v: number | null) => (v === null ? '-' : v.toFixed(1));
const count = (v: number | null) =>
  v === null
    ? '-'
    : v >= 1e6
      ? `${(v / 1e6).toFixed(2)}M`
      : v >= 1e4
        ? `${(v / 1e3).toFixed(1)}k`
        : String(v);
/** The readout's lines (short enough for a phone in portrait). */
export function readoutLines(r: PerfReading): string[] {
  return [
    `frame ${ms(r.frameMedian)} p95 ${ms(r.frameP95)} max ${ms(r.frameMax)} ms`,
    `${r.fps === null ? '-' : r.fps.toFixed(1)} fps · gpu ${r.gpuTimer ? `${ms(r.gpuMedian)} p95 ${ms(r.gpuP95)} ms` : 'n/a'}`,
    `draws ${count(r.drawCalls)} · tris ${count(r.triangles)}`,
    `dpr ${r.devicePixelRatio.toFixed(2)}→${r.pixelRatio === null ? '-' : r.pixelRatio.toFixed(2)} · scale ${r.renderScale === null ? '-' : r.renderScale.toFixed(2)}`,
    `${r.view} · ${r.tier ?? '-'}${r.rung ? ` · rung ${r.rung[0]}/${r.rung[1] - 1}${r.adaptive ? '' : ' fixed'}` : ''}`,
    `build ${r.build}`
  ];
}
/** The text the snapshot button copies: everything the readout shows plus the device class. */
export function snapshotText(r: PerfReading, at: Date): string {
  const size = (v: [number, number] | null) => (v ? `${v[0]}x${v[1]}` : '-');
  return [
    `Nemonaut perf snapshot ${at.toISOString().slice(0, 19)}Z build ${r.build}`,
    `view ${r.view}, tier ${r.tier ?? '-'}, governor rung ${r.rung ? `${r.rung[0]} of ${r.rung[1] - 1}` : '-'}${r.adaptive === false ? ' (fixed)' : ''}`,
    `frame median ${ms(r.frameMedian)} ms, p95 ${ms(r.frameP95)} ms, max ${ms(r.frameMax)} ms, ${r.fps === null ? '-' : r.fps.toFixed(1)} fps (${r.frames} frames / ${(r.windowMs / 1000).toFixed(1)} s)`,
    `gpu ${r.gpuTimer ? `median ${ms(r.gpuMedian)} ms, p95 ${ms(r.gpuP95)} ms` : 'timer n/a'}`,
    `draw calls ${r.drawCalls ?? '-'}, triangles ${r.triangles ?? '-'}`,
    `devicePixelRatio ${r.devicePixelRatio}, render pixel ratio ${r.pixelRatio ?? '-'}, render scale ${r.renderScale ?? '-'}, buffer ${size(r.buffer)}`,
    `screen ${size(r.screen)} css px, viewport ${size(r.viewport)}`,
    `device ${r.agent}${r.gpu ? `, gpu ${r.gpu}` : ''}`
  ].join('\n');
}

/** One view of the measured round (perf-course.ts). */
export type CourseRow = {
  view: string;
  /** As it is played, the governor at work: the last seconds' frames, and where the governor ended. */
  fps: number | null;
  median: number | null;
  p95: number | null;
  rung: number;
  /** How long the picture stood still in all (pictures over a tenth of a second), from the craft's first picture on, ms. */
  stood: number;
  /** Whether the governor made the craft's skin plain. */
  plainSkin: boolean;
  /** The latest pictures from the view's beginning to the end of its measurement (perf-stops.ts); '' without any. */
  late?: string;
  /** When the measurement began, s after the view. */
  from?: number;
  /** Time one picture takes at full quality, ms: as it is, with the plain skin, and without the craft. */
  full: number | null;
  plain: number | null;
  empty: number | null;
  /** The craft without the hall round it (in the hall alone). */
  alone: number | null;
  /** As it is, but the craft without looking up its shadow; and all of it with half as many pixels (in the hall). */
  unshadowed: number | null;
  half: number | null;
  /** The script's part of it. */
  cpu: number | null;
  /** Time to build the craft and get to its first picture, ms. */
  build: number;
};
/** The chip's name out of what a driver calls itself: "ANGLE (ARM, Mali-G715, OpenGL ES 3.2)" is a Mali-G715. */
export function gpuShort(name: string): string {
  const known =
    /Mali-\w+(?: MC\d+)?|Adreno[^,)]*|Apple \w+(?: \w+)?|Radeon[^,()]*|GeForce[^,()]*|Xclipse \w+/.exec(name);
  return (known ? known[0] : name.slice(0, 40)).trim();
}
/** How long the device took to make one program (perf-links.ts). */
export interface LinkTime {
  name: string;
  ms: number;
}
/** The text of a measured round: short enough to be read on a phone and pasted into a message. */
export function courseText(
  rows: readonly CourseRow[],
  r: PerfReading,
  at: Date,
  /** What was found out about the driver. */
  driver = '',
  links: readonly LinkTime[] = []
): string {
  const cell = (v: number | string | null, wide: number) =>
      (typeof v === 'number' ? v.toFixed(v < 99.95 ? 1 : 0) : (v ?? '-')).padStart(wide),
    [w, h] = r.buffer ?? [0, 0];
  return [
    `Nemonaut perf run ${at.toISOString().slice(0, 16)}Z ${r.build}`,
    `${r.agent}${r.gpu ? ` / ${gpuShort(r.gpu)}` : ''}`,
    `${w}x${h} dpr ${r.devicePixelRatio.toFixed(2)} tier ${r.tier ?? '-'}`,
    'played      fps  ms  p95 rung still',
    ...rows.map(
      row =>
        row.view.padEnd(10) +
        cell(row.fps, 5) +
        cell(row.median, 5) +
        cell(row.p95, 5) +
        `  ${row.rung}` +
        cell(Math.round(row.stood).toString(), 7) +
        (row.plainSkin ? ' plain' : '')
    ),
    'ms/picture full plain none  cpu',
    ...rows.map(
      row =>
        row.view.padEnd(10) + cell(row.full, 5) + cell(row.plain, 6) + cell(row.empty, 5) + cell(row.cpu, 5)
    ),
    'in the hall alone noshad half',
    ...rows
      .filter(row => row.alone !== null)
      .map(row => row.view.padEnd(10) + cell(row.alone, 7) + cell(row.unshadowed, 7) + cell(row.half, 5)),
    'built in ms ' + rows.map(row => Math.round(row.build)).join(' '),
    ...(driver ? [driver] : []),
    ...(links.length
      ? [
          'one link, ms:',
          ...[links.slice(0, 3), links.slice(3)].map(
            some => '  ' + some.map(({name, ms}) => `${name} ${Math.round(ms)}`).join(' ')
          )
        ]
      : []),
    ...(rows.some(row => row.late)
      ? [
          'late pictures: s ms, what in them',
          ...rows.flatMap(row =>
            row.late ? [`${row.view} (measured from ${row.from?.toFixed(1)}s)`, '  ' + row.late] : []
          )
        ]
      : [])
  ].join('\n');
}
