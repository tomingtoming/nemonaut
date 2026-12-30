// Shows the grains that have gone off in a flight (grain-burst.ts): the flash when its light is there, by the player's clock;
// the fire and the cloud by the age they have on the world where they stand. Writes only what is drawn.
import * as T from 'three';
import {type CelestialBody} from './bodies.js';
import {bodyState} from './celestial.js';
import {BurstCloud} from './burst-cloud.js';
import {BurstSky, calm, shine, type LitWorld, type Shown} from './burst-sky.js';
import {
  CLOUD_LASTS,
  FlashVeil,
  intoAir,
  kilotons,
  lightDelay,
  sunsAt,
  type GrainBurst
} from './grain-burst.js';
import type {RenderTier} from './render-quality.js';
import {SUNLIGHT} from './sunlight.js';
import {fixedToInertial, inertialToFixed} from './surface-frame.js';
import {groundHeight} from './terrain.js';

export interface BurstFrame {
  bursts: readonly GrainBurst[];
  /** Universal time, and that of the frame before (null: the first). */
  time: number;
  last: number | null;
  /** The craft that is flown, and the world it is at. */
  craft: T.Vector3;
  body: CelestialBody;
  camera: T.PerspectiveCamera;
  sun: T.Color;
  gain: number;
  /** The player's clock (s). */
  now: number;
}
/** Where the foot of a cloud stands on its world, and how high over it the grains went off. */
interface Footing {
  fixed: T.Vector3;
  height: number;
}
/** The nearest that the light of a flash is brought to the craft it lights (m): by the inverse square of a lamp. */
const LAMP = 40;
const to = new T.Vector3(),
  ahead = new T.Vector3(),
  off = new T.Vector3();
/** Whether a world stands between two places. */
function hidden(from: T.Vector3, at: T.Vector3, body: CelestialBody, time: number): boolean {
  to.copy(at).sub(from);
  const far = to.length();
  to.divideScalar(Math.max(1, far));
  off.copy(bodyState(body, time).position).sub(from);
  const along = off.dot(to);
  return along > 0 && along < far && off.addScaledVector(to, -along).length() < 0.995 * body.radius;
}
export class BurstShow {
  readonly group = new T.Group();
  readonly sky: BurstSky;
  private readonly clouds: BurstCloud[];
  private readonly footings = new WeakMap<GrainBurst, Footing>();
  private shown: Shown | null = null;
  constructor(tier: RenderTier, viewport: HTMLElement | null) {
    this.sky = new BurstSky(viewport);
    this.clouds = Array.from({length: tier === 'low' ? 1 : 2}, () => new BurstCloud(tier));
    this.group.add(this.sky.group, ...this.clouds.map(c => c.group));
  }
  /** One picture; returns the lamp that lights the craft, if there is a flash just now. */
  update(f: BurstFrame): {position: T.Vector3; intensity: number} | null {
    const {camera, time, last, now} = f;
    if (!f.bursts.length && !this.shown) {
      for (const c of this.clouds) c.hide();
      return null;
    }
    for (const b of f.bursts) {
      const at = new T.Vector3(b.at.x, b.at.y, b.at.z),
        far = at.distanceTo(camera.position),
        seen = b.time + lightDelay(far);
      // (What was there before this flight was looked at has flashed already.)
      if (last === null || !(seen > last && seen <= time)) continue;
      const suns = sunsAt(b.energy, far),
        behind = hidden(camera.position, at, b.body, time) || hidden(camera.position, at, f.body, time);
      camera.getWorldDirection(ahead);
      this.sky.dazzle(
        behind ? suns * 1e-3 : suns,
        T.MathUtils.smoothstep(ahead.dot(to.copy(at).sub(camera.position).normalize()), 0.1, 0.75),
        now
      );
      // (One flash at a time here too: what goes off with it can only be the greater one.)
      const since = this.shown ? now - this.shown.since : Infinity;
      if (since > FlashVeil.APART || (since < 0.1 && b.energy > (this.shown?.energy ?? 0)))
        this.shown = {
          at,
          energy: b.energy,
          since: now,
          air: intoAir(b) > 0,
          bodies: [...new Set([b.body, f.body])]
        };
    }
    if (this.shown && now - this.shown.since > FlashVeil.OVER) this.shown = null;
    const {shown} = this,
      suns = shown ? sunsAt(shown.energy, shown.at.distanceTo(camera.position)) : 0,
      worlds = (shown?.bodies ?? [])
        .map((body): LitWorld => ({position: bodyState(body, time).position, radius: body.radius}))
        // (From close over the ground the shell over it would be seen through.)
        .filter(w => w.position.distanceTo(camera.position) > w.radius + 6000)
        .map(w => ({...w, radius: w.radius * 1.004}));
    // (In air the fire takes its place.)
    this.sky.update(shown, shown?.air && now - shown.since > 1.2 ? 0 : suns, worlds, camera, now, f.gain);
    this.drawClouds(f);
    if (!shown) return null;
    const from = to.copy(shown.at).sub(f.craft),
      far = Math.max(1, from.length()),
      light = shine(now - shown.since) * (calm() ? 0.25 : 1) * Math.min(14, 2.4 * sunsAt(shown.energy, far));
    if (light < 0.02 || shown.bodies.some(b => hidden(f.craft, shown.at, b, time))) return null;
    from
      .copy(shown.at)
      .sub(f.craft)
      .multiplyScalar(Math.min(1, LAMP / far));
    return {position: f.craft.clone().add(from), intensity: light * from.lengthSq()};
  }
  private drawClouds({bursts, time, camera, sun, gain}: BurstFrame): void {
    const live = bursts
      .filter(b => intoAir(b) > 0 && time >= b.time && time - b.time < CLOUD_LASTS)
      .sort((a, b) => intoAir(b) - intoAir(a))
      .slice(0, this.clouds.length);
    for (const [i, cloud] of this.clouds.entries()) {
      const b = live[i];
      if (!b) {
        cloud.hide();
        continue;
      }
      const {fixed, height} = this.footingOf(b),
        foot = fixedToInertial(fixed, time, b.body),
        up = foot.clone().sub(bodyState(b.body, time).position).normalize(),
        // High up it is in the sun long after the ground is not.
        day = T.MathUtils.smoothstep(up.dot(SUNLIGHT), -0.28, 0.1);
      cloud.show({
        ...{foot, up, height, top: b.body.atmosphereTop, kt: kilotons(intoAir(b)), age: time - b.time},
        ...{camera, sunward: SUNLIGHT, gain},
        sun: sun.clone().multiplyScalar(day),
        sky: new T.Color(0.34, 0.41, 0.52).multiplyScalar((0.05 + 0.95 * day) * (gain < 0.9 ? 0.7 : 1))
      });
    }
  }
  private footingOf(b: GrainBurst): Footing {
    let footing = this.footings.get(b);
    if (!footing) {
      const at = new T.Vector3(b.at.x, b.at.y, b.at.z),
        middle = bodyState(b.body, b.time).position,
        out = at.clone().sub(middle),
        ground = b.body.radius + Math.max(0, groundHeight(at, b.time, b.body)),
        height = Math.max(0, out.length() - ground);
      footing = {fixed: inertialToFixed(out.setLength(ground).add(middle), b.time, b.body), height};
      this.footings.set(b, footing);
    }
    return footing;
  }
  clear(): void {
    this.shown = null;
    this.sky.clear();
    for (const c of this.clouds) c.hide();
  }
}
