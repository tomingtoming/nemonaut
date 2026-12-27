// Renders what the game sounds like, without playing it: node tools/sound-renders.mjs --out=<folder> [--only=launch,crash]
// Real flights are flown here (dist's own physics and autopilots), what sound-ear.ts hears of them goes through the game's
// own desk and last stage in an offline audio context of a headless browser, at the default settings and with the music.
// Prints loudness and true peak of each (ffmpeg). NODE_PATH must reach `playwright` (see shots-common.mjs).
import {execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import '../dist/sample-craft.js';
import '../dist/practice-craft.js';
import {AscentSession} from '../dist/ascent-session.js';
import {MOON} from '../dist/celestial.js';
import {preset, spec} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {FailureAudioCursor} from '../dist/failure-feedback.js';
import {soundState} from '../dist/game-audio.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {FlightEar, HallEar} from '../dist/sound-ear.js';
import {HALL_MIX, steadyMix} from '../dist/sound-mix.js';
import {flyLanding, orbit} from '../tests/fixtures/landing.mjs';
import {launchBrowser, root, serve} from './shots-common.mjs';

const args = process.argv.slice(2),
  value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  out = path.resolve(value('out') ?? 'artifacts/sound'),
  only = value('only')?.split(',');
/** What is heard of a flight, thirty times a second; pieces between that nothing happens in may be left out. */
class Recorder {
  frames = [];
  at = 0;
  log = [];
  ear = new FlightEar();
  cursor = new FailureAudioCursor();
  next = -Infinity;
  hear(f, keep = true, eye = 45) {
    if (f.universalTime < this.next) return;
    this.next = f.universalTime + 1 / 30 - 1e-6;
    const state = soundState(f),
      {hearing, hits} = this.ear.read(f, {
        failures: this.cursor.update(f),
        rolling: state.rolling,
        eye,
        warp: 1
      });
    if (!keep) return;
    this.push(steadyMix(hearing), hits, state.scene);
  }
  push(mix, hits, scene) {
    for (const h of hits) this.log.push(this.at.toFixed(2) + ' ' + h.name + ' ' + h.level.toFixed(2));
    this.frames.push({t: this.at, mix, hits, scene});
    this.at += 1 / 30;
  }
}
const dt = 1 / 120,
  fly = (f, seconds, input, r, keep) => {
    for (let i = 0; i < seconds * 120; i++) {
      f.step(dt, typeof input === 'function' ? input(i / 120) : input);
      r.hear(f, keep);
    }
  };
const renders = {
  /** The pad, the start, the way up through the air, the stages coming off, the last burn's end in space. */
  launch() {
    const f = new Flight(preset('moon-expedition'), 'land'),
      s = new AscentSession(),
      r = new Recorder();
    fly(f, 4, {}, r);
    f.sas = false;
    s.start(f, {altitude: 100000});
    let around = 0,
      count = 0,
      burning = true;
    // The quiet stretches are left out: kept are the first 50 s, and what is near an event.
    for (let i = 0; i < 1500 * 120 && s.owner; i++) {
      s.step(f, dt);
      f.step(dt);
      const burns = f.lastThrust > 0;
      if (f.separationCount !== count || burns !== burning) around = i + 7 * 120;
      count = f.separationCount;
      burning = burns;
      r.hear(f, i < 50 * 120 || i < around);
    }
    fly(f, 5, {}, r);
    f.dispose();
    return r;
  },
  /** A jet starts, climbs, lets its gear in and flies into the ground. */
  crash() {
    const f = new Flight(preset('sport-jet'), 'runway'),
      r = new Recorder();
    fly(f, 2, {}, r);
    f.stageNext();
    f.throttle = 1;
    f.brake = false;
    // (The stick forward is positive.)
    const climb = rate => () =>
      (f.telemetry.surfaceSpeed ?? 0) > 72
        ? {pitch: -Math.max(-0.4, Math.min(0.6, (rate - f.orbit.vertical) * 0.04))}
        : {};
    fly(f, 24, climb(9), r);
    f.gearDeployed = false;
    fly(f, 14, climb(18), r);
    f.sas = false;
    for (let i = 0; i < 60 * 120 && !f.crashed; i++) {
      f.step(dt, {pitch: -Math.max(-1, Math.min(1, (-35 - f.orbit.vertical) * 0.05))});
      r.hear(f);
    }
    fly(f, 7, {}, r);
    f.dispose();
    return r;
  },
  /** The last braking down to the ground of Monaka, where there is no air. */
  moon() {
    const f = new Flight(preset('lander'), 'moon-orbit'),
      r = new Recorder(),
      p = new RocketLanding();
    f.stageNext();
    orbit(f, MOON, 15000);
    p.start(f, {touchdown: 0.7});
    const land = p.forecast.touchdown;
    flyLanding(f, p, {each: f => (r.hear(f, f.universalTime > land - 55), null)});
    fly(f, 6, {}, r);
    f.dispose();
    return r;
  },
  /** A minute of building: a part every few seconds, small and great, some taken off again. */
  building() {
    const r = new Recorder(),
      ear = new HallEar(),
      parts = [];
    const all = preset('crew-launcher'),
      acts = new Map();
    let at = 2.5;
    for (const [i, p] of all.slice(0, 16).entries()) {
      acts.set(Math.round(at * 30), {placing: p.type});
      acts.set(Math.round((at + 1.3) * 30), {add: p});
      if (i % 5 === 3) acts.set(Math.round((at + 2.3) * 30), {drop: true});
      at += i % 5 === 3 ? 3.8 : 3.2;
    }
    let list = parts,
      placing = null;
    for (let i = 0; i < 58 * 30; i++) {
      const act = acts.get(i);
      if (act?.placing) ({placing} = act);
      if (act?.add) [list, placing] = [[...list, act.add], null];
      if (act?.drop) list = list.slice(0, -1);
      r.push(HALL_MIX, ear.read({placing, parts: list}), 'workshop');
    }
    return r;
  },
  /** Beyond the four: a capsule falls through the air, its parachute opens and it comes down. */
  return() {
    const f = new Flight(preset('reentry'), 'entry'),
      r = new Recorder();
    for (const p of f.parts) if (spec(p).parachute) f.chutes.get(p.id).status = 'armed';
    let around = 0,
      was = '';
    for (let i = 0; i < 900 * 120 && !f.landed && !f.crashed; i++) {
      f.step(dt, {});
      const now = [...f.chutes.values()].map(c => c.status).join();
      if (now !== was) around = i + 9 * 120;
      was = now;
      r.hear(f, i < 40 * 120 || i < around || f.orbit.altitude < 60);
    }
    fly(f, 4, {}, r);
    f.dispose();
    return r;
  }
};
/** In the page: the desk plays the frames ahead of the clock. */
async function render({frames, seconds}) {
  const [{SoundDesk, finalStage}, {FILES, urlOf}, audio] = await Promise.all([
      import('/sound-desk.js'),
      import('/sound-files.js'),
      import('/game-audio.js')
    ]),
    rate = 48000,
    ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate),
    {music, effects} = audio.audioSettings(),
    bus = level => {
      const g = ctx.createGain();
      g.gain.value = level;
      return g;
    },
    master = bus(audio.MASTER),
    songs = bus(music),
    sounds = bus(effects),
    last = finalStage(ctx),
    desk = new SoundDesk(ctx, sounds),
    tone = (pitch, time, duration, volume, to, attack = 0.05) => {
      const osc = ctx.createOscillator(),
        gain = ctx.createGain();
      osc.frequency.setValueAtTime(pitch, time);
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(volume, time + Math.min(attack, duration / 5));
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      osc.connect(gain).connect(to);
      osc.start(time);
      osc.stop(time + duration + 0.02);
    };
  songs.connect(master);
  sounds.connect(master);
  master.connect(last.input);
  last.output.connect(ctx.destination);
  for (const name of Object.keys(FILES))
    desk.add(name, await ctx.decodeAudioData(await (await fetch('/' + urlOf(name))).arrayBuffer()));
  let bar = 0,
    next = 0.1;
  for (const {t, mix, hits, scene} of frames) {
    desk.steady(mix, t);
    for (const h of hits) desk.hit(h, t);
    if (t >= next) {
      const {length, notes} = audio.musicBar(scene, bar++);
      for (const n of notes) tone(n.pitch, next + n.at, n.duration, n.volume, songs, n.attack);
      next += length;
    }
  }
  const sound = await ctx.startRendering(),
    [l, r] = [sound.getChannelData(0), sound.getChannelData(1)],
    pcm = new Int16Array(l.length * 2);
  for (let i = 0; i < l.length; i++) {
    pcm[2 * i] = Math.round(Math.max(-1, Math.min(1, l[i])) * 32767);
    pcm[2 * i + 1] = Math.round(Math.max(-1, Math.min(1, r[i])) * 32767);
  }
  let text = '';
  const bytes = new Uint8Array(pcm.buffer);
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
mkdirSync(out, {recursive: true});
const server = await serve(path.join(root, 'dist')),
  browser = await launchBrowser(),
  page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);
for (const [name, make] of Object.entries(renders)) {
  if (only && !only.includes(name)) continue;
  const r = make(),
    pcm = await page.evaluate(render, {frames: r.frames, seconds: r.at + 1}),
    file = path.join(out, name + '.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-', file], {
    input: Buffer.from(pcm, 'base64')
  });
  writeFileSync(path.join(out, name + '.txt'), r.log.join('\n') + '\n');
  const {stderr} = await import('node:child_process').then(c =>
      c.spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], {
        encoding: 'utf8'
      })
    ),
    read = (key, unit) =>
      new RegExp(`${key}:\\s+(-?[\\d.]+) ${unit}`).exec(stderr.slice(stderr.lastIndexOf('Summary')))?.[1];
  console.log(
    `${name}: ${r.at.toFixed(0)} s, ${read('I', 'LUFS')} LUFS, range ${read('LRA', 'LU')} LU, true peak ${read('Peak', 'dBFS')} dBTP`
  );
}
await browser.close();
server.close();
