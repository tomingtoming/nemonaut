// Plays what sound-mix.ts asks for on Web Audio: steady sounds that glide from one state to the next, and single ones.
// Until a file is there the computed noise stands in for it. Every time is given, so that the same desk also renders a
// flight ahead of the clock (tools/sound-renders.mjs). No import-time side effects.
import {LOOP_FROM, loopOf, type SoundName} from './sound-files.js';
import type {Hit, Steady} from './sound-mix.js';

interface Voice {
  sources: AudioBufferSourceNode[];
  /** What makes it swell, one for each source. */
  swells: OscillatorNode[];
  tone: BiquadFilterNode | null;
  filter: BiquadFilterNode;
  gain: GainNode;
  /** Of the file, not of the noise. */
  real: boolean;
  level: number;
  cut: number;
  rate: number;
  /** When it fell silent; null: it sounds. */
  quiet: number | null;
  fall: number;
}
interface Single {
  source: AudioBufferSourceNode;
  gain: GainNode;
  until: number;
}
/** Four seconds of noise with more in the deep than white noise has, uneven like something that burns. */
export function rumble(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate),
    data = buffer.getChannelData(0);
  let low = 0,
    swell = 1;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    low += (white - low) * 0.05;
    if (i % 900 === 0) swell = 0.55 + 0.9 * Math.random();
    data[i] = Math.max(-1, Math.min(1, (0.35 * white + 2.6 * low) * swell));
  }
  return buffer;
}
/** A steady file is brought to this mean level (tools/sounds.mjs); played at level 1 it is raised by so much. */
const STEADY_GAIN = 1.75,
  /** Noise in place of a file: how loud, and its highest pitch (Hz). Places have none. */
  NOISE: Partial<Record<SoundName, readonly [gain: number, cut: number]>> = {
    'engine-liquid': [0.5, 900],
    'engine-solid': [0.55, 700],
    'engine-hull': [0.4, 260],
    jet: [0.35, 2200],
    propeller: [0.4, 420],
    rcs: [0.25, 2500],
    wind: [0.3, 900],
    entry: [0.5, 1100],
    wheels: [0.2, 700],
    ship: [0.2, 900]
  },
  /** Single sounds at once; the oldest goes first. */
  SINGLES = 14,
  GONE = 1.5,
  /** How fast the two halves of a steady sound run. */
  APART = [0.988, 1.012];

export class SoundDesk {
  private readonly voices = new Map<SoundName, Voice>();
  /** Voices of noise that the file has taken over from, until they have died away. */
  private leaving: {voice: Voice; at: number}[] = [];
  private readonly buffers = new Map<SoundName, {buffer: AudioBuffer; start: number}>();
  private singles: Single[] = [];
  private noise: AudioBuffer | null = null;
  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode
  ) {}
  has(name: SoundName): boolean {
    return this.buffers.has(name);
  }
  add(name: SoundName, buffer: AudioBuffer): void {
    let start = 0;
    if (!loopOf(name)) {
      // What the codec has put before the sound: a blow comes with what is seen, not after it.
      const data = buffer.getChannelData(0),
        end = Math.min(data.length, buffer.sampleRate * 0.12);
      while (start < end && Math.abs(data[start]) < 0.012) start++;
      start = start >= end ? 0 : Math.max(0, start / buffer.sampleRate - 0.001);
    }
    this.buffers.set(name, {buffer, start});
  }
  /** The steady sounds as they are to be from `t` on; what is not named fades. */
  steady(mix: readonly Steady[], t = this.ctx.currentTime): void {
    for (const s of mix) {
      let v = this.voices.get(s.name);
      if (v && !v.real && this.has(s.name)) {
        this.leave(s.name, v, t);
        v = undefined;
      }
      if (!v) {
        const made = this.voice(s, t);
        if (!made) continue;
        this.voices.set(s.name, (v = made));
      }
      const [gain, most] = v.real ? [STEADY_GAIN, Infinity] : (NOISE[s.name] ?? [0, 0]),
        level = s.level * gain,
        cut = Math.min(s.cut, most, this.ctx.sampleRate / 2);
      if (Math.abs(level - v.level) > 0.004 + 0.01 * v.level) {
        v.gain.gain.setTargetAtTime(level, t, level > v.level ? s.rise : s.fall);
        v.level = level;
      }
      if (Math.abs(cut - v.cut) > 0.02 * v.cut) {
        v.filter.frequency.setTargetAtTime(cut, t, 0.12);
        v.cut = cut;
      }
      if (Math.abs(s.rate - v.rate) > 0.003) {
        for (const [side, source] of v.sources.entries())
          source.playbackRate.setTargetAtTime(s.rate * APART[side], t, s.glide ?? 0.2);
        v.rate = s.rate;
      }
      if (v.tone && s.tone) v.tone.frequency.setTargetAtTime(s.tone, t, s.glide ?? 0.2);
      v.quiet = null;
      v.fall = s.fall;
    }
    for (const [name, v] of this.voices) {
      if (mix.some(s => s.name === name)) continue;
      if (v.quiet === null) {
        v.quiet = t;
        v.level = 0;
        v.gain.gain.setTargetAtTime(0, t, v.fall);
      } else if (t - v.quiet > GONE + 6 * v.fall) {
        this.end(v, t);
        this.voices.delete(name);
      }
    }
    this.leaving = this.leaving.filter(({voice, at}) => {
      if (t < at) return true;
      this.end(voice, t);
      return false;
    });
  }
  private leave(name: SoundName, voice: Voice, t: number): void {
    voice.gain.gain.setTargetAtTime(0, t, 0.15);
    this.leaving.push({voice, at: t + 1.2});
    this.voices.delete(name);
  }
  private end(v: Voice, t: number): void {
    for (const node of [...v.sources, ...v.swells]) node.stop(t);
    // (A context that renders ahead has yet to play what comes before.)
    v.sources[0].onended = () => {
      for (const node of [...v.sources, ...v.swells, v.filter, v.gain]) node.disconnect();
    };
  }
  private voice(s: Steady, t: number): Voice | null {
    const real = this.buffers.get(s.name);
    if (!real && !NOISE[s.name]) return null;
    const {ctx} = this,
      buffer = real?.buffer ?? (this.noise ??= rumble(ctx)),
      loop = real ? loopOf(s.name) : buffer.duration,
      from = real ? LOOP_FROM : 0,
      filter = ctx.createBiquadFilter(),
      gain = ctx.createGain(),
      // The same loop twice, from two places and not quite equally fast, each swelling in its own time: they never meet
      // again as they were, so that no turn of the loop is known by its gusts; and left and right are not the same.
      both = ctx.createChannelMerger(2),
      begin = Math.random() * loop,
      cut = Math.min(s.cut, real ? Infinity : (NOISE[s.name]?.[1] ?? 0), ctx.sampleRate / 2),
      swells: OscillatorNode[] = [],
      sources = [0, 1].map(side => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = from;
        source.loopEnd = from + loop;
        source.playbackRate.value = (s.glide ? 0.6 : 1) * s.rate * APART[side];
        const swell = ctx.createGain(),
          slow = ctx.createOscillator(),
          depth = ctx.createGain();
        slow.frequency.value = (side ? 0.113 : 0.071) * (1 + 1.6 * (s.sway ?? 0));
        depth.gain.value = s.sway ?? 0;
        slow.connect(depth).connect(swell.gain);
        slow.start(t);
        swells.push(slow);
        source.connect(swell);
        for (const [ear, share] of [
          [side, 0.85],
          [1 - side, 0.5]
        ]) {
          const part = ctx.createGain();
          part.gain.value = share;
          swell.connect(part).connect(both, 0, ear);
        }
        source.start(t, from + ((begin + 0.43 * side * loop) % loop));
        return source;
      });
    filter.type = 'lowpass';
    filter.Q.value = 0.3;
    filter.frequency.setValueAtTime(cut, t);
    gain.gain.setValueAtTime(0, t);
    let tone: BiquadFilterNode | null = null;
    if (s.tone) {
      tone = ctx.createBiquadFilter();
      tone.type = 'peaking';
      tone.Q.value = 14;
      tone.gain.value = 12;
      tone.frequency.setValueAtTime(0.5 * s.tone, t);
      both.connect(tone).connect(filter);
    } else both.connect(filter);
    filter.connect(gain).connect(this.out);
    return {
      sources,
      swells,
      tone,
      filter,
      gain,
      real: !!real,
      level: 0,
      cut,
      rate: s.glide ? 0 : s.rate,
      quiet: null,
      fall: s.fall
    };
  }
  /** Plays a single sound; false: its file is not there (yet). */
  hit(h: Hit, t = this.ctx.currentTime): boolean {
    const sound = this.buffers.get(h.name);
    if (!sound) return false;
    const {ctx} = this,
      at = t + (h.delay ?? 0),
      rate = (h.rate ?? 1) * (h.vary ? 0.97 + 0.06 * Math.random() : 1),
      level = h.level * (h.vary ? 0.89 + 0.22 * Math.random() : 1),
      source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      length = Math.min(h.length ?? Infinity, (sound.buffer.duration - sound.start) / rate);
    this.singles = this.singles.filter(s => s.until > t);
    while (this.singles.length >= SINGLES) this.singles.shift()?.source.stop(t);
    source.buffer = sound.buffer;
    source.playbackRate.value = rate;
    gain.gain.setValueAtTime(level, at);
    if (h.fade !== undefined) gain.gain.setTargetAtTime(0, at + h.fade, h.fade);
    if (h.length) gain.gain.setTargetAtTime(0, at + length * 0.6, length * 0.12);
    const {cut = Infinity} = h;
    let last: AudioNode = source;
    if (cut < 15000) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.3;
      filter.frequency.value = cut;
      last = source.connect(filter);
    }
    last.connect(gain).connect(this.out);
    source.start(at, sound.start);
    source.stop(at + length);
    source.onended = () => {
      source.disconnect();
      last.disconnect();
      gain.disconnect();
    };
    this.singles.push({source, gain, until: at + length});
    return true;
  }
  /** Single sounds under way or on their way end now. */
  hush(t = this.ctx.currentTime): void {
    for (const {source, gain, until} of this.singles)
      if (until > t) {
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0, t, 0.02);
        source.stop(t + 0.1);
      }
    this.singles = [];
  }
}
/** Peaks of all sounds together are held here, at -2 dB: far enough below full scale for what a converter adds. */
const CEILING = 0.8;
/** The last stage of the page's sound: transparent at the usual levels, catches what comes together. */
export function finalStage(ctx: BaseAudioContext): {input: AudioNode; output: AudioNode} {
  const limiter = ctx.createDynamicsCompressor(),
    trim = ctx.createGain(),
    ceiling = ctx.createWaveShaper(),
    n = 1025,
    curve = new Float32Array(n);
  limiter.threshold.value = -9;
  limiter.knee.value = 6;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.18;
  // The rounding above a half: no edge where a blow goes over.
  for (let i = 0; i < n; i++) {
    const x = (2 * i) / (n - 1) - 1,
      a = Math.abs(x),
      k = 0.5;
    curve[i] = Math.sign(x) * (a < k ? a : k + (CEILING - k) * Math.tanh((a - k) / (CEILING - k)));
  }
  ceiling.curve = curve;
  ceiling.oversample = '2x';
  limiter.connect(trim).connect(ceiling);
  return {input: limiter, output: ceiling};
}
