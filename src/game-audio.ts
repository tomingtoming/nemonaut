// The game's sound: the window with its settings, the music, and the effects of flight and hall. What is heard and how loud
// is in sound-mix.ts, what happens in sound-ear.ts, the files in sound-files.ts, their playing in sound-desk.ts.
import type {Shaped} from './shape.js';
import {storageKey} from './app-id.js';
import {FailureAudioCursor} from './failure-feedback.js';
import {spec} from './catalog.js';
import {floatingWindow} from './floating-window.js';
import {element} from './dom.js';
import type {Flight, FlightPart} from './core.js';
import type {PartType} from './catalog.js';
import {finalStage, SoundDesk} from './sound-desk.js';
import {FlightEar, HallEar, soundingOf} from './sound-ear.js';
import {loadingOrder, SoundLoader, urlOf, type SoundPlace} from './sound-files.js';
import {dockHits, HALL_MIX, separationHits, SOUND_WARP, steadyMix, type Hit} from './sound-mix.js';
export {blastSound, type BlastSound} from './sound-mix.js';

const KEY = storageKey('audio-v1');
export const AUDIO_KEY = KEY;
export interface AudioSettingsInput {
  music?: unknown;
  effects?: unknown;
  muted?: unknown;
}
export interface AudioSettings {
  music: number;
  effects: number;
  muted: boolean;
}
declare global {
  interface Window {
    /** Safari before 14.1 exposes AudioContext only under this prefix. */ webkitAudioContext?: typeof AudioContext;
  }
}
export type SoundScene = 'center' | 'workshop' | 'flight' | 'space';
export interface SoundState {
  scene: SoundScene;
  thrust: number;
  rolling: number;
  jets: number;
  crashed: boolean;
}
export interface SoundFlight {
  orbit?: {altitude?: number} | null;
  crashed?: boolean;
  lastThrust?: number;
  telemetry?: {contacts?: number; atmosphere?: {density: number} | null} | null;
  parts: readonly (Shaped & {id: string})[];
  wheelMotion?: ReadonlyMap<string, {speed?: number}> | null;
  rcsJets?: readonly {level: number}[] | null;
}
/** What else there is to hear by, beside the flight. */
export interface SoundScenery {
  /** The bench and what is in the hand. */
  hall: {placing: PartType | null; parts: readonly FlightPart[]};
  /** From the eye to the craft (m). */
  eye: number;
  /** Times faster than the world. */
  warp: number;
}
/** Of everything together. */
export const MASTER = 0.65;
export type SoundKind = 'click' | 'switch' | 'stage' | 'dock';
export interface GameAudio {
  play(kind: SoundKind): void;
  update(flight: Flight | null, center: boolean, paused: boolean, scenery: SoundScenery): void;
}
interface Voice {
  osc: OscillatorNode;
  gain: GainNode;
}
export function audioSettings(value: AudioSettingsInput | null = {}): AudioSettings {
  const level = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
  return {
    music: level(value?.music, 0.28),
    effects: level(value?.effects, 0.55),
    muted: value?.muted === true
  };
}
export function soundState(flight?: SoundFlight | null, center = false, paused = false): SoundState {
  return {
    scene: center
      ? 'center'
      : !flight
        ? 'workshop'
        : (flight.orbit?.altitude || 0) >= 70000
          ? 'space'
          : 'flight',
    thrust:
      flight && !flight.crashed && !paused
        ? Math.min(1, Math.sqrt(Math.max(0, flight.lastThrust || 0) / 180000))
        : 0,
    rolling:
      flight && !paused && (flight.telemetry?.contacts || 0) > 0
        ? Math.min(
            1,
            Math.max(
              0,
              ...flight.parts
                .filter(p => spec(p).wheel)
                .map(p => (Math.abs(flight.wheelMotion?.get(p.id)?.speed || 0) * spec(p).size[1]) / 2)
            ) / 18
          )
        : 0,
    jets: flight && !flight.crashed && !paused && flight.rcsJets?.some(j => j.level > 0.01) ? 1 : 0,
    crashed: !!flight?.crashed
  };
}
// Original four-bar motifs: MIDI pitches, one bar per chord. No external audio assets.
export const scores = {
  center: [
    [48, 55, 59, 62],
    [45, 52, 57, 60],
    [41, 48, 55, 60],
    [43, 50, 57, 62]
  ],
  workshop: [
    [48, 55, 60, 64],
    [45, 52, 59, 64],
    [41, 48, 57, 60],
    [43, 50, 59, 62]
  ],
  flight: [
    [38, 45, 50, 57],
    [41, 48, 53, 60],
    [36, 43, 50, 55],
    [43, 50, 57, 62]
  ],
  space: [
    [45, 52, 59, 64],
    [41, 48, 55, 62],
    [48, 55, 62, 67],
    [43, 50, 57, 64]
  ]
};
const hz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

interface Note {
  /** Hz, and seconds from the beginning of the bar. */
  pitch: number;
  at: number;
  duration: number;
  volume: number;
  attack?: number;
}
/** One bar of a scene's music: a chord that swells, and in all but the flight four single notes over it. */
export function musicBar(scene: SoundScene, bar: number): {length: number; notes: Note[]} {
  const chord = scores[scene][bar % 4],
    slow = scene === 'space',
    length = slow ? 8 : 6;
  return {
    length,
    notes: [
      ...chord.map((n, i) => ({
        pitch: hz(n),
        at: i * 0.06,
        duration: length * 0.95,
        volume: 0.085,
        attack: 0.9
      })),
      ...(scene === 'flight' ? [] : [0, 1, 2, 3]).map(i => ({
        pitch: hz(chord[(bar + i) % 4] + 12),
        at: 0.5 + (i * length) / 4,
        duration: slow ? 2.8 : 1.2,
        volume: 0.09
      }))
    ]
  };
}
export function mountGameAudio(): GameAudio {
  let settings: AudioSettings;
  try {
    settings = audioSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    settings = audioSettings();
  }
  let ctx: AudioContext,
    music: GainNode,
    effects: GainNode,
    master: GainNode,
    desk: SoundDesk,
    loader: SoundLoader<AudioBuffer>,
    scene: SoundScene = 'center',
    next = 0,
    bar = 0,
    wanted: {place: SoundPlace; parts: readonly FlightPart[] | null} | null = null,
    wasPaused = false,
    separations = 0,
    lastClick = 0;
  const musicVoices = new Set<Voice>(),
    failureCursor = new FailureAudioCursor(),
    effectVoices = new Set<Voice>(),
    ear = new FlightEar(),
    hallEar = new HallEar();
  const button = document.createElement('button');
  button.id = 'audioButton';
  button.textContent = '♫';
  button.title = 'サウンド';
  document.body.append(button);
  const win = floatingWindow(document.body, {
    title: 'サウンド',
    x: innerWidth - 280,
    y: 230,
    onClose: () => {
      win.element.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
  });
  win.element.classList.add('audioWindow');
  win.element.hidden = true;
  element(win.element, '[aria-label="窓を固定"]', 'button').remove();
  win.content.innerHTML =
    '<label><input id="audioMute" type="checkbox">ミュート</label><label>BGM <input id="musicVolume" aria-label="BGM音量" type="range" min="0" max="100"></label><label>効果音 <input id="effectsVolume" aria-label="効果音音量" type="range" min="0" max="100"></label><output id="audioState"></output>';
  const mute = element(win.content, '#audioMute', 'input'),
    mv = element(win.content, '#musicVolume', 'input'),
    ev = element(win.content, '#effectsVolume', 'input'),
    status = element(win.content, 'output', 'output');
  const refresh = () => {
    mute.checked = settings.muted;
    mv.value = String(settings.music * 100);
    ev.value = String(settings.effects * 100);
    button.setAttribute('aria-label', settings.muted ? 'サウンド：ミュート' : 'サウンド');
    button.textContent = settings.muted ? '♪̸' : '♫';
    status.textContent = !ctx
      ? '操作すると再生'
      : ctx.state === 'running'
        ? '再生中'
        : ctx.state === 'closed'
          ? '音声を利用できません'
          : '一時停止';
  };
  const gains = () => {
    if (!ctx) return;
    master.gain.setTargetAtTime(settings.muted ? 0 : MASTER, ctx.currentTime, 0.04);
    music.gain.setTargetAtTime(settings.music, ctx.currentTime, 0.08);
    effects.gain.setTargetAtTime(settings.effects, ctx.currentTime, 0.04);
  };
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {}
    gains();
    refresh();
  };
  mute.onchange = () => {
    settings.muted = mute.checked;
    save();
    mute.blur();
  };
  mv.oninput = () => {
    settings.music = +mv.value / 100;
    save();
  };
  ev.oninput = () => {
    settings.effects = +ev.value / 100;
    save();
  };
  button.onclick = () => {
    win.element.hidden = !win.element.hidden;
    button.setAttribute('aria-expanded', String(!win.element.hidden));
    win.front();
    win.clamp();
    button.blur();
  };
  button.setAttribute('aria-expanded', 'false');
  function clearMusic() {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const {osc, gain} of musicVoices) {
      // Firefox has no cancelAndHoldAtTime; a throw here would stop the whole frame loop.
      if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
      else gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.12);
      osc.stop(now + 0.6);
    }
    musicVoices.clear();
  }
  function tone(
    pitch: number,
    time: number,
    duration: number,
    volume: number,
    bus: AudioNode,
    type: OscillatorType = 'sine',
    endPitch: number | null = null,
    attack = 0.05
  ): void {
    const osc = ctx.createOscillator(),
      gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, time);
    if (endPitch) osc.frequency.exponentialRampToValueAtTime(endPitch, time + duration);
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(volume, time + Math.min(attack, duration / 5));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    const voice = {osc, gain};
    if (bus === music) musicVoices.add(voice);
    else {
      if (effectVoices.size >= 24)
        for (const old of effectVoices) {
          old.osc.stop();
          old.osc.disconnect();
          old.gain.disconnect();
          effectVoices.delete(old);
          break;
        }
      effectVoices.add(voice);
    }
    osc.connect(gain).connect(bus);
    osc.start(time);
    osc.stop(time + duration + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      musicVoices.delete(voice);
      effectVoices.delete(voice);
    };
  }
  async function unlock() {
    if (document.hidden) return;
    try {
      if (!ctx) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) {
          status.textContent = '音声を利用できません';
          return;
        }
        ctx = new Context();
        master = ctx.createGain();
        const last = finalStage(ctx);
        master.connect(last.input);
        last.output.connect(ctx.destination);
        music = ctx.createGain();
        effects = ctx.createGain();
        music.connect(master);
        effects.connect(master);
        gains();
        const context = ctx,
          table = (desk = new SoundDesk(ctx, effects));
        loader = new SoundLoader<AudioBuffer>({
          fetch: async name => {
            const answer = await fetch(new URL(urlOf(name), import.meta.url));
            if (!answer.ok) throw Error('HTTP ' + answer.status);
            return answer.arrayBuffer();
          },
          // (Safari before 14.1 knows only the form with two functions.)
          decode: data => new Promise((done, failed) => void context.decodeAudioData(data, done, failed)),
          ready: (name, sound) => table.add(name, sound)
        });
        ctx.onstatechange = refresh;
      }
      if (ctx.state === 'suspended') await ctx.resume();
      refresh();
    } catch {
      status.textContent = '音声を開始できません';
    }
  }
  document.addEventListener('pointerdown', unlock);
  document.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) {
      clearMusic();
      ctx.suspend().catch(() => {});
    } else {
      next = 0;
      unlock();
    }
  });
  const audible = (): boolean => !!ctx && ctx.state === 'running' && !settings.muted && !document.hidden;
  /** What is played of a file that has not come yet. */
  function standIn({name, level, delay = 0}: Hit): void {
    const t = ctx.currentTime + delay;
    if (/^(burst|crash)/.test(name)) {
      tone(65, t, 1.4, 0.5 * level, effects, 'sawtooth', 22);
      tone(170, t, 0.55, 0.16 * level, effects, 'triangle', 31);
    } else if (name.startsWith('separation')) {
      tone(90, t, 0.5, 0.4 * level, effects, 'triangle', 28);
      tone(1400, t, 0.09, 0.08 * level, effects, 'triangle', 120);
    } else if (name === 'tear-b') {
      tone(720, t, 0.18, 0.12 * level, effects, 'triangle', 110);
      tone(210, t, 0.4, 0.18 * level, effects, 'triangle', 48);
    } else if (name === 'dock')
      [60, 64, 67, 72].forEach((n, i) => tone(hz(n), t + i * 0.1, 0.7, 0.14, effects));
  }
  function sound(hits: readonly Hit[]): void {
    if (audible()) for (const h of hits) if (!desk.hit(h)) standIn(h);
  }
  function play(kind: SoundKind): void {
    if (!audible()) return;
    const t = ctx.currentTime;
    if (kind === 'click') {
      if (t - lastClick < 0.07) return;
      lastClick = t;
      tone(700, t, 0.065, 0.035, effects, 'sine', 430);
    } else if (kind === 'switch') sound([{name: 'switch', level: 0.16}]);
    else if (kind === 'stage') sound(separationHits(separations++, density));
    else sound(dockHits());
  }
  /** Of the air round the craft, as last seen. */
  let density = 1.2;
  /** Fetches the files, the first for where the player is, and again in another order when that has changed. */
  function fetchFor(place: SoundPlace, parts: readonly FlightPart[] | null): void {
    if (settings.muted || settings.effects === 0) return;
    if (wanted && wanted.place === place && (wanted.parts === parts || place === 'hall')) return;
    wanted = {place, parts};
    loader.want(loadingOrder(place, parts && soundingOf(parts)));
  }
  document.addEventListener('click', e => {
    if (!(e.target instanceof Element) || e.target.closest('.audioWindow')) return;
    const pressed = e.target.closest('button');
    // What stays down or comes up again is a switch.
    // (A part from the library is heard as it is taken into the hand.)
    if (pressed && !pressed.matches('.partcard'))
      play(pressed.matches('.navpanel :is(#sas,#brake,#flaps,[aria-pressed])') ? 'switch' : 'click');
  });
  refresh();
  return {
    play,
    update(flight: Flight | null, center: boolean, paused: boolean, scenery: SoundScenery): void {
      const state = soundState(flight, center, paused),
        inFlight = !center && !paused ? flight : null,
        failures = failureCursor.update(center ? null : flight, paused);
      if (paused && !wasPaused) {
        for (const voice of effectVoices) {
          voice.osc.stop();
          voice.osc.disconnect();
          voice.gain.disconnect();
        }
        effectVoices.clear();
        if (ctx) desk.hush();
      }
      wasPaused = paused;
      if (!flight || center) ear.forget();
      if (flight || center) hallEar.forget();
      // (Read also while nothing is audible: what has happened then is not told later.)
      const heard = inFlight
          ? ear.read(inFlight, {failures, rolling: state.rolling, eye: scenery.eye, warp: scenery.warp})
          : null,
        built = !flight && !center ? hallEar.read(scenery.hall) : [];
      if (heard) ({density} = heard.hearing);
      if (!ctx || ctx.state !== 'running' || document.hidden) return;
      const t = ctx.currentTime;
      fetchFor(center ? 'center' : flight ? 'flight' : 'hall', flight?.parts ?? scenery.hall.parts);
      desk.steady(
        settings.muted || settings.effects === 0
          ? []
          : heard
            ? steadyMix(heard.hearing)
            : flight || center
              ? []
              : HALL_MIX
      );
      sound(heard && scenery.warp <= SOUND_WARP ? heard.hits : built);
      if (scene !== state.scene) {
        clearMusic();
        scene = state.scene;
        bar = 0;
        next = t + 0.1;
      }
      if (settings.muted || settings.music === 0) {
        clearMusic();
        next = 0;
        return;
      }
      if (next < t - 0.5) next = t + 0.05;
      if (next < t + 0.15) {
        const {length, notes} = musicBar(scene, bar);
        for (const n of notes)
          tone(n.pitch, next + n.at, n.duration, n.volume, music, 'sine', null, n.attack);
        next += length;
        bar++;
      }
    }
  };
}
