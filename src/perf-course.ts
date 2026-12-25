// The measured round of the `?perf` readout, for a phone nobody else can hold: it builds sample craft, fills the
// screen with them in the workshop, stands them on the runway and the pad, flies them, and measures each view twice.
//  - As it is played: frame times with the governor at work.
//  - What a picture costs: the same picture drawn several times in a row and waited for (a pixel is read back),
//    with the skin's full shader, the plain one, without the craft, and in the hall the craft without what stands
//    behind it. No timer extension is needed, and a
//    screen that waits for its next refresh does not hide the difference.
// The player's game is saved first and nothing is written while the round is on; the page is loaded anew after it.
import * as T from 'three';
import {preset} from './catalog.js';
import {poolGroup} from './craft-batch.js';
import {Flight} from './core.js';
import {frozenLivery} from './craft-livery.js';
import {setSkinDetail, skinDetailNow} from './dress.js';
import {bodyUp} from './celestial.js';
import {hooks} from './app-hooks.js';
import {state} from './app-state.js';
import {sceneCore} from './scene.js';
import {$} from './ui-common.js';
import {framesPerSecond, quantile, type CourseRow, type RollingSamples} from './perf-stats.js';

interface View {
  /** Short, for the table; and as the readout says it. */
  name: string;
  title: string;
  craft: string;
  at: 'hall' | 'runway' | 'land' | 'air' | 'climb';
  /** Close to the craft: direction of the eye (degrees), its distance (m), and where on its box it looks. */
  close?: {az: number; el: number; d: number; at: readonly [number, number, number]};
}
const VIEWS: readonly View[] = [
  {
    name: 'hall condr',
    title: '組立棟 · 重輸送機',
    craft: 'heavy-lifter',
    at: 'hall',
    close: {az: 75, el: 3, d: 10, at: [0.6, 0.35, 0.72]}
  },
  {
    name: 'hall halcy',
    title: '組立棟 · ロケット',
    craft: 'moon-expedition',
    at: 'hall',
    close: {az: 20, el: 3, d: 6.5, at: [0.5, 0.45, 0.5]}
  },
  {name: 'runway jet', title: '滑走路 · ジェット機', craft: 'sport-jet', at: 'runway'},
  {name: 'pad halcy', title: '発射台 · ロケット', craft: 'moon-expedition', at: 'land'},
  {name: 'climb', title: '上昇中 · ロケット', craft: 'moon-expedition', at: 'climb'},
  {name: 'air jet', title: '飛行中 · ジェット機', craft: 'sport-jet', at: 'air'}
];
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms)),
  nextFrame = () => new Promise<number>(done => requestAnimationFrame(done));

/** Runs the round; `say` gets a line about what is going on, `frames` is the readout's window of frame times. */
export async function runCourse(
  say: (line: string) => void,
  frames: RollingSamples
): Promise<readonly CourseRow[]> {
  if (!state.centerReady) throw Error('まだ読み込み中です');
  // Ends a flight properly and writes the game; from here on nothing is written.
  hooks.showCenter();
  state.workspaceError = true;
  // Without a touch the screen would go dark on the way.
  await navigator.wakeLock?.request('screen').catch(() => null);
  const rows: CourseRow[] = [];
  let left = false;
  document.addEventListener('visibilitychange', () => (left ||= document.hidden));
  for (const [i, view] of VIEWS.entries()) {
    say(
      [
        '計測中 ' + (i + 1) + '/' + VIEWS.length,
        view.title,
        '画面にふれずにお待ちください（全部で約2分）'
      ].join('\n')
    );
    rows.push(await measure(view, frames));
    if (left) throw Error('途中で画面が切り替わりました。もう一度お試しください');
  }
  return rows;
}
async function measure(view: View, frames: RollingSamples): Promise<CourseRow> {
  const {pipeline} = sceneCore();
  await nextFrame();
  await wait(60);
  const began = performance.now();
  if (view.at === 'hall') enterHall(view);
  else takeOff(view);
  await nextFrame();
  await nextFrame();
  const build = performance.now() - began;
  // Textures, scenery and programs of the new place.
  await wait(3500);
  if (view.close) lookClose(view.close);
  pipeline.adaptive = true;
  pipeline.governor.restart(performance.now());
  frames.clear();
  // Long enough for the governor to act where it has to: it holds for three seconds and judges a second and a half.
  await wait(5500);
  const long = (frames.quantile(0.5) ?? 0) > pipeline.governor.options.budgetMs;
  if (long || pipeline.governor.level) await wait(12000);
  const row = {
      view: view.name,
      fps: framesPerSecond(frames),
      median: frames.quantile(0.5),
      p95: frames.quantile(0.95),
      rung: pipeline.governor.level,
      plainSkin: skinDetailNow() === 'plain'
    },
    costs = await pictureCosts(view.at === 'hall');
  return {...row, ...costs, build};
}
function show(parts: typeof state.parts, name: string) {
  state.selected = null;
  state.parts = parts;
  $('#craftName', 'input').value = name;
  hooks.rebuild();
}
function enterHall({craft}: View) {
  if (state.flight) hooks.endFlight();
  hooks.enterWorkshop(craft === 'moon-expedition' ? 'vab' : 'sph');
  show(preset(craft), 'NEMONAUT');
  hooks.frame();
}
/** A flight of its own, outside the player's world: none of the ways that save or count a departure. */
function takeOff({craft, at}: View) {
  if (state.flight) hooks.endFlight();
  hooks.enterWorkshop('vab');
  const environment = at === 'climb' ? 'land' : at === 'air' ? 'drop' : at,
    flight = new Flight(frozenLivery(preset(craft), 'NEMONAUT'), environment, state.universalTime);
  if (at === 'air') {
    // Level and at speed instead of falling.
    const up = bodyUp(flight.pos, flight.universalTime);
    flight.vel.addScaledVector(up, 50).add(new T.Vector3(0, 0, 120).applyQuaternion(flight.q));
    flight.gearDeployed = false;
    flight.throttle = 0.6;
  }
  show(structuredClone(flight.parts), 'NEMONAUT');
  hooks.startFlight(flight);
  if (at === 'climb' || at === 'air') {
    hooks.stage();
    flight.throttle = at === 'climb' ? 1 : 0.6;
    flight.started = true;
  }
}
function lookClose({az, el, d, at}: NonNullable<View['close']>) {
  const {craftRoot, controls, camera} = sceneCore(),
    box = new T.Box3().setFromObject(craftRoot),
    size = box.getSize(new T.Vector3()),
    target = size
      .multiply(new T.Vector3(...at))
      .add(box.min)
      .clone(),
    [a, e] = [az, el].map(T.MathUtils.degToRad);
  controls.minDistance = 0.05;
  controls.target.copy(target);
  camera.position
    .set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
    .multiplyScalar(d)
    .add(target);
  controls.update();
}
type Kind = 'full' | 'plain' | 'empty' | 'alone';
/** What the picture on the screen costs at full quality; the kinds take turns, so that heat and clocks hit all alike. */
async function pictureCosts(inHall: boolean): Promise<Pick<CourseRow, Kind | 'cpu'>> {
  const {pipeline, renderer, scene, camera, craftRoot, bay} = sceneCore(),
    gl = renderer.getContext(),
    pixel = new Uint8Array(4),
    finished = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel),
    kinds: Kind[] = [
      ...(pipeline.quality.tier === 'low'
        ? (['full', 'empty'] as const)
        : (['full', 'plain', 'empty'] as const)),
      ...(inHall ? (['alone'] as const) : [])
    ],
    times: Record<Kind | 'cpu', number[]> = {full: [], plain: [], empty: [], alone: [], cpu: []};
  pipeline.adaptive = false;
  pipeline.governor.restart(performance.now());
  const draw = (kind: Kind, n: number) => {
    setSkinDetail(kind === 'plain' ? 'plain' : 'full');
    // (its parts are drawn by the pools, not by the craft's own objects)
    craftRoot.visible = poolGroup().visible = kind !== 'empty';
    if (inHall) bay.visible = kind !== 'alone';
    // Once unseen: programs, and whatever the last frame left to be done.
    pipeline.render(scene, camera);
    finished();
    const start = performance.now();
    for (let i = 0; i < n; i++) pipeline.render(scene, camera);
    const sent = performance.now();
    finished();
    craftRoot.visible = poolGroup().visible = true;
    if (inHall) bay.visible = true;
    return {whole: (performance.now() - start) / n, cpu: (sent - start) / n};
  };
  const first = Math.max(draw('full', 2).whole, 1),
    n = Math.min(12, Math.max(2, Math.round(70 / first)));
  for (let round = 0; round < 7; round++)
    for (const kind of round % 2 ? kinds : [...kinds].reverse()) {
      await nextFrame();
      const {whole, cpu} = draw(kind, n);
      times[kind].push(whole);
      if (kind === 'full') times.cpu.push(cpu);
    }
  setSkinDetail('full');
  pipeline.adaptive = true;
  // The lower quarter: what else the machine does only ever makes a picture take longer.
  const middle = (kind: Kind | 'cpu') => quantile(times[kind], 0.25);
  return {
    full: middle('full'),
    plain: middle('plain'),
    empty: middle('empty'),
    alone: middle('alone'),
    cpu: middle('cpu')
  };
}
