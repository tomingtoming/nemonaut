// What a hull does to the sea it goes through: foam along its sides, the churned water behind its stern, and the
// two arms of the bow wave. A strip lies on the water along the way the bow has come and stands still on the sea,
// so a turn leaves a curved track; the shader draws the three from metres behind the bow and to the side.
//  - A hull is whatever parts reach through the surface, taken together where they overlap across the way: a
//    catamaran and a pair of floats leave a track each (up to HULLS). Its width gives the width of everything.
//  - It grows with the speed and dies away with time; a boat at rest leaves nothing, and nothing is drawn then.
//  - For the eye only: the water of the physics is flat and knows none of it.
import * as T from 'three';
import {spec} from './catalog.js';
import {boxCenter} from './aero.js';
import {partRotation} from './part-frame.js';
import {PLANET} from './planet.js';
import {contentTier} from './render-quality.js';
import {surfaceNoise} from './surface-noise.js';
import {
  fixedToInertial,
  inertialToFixed,
  overWater,
  surfaceOrientation,
  surfaceRelativeVelocity
} from './surface-frame.js';
import type {Flight} from './core.js';

/** A hull at the waterline: metres ahead of the craft's place along its way, and to the right of it. */
export interface Hull {
  fore: number;
  aft: number;
  left: number;
  right: number;
}
const HULLS = 3,
  /** A strut or a rudder that cuts the surface is no hull (m). */
  LEAST = 0.3,
  /** Points of a track, and metres between them at the least. */
  POINTS = 72,
  STEP = 1.5,
  /** Metres over the water: clear of the sea's own mesh, which lies within centimetres of the sphere. */
  LIFT = 0.05,
  /** Seconds until the foam of a place is gone. */
  LIFE = 26;
/** Length of a track (m). */
const REACH = {low: 90, medium: 180, high: 260} as const;
/** How much foam a hull makes at a speed (m/s): none at a crawl, a clear track at 8, all at 14. */
export const wakePower = (speed: number): number =>
  0.3 * T.MathUtils.smoothstep(speed, 1, 5) + 0.7 * T.MathUtils.smoothstep(speed, 1, 14);

const corner = new T.Vector3();
/** The hulls of a craft, widest first, from the boxes of the parts that reach through the surface. */
export function hullsAt(
  parts: Flight['parts'],
  q: T.Quaternion,
  height: number,
  ahead: T.Vector3,
  side: T.Vector3,
  up: T.Vector3
): Hull[] {
  const found: Hull[] = [];
  for (const p of parts) {
    const {size, wing, wheel} = spec(p);
    if (wing || wheel) continue;
    const box: Hull = {fore: -Infinity, aft: Infinity, left: Infinity, right: -Infinity},
      middle = boxCenter(p),
      turn = partRotation(p);
    let low = Infinity,
      high = -Infinity;
    for (let k = 0; k < 8; k++) {
      corner
        .set(((k & 1) - 0.5) * size[0], (((k >> 1) & 1) - 0.5) * size[1], ((k >> 2) - 0.5) * size[2])
        .applyQuaternion(turn)
        .add(middle)
        .applyQuaternion(q);
      const h = height + corner.dot(up),
        a = corner.dot(ahead),
        s = corner.dot(side);
      low = Math.min(low, h);
      high = Math.max(high, h);
      box.fore = Math.max(box.fore, a);
      box.aft = Math.min(box.aft, a);
      box.left = Math.min(box.left, s);
      box.right = Math.max(box.right, s);
    }
    if (low < -0.05 && high > 0.05) found.push(box);
  }
  found.sort((a, b) => a.left - b.left);
  const hulls: Hull[] = [];
  for (const box of found) {
    const last = hulls[hulls.length - 1];
    if (last && box.left < last.right + 0.2) {
      last.right = Math.max(last.right, box.right);
      last.fore = Math.max(last.fore, box.fore);
      last.aft = Math.min(last.aft, box.aft);
    } else hulls.push(box);
  }
  return hulls
    .filter(h => h.right - h.left >= LEAST)
    .sort((a, b) => b.right - b.left - (a.right - a.left))
    .slice(0, HULLS);
}

interface Mark {
  /** The bow's place on the turning planet, and the direction to its right. */
  at: T.Vector3;
  side: T.Vector3;
  half: number;
  power: number;
  time: number;
  /** Metres of the way so far: what the foam's pattern is laid out by. */
  way: number;
}
/** How sharply the way turns to the right at a mark (1/m). */
function bendAt(marks: readonly Mark[], k: number): number {
  const a = marks[Math.max(0, k - 5)],
    b = marks[Math.min(marks.length - 1, k + 5)],
    way = b.way - a.way;
  if (way < 0.5) return 0;
  corner.copy(b.at).sub(a.at).divideScalar(way);
  return (a.side.dot(corner) - b.side.dot(corner)) / way;
}
class Track {
  readonly mesh: T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>;
  private readonly hull = {value: 10};
  private readonly marks: Mark[] = [];
  private readonly place: T.BufferAttribute;
  private readonly level: T.BufferAttribute;
  private readonly foam: T.BufferAttribute;
  private readonly made: T.BufferAttribute;
  constructor() {
    const geometry = new T.BufferGeometry(),
      attribute = (name: string, size: number) => {
        const a = new T.BufferAttribute(new Float32Array(3 * POINTS * size), size);
        a.setUsage(T.DynamicDrawUsage);
        geometry.setAttribute(name, a);
        return a;
      },
      index: number[] = [];
    this.place = attribute('position', 3);
    this.level = attribute('normal', 3);
    this.foam = attribute('foam', 4);
    this.made = attribute('made', 2);
    for (let i = 0; i + 1 < POINTS; i++)
      for (let c = 0; c < 2; c++) {
        const a = 3 * i + c;
        index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    geometry.setIndex(index);
    this.mesh = new T.Mesh(geometry, foamMaterial(this.hull));
    this.mesh.name = 'Wake';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }
  clear(): void {
    this.marks.length = 0;
    this.mesh.visible = false;
  }
  /** `now`: the bow on the turning planet. Null when the hull is out of the water: the track dies away where it lies. */
  update(
    now: {bow: T.Vector3; side: T.Vector3; hull: Hull; power: number} | null,
    time: number,
    reach: number
  ): void {
    const {marks} = this;
    let last = marks.at(-1);
    // A warped or rewound clock, and a craft put somewhere else.
    if (last && (time < last.time || time - last.time > 5 || (now && now.bow.distanceTo(last.at) > 80))) {
      marks.length = 0;
      last = undefined;
    }
    if (now) {
      const before = marks.at(-2),
        way = last ? last.way + now.bow.distanceTo(last.at) : 0;
      // The newest mark goes with the bow until it is a step away from the one before it.
      if (last && before && last.way - before.way < Math.max(STEP, reach / (POINTS - 4))) marks.pop();
      this.hull.value = now.hull.fore - now.hull.aft;
      marks.push({
        at: now.bow,
        side: now.side,
        half: (now.hull.right - now.hull.left) / 2,
        power: now.power,
        time,
        way
      });
    }
    const newest = marks.at(-1);
    while (
      newest &&
      marks.length > 1 &&
      (marks.length > POINTS || time - marks[0].time > LIFE || newest.way - marks[0].way > reach)
    )
      marks.shift();
    this.mesh.visible = !!newest && marks.length > 1 && marks.some(m => m.power > 0.02);
    if (!newest || !this.mesh.visible) return;
    const {place, level, foam, made} = this,
      ground = PLANET.radius + LIFT,
      origin = newest.at.clone().setLength(ground),
      up = origin.clone().normalize();
    for (let i = 0; i < POINTS; i++) {
      // (what is left over lies on the oldest mark)
      const at = Math.max(0, marks.length - 1 - i),
        m = marks[at],
        bend = bendAt(marks, at),
        back = newest.way - m.way,
        wide = m.half + 1.5 + 0.42 * back,
        fresh = m.power * T.MathUtils.smoothstep(reach - back, 0, 0.3 * reach);
      for (let c = 0; c < 3; c++) {
        const to = (c - 1) * wide,
          // On the inside of a turn the strip ends before its centre: beyond it would lie over itself.
          across = to * bend > 0.5 ? 0.5 / bend : to,
          v = 3 * i + c;
        corner.copy(m.at).addScaledVector(m.side, across).setLength(ground).sub(origin);
        place.setXYZ(v, corner.x, corner.y, corner.z);
        level.setXYZ(v, up.x, up.y, up.z);
        foam.setXYZW(v, across, back, m.way, m.half);
        made.setXY(v, time - m.time, fresh);
      }
    }
    for (const a of [place, level, foam, made]) a.needsUpdate = true;
    this.mesh.quaternion.copy(surfaceOrientation(time));
    this.mesh.position.copy(fixedToInertial(origin, time));
  }
}
const FOAM = /* glsl */ `{
  float x=abs(vFoam.x),back=max(vFoam.y,0.),wide=max(vFoam.w,.1),power=clamp(vMade.y,0.,1.),old=1.-smoothstep(.55,1.,vMade.x/${LIFE.toFixed(1)});
  // Lace: clumps drawn out along the way, bubbles in them.
  vec2 at=vec2(vFoam.x,vFoam.z);
  float coarse=texture2D(foamNoise,at*vec2(.09,.045)).r,middle=texture2D(foamNoise,at*vec2(.31,.2)+.37).r,fine=texture2D(foamNoise,at*vec2(1.1,.8)+.61).a;
  float lace=clamp((coarse*.4+middle*.4+fine*.2-.5)*2.8+.5,0.,1.);
  float astern=back-foamHull;
  // The bow is sharp: the water is pushed out to the hull's width over the first metres.
  float hull=wide*smoothstep(-.5,3.*wide+1.,back);
  // The churned water behind the stern, as wide as the hull and slowly wider.
  float trail=wide*.8+.5+.035*max(astern,0.);
  float churn=(1.-smoothstep(.4*trail,trail,x+(middle-.5)*trail*.9))*smoothstep(-.5,2.,astern)*exp(-max(astern,0.)/(20.+50.*power));
  // Foam thrown off along the sides.
  float sides=(1.-smoothstep(0.,.3+.045*back,abs(x-hull-.15-.04*back)))*(1.-smoothstep(foamHull-2.,foamHull+4.,back))*smoothstep(.2,2.5,back);
  // The arms of the bow wave (Kelvin: a third as far out as back), which break near the hull and run on as a swell.
  float band=.3+.035*back,off=(x-hull*.6-.34*back+(coarse-.5)*band*2.4)/band,crest=exp(-off*off)*smoothstep(.2,2.5,back);
  float arms=crest*exp(-back/(16.+14.*wide)),swell=crest*exp(-back/(40.+24.*wide))*.16*smoothstep(.3,.7,middle);
  float dense=max(churn,max(sides*.85,arms))*power*old;
  float bubbles=smoothstep(1.-.85*dense,1.35-.85*dense,lace+.14*dense)*smoothstep(0.,.1,dense);
  // Holes between the bubbles, fewer the thicker it lies; thick foam is whiter.
  bubbles*=mix(smoothstep(.34,.62,fine+.22*dense),1.,.35*dense);
  diffuseColor.rgb*=.8+.3*fine;
  diffuseColor.a*=max(bubbles*.92,max(swell,churn*.24*(.5+coarse))*power*old);
  if(diffuseColor.a<.004)discard;
}`;
function foamMaterial(hull: {value: number}): T.MeshLambertMaterial {
  const material = new T.MeshLambertMaterial({
    color: 0xe9f1f2,
    transparent: true,
    depthWrite: false
  });
  material.name = 'Wake';
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -4;
  material.onBeforeCompile = shader => {
    shader.uniforms.foamNoise = {value: surfaceNoise()};
    shader.uniforms.foamHull = hull;
    shader.vertexShader =
      'attribute vec4 foam;attribute vec2 made;varying vec4 vFoam;varying vec2 vMade;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFoam=foam;vMade=made;'
      );
    shader.fragmentShader =
      'uniform sampler2D foamNoise;uniform float foamHull;varying vec4 vFoam;varying vec2 vMade;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', FOAM);
  };
  material.customProgramCacheKey = () => 'ship-wake';
  return material;
}

const tracks: Track[] = [],
  ahead = new T.Vector3(),
  side = new T.Vector3(),
  up = new T.Vector3();
let hulls: Hull[] = [],
  measured = -Infinity,
  owner: Flight | null = null;
/** One frame of the flown craft's wake. */
export function updateWake(flight: Flight, scene: T.Scene, eye: T.Vector3): void {
  if (owner !== flight) {
    clearWake();
    owner = flight;
  }
  const time = flight.universalTime;
  let speed = 0;
  // (no hull reaches farther from the craft's place, and nobody makes out a wake from kilometres up)
  if (eye.distanceTo(flight.pos) < 4000) {
    const fixed = inertialToFixed(flight.pos, time),
      height = fixed.length() - PLANET.radius;
    if (Math.abs(height) < 60 && overWater(flight.pos, time)) {
      up.copy(fixed).normalize().applyQuaternion(surfaceOrientation(time));
      ahead.copy(surfaceRelativeVelocity(flight.pos, flight.vel, time));
      ahead.addScaledVector(up, -ahead.dot(up));
      speed = ahead.length();
      if (wakePower(speed) > 0) {
        side.crossVectors(ahead.divideScalar(speed), up);
        if (Math.abs(time - measured) > 0.2) {
          measured = time;
          hulls = hullsAt(flight.parts, flight.q, height, ahead, side, up).sort((a, b) => a.left - b.left);
        }
      }
    }
  }
  const power = wakePower(speed);
  if (!power) hulls = [];
  if (!hulls.length && !tracks.some(t => t.mesh.visible)) return;
  const back = surfaceOrientation(time).invert(),
    reach = REACH[contentTier()];
  for (let k = 0; k < Math.max(hulls.length, tracks.length); k++) {
    const hull = hulls[k];
    if (!tracks[k]) scene.add((tracks[k] = new Track()).mesh);
    tracks[k].update(
      hull
        ? {
            bow: inertialToFixed(
              flight.pos
                .clone()
                .addScaledVector(ahead, hull.fore)
                .addScaledVector(side, (hull.left + hull.right) / 2),
              time
            ).setLength(PLANET.radius),
            side: side.clone().applyQuaternion(back),
            hull,
            power
          }
        : null,
      time,
      reach
    );
  }
}
/** Forgets the tracks (another craft, the end of a flight); their meshes stay for the next. */
export function clearWake(): void {
  for (const track of tracks) track.clear();
  hulls = [];
  measured = -Infinity;
  owner = null;
}
