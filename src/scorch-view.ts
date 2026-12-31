// Shows on the space centre what grains that went off have done to it (scorch.ts): at the flash what the light burns, when the
// wave is there what it throws down. All of it follows from the scars of the flight that is looked at and from its clock, so
// that going back, loading and a new flight need nothing told; without a scar nothing here is touched, or made.
//  - Buildings, tower, tank, runway: the same models in a second material, burnt, bent, broken off, with the panels out of
//    their frames. Nothing of them is solid for a craft, before or after. On `low` they sink away instead, or stay, blackened.
//  - Trees: their own instances, laid down away from it, blackened, or gone.
//  - Lamps, masts and turf go out with what carries them; the ground is burnt by its own shader (scorch-ground.ts).
import * as T from 'three';
import type {Flight} from './core.js';
import {PLANET} from './planet.js';
import {LIGHT, WAVE, footOf, harmNear, reachOf, scarsOf, waveAfter, type Scar} from './scorch.js';
import {SCARS, scorchFeet, scorchUniforms} from './scorch-ground.js';
import {siteLamps} from './launchpad-scenery.js';
import type {RenderTier} from './render-quality.js';
import {sceneryNoise} from './scenery-materials.js';

const smooth = T.MathUtils.smoothstep,
  clamp = T.MathUtils.clamp;
/** Seconds that a building takes to come down, and a tree. */
const FALLS = 1.6,
  TREE_FALLS = 1.1;

/** What has come to a place by a moment: the most light, and the most of the waves that are there; how long since (s). */
interface Harm {
  light: number;
  pressure: number;
  since: number;
  /** The one that did it, and how far its foot is. */
  scar: Scar | null;
}
const feet = new WeakMap<Scar, T.Vector3>();
/** Its foot, the same object every time: asked for by every tree. */
function under(scar: Scar): T.Vector3 {
  let foot = feet.get(scar);
  if (!foot) feet.set(scar, (foot = footOf(scar)));
  return foot;
}
function harmOf(scars: readonly Scar[], place: T.Vector3, time: number): Harm {
  const harm: Harm = {light: 0, pressure: 0, since: Infinity, scar: null};
  let most = -1;
  for (const scar of scars) {
    if (time < scar.time) continue;
    const away = under(scar).distanceTo(place),
      there = harmNear(scar, away),
      since = time - scar.time - waveAfter(away);
    harm.light = Math.max(harm.light, there.light);
    if (since > 0 && there.pressure > harm.pressure) [harm.pressure, harm.since] = [there.pressure, since];
    // (By what burns and what breaks, each against its own limit.)
    const weight = there.light / LIGHT.burns + there.pressure / WAVE.breaks;
    if (weight > most) [most, harm.scar] = [weight, scar];
  }
  return harm;
}

const vertexPars = `
uniform vec3 ruAt;      // the place under it, in the model's axes
uniform vec4 ruBent;    // lean (per m of height, at the top), height of the whole, how much of it stands, panels gone
uniform float ruFoot;   // height of the ground
`,
  // Steel goes over away from it, the more the higher; and no two posts alike.
  vertexBent = `
if(ruBent.x>0.){
  float ruHigh=max(vScPos.y-ruFoot,0.)/max(ruBent.y,1.);
  vec2 ruAway=normalize(vScPos.xz-ruAt.xz+1e-3);
  float ruOwn=.6+.4*sin(vScPos.x*.31+vScPos.z*.23)+.25*sin(vScPos.y*.42+vScPos.x*.7);
  float ruLean=ruBent.x*ruHigh*ruHigh*ruBent.y*ruOwn;
  transformed.xz+=ruAway*ruLean;
  transformed.y-=min(.45*ruLean*ruHigh,.8*(vScPos.y-ruFoot));
}
`,
  fragmentPars = `
uniform vec3 ruAt;
uniform vec4 ruBent;
uniform float ruFoot;
uniform vec4 ruReach;   // cleared, glass, burnt, singed (m)
uniform float ruLamps;
`,
  fragmentRuin = `
{
  float ruFar=distance(vScPos.xz,ruAt.xz),ruHigh=vScPos.y-ruFoot;
  float ruEdge=ruFar*(1.+.25*(scN(vScPos.xz*.012).r-.5));
  if(ruEdge<ruReach.x)discard;
  float ruTorn=0.;
  if(ruBent.z<1.&&ruHigh>.3){
    // Broken off, higher here and lower there.
    float ruStump=min(ruBent.y*ruBent.z*(.35+1.5*scN(vScPos.xz*.021+.37).a*(.6+.8*scN(vScPos.xz*.17).g)),.84*ruBent.y);
    // (No roof hangs in the air where its walls are gone; and the panels go first where it broke.)
    if(ruHigh>ruStump||scFlat>.5&&ruHigh>.12*ruBent.y&&ruHigh>1.6)discard;
    ruTorn=.6*smoothstep(.45,.9,ruHigh/max(ruStump,.1));
  }
  if(ruBent.w>0.&&ruHigh>.6){
    // The panels are out, what they hung on is left.
    vec2 ruCell=scUv/vec2(5.,3.6),ruIn=min(fract(ruCell),1.-fract(ruCell))*vec2(5.,3.6);
    if(min(ruIn.x,ruIn.y)>.17&&scHash(floor(ruCell)+.5)<ruTorn+ruBent.w*(.55+.9*scN(scUv*.02).a))discard;
  }
  float ruSoot=1.-smoothstep(.72*ruReach.z,ruReach.z+.01,ruEdge),ruSinge=1.-smoothstep(.75*ruReach.w,ruReach.w+.01,ruEdge);
  scC=mix(scC,scC*vec3(.5,.42,.33),ruSinge);
  // (On the side turned away from it paint lives longer.)
  ruSoot*=mix(.7,1.,clamp(.6-dot(scNn.xz,normalize(vScPos.xz-ruAt.xz+1e-3)),0.,1.));
  scC=mix(scC,mix(vec3(.02,.018,.017),vec3(.1,.055,.035),smoothstep(.5,.85,scMid)*.6)*(.6+.8*scFine),ruSoot);
  if(!gl_FrontFacing)scC*=.35;
  scEmit*=ruLamps;scGlow*=ruLamps;
}
diffuseColor.rgb = scC;`;
interface Ruin {
  ruAt: {value: T.Vector3};
  ruBent: {value: T.Vector4};
  ruFoot: {value: number};
  ruReach: {value: T.Vector4};
  ruLamps: {value: number};
}
/** A burnt copy of a material of the scenery: its own drawing, and this over it. All copies share the program. */
function ruined(own: T.MeshStandardMaterial, ruin: Ruin): T.MeshStandardMaterial {
  const copy = own.clone(),
    key = own.customProgramCacheKey();
  copy.side = T.DoubleSide;
  copy.onBeforeCompile = (shader, renderer) => {
    own.onBeforeCompile(shader, renderer);
    Object.assign(shader.uniforms, ruin);
    shader.vertexShader =
      vertexPars +
      shader.vertexShader.replace('#include <project_vertex>', vertexBent + '#include <project_vertex>');
    shader.fragmentShader =
      fragmentPars + shader.fragmentShader.replace('diffuseColor.rgb = scC;', fragmentRuin);
  };
  copy.customProgramCacheKey = () => key + ':ruin';
  return copy;
}

/** A thing that stands there: what it is drawn with, and where it is. */
interface Building {
  mesh: T.Mesh;
  own: T.Material;
  burnt: T.MeshStandardMaterial | null;
  ruin: Ruin;
  /** Its place on home as it turns; that of the whole building it belongs to. */
  place: T.Vector3;
  /** From home as it turns to the axes of its model. */
  toModel: T.Matrix4;
  flat: boolean;
  height: number;
  foot: number;
  casts: boolean;
  scale: number;
}
interface Wood {
  mesh: T.InstancedMesh;
  /** As they grew. */
  matrices: Float32Array;
  colors: Float32Array | null;
  places: T.Vector3[];
  /** The nearest and the farthest of them from each scar (m). */
  spans: [number, number][];
  done: boolean;
  /** Which of the scars the light has already been drawn of. */
  drawn: number;
}
interface Lamps {
  points: T.Points;
  own: Float32Array;
  places: T.Vector3[];
}
interface Site {
  buildings: Building[];
  woods: Wood[];
  lamps: Lamps[];
  pad: T.Vector3;
}

/** Everything of the scene that can be hurt, looked up once a scar is there. */
function survey(site: T.Object3D): Site {
  site.updateWorldMatrix(true, true);
  const back = site.matrixWorld.clone().invert(),
    found: Site = {buildings: [], woods: [], lamps: [], pad: new T.Vector3(0, PLANET.radius, 0)},
    middles = new Map<T.Object3D, {place: T.Vector3; height: number; foot: number}>(),
    placeIn = (o: T.Object3D) => back.clone().multiply(o.matrixWorld);
  /** The building a mesh is of: the launch complex, a facility of the campus; else itself. */
  const wholeOf = (mesh: T.Mesh): T.Object3D => {
    for (let o: T.Object3D | null = mesh; o && o !== site; o = o.parent)
      if (o.name === 'Launch complex 01' || typeof o.userData.facility === 'string') return o;
    return mesh;
  };
  site.traverse(o => {
    if (o instanceof T.InstancedMesh) {
      const to = placeIn(o),
        matrix = new T.Matrix4();
      found.woods.push({
        mesh: o,
        matrices: new Float32Array(o.instanceMatrix.array),
        colors: o.instanceColor ? new Float32Array(o.instanceColor.array) : null,
        places: Array.from({length: o.instanceMatrix.count}, (_, i) => {
          o.getMatrixAt(i, matrix);
          return new T.Vector3().setFromMatrixPosition(matrix).applyMatrix4(to);
        }),
        spans: [],
        done: false,
        drawn: 0
      });
      return;
    }
    if (o instanceof T.Points) {
      const color = o.geometry.getAttribute('lampColor'),
        position = o.geometry.getAttribute('position'),
        to = placeIn(o);
      if (color)
        found.lamps.push({
          points: o,
          own: new Float32Array(color.array),
          places: Array.from({length: position.count}, (_, i) =>
            new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(to)
          )
        });
      return;
    }
    if (!(o instanceof T.Mesh)) return;
    const own: unknown = o.material;
    if (!(own instanceof T.MeshStandardMaterial) || !own.customProgramCacheKey().startsWith('scenery:'))
      return;
    const geometry: unknown = o.geometry;
    if (!(geometry instanceof T.BufferGeometry)) return;
    geometry.boundingBox ?? geometry.computeBoundingBox();
    const box = geometry.boundingBox,
      to = placeIn(o);
    if (!box) return;
    const whole = wholeOf(o);
    let middle = middles.get(whole);
    if (!middle) {
      const all = new T.Box3();
      whole.traverse(m => {
        if (
          !(m instanceof T.Mesh) ||
          m instanceof T.InstancedMesh ||
          !(m.material instanceof T.MeshStandardMaterial)
        )
          return;
        const g: unknown = m.geometry;
        if (!(g instanceof T.BufferGeometry)) return;
        g.boundingBox ?? g.computeBoundingBox();
        if (g.boundingBox && Number.isFinite(g.boundingBox.min.x)) all.union(g.boundingBox);
      });
      const pad = whole.name === 'Launch complex 01',
        centre = pad ? new T.Vector3() : all.getCenter(new T.Vector3()).setY(all.min.y);
      middle = {
        place: centre.applyMatrix4(to),
        height: all.max.y - Math.max(all.min.y, pad ? 0 : all.min.y),
        foot: pad ? 0 : Math.max(all.min.y, Math.min(1, all.max.y))
      };
      middles.set(whole, middle);
    }
    found.buildings.push({
      mesh: o,
      own,
      burnt: null,
      ruin: {
        ruAt: {value: new T.Vector3()},
        ruBent: {value: new T.Vector4(0, 1, 1, 0)},
        ruFoot: {value: middle.foot},
        ruReach: {value: new T.Vector4()},
        ruLamps: {value: 1}
      },
      place: middle.place,
      toModel: to.clone().invert(),
      flat: box.max.y - middle.foot < 1.6,
      height: middle.height,
      foot: middle.foot,
      casts: o.castShadow,
      scale: o.scale.y
    });
  });
  return found;
}

/** Shows the scars on one site; one for the world of the flights. */
export class ScorchView {
  private site: Site | null = null;
  private shown: readonly Scar[] = [];
  private last = -Infinity;
  private settled = false;
  private warmed = false;
  constructor(
    private readonly root: T.Object3D,
    private readonly tier: RenderTier,
    /** Makes the programs of what is about to be drawn, away from the picture. */
    private readonly ready: (objects: readonly T.Object3D[]) => Promise<unknown>,
    /** The ground takes the marks, or is done with them; and what draws it so, to be made ready. */
    private readonly land: {burn(burnt: boolean): void; ahead(): readonly T.Object3D[]}
  ) {}
  /** Once a frame. `dangerous`: there are grains aboard, and the centre is near enough for them to matter. */
  update(flight: Flight | null, dangerous: boolean): void {
    const scars = flight ? scarsOf(flight) : [];
    if (!scars.length) {
      if (this.shown.length) this.mend();
      else if (dangerous) this.warm();
      return;
    }
    const time = flight?.universalTime ?? 0;
    if (scars !== this.shown || time < this.last) {
      if (this.shown.length) this.mend();
      this.shown = scars;
      this.land.burn(true);
      this.settled = false;
      this.site ??= survey(this.root);
      const {site} = this;
      for (const wood of site.woods) {
        wood.done = false;
        wood.drawn = 0;
        wood.spans = scars.map(scar => {
          const foot = footOf(scar),
            far = wood.places.map(p => p.distanceTo(foot));
          return [Math.min(...far), Math.max(...far)];
        });
      }
    }
    this.ground(scars, time);
    if (!this.settled) this.standing(scars, time);
    this.last = time;
  }
  /** The programs of the burnt materials, before they are needed: the first flash is not the moment to link them. */
  private warm(): void {
    if (this.warmed) return;
    this.warmed = true;
    this.site ??= survey(this.root);
    if (this.tier === 'low') {
      void this.ready(this.land.ahead());
      return;
    }
    const {buildings} = this.site,
      keys = new Set<string>(),
      stand = buildings.flatMap(b => {
        const burnt = this.burntOf(b);
        if (!burnt || keys.has(burnt.customProgramCacheKey())) return [];
        keys.add(burnt.customProgramCacheKey());
        const mesh = new T.Mesh(b.mesh.geometry, burnt);
        mesh.receiveShadow = b.mesh.receiveShadow;
        return [mesh];
      });
    void this.ready([...stand, ...this.land.ahead()]);
  }
  private burntOf(b: Building): T.MeshStandardMaterial | null {
    if (!b.burnt && b.own instanceof T.MeshStandardMaterial) b.burnt = ruined(b.own, b.ruin);
    return b.burnt;
  }
  private ground(scars: readonly Scar[], time: number): void {
    const there = scars.filter(s => time >= s.time).slice(0, SCARS),
      u = scorchUniforms;
    u.scorchCount.value = scorchFeet.length = there.length;
    for (const [i, scar] of there.entries()) {
      const reach = reachOf(scar),
        age = time - scar.time,
        // The wave has come so far.
        front = 340 * age,
        foot = footOf(scar),
        // (The bowl is dug by the time the fire over it goes out.)
        bowl = reach.crater * smooth(age, 0, 3);
      scorchFeet[i] = {at: foot, bowl};
      u.scorchReach.value[i].set(Math.min(reach.clears, front), reach.glass, reach.burns, reach.singes);
      u.scorchMore.value[i].set(Math.min(reach.breaks, front), Math.exp(-age / 40), 0, 0);
      if (foot.y > 0) u.scorchSite.value[i].set(foot.x, foot.z, Math.max(reach.burns, 0), reach.singes);
      else u.scorchSite.value[i].set(0, 1e7, 0, 0);
    }
  }
  private standing(scars: readonly Scar[], time: number): void {
    const {site} = this;
    if (!site) return;
    let busy = scars.some(s => time < s.time);
    for (const b of site.buildings) {
      const harm = harmOf(scars, b.place, time),
        {scar} = harm;
      if (!scar) continue;
      // (Still to come?)
      busy ||= scars.some(s => {
        const away = footOf(s).distanceTo(b.place);
        return harmNear(s, away).pressure > WAVE.rattles && time < s.time + waveAfter(away) + FALLS;
      });
      this.hurt(b, harm, scar);
    }
    for (const wood of site.woods) if (this.fell(wood, scars, time)) busy = true;
    for (const {points, own, places} of site.lamps) {
      const color = points.geometry.getAttribute('lampColor');
      let changed = false;
      for (const [i, place] of places.entries()) {
        const {pressure, light} = harmOf(scars, place, time),
          on = pressure > WAVE.rattles || light > 3 * LIGHT.burns ? 0 : 1;
        for (let k = 0; k < 3; k++) {
          const v = own[i * 3 + k] * on;
          if (color.getComponent(i, k) !== v) {
            color.setComponent(i, k, v);
            changed = true;
          }
        }
      }
      if (changed) color.needsUpdate = true;
    }
    const pad = harmOf(scars, site.pad, time);
    siteLamps.pad = pad.pressure > WAVE.rattles || pad.light > 3 * LIGHT.burns ? 0 : 1;
    siteLamps.remote = places => {
      const at = places[0].clone().add(site.pad),
        h = harmOf(scars, at, this.last);
      return !(h.pressure > WAVE.rattles);
    };
    this.settled = !busy;
  }
  private hurt(b: Building, {light, pressure, since}: Harm, scar: Scar): void {
    const {mesh, ruin} = b,
      fallen = Number.isFinite(since) ? smooth(since, 0, FALLS) : 0,
      // Between the first panel and the last post, by the logarithm of the pressure.
      broken =
        pressure > 0
          ? clamp(Math.log(pressure / WAVE.breaks) / Math.log(WAVE.clears / WAVE.breaks), 0, 1)
          : 0,
      rattled =
        pressure > 0
          ? clamp(Math.log(pressure / WAVE.rattles) / Math.log(WAVE.breaks / WAVE.rattles), 0, 1)
          : 0,
      gone = pressure > WAVE.clears && !b.flat,
      down = !b.flat && pressure > WAVE.breaks;
    if (!(rattled > 0) && light < LIGHT.singes) return;
    if (this.tier === 'low') {
      // It sinks down in its dust; what stands is only darker.
      if (!b.flat && down) {
        mesh.scale.y = b.scale * Math.max(0.02, 1 - fallen * (gone ? 1 : 0.82 + 0.15 * broken));
        mesh.visible = !(gone && fallen >= 1);
      }
      if (b.flat && pressure > WAVE.clears) mesh.visible = false;
      if (light > LIGHT.burns && b.own instanceof T.MeshStandardMaterial) {
        if (!b.burnt) {
          // (The same program: only its colour is another.)
          const {own} = b;
          b.burnt = own.clone();
          b.burnt.onBeforeCompile = own.onBeforeCompile;
          b.burnt.customProgramCacheKey = own.customProgramCacheKey;
          b.burnt.color.multiplyScalar(0.12);
          b.burnt.emissive.setScalar(0);
        }
        mesh.material = b.burnt;
      }
      return;
    }
    const burnt = this.burntOf(b),
      reach = reachOf(scar);
    if (!burnt) return;
    ruin.ruAt.value.copy(footOf(scar)).applyMatrix4(b.toModel);
    ruin.ruReach.value.set(Number.isFinite(since) ? reach.clears : 0, reach.glass, reach.burns, reach.singes);
    ruin.ruLamps.value = pressure > WAVE.rattles || light > 3 * LIGHT.burns ? 0 : 1;
    if (b.flat) ruin.ruBent.value.set(0, 1, 1, 0);
    else
      ruin.ruBent.value.set(
        fallen * (0.03 * rattled + 0.5 * broken + (down ? 0.12 : 0)),
        Math.max(1, b.height),
        // (At the last nothing is left over the ground.)
        T.MathUtils.lerp(1.6, gone ? 0 : down ? T.MathUtils.lerp(0.75, 0.08, broken) : 1.6, fallen),
        fallen * (rattled < 0.05 ? 0 : 0.15 + 0.8 * rattled)
      );
    mesh.material = burnt;
    // (The shadow would be that of the whole.)
    mesh.castShadow = b.casts && !down;
    mesh.visible = !(gone && fallen >= 1);
  }
  /** Lays down what the wave has reached of a wood; whether there is more to come. */
  private fell(wood: Wood, scars: readonly Scar[], time: number): boolean {
    if (wood.done) return false;
    const {mesh, matrices, colors, places, spans} = wood;
    let more = false,
      falling = false;
    // (In fast time a wave may be past between two pictures.)
    const passed = Math.max(0, time - this.last);
    for (const [k, scar] of scars.entries()) {
      const [near, far] = spans[k],
        age = time - scar.time,
        {fells} = reachOf(scar);
      if (near > fells) {
        if (age < 0) more = true;
        continue;
      }
      if (age < waveAfter(Math.min(far, fells)) + TREE_FALLS + 0.2) more = true;
      if (age > waveAfter(near)) falling = true;
    }
    const lit = scars.filter(s => time >= s.time).length,
      flash = lit > wood.drawn;
    wood.drawn = lit;
    wood.done = !more;
    if (!flash && !falling) return more;
    const matrix = new T.Matrix4(),
      own = new T.Matrix4(),
      at = new T.Vector3(),
      turn = new T.Quaternion(),
      size = new T.Vector3(),
      way = new T.Vector3(),
      over = new T.Vector3(),
      lay = new T.Quaternion(),
      color = new T.Color(),
      soot = new T.Color(),
      up = new T.Vector3(0, 1, 0),
      to = mesh.matrixWorld.clone().premultiply(this.root.matrixWorld.clone().invert()).invert();
    for (const [i, place] of places.entries()) {
      const {light, pressure, since, scar} = harmOf(scars, place, time);
      // (At the flash all of them; then those that the wave is with just now.)
      if (!scar || (!flash && !(since < TREE_FALLS + 0.3 + passed))) continue;
      own.fromArray(matrices, i * 16);
      own.decompose(at, turn, size);
      // Its own dice, always the same.
      const dice = Math.abs(Math.sin(at.x * 12.9898 + at.z * 78.233) * 43758.5453) % 1,
        burnt = light > LIGHT.burns ? 1 : 0,
        singed = smooth(light, LIGHT.singes, LIGHT.burns);
      let falls = 0;
      if (pressure > WAVE.breaks) falls = 1;
      else if (pressure > WAVE.fells && dice < 0.15 + 0.85 * smooth(pressure, WAVE.fells, WAVE.breaks))
        falls = 1;
      const fallen = falls ? smooth(since, 0, TREE_FALLS) : 0;
      if (pressure > 0.6 * WAVE.clears || light > 0.6 * LIGHT.glass) size.setScalar(0);
      else if (falls) {
        // Snapped off, or by the roots: it lies away from it, a few askew.
        const stump = pressure > 2.5 * WAVE.breaks && dice < 0.6;
        way.copy(under(scar)).applyMatrix4(to).sub(at).setY(0).normalize().negate();
        way.applyAxisAngle(up, (dice - 0.5) * 0.7);
        over.crossVectors(up, way).normalize();
        if (stump) size.multiplyScalar(1 - 0.75 * fallen);
        else {
          lay.setFromAxisAngle(over, fallen * (1.44 + 0.1 * dice));
          turn.premultiply(lay);
        }
        size.x *= 1 - 0.45 * fallen;
        size.z *= 1 - 0.45 * fallen;
      }
      if (burnt) {
        size.x *= 0.72;
        size.z *= 0.72;
      }
      mesh.setMatrixAt(i, matrix.compose(at, turn, size));
      if (colors) {
        color.fromArray(colors, i * 3);
        soot.setRGB(0.42, 0.27, 0.12);
        color.lerp(soot, 0.8 * singed);
        if (burnt) color.setRGB(0.07, 0.06, 0.055).multiplyScalar(0.7 + 0.6 * dice);
        mesh.setColorAt(i, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return more;
  }
  /** Everything as it was built. */
  private mend(): void {
    this.shown = [];
    this.land.burn(false);
    this.last = -Infinity;
    this.settled = false;
    scorchUniforms.scorchCount.value = scorchFeet.length = 0;
    siteLamps.pad = 1;
    siteLamps.remote = null;
    for (const b of this.site?.buildings ?? []) {
      b.mesh.material = b.own;
      b.mesh.visible = true;
      b.mesh.castShadow = b.casts;
      b.mesh.scale.y = b.scale;
    }
    for (const {mesh, matrices, colors} of this.site?.woods ?? []) {
      mesh.instanceMatrix.array.set(matrices);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor && colors) {
        mesh.instanceColor.array.set(colors);
        mesh.instanceColor.needsUpdate = true;
      }
    }
    for (const {points, own} of this.site?.lamps ?? []) {
      const color = points.geometry.getAttribute('lampColor');
      for (let i = 0; i < own.length; i++) color.setComponent(Math.floor(i / 3), i % 3, own[i]);
      color.needsUpdate = true;
    }
  }
}
