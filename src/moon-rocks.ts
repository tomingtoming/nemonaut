// Loose rocks on the Moon's regolith around the eye: instanced geometry in two round fields, a fine one of
// pebbles and fist-sized stones for the first metres and a coarse one of boulders out to two hundred, so
// the plain has something to measure the craft against. Visual only, like the hills: nothing collides,
// which is why they stay small and draw back from the craft.
//  - Every rock has a fixed place in a tile of the Moon's own axes (which do not turn in the world's
//    frame), wrapped around the eye like the grass (scenery-vegetation.ts): the field follows the camera
//    while the rocks stay put on the ground.
//  - The Moon is millions of metres from the world's origin, so the vertex stage works relative to the
//    eye: the foot of a rock is solved on the sphere from the eye's height, in metres from the eye.
//  - A rock is a block broken off something (broken-stone.ts), lying any way it fell. They lie in clusters, small
//    ones round large ones, with little between; on the ice moon along the great cracks, which threw them up.
//  - A block of ice is blue where it broke, white with frost on what faces up and along its worn edges, and lets
//    some of the sun through.
//  - On a ground that is solid as it is drawn (azuki-ground.ts) every stone is given that ground's height where it
//    lies, worked out here when the field takes it to a new place, and the light of a dusty sky.
//  - A rock is lit in the vertex stage like the ground it lies on (airless: the sun, the sunlit ground's
//    bounce on its shaded faces), with flat faces. Its shadow is the rock itself, drawn a second time flat
//    on the ground along the sun's rays and all but black: a lunar shadow has no fill to speak of, so an
//    opaque one is right and costs no blending.
import * as T from 'three';
import {SUN_LIGHT} from './atmosphere.js';
import {MOON, type Satellite} from './bodies.js';
import {brokenBlock} from './broken-stone.js';
import {DUNES, groundHeight, groundSlope} from './azuki-ground.js';
import {cloudMoment} from './cloud-dome.js';
import {oboroHeight, oboroSlope} from './oboro-ground.js';
import {iceWavesGLSL} from './ice-ground.js';
import {redAirGLSL} from './red-air.js';
import {SUNLIGHT} from './sunlight.js';
import type {RenderTier} from './render-quality.js';
import {noiseTextures} from './sky-noise.js';
import {terrainView} from './terrain-view.js';

/** Period of the eye's wrapped position: every field's tile divides it (the ground tiles' DETAIL_PERIOD). */
const PERIOD = 3200;
/**
 * The two fields: tile width and the field's radius in metres (half a tile), rocks on `high` and on `medium` (most
 * places stay empty: see `lies` in the shader), the range of sizes (half-widths in metres; small ones are by far
 * the most).
 */
const FIELDS = [
  {tile: 50, high: 1050, medium: 480, size: [0.03, 0.3]},
  {tile: 400, high: 1350, medium: 660, size: [0.18, 1.1]}
] as const;
/** Three blocks to a field, by their half-widths: a lump, a slab, a splinter. */
const SHAPES: readonly (readonly [number, number, number])[] = [
  [0.95, 0.72, 0.8],
  [1, 0.42, 0.78],
  [1.1, 0.5, 0.48]
];
const seeded = (seed: number) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};
/**
 * A broken block of unit size with flat faces, and its copy for the shadow in the same buffer (`shade` 1).
 * `rim`: 0 along a face's edges, 1 in its middle.
 */
function rockGeometry(shape: number, cuts: number, count: number, tile: number, seed: number) {
  const positions: number[] = [],
    normals: number[] = [],
    marks: number[] = [],
    random = seeded(seed + 31 * shape + 7),
    put = (p: T.Vector3, n: T.Vector3, shade: number, rim: number) => {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      marks.push(shade, rim);
    };
  const faces = brokenBlock(random, cuts, SHAPES[shape]);
  for (const face of faces) {
    const n = face[1].clone().sub(face[0]).cross(face[2].clone().sub(face[0])).normalize(),
      middle = face.reduce((sum, p) => sum.add(p), new T.Vector3()).divideScalar(face.length);
    for (let i = 1; i + 1 < face.length; i++)
      for (const p of [face[0], face[i], face[i + 1]]) put(p, n, 1, 0);
    face.forEach((p, i) => {
      put(middle, n, 0, 1);
      put(p, n, 0, 0);
      put(face[(i + 1) % face.length], n, 0, 0);
    });
  }
  const geometry = new T.InstancedBufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('mark', new T.Float32BufferAttribute(marks, 2));
  // Places on a jittered grid (no clumps, no rows), in an order that is random: a prefix thins evenly.
  const place = seeded(seed + 977 * shape),
    side = Math.ceil(Math.sqrt(count)),
    cells = Array.from({length: side * side}, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(place() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++)
    seeds.set(
      [
        (((cells[i] % side) + place()) / side) * tile,
        ((Math.floor(cells[i] / side) + place()) / side) * tile,
        place(),
        place()
      ],
      i * 4
    );
  geometry.setAttribute('rock', new T.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  return geometry;
}

/** Where in its field a stone lies from the eye: the shader's own sum, with the eye's place in the tile. */
const wrapped = (place: number, eye: number, tile: number): number => {
  const at = place - eye + tile / 2;
  return at - Math.floor(at / tile) * tile - tile / 2;
};
/** Grounds that are solid as they are drawn: their heights, and what kind of light lies on them (rkBody.z). */
const SOLID: Partial<
  Record<string, {height: typeof groundHeight; slope: typeof groundSlope; light: number}>
> = {
  red: {height: groundHeight, slope: groundSlope, light: 2},
  cloud: {height: oboroHeight, slope: oboroSlope, light: 3}
};
const DUNE_SEA = new T.Vector3(...DUNES);
const UPRIGHT = new T.Quaternion();
const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n));
export type MoonRocks = {
  mesh: T.Group;
  /**
   * Places the fields for this frame: `eye` and `craft` are the camera and the craft from the Moon's
   * centre (world axes, metres), `moon` the one it is and `turned` how it stands. The fields empty out as the
   * eye climbs.
   */
  view(eye: T.Vector3, craft: T.Vector3, moon?: Satellite, turned?: T.Quaternion): void;
};
/**
 * The rock fields for a tier (none on `low`: null). `noiseFrame` takes the body's axes to the frame the Moon's
 * shader looks its noise up in, so a rock takes the albedo of the mare or the highland it lies on.
 */
export function moonRocks(tier: RenderTier, noiseFrame: T.Matrix3): MoonRocks | null {
  if (tier === 'low') return null;
  const uniforms = {
      rkAxes: {value: new T.Matrix3()},
      rkBasis: {value: new T.Matrix3()},
      rkTile: {value: new T.Vector2()},
      rkUp: {value: new T.Vector3(0, 0, 1)},
      rkAlt: {value: 0},
      rkHigh: {value: 0},
      /** Whether the eye stands in the frost of a pole: the shadows lie on white. */
      rkFrost: {value: 0},
      rkLift: {value: new T.Vector3()},
      rkCraft: {value: new T.Vector3()},
      rkEye: {value: new T.Vector3()},
      rkSun: {value: SUNLIGHT},
      rkLook: terrainView.look,
      rkNoise: {value: noiseFrame.clone()},
      rkBody: {value: new T.Vector3()},
      rkAlbedo: {value: new T.Vector2()},
      rkPlains: {value: new T.Vector2()},
      rkTint: {value: new T.Vector3()},
      noiseA: {value: noiseTextures().gradient},
      cloudLamp: cloudMoment.cloudLamp,
      cloudBeam: cloudMoment.cloudBeam
    },
    group = new T.Group(),
    fields: {
      geometry: T.InstancedBufferGeometry;
      count: number;
      tile: number;
      share: {value: number};
      /** On a solid ground: each stone's own height there, and the place it was worked out for. */
      high: T.InstancedBufferAttribute;
      cells: Float64Array;
    }[] = [];
  group.name = 'Moon rocks';
  for (const [index, field] of FIELDS.entries())
    for (const shape of SHAPES.keys()) {
      const count = Math.ceil(field[tier] / SHAPES.length),
        geometry = rockGeometry(shape, tier === 'high' ? 5 : 3, count, field.tile, 7331 + index * 97),
        material = new T.MeshLambertMaterial(),
        share = {value: 1},
        // Both fields are one program: side of the tile, least and greatest stone (m), how many there are.
        measures = {value: new T.Vector4(field.tile, field.size[0], field.size[1], count)};
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms, {rkShare: share, rkField: measures});
        shader.vertexShader =
          `attribute vec4 rock;attribute vec2 mark;attribute float rockHigh;
        uniform mat3 rkAxes,rkBasis,rkNoise;uniform vec2 rkTile,rkLook;uniform vec3 rkUp,rkCraft,rkEye,rkSun;
        uniform vec3 rkBody,rkTint;uniform vec2 rkAlbedo,rkPlains;
        uniform vec4 rkField;uniform float rkAlt,rkHigh,rkShare,rkFrost;uniform vec3 rkLift;uniform vec4 cloudLamp[2],cloudBeam[2];uniform highp sampler3D noiseA;
        #define sunDir rkSun
        ${redAirGLSL}
        #undef sunDir
        ${iceWavesGLSL}
        // How many of a place's stones are there: in clusters, and on ice along the great cracks.
        float lies(vec3 pn){
          vec3 at=pn*(rkBody.x/46.);
          float heap=textureLod(noiseA,at*.125,0.).x*.6+textureLod(noiseA,(at*.31+vec3(3.,7.,1.))*.125,0.).x*.4;
          float many=.05+.95*smoothstep(.53,.68,heap);
          // On Azuki the wind has laid the stones bare everywhere.
          if(rkBody.z>1.5)many=.3+.7*smoothstep(.45,.65,heap);
          if(rkBody.z==1.&&heap>.4){
            vec4 one,two;seamPair(pn,6.4,1.,one,two);
            vec2 off=abs(vec2(one.x,two.x)-.5)*(rkBody.x/6.4)/max(vec2(length(one.yzw-pn*dot(one.yzw,pn)),length(two.yzw-pn*dot(two.yzw,pn))),vec2(.2));
            float close=min(off.x,off.y);
            many=max(many*.6,(1.-smoothstep(180.,520.,close))*smoothstep(.4,.55,heap));
          }
          return many;
        }
        varying vec3 vRockAlbedo,vRockDust;varying vec4 vRockLit;varying vec3 vRockFace;
        vec3 rkRel;\n` +
          shader.vertexShader
            .replace(
              '#include <project_vertex>',
              `// The rock's place: its tile offset wrapped into the field centred on the eye, in the two of the
            // Moon's axes that lie flattest here; the third follows from the sphere under the eye.
            vec2 dq=mod(rock.xy-rkTile+rkField.x*.5,rkField.x)-rkField.x*.5;
            float two=2.*(rkBody.x+rkAlt),fall=rkAlt*(2.*rkBody.x+rkAlt);
            float da=(-(fall+dot(dq,dq))/two-dot(rkUp.xy,dq))/rkUp.z;
            da=(-(fall+dot(dq,dq)+da*da)/two-dot(rkUp.xy,dq))/rkUp.z;
            vec3 root=rkAxes*vec3(dq,da),up=rkBasis[1];
            // (over a solid ground the field was solved on the ball itself, under the eye: each stone is lifted from there)
            if(rkBody.z>1.5)root=root*(1.+rockHigh/rkBody.x)+rkLift*(rockHigh-rkHigh);
            // Small stones are many, boulders few; none at the field's rim or where the craft stands.
            vec3 pn=rkNoise*normalize(rkEye+root);
            float shade=mark.x,many=lies(pn),size=mix(rkField.y,rkField.z,pow(rock.z,4.));
            size*=(1.-smoothstep(rkField.x*.36,rkField.x*.5,length(dq)))*smoothstep(2.5+3.*size,6.+6.*size,length(root-rkCraft));
            // (which of a cluster's stones there are is by chance, and its large ones lie in its middle)
            size*=smoothstep(0.,.06,many-fract(rock.w*57.31))*mix(.7,1.25,many);
            // (as the eye climbs they go one after the other, each growing small first: none is switched off)
            size*=smoothstep(0.,.15,rkShare*1.15-float(gl_InstanceID)/rkField.w);
            // Turned any way, and sunk in a little.
            vec3 spin=fract(rock.w*vec3(7.31,13.7,29.3))*vec3(6.2832,1.3,6.2832)-vec3(0.,.65,0.),sn=sin(spin),cs=cos(spin);
            mat3 lie=mat3(cs.x,0.,-sn.x,0.,1.,0.,sn.x,0.,cs.x)*mat3(1.,0.,0.,0.,cs.y,sn.y,0.,-sn.y,cs.y)*mat3(cs.z,0.,-sn.z,0.,1.,0.,sn.z,0.,cs.z);
            vec3 local=(lie*position+vec3(0.,.3,0.))*size;
            local.y=max(local.y,-.02);
            vec3 nl=normalize(lie*normal);
            vec3 Nw=normalize(rkBasis*nl);
            float mus=dot(up,rkSun);
            if(shade>.5){
              // The shadow: the same stone laid on the ground along the sun's rays.
              vec3 sunFlat=(transpose(rkBasis)*rkSun)/max(mus,.06);
              if(rkBody.z>2.5)sunFlat=vec3(0.);
              local=vec3(local.x-sunFlat.x*local.y,.012+.004*size,local.z-sunFlat.z*local.y);
              if(mus<=0.)local*=0.;
            }
            rkRel=root+rkBasis*local;
            vec4 mvPosition=vec4(mat3(viewMatrix)*rkRel,1.);
            gl_Position=projectionMatrix*mvPosition;
            // The ground's albedo here (the Moon shader's mare and highland), a shade lighter or darker.
            float m1=textureLod(noiseA,(pn*1.1+vec3(.2,.6,.4))*.125,0.).x,m2=textureLod(noiseA,(pn*9.+vec3(4.4,1.2,7.7))*.125,0.).x;
            float ground=mix(rkAlbedo.x,rkAlbedo.y,smoothstep(rkPlains.x,rkPlains.y,m1+(m2-.5)*.18))*(.8+.4*m2);
            float albedo=ground*mix(1.,1.55,fract(rock.w*29.3));
            vec3 V=normalize(-rkRel);
            float ndl=max(dot(Nw,rkSun),0.)*smoothstep(-.015,.03,mus),ndv=max(.5*(dot(Nw,V)+dot(up,V)),.05);
            float diffuse=mix(ndl,2.*ndl/(ndl+ndv),.3),surge=1.+.5*exp(-sqrt(2.*max(1.-dot(rkSun,V),0.))/.11);
            // Feet in the dust and in their own shade; faces turned from the sun take the lit ground's bounce.
            float foot=mix(.6,1.,smoothstep(0.,.35*size,local.y));
            float sunlit=${glsl(SUN_LIGHT / Math.PI)}*rkLook.x,day=smoothstep(-.02,.25,mus);
            vRockAlbedo=rkTint*albedo;
            // The sun's light, the light of the ground, what comes through a block from its far side; the shadow.
            vRockLit=vec4(sunlit*diffuse*surge*foot,ground*sunlit*max(mus,0.)*(.5-.5*dot(Nw,up))*1.2*foot+.0015,
              sunlit*day*(.35+.65*pow(max(.5-.5*dot(rkSun,Nw),0.),2.)*(1.+max(dot(-V,rkSun),0.))),shade);
            // The light of the night, as the ground there has it (surface-shaders.ts beside(), ice-ground.ts).
            float dark=rkBody.z>.5?.2:.22,even=.5*(mus+sqrt(mus*mus+.012))*smoothstep(-.015,.03,mus);
            vRockDust=rkTint*ground*(rkBody.z>.5?vec3(.24,.52,.75):vec3(.6,.74,1.))*(dark*dark/(dark+sunlit*even)*(shade>.5?.8:(.45+.55*dot(Nw,up))*albedo/max(ground,.001)));
            if(rkBody.z>1.5){
              // Under dust: the sun through it, and a tan sky that leaves no shade black.
              float high=length(rkEye+root)-rkBody.x,lampOf=${glsl(SUN_LIGHT)}*rkLook.y*.44*smoothstep(-.18,.14,mus);
              vec3 fill=vec3(.62,.43,.28)*lampOf*(.55+.45*dot(Nw,up))*mix(.5,1.,foot);
              vRockAlbedo=mix(vec3(.1,.05,.036),vec3(.29,.115,.055),fract(rock.w*29.3));
              vRockDust=shade>.5?mix(vec3(.33,.13,.06),vec3(.93,.9,.87),rkFrost)*vec3(.62,.43,.28)*lampOf*.42:vRockAlbedo*(fill+vec3(.36,.17,.08)*vRockLit.y*.6);
              // (by night as much as the ground beside it)
              // (their shadows as well, or they would lie as black streaks on a ground that has it)
              float left=.85*.85/(.85+dot(fill,vec3(.3333))+sunlit*max(mus,0.));
              vRockDust+=shade>.5?mix(vec3(.33,.13,.06),vec3(.2,.17,.16),.45)*vec3(.6,.66,.85)*left*.48:vec3(.06,.056,.068)*(.45+.55*dot(Nw,up))*left/.85;
              vRockAlbedo*=dustSun(mus,high);
              if(rkBody.z>2.5){
                // Under the cloud: light from all above and none of the sun's, and the lamp of a probe.
                vec3 day=vec3(.36,.165,.05)*(1.15*(smoothstep(-.16,.25,mus)+.045)),stone_=mix(vec3(.3,.235,.18),vec3(.55,.44,.32),fract(rock.w*29.3));
                float under=.4+.6*dot(Nw,up);
                float on=0.;
                for(int i=0;i<2;i++){
                  vec3 to=cloudLamp[i].xyz-rkRel;float d2=max(dot(to,to),.05);to/=sqrt(d2);
                  on+=cloudLamp[i].w*smoothstep(cloudBeam[i].w-.02,1.-(1.-cloudBeam[i].w)*.25,dot(-to,cloudBeam[i].xyz))*max(dot(Nw,to)+.2,0.)/(1.2*(d2+40.));
                }
                vRockDust=shade>.5?day*vec3(.12,.1,.08):stone_*(day*(2.4*max(under,.12)*foot)+vec3(1.,.88,.66)*(on*.6));
                vRockAlbedo=vec3(0.);
              }
              vRockLit.x=sunlit*ndl*foot;
            }
            vRockFace=vec3(mark.y,dot(Nw,up),fract(rock.w*91.7));`
            )
            .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(cameraPosition+rkRel,1.);');
        shader.fragmentShader =
          'uniform vec3 rkBody;varying vec3 vRockAlbedo,vRockDust;varying vec4 vRockLit;varying vec3 vRockFace;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `float rockShadow=1.;
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            DirectionalLightShadow rockLight=directionalLightShadows[0];
            rockShadow=getShadow(directionalShadowMap[0],rockLight.shadowMapSize,rockLight.shadowIntensity,rockLight.shadowBias,rockLight.shadowRadius,vDirectionalShadowCoord[0]);
          #endif
          float rim=clamp(vRockFace.x,0.,1.),fine=fwidth(vRockFace.x),worn=1.-smoothstep(.05,.09+1.5*fine,rim);
          vec3 stone=vRockAlbedo,through=vec3(0.);
          if(rkBody.z==1.){
            // Broken ice: blue, the bluer the thicker it is behind the face; frost lies on top and on the edges.
            float frost=smoothstep(.45,.8,vRockFace.y+.25*(vRockFace.z-.5)-.12*rim);
            stone=mix(mix(vec3(.42,.68,.75),vec3(.2,.47,.58),rim),vec3(.8,.87,.9),max(frost,.75*worn));
            through=mix(vec3(.05,.17,.2),vec3(.02,.1,.13),rim)*vRockLit.z*(1.-.8*frost);
          }else stone*=1.+.35*worn*(1.-fine);
          if(rkBody.z>1.5)outgoingLight=max(vRockLit.w>.5?vRockDust:vRockAlbedo*(1.+.3*worn*(1.-fine))*vRockLit.x*rockShadow+vRockDust,0.);
          else outgoingLight=vRockLit.w>.5?vec3(.0006)+(rkBody.z>.5?vec3(.0015,.005,.006):vec3(0.))+vRockDust:max(stone*(vRockLit.x*rockShadow+vRockLit.y)+through+vRockDust,0.);
          #include <opaque_fragment>`
          );
      };
      material.customProgramCacheKey = () => 'moon-rocks';
      const mesh = new T.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.userData.sharedAsset = true;
      mesh.name = 'Moon rocks';
      group.add(mesh);
      const high = new T.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(T.DynamicDrawUsage);
      geometry.setAttribute('rockHigh', high);
      fields.push({
        high,
        geometry,
        count,
        tile: field.tile,
        share,
        cells: new Float64Array(count * 2).fill(NaN)
      });
    }
  const up = new T.Vector3(),
    own = new T.Vector3(),
    back = new T.Quaternion(),
    turn = new T.Matrix3(),
    turn4 = new T.Matrix4(),
    e1 = new T.Vector3(),
    e2 = new T.Vector3(),
    lean = [0, 0, 0],
    stone = [0, 0, 0],
    axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)],
    wrap = (v: number) => ((v % PERIOD) + PERIOD) % PERIOD;
  return {
    mesh: group,
    view(eye, craft, moon = MOON, turned = UPRIGHT) {
      const {radius, surface} = moon,
        solid = SOLID[surface.look ?? ''];
      let height = eye.length() - radius,
        most = Math.min(1, surface.rocks);
      uniforms.rkBody.value.set(radius, surface.rocks, surface.look === 'ice' ? 1 : (solid?.light ?? 0));
      uniforms.rkAlbedo.value.set(...surface.albedo);
      uniforms.rkPlains.value.set(...surface.plains);
      uniforms.rkTint.value.set(...surface.tint[0]);
      // The stones lie still on the ground: their lattice is laid out in the body's own axes.
      own.copy(eye).applyQuaternion(back.copy(turned).invert());
      up.copy(own).normalize();
      // The lattice lies in the two axes the ground is flattest in; the third is solved from the sphere.
      const parts = up.toArray(),
        a = parts.reduce((best, v, i) => (Math.abs(v) > Math.abs(parts[best]) ? i : best), 0),
        b = (a + 1) % 3,
        c = (a + 2) % 3;
      uniforms.rkAxes.value.set(
        axes[b].x,
        axes[c].x,
        axes[a].x,
        axes[b].y,
        axes[c].y,
        axes[a].y,
        axes[b].z,
        axes[c].z,
        axes[a].z
      );
      if (solid) own.copy(up).multiplyScalar(radius);
      uniforms.rkTile.value.set(wrap(own.getComponent(b)), wrap(own.getComponent(c)));
      uniforms.rkUp.value.set(parts[b], parts[c], parts[a]);
      uniforms.rkAlt.value = height;
      if (solid) {
        uniforms.rkAlt.value = 0;
        uniforms.rkHigh.value = height;
        uniforms.rkLift.value.copy(eye).normalize();
        // (hardly one in the sea of dunes: the sand has buried them)
        if (solid.light === 2) {
          // (few stand out of the frost of the poles)
          const frost =
            up.x > 0
              ? T.MathUtils.smoothstep(up.x, 0.977, 0.985)
              : T.MathUtils.smoothstep(-up.x, 0.991, 0.9935);
          uniforms.rkFrost.value = frost;
          most *= 1 - 0.75 * frost;
          most *= 0.06 + 0.94 * T.MathUtils.smoothstep(up.distanceTo(DUNE_SEA) * radius, 60000, 98000);
        }
        // The stones stand up from the ground as it leans under the eye.
        height -= solid.slope(parts[0], parts[1], parts[2], lean, 4);
        up.set(up.x - lean[0], up.y - lean[1], up.z - lean[2]).normalize();
        up.toArray(parts);
      }
      e1.copy(axes[b]).addScaledVector(up, -parts[b]).normalize();
      e2.crossVectors(e1, up);
      uniforms.rkBasis.value.set(e1.x, up.x, e2.x, e1.y, up.y, e2.y, e1.z, up.z, e2.z);
      turn.setFromMatrix4(turn4.makeRotationFromQuaternion(turned));
      uniforms.rkAxes.value.premultiply(turn);
      uniforms.rkBasis.value.premultiply(turn);
      uniforms.rkNoise.value.copy(noiseFrame).multiply(turn.transpose());
      uniforms.rkCraft.value.copy(craft).sub(eye);
      uniforms.rkEye.value.copy(eye);
      // By instance count, not visibility: the programs compile with the Moon's ground.
      for (const {geometry, count, tile, share, high, cells} of fields) {
        share.value =
          most * (1 - T.MathUtils.smoothstep(height, Math.min(tile, 100), Math.min(tile * 2.5, 200)));
        geometry.instanceCount = Math.ceil(count * Math.min(1, share.value * 1.15));
        if (!solid) continue;
        // A stone's height is worked out anew only when the field, moving with the eye, wraps it to another place.
        const places = geometry.attributes.rock.array,
          atB = own.getComponent(b),
          atC = own.getComponent(c),
          tileB = wrap(atB),
          tileC = wrap(atC),
          side = Math.sign(own.getComponent(a));
        let moved = false;
        for (let i = 0; i < geometry.instanceCount; i++) {
          const pb = atB + wrapped(places[4 * i], tileB, tile),
            pc = atC + wrapped(places[4 * i + 1], tileC, tile);
          if (Math.abs(cells[2 * i] - pb) < 0.5 && Math.abs(cells[2 * i + 1] - pc) < 0.5) continue;
          cells[2 * i] = pb;
          cells[2 * i + 1] = pc;
          stone[a] = (side * Math.sqrt(radius ** 2 - pb * pb - pc * pc)) / radius;
          stone[b] = pb / radius;
          stone[c] = pc / radius;
          high.array[i] = solid.height(stone[0], stone[1], stone[2]);
          moved = true;
        }
        if (moved) high.needsUpdate = true;
      }
    }
  };
}
