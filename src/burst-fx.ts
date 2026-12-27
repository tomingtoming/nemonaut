// A part that breaks, seen: the fire of a tank of propellant that bursts, the shock in thick air, dust off the ground,
// and what is torn off and tumbles away in the craft's own colours, some of it burning. The record of the failure
// (failure-events.ts) says what, where, how fast and how much propellant; nothing here changes the flight.
//  - Fire and smoke are puffs of the one particle cloud (fx-particles.ts, `fire`): hot in their thick middle, dark
//    where they are thin, soot when they have cooled. In thin air they fly further, do not rise and are gone
//    sooner; in a vacuum there is no fire that lasts and no smoke, only a pale cloud that widens and fades.
//  - Pieces are instances moved in closed form from their age, so they stand still when the flight does.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import type {FxParticles} from './fx-particles.js';
import {particleSpawn} from './fx-particles.js';
import type {RenderTier} from './render-quality.js';

/** Radius (m) of the fire of `fuel` kg at its largest: the cloud of the real thing, on the small side. */
export const fireRadius = (fuel: number): number => Math.min(38, 1.2 + 1.45 * Math.cbrt(Math.max(0, fuel)));
/** Seconds for which it burns. */
export const fireSeconds = (fuel: number): number => Math.min(3.4, 0.8 + 0.1 * Math.cbrt(Math.max(0, fuel)));

const COUNT: Record<RenderTier, {fire: number; sparks: number; pieces: number; pool: number; trail: number}> =
  {
    low: {fire: 11, sparks: 14, pieces: 7, pool: 42, trail: 0},
    medium: {fire: 20, sparks: 30, pieces: 13, pool: 96, trail: 16},
    high: {fire: 42, sparks: 60, pieces: 22, pool: 180, trail: 28}
  };
const random = (from: number, to: number) => from + (to - from) * Math.random();
const anywhere = (v: T.Vector3): T.Vector3 => {
  const y = random(-1, 1),
    a = random(0, 2 * Math.PI),
    r = Math.sqrt(1 - y * y);
  return v.set(r * Math.cos(a), y, r * Math.sin(a));
};
/** One failure as it is to be shown. Positions in the scene (m), velocities against the air (m/s). */
export interface Burst {
  at: T.Vector3;
  velocity: T.Vector3;
  /** Propellant that burns (kg); 0: the part only breaks. */
  fuel: number;
  /** Half the greatest measure of the part, and its radius (m). */
  reach: number;
  girth: number;
  /** Density of the air there against sea level. */
  thick: number;
  up: T.Vector3;
  /** Height over the ground (m). */
  height: number;
  /** The craft's colours, the most common first (linear). */
  colors: readonly T.Color[];
  /** 1 for a fire by itself, less for one among many at once: they share what the phone can draw. */
  share: number;
}
const spawn = particleSpawn(),
  way = new T.Vector3(),
  side = new T.Vector3();
/** Fire, smoke, sparks and dust. */
export function burstPuffs(particles: FxParticles, tier: RenderTier, b: Burst): void {
  const count = COUNT[tier],
    air = Math.min(1, b.thick) ** 0.4,
    R = b.fuel > 0 ? fireRadius(b.fuel) : Math.min(3, 0.5 + 0.6 * b.reach),
    burn = fireSeconds(b.fuel),
    share = Math.sqrt(b.share);
  spawn.age = 0;
  if (b.fuel > 0) {
    // The flash itself: one or two pictures long.
    spawn.position.copy(b.at);
    spawn.velocity.copy(b.velocity);
    spawn.drag = 0.4;
    spawn.size = R * 0.55;
    spawn.endSize = R * 1.1;
    spawn.life = 0.09;
    spawn.color = [0, 0, 0];
    spawn.opacity = 0;
    spawn.glow = [40, 29, 15];
    spawn.cooling = 42;
    spawn.stretch = spawn.buoyancy = spawn.erosion = spawn.fire = 0;
    particles.spawn(spawn);
  }
  const drag = 0.3 + 2.3 * air,
    spread = R * (drag + 2.6 * (1 - air)),
    burning = b.thick > 0.003;
  const puffs = Math.round((b.fuel > 0 ? count.fire : burning ? count.fire * 0.16 : 0) * share);
  for (let i = 0; i < puffs; i++) {
    anywhere(way);
    // Most of it in the shell, some left in the middle; the first are the largest.
    const least = burning ? 0.12 : 0.7,
      out = least + (1 - least) * Math.cbrt((i + 0.5) / puffs),
      heart = 1 - out;
    spawn.position.copy(b.at).addScaledVector(way, Math.min(b.reach, R * 0.3) * out);
    spawn.velocity.copy(b.velocity).addScaledVector(way, spread * out * random(0.7, 1.1));
    spawn.drag = drag * random(0.85, 1.2);
    spawn.size = R * random(0.13, 0.2);
    spawn.stretch = 0;
    if (burning) {
      spawn.endSize = R * random(0.44, 0.7) * (1 + 0.8 * (1 - air));
      spawn.life = (random(3.2, 6.4) + 0.05 * R) * (0.3 + 0.7 * air);
      const soot = b.fuel > 0 ? random(0.09, 0.2) : random(0.42, 0.55);
      spawn.color = [soot, soot * 0.95, soot * 0.9];
      spawn.opacity = (b.fuel > 0 ? 0.95 : 0.5) * (0.35 + 0.65 * air);
      spawn.glow = [0, 0, 0];
      spawn.fire = b.fuel > 0 ? random(1, 1.25) + 0.25 * heart : 0;
      spawn.cooling = (1.55 / burn) * random(0.75, 1.5) * (1 + 1.2 * (1 - air));
      spawn.buoyancy = air * Math.sqrt(9.8 * R) * random(0.12, 0.42);
      spawn.erosion = 0.25 * (1 - air);
    } else {
      // No air: what was in the tank flies apart and is gone.
      spawn.velocity.addScaledVector(way, R * random(1.5, 4));
      spawn.drag = 0.05;
      spawn.size = R * random(0.5, 0.7);
      spawn.endSize = R * random(3.4, 5);
      spawn.life = random(0.7, 1.5);
      spawn.color = [0.9, 0.93, 1];
      spawn.opacity = 0.075;
      spawn.glow = [1, 0.62, 0.34];
      spawn.fire = 0;
      spawn.cooling = 6;
      spawn.buoyancy = 0;
      spawn.erosion = 0;
    }
    particles.spawn(spawn);
  }
  // Sparks: thin, uneven, soon gone.
  const sparks = Math.round(count.sparks * share * (b.fuel > 0 ? 1 : 0.35));
  for (let i = 0; i < sparks; i++) {
    const speed = (b.fuel > 0 ? 14 + 3.2 * R : 9) * random(0.35, 1.5) ** 1.6;
    spawn.position.copy(b.at);
    spawn.velocity.copy(b.velocity).addScaledVector(anywhere(way), speed);
    spawn.drag = 0.15 + air * random(0.6, 1.8);
    spawn.size = random(0.02, 0.05) * (1 + 0.09 * R);
    spawn.endSize = spawn.size * 0.35;
    spawn.life = random(0.25, 1) ** 1.5 * (b.fuel > 0 ? 1.8 : 1);
    spawn.color = [0, 0, 0];
    spawn.opacity = 0;
    spawn.glow = [15, random(5, 9), random(1, 3)];
    spawn.cooling = 1.6 / spawn.life;
    spawn.stretch = 60;
    spawn.fire = -1;
    spawn.erosion = 0;
    spawn.buoyancy = -random(0.5, 5);
    particles.spawn(spawn);
  }
  // Close to the ground the blast sweeps the dust outward in a ring.
  if (b.fuel > 0 && b.height < 1.6 * R) {
    const near = 1 - Math.max(0, b.height) / (1.6 * R),
      ring = Math.round(count.fire * 0.55 * share * near);
    way.set(1, 0, 0).cross(b.up);
    if (way.lengthSq() < 1e-3) way.set(0, 0, 1).cross(b.up);
    way.normalize();
    for (let i = 0; i < ring; i++) {
      side.copy(way).applyAxisAngle(b.up, ((i + Math.random()) / ring) * 2 * Math.PI);
      spawn.position
        .copy(b.at)
        .addScaledVector(b.up, 0.4 - b.height)
        .addScaledVector(side, 0.3 * R);
      spawn.velocity
        .copy(side)
        .multiplyScalar(R * random(2.2, 3.6))
        .addScaledVector(b.up, random(0.5, 3));
      spawn.drag = 0.4 + 1.9 * air;
      spawn.size = R * 0.09;
      spawn.endSize = R * random(0.26, 0.44);
      spawn.life = random(2.2, 4.5);
      spawn.color = [0.5, 0.45, 0.38];
      spawn.opacity = 0.55;
      spawn.glow = [0, 0, 0];
      spawn.cooling = spawn.stretch = spawn.fire = spawn.erosion = 0;
      spawn.buoyancy = random(0.1, 0.6);
      particles.spawn(spawn);
    }
  }
}

/** Strength of the light of a fire at an age (s), in candela for the scene's one lamp. */
export function fireLight(fuel: number, age: number): number {
  if (!(fuel > 0) || age < 0) return 0;
  const R = fireRadius(fuel);
  return (
    Math.min(160, R * R) * (95 * Math.exp(-age / 0.035) + 9 * Math.exp((-2.4 * age) / fireSeconds(fuel)))
  );
}

interface Piece {
  /** Where it was torn off, against `origin`; its way through the air. */
  from: T.Vector3;
  velocity: T.Vector3;
  drag: number;
  spin: T.Vector3;
  rate: number;
  turn: T.Quaternion;
  size: T.Vector3;
  color: T.Color;
  born: number;
  life: number;
  /** Seconds it burns and trails smoke. */
  burns: number;
  trail: number;
  up: T.Vector3;
  gravity: number;
  /** Height of `from` over the ground. */
  height: number;
}
/** Pieces of skin, rings and struts. */
export class BurstPieces {
  readonly group = new T.Group();
  private readonly origin = new T.Vector3();
  private readonly kinds: {mesh: T.InstancedMesh; pieces: Piece[]; hot: T.InstancedBufferAttribute}[];
  private readonly tier: RenderTier;
  private time = 0;
  constructor(tier: RenderTier) {
    this.tier = tier;
    const pool = COUNT[tier].pool,
      material = new T.MeshStandardMaterial({roughness: 0.55, metalness: 0.15, side: T.DoubleSide});
    material.onBeforeCompile = shader => {
      shader.vertexShader =
        'attribute float hot;varying float vHot;varying vec3 vTorn;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvHot=hot;vTorn=position;'
        );
      shader.fragmentShader =
        'varying float vHot;varying vec3 vTorn;\n' +
        shader.fragmentShader
          // Inside is bare metal; the torn edge and patches of the paint are scorched.
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float scorch=.5+.5*sin(vTorn.x*3.7+2.3*sin(vTorn.y*3.1+vTorn.x*2.3))*cos(vTorn.y*4.3-vTorn.z*2.9);
            scorch=max(scorch,smoothstep(.45,.72,abs(vTorn.y)+.25*scorch));
            if(!gl_FrontFacing)diffuseColor.rgb=vec3(.34,.33,.31);
            diffuseColor.rgb*=mix(1.,.13,smoothstep(.62,1.,scorch));`
          )
          .replace(
            '#include <emissivemap_fragment>',
            '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vec3(1.9,.36,.05)*vHot*vHot*(.15+scorch);'
          );
    };
    this.kinds = [plate(), ring(), strut()].map((geometry, k) => {
      const count = Math.ceil(pool * [0.6, 0.18, 0.22][k]),
        mesh = new T.InstancedMesh(geometry, material, count),
        hot = new T.InstancedBufferAttribute(new Float32Array(count), 1);
      geometry.setAttribute('hot', hot);
      // (Its colours are there from the start: a program without them would be another one, compiled in the blast.)
      mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.userData.sharedAsset = true;
      this.group.add(mesh);
      return {mesh, pieces: [], hot};
    });
    this.group.name = 'burst pieces';
  }
  /** How many are in the air or on the ground. */
  get count(): number {
    return this.kinds.reduce((sum, k) => sum + k.pieces.length, 0);
  }
  /** `gravity`: m/s² there. */
  add(b: Burst, gravity: number): void {
    const count = COUNT[this.tier],
      R = b.fuel > 0 ? fireRadius(b.fuel) : 3,
      n = Math.round(count.pieces * Math.sqrt(b.share) * (b.fuel > 0 ? 1 : 0.4)),
      air = Math.min(1, b.thick) ** 0.5;
    if (!this.count) this.origin.copy(b.at);
    for (let i = 0; i < n; i++) {
      const kind = this.kinds[i % 5 === 4 ? 1 : i % 5 === 2 ? 2 : 0];
      if (kind.pieces.length >= kind.mesh.instanceMatrix.count) kind.pieces.shift();
      const ringed = kind === this.kinds[1],
        wide = ringed ? b.girth * random(0.85, 1) : Math.min(2.6, b.girth * random(0.35, 0.95) + 0.12),
        color = b.colors[Math.random() < 0.62 ? 0 : Math.floor(Math.random() * b.colors.length)];
      anywhere(way);
      kind.pieces.push({
        from: b.at
          .clone()
          .sub(this.origin)
          .addScaledVector(way, b.girth * 0.8),
        velocity: b.velocity.clone().addScaledVector(way, (b.fuel > 0 ? 6 + 1.5 * R : 4) * random(0.4, 1.5)),
        // Light sheets are stopped by the air, rings and struts fly on.
        drag: air * (ringed ? random(0.12, 0.25) : random(0.2, 0.7)),
        spin: anywhere(new T.Vector3()),
        rate: random(2, 11) / Math.sqrt(0.5 + wide),
        turn: new T.Quaternion().setFromAxisAngle(anywhere(side), random(0, Math.PI)),
        size: ringed
          ? new T.Vector3(wide, wide, wide)
          : new T.Vector3(wide, wide * random(0.5, 1.5), wide * random(0.6, 1)),
        color: color.clone(),
        born: this.time,
        life: random(6, 11),
        burns: b.fuel > 0 && b.thick > 0.01 && i % 3 === 0 ? random(0.9, 2.6) : 0,
        trail: 0,
        up: b.up.clone(),
        gravity,
        height: b.height + way.dot(b.up) * b.girth * 0.8
      });
    }
  }
  /** Moves them `dt` seconds on; those that burn leave fire and smoke in `particles`. `air`: velocity of the air. */
  update(dt: number, air: T.Vector3, particles: FxParticles | null): void {
    this.time += dt;
    this.origin.addScaledVector(air, dt);
    this.group.position.copy(this.origin);
    const count = COUNT[this.tier];
    for (const {mesh, pieces, hot} of this.kinds) {
      for (let i = pieces.length - 1; i >= 0; i--)
        if (this.time - pieces[i].born >= pieces[i].life) pieces.splice(i, 1);
      pieces.forEach((p, i) => {
        const age = this.time - p.born,
          fallen = this.place(p, age, at);
        turned.setFromAxisAngle(p.spin, p.rate * fallen).multiply(p.turn);
        scaled.copy(p.size).multiplyScalar(Math.min(1, (p.life - age) / 0.6));
        mesh.setMatrixAt(i, matrix.compose(at, turned, scaled));
        mesh.setColorAt(i, p.color);
        hot.setX(i, Math.max(0, 1 - age / (p.burns ? p.burns + 0.8 : 0.7)));
        if (!particles || dt <= 0 || age > p.burns || !count.trail) return;
        p.trail += count.trail * dt;
        for (; p.trail >= 1; p.trail--) {
          const back = Math.random() * dt,
            left = 1 - age / p.burns;
          this.place(p, Math.max(0, age - back), at);
          spawn.position.copy(this.origin).add(at);
          spawn.velocity.copy(p.velocity).multiplyScalar(0.12 * Math.exp(-p.drag * age));
          spawn.drag = 2;
          spawn.size = p.size.x * random(0.22, 0.34);
          spawn.endSize = p.size.x * random(0.9, 1.7) + 0.25;
          spawn.life = random(0.8, 1.7);
          spawn.color = [0.15, 0.14, 0.13];
          spawn.opacity = 0.6 * (0.4 + 0.6 * left);
          spawn.glow = [0, 0, 0];
          spawn.fire = 0.35 + 0.75 * left;
          spawn.cooling = 3.4;
          spawn.stretch = 0;
          spawn.buoyancy = random(0.3, 1.5);
          spawn.erosion = 0;
          spawn.age = back;
          particles.spawn(spawn);
          spawn.age = 0;
        }
      });
      mesh.count = pieces.length;
      if (!pieces.length) continue;
      mesh.instanceMatrix.needsUpdate = true;
      hot.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  /** Where a piece is at an age, against `origin`; how long it has been turning (it lies still on the ground). */
  private place(p: Piece, age: number, out: T.Vector3): number {
    const k = Math.max(1e-3, p.drag),
      slowed = (1 - Math.exp(-k * age)) / k;
    // (Falling against the same drag: it ends at a steady speed.)
    const drop = (p.gravity * (age - slowed)) / k;
    out.copy(p.from).addScaledVector(p.velocity, slowed).addScaledVector(p.up, -drop);
    const height = p.height + p.velocity.dot(p.up) * slowed - drop;
    if (height > 0.05) return age;
    out.addScaledVector(p.up, 0.05 - height);
    // Time of landing, near enough to stop its turning by.
    let from = 0,
      to = age;
    for (let i = 0; i < 12; i++) {
      const t = (from + to) / 2,
        s = (1 - Math.exp(-k * t)) / k;
      if (p.height + p.velocity.dot(p.up) * s - (p.gravity * (t - s)) / k > 0.05) from = t;
      else to = t;
    }
    // (It slides no further than it had come.)
    const s = (1 - Math.exp(-k * to)) / k;
    out.addScaledVector(p.velocity, s - slowed).addScaledVector(p.up, -p.velocity.dot(p.up) * (s - slowed));
    return to;
  }
  clear(): void {
    for (const {mesh, pieces} of this.kinds) {
      pieces.length = 0;
      mesh.count = 0;
    }
  }
}
const at = new T.Vector3(),
  scaled = new T.Vector3(),
  turned = new T.Quaternion(),
  matrix = new T.Matrix4();

/** A torn sheet of skin, curved round one axis, its edge ragged; a metre and a half across at size 1. */
function plate(): T.BufferGeometry {
  const g = new T.PlaneGeometry(1.5, 1.2, 5, 4),
    p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      rim = Math.abs(x) > 0.7 || Math.abs(y) > 0.55,
      tear = rim ? 0.2 * Math.sin(i * 12.9) : 0;
    p.setXYZ(
      i,
      Math.sin(x * 1.1) * (0.9 + tear),
      y + tear * 0.8,
      Math.cos(x * 1.1) - 0.75 + 0.14 * Math.sin(y * 4 + x * 3)
    );
  }
  g.computeVertexNormals();
  return g;
}
/** A piece of a frame ring, 110 degrees of it, radius 1. */
function ring(): T.BufferGeometry {
  return new T.TorusGeometry(1, 0.055, 4, 9, 1.9).translate(-0.55, -0.6, 0);
}
/** A bent strut or pipe. */
function strut(): T.BufferGeometry {
  const g = new T.CylinderGeometry(0.06, 0.05, 1.6, 5, 4, true),
    p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + 0.16 * p.getY(i) ** 2 - 0.05);
  g.computeVertexNormals();
  return g;
}

/** Seconds the front of a shock is to be seen. */
const SHOCK = 0.32;
/** The front of the shock: a thin shell of haze that runs off faster than anything else, in thick air only. */
export class Shock {
  readonly mesh: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private age = Infinity;
  /** Drawn too small to see for the first pictures: its program is compiled before anything blows up. */
  private unseen = 3;
  private strength = 0;
  private start = 1;
  constructor() {
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.FrontSide,
      ...ADDED_LIGHT,
      uniforms: {uStrength: {value: 0}},
      vertexShader: `varying vec3 vN;varying vec3 vV;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=-mv.xyz;gl_Position=projectionMatrix*mv;
      #include <logdepthbuf_vertex>
      }`,
      fragmentShader: `uniform float uStrength;varying vec3 vN;varying vec3 vV;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main(){
      #include <logdepthbuf_fragment>
      float rim=1.-abs(dot(normalize(vN),normalize(vV)));
      gl_FragColor=vec4(vec3(.8,.9,1.)*uStrength*(pow(rim,7.)+.04),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`
    });
    this.mesh = new T.Mesh(new T.SphereGeometry(1, 40, 20), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }
  fire(b: Burst): void {
    const strength = Math.min(1, b.thick * 1.6) * Math.min(1, fireRadius(b.fuel) / 10);
    // (A smaller one does not take the place of a larger that still runs.)
    if (!(b.fuel > 0) || strength < 0.08 || (this.age < SHOCK && this.start > fireRadius(b.fuel))) return;
    this.age = 0;
    this.strength = strength;
    this.start = fireRadius(b.fuel);
    this.mesh.position.copy(b.at);
  }
  update(dt: number, air: T.Vector3): void {
    if (this.age >= SHOCK) {
      this.mesh.visible = this.unseen > 0;
      this.mesh.scale.setScalar(1e-3);
      if (this.unseen > 0) this.unseen--;
      return;
    }
    this.mesh.position.addScaledVector(air, dt);
    this.mesh.visible = true;
    this.mesh.scale.setScalar(0.35 * this.start + 360 * this.age);
    this.mesh.material.uniforms.uStrength.value = 0.3 * this.strength * (1 - this.age / SHOCK) ** 1.5;
    this.age += dt;
  }
  clear(): void {
    this.age = Infinity;
    this.mesh.visible = false;
  }
}
