// Where the electricity goes and comes from, part by part, and why nothing comes in: for the line that
// warns of a falling charge and for the list in the vessel panel. The figures are those of the last physics
// step (power.ts). Pure: no DOM.
import * as T from 'three';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {instrumentDemand, OBSERVATION_POWER} from './observation.js';
import {drawsOf} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {partName} from './shape-names.js';
import {isFolded, panelNormal} from './solar-wings.js';
import {bodyUp, sunStrength, sunward} from './celestial.js';
export interface PowerLine {
  /** The part's name and how many of them. */
  name: string;
  count: number;
  /** EC/s now and at most. */
  rate: number;
  most: number;
}
export interface PowerReport {
  uses: PowerLine[];
  sources: PowerLine[];
  /** none: no panel aboard; folded: all wings folded; night: low over the side without Sun; shadow: behind a planet or the Moon; edge: the panels face away from the sun. */
  sun: 'none' | 'folded' | 'night' | 'shadow' | 'edge' | 'lit';
  /** A generator aboard, and whether it holds back so as not to overheat the craft. */
  generator?: 'hot' | 'full';
}
/** Below this share of their best the panels are said to look away from the sun. */
const EDGE = 0.25;
function add(lines: PowerLine[], name: string, rate: number, most: number): void {
  const line = lines.find(l => l.name === name);
  if (line) {
    line.count++;
    line.rate += rate;
    line.most += most;
  } else lines.push({name, count: 1, rate, most});
}
/** A wheel of its own is called by its name, one inside another part by that part's. */
const WHEELS = /^リアクションホイール|のホイール$/,
  wheelName = (name: string): string => (WHEELS.test(name) ? name : name + 'のホイール');
export function powerReport(
  f: Pick<
    Flight,
    | 'parts'
    | 'pos'
    | 'q'
    | 'universalTime'
    | 'telemetry'
    | 'reactionEnabled'
    | 'observations'
    | 'thermal'
    | 'crashed'
    | 'engineThrust'
  >
): PowerReport {
  const uses: PowerLine[] = [],
    sources: PowerLine[] = [],
    power = f.telemetry.power,
    {pitch = 0, yaw = 0, roll = 0} = f.telemetry.commands ?? {},
    // What the wheels are asked for, and the share of it the charge covered.
    asked = Math.hypot(pitch, yaw, roll),
    covered = power?.ratio ?? 1,
    all = Math.hypot(1, 1, 1),
    sun = sunward(f.pos, f.universalTime).multiplyScalar(sunStrength(f.pos, f.universalTime));
  let folded = false;
  const generator = generatorOf(f);
  for (const p of f.parts) {
    const d = spec(p);
    if (d.reactionTorque && f.reactionEnabled && p.reactionEnabled !== false) {
      const full = d.reactionTorque / 1000;
      add(uses, wheelName(d.name), full * asked * covered, full * all);
    }
    if (d.motor) add(uses, d.name, (drawsOf(f.engineThrust)?.get(p.id) ?? 0) * covered, d.motor);
    if (d.generator)
      add(
        sources,
        d.name,
        generator && !f.thermal.get(p.id)?.failed ? (generator.rate * d.generator) / generator.rated : 0,
        d.generator
      );
    if (d.solarPower && isFolded(p)) folded = true;
    else if (d.solarPower) {
      const normal = panelNormal(p, f.q, sun);
      add(
        sources,
        partName(p),
        power?.eclipse ? 0 : d.solarPower * Math.max(0, normal.dot(sun)),
        d.solarPower
      );
    }
    if (instrumentDemand(f, new Map([...f.observations].filter(([id]) => id === p.id))) > 0)
      add(uses, d.name, OBSERVATION_POWER * covered, OBSERVATION_POWER);
  }
  const most = sources.reduce((s, l) => s + l.most, 0),
    made = sources.reduce((s, l) => s + l.rate, 0);
  // (One that makes it itself need not look for the sun.)
  if (generator) return {uses, sources, sun: 'lit', generator: generator.hot ? 'hot' : 'full'};
  return {
    uses,
    sources,
    sun: !most
      ? folded
        ? 'folded'
        : 'none'
      : power?.eclipse
        ? sun.dot(bodyUp(f.pos, f.universalTime)) < 0 && (f.telemetry.atmosphere?.density ?? 0) > 0
          ? 'night'
          : 'shadow'
        : made < most * EDGE
          ? 'edge'
          : 'lit'
  };
}
/** What uses the charge and why no more comes in, in one short line. */
export function drainText({uses, sun, generator}: PowerReport, generation: number, touch: boolean): string {
  const most = [...uses].sort((a, b) => b.rate - a.rate)[0],
    wheels = !most || WHEELS.test(most.name),
    user = wheels
      ? touch
        ? 'ホイールが消費'
        : '姿勢を保つホイールが使用'
      : most.name + (touch ? '' : 'が使用'),
    made = generation < 0.005 ? '発電なし' : '発電 ' + generation.toFixed(2) + '/s',
    why =
      generator === 'hot'
        ? '熱くなりすぎないよう発電機が弱めている'
        : {
            none: 'パネル未装備',
            folded: '太陽翼をたたんだまま',
            night: '夜',
            shadow: '日陰',
            edge: touch ? '横向き' : 'パネルが太陽を向いていない',
            lit: '使う量に足りない'
          }[sun];
  return '電力：' + user + ' · ' + made + '（' + why + '）';
}
