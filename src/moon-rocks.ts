// Loose rocks on the Moon's regolith around the eye: instanced geometry in two round fields, a fine one of
// pebbles and fist-sized stones for the first metres and a coarse one of boulders out to two hundred, so
// the plain has something to measure the craft against. Visual only, like the hills: nothing collides,
// which is why they stay small and draw back from the craft.
//  - Every rock has a fixed place in a tile of the Moon's own axes (which do not turn in the world's
//    frame), wrapped around the eye like the grass (scenery-vegetation.ts): the field follows the camera
//    while the rocks stay put on the ground.
//  - The Moon is millions of metres from the world's origin, so the vertex stage works relative to the
//    eye: the foot of a rock is solved on the sphere from the eye's height, in metres from the eye.
//  - A rock is lit in the vertex stage like the ground it lies on (airless: the sun, the sunlit ground's
//    bounce on its shaded faces), with flat faces. Its shadow is the rock itself, drawn a second time flat
//    on the ground along the sun's rays and all but black: a lunar shadow has no fill to speak of, so an
//    opaque one is right and costs no blending.
import * as T from 'three';
import {SUN_LIGHT} from './atmosphere.js';
import {MOON, type Satellite} from './bodies.js';
import {SUNLIGHT} from './sunlight.js';
import type {RenderTier} from './render-quality.js';
import {noiseTextures} from './sky-noise.js';
import {terrainView} from './terrain-view.js';

/** Period of the eye's wrapped position: every field's tile divides it (the ground tiles' DETAIL_PERIOD). */
const PERIOD = 3200;
/**
 * The two fields: tile width and the field's radius in metres (half a tile), rocks on `high` and on
 * `medium`, the range of sizes (half-widths in metres; small ones are by far the most), and the
 * subdivision of the rock's icosahedron on `high`.
 */
const FIELDS = [
  {tile: 50, high: 850, medium: 350, size: [0.035, 0.34], detail: 1},
  {tile: 400, high: 1000, medium: 400, size: [0.22, 1.05], detail: 0}
] as const;
const seeded = (seed: number) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};
/**
 * A lumpy stone of unit size, flat faces, its copy for the shadow in the same buffer (`shade` 1). The
 * lumps come from the vertex's own direction, so the corners shared by faces move together.
 */
function rockGeometry(detail: number, count: number, tile: number, seed: number): T.InstancedBufferGeometry {
  const source = new T.IcosahedronGeometry(1, detail).attributes.position,
    lump = (x: number, y: number, z: number) => {
      const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed) * 43758.5453;
      return s - Math.floor(s);
    },
    positions: number[] = [],
    normals: number[] = [],
    shades: number[] = [],
    a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    face = new T.Vector3();
  for (const shade of [1, 0])
    for (let i = 0; i < source.count; i += 3) {
      const corners = [a, b, c].map((v, k) => {
        v.fromBufferAttribute(source, i + k);
        const q = v.clone().multiplyScalar(4).round();
        return v.multiplyScalar(0.72 + 0.5 * lump(q.x, q.y, q.z));
      });
      face.subVectors(b, a).cross(c.clone().sub(a)).normalize();
      for (const v of corners) {
        positions.push(v.x, v.y, v.z);
        // Mostly the face's own normal: chipped stone, with the corners a little rounded.
        const n = v.clone().normalize().multiplyScalar(0.35).addScaledVector(face, 0.65).normalize();
        normals.push(n.x, n.y, n.z);
        shades.push(shade);
      }
    }
  const geometry = new T.InstancedBufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('shade', new T.Float32BufferAttribute(shades, 1));
  // Places on a jittered grid (no clumps, no rows), in an order that is random: a prefix thins evenly.
  const random = seeded(seed),
    side = Math.ceil(Math.sqrt(count)),
    cells = Array.from({length: side * side}, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++)
    seeds.set(
      [
        (((cells[i] % side) + random()) / side) * tile,
        ((Math.floor(cells[i] / side) + random()) / side) * tile,
        random(),
        random()
      ],
      i * 4
    );
  geometry.setAttribute('rock', new T.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  return geometry;
}

const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n));
export type MoonRocks = {
  mesh: T.Group;
  /**
   * Places the fields for this frame: `eye` and `craft` are the camera and the craft from the Moon's
   * centre (world axes, metres), `moon` the one it is. The fields empty out as the eye climbs.
   */
  view(eye: T.Vector3, craft: T.Vector3, moon?: Satellite): void;
};
/**
 * The rock fields for a tier (none on `low`: null). `noiseFrame` takes world axes to the frame the Moon's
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
      rkCraft: {value: new T.Vector3()},
      rkEye: {value: new T.Vector3()},
      rkSun: {value: SUNLIGHT},
      rkLook: terrainView.look,
      rkNoise: {value: noiseFrame},
      rkBody: {value: new T.Vector3()},
      rkAlbedo: {value: new T.Vector2()},
      rkPlains: {value: new T.Vector2()},
      rkTint: {value: new T.Vector3()},
      noiseA: {value: noiseTextures().gradient}
    },
    group = new T.Group(),
    fields: {geometry: T.InstancedBufferGeometry; count: number; tile: number}[] = [];
  group.name = 'Moon rocks';
  for (const [index, field] of FIELDS.entries()) {
    const count = field[tier],
      geometry = rockGeometry(tier === 'high' ? field.detail : 0, count, field.tile, 7331 + index * 97),
      material = new T.MeshLambertMaterial(),
      S = glsl(field.tile),
      H = glsl(field.tile / 2);
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader =
        `attribute vec4 rock;attribute float shade;
        uniform mat3 rkAxes,rkBasis,rkNoise;uniform vec2 rkTile,rkLook;uniform vec3 rkUp,rkCraft,rkEye,rkSun;
        uniform vec3 rkBody,rkTint;uniform vec2 rkAlbedo,rkPlains;
        uniform float rkAlt;uniform highp sampler3D noiseA;
        varying vec3 vRockSun,vRockFill;
        vec3 rkRel;\n` +
        shader.vertexShader
          .replace(
            '#include <project_vertex>',
            `// The rock's place: its tile offset wrapped into the field centred on the eye, in the two of the
            // Moon's axes that lie flattest here; the third follows from the sphere under the eye.
            vec2 dq=mod(rock.xy-rkTile+${H},${S})-${H};
            float two=2.*(rkBody.x+rkAlt),fall=rkAlt*(2.*rkBody.x+rkAlt);
            float da=(-(fall+dot(dq,dq))/two-dot(rkUp.xy,dq))/rkUp.z;
            da=(-(fall+dot(dq,dq)+da*da)/two-dot(rkUp.xy,dq))/rkUp.z;
            vec3 root=rkAxes*vec3(dq,da),up=rkBasis[1];
            // Small stones are many, boulders few; none at the field's rim or where the craft stands.
            float size=mix(${glsl(field.size[0])},${glsl(field.size[1])},pow(rock.z,4.));
            size*=(1.-smoothstep(${glsl(field.tile * 0.36)},${H},length(dq)))*smoothstep(2.5+3.*size,6.+6.*size,length(root-rkCraft));
            float turn=rock.w*6.2832,squat=.45+.4*fract(rock.w*7.31),wide=.8+.5*fract(rock.w*13.7);
            mat2 yaw=mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
            vec3 local=vec3(yaw*(position.xz*vec2(wide,1.)),position.y*squat+.3*squat)*size;
            local=vec3(local.x,max(local.z,-.02),local.y);
            vec3 nl=vec3(yaw*(normal.xz/vec2(wide,1.)),normal.y/squat);
            vec3 Nw=normalize(rkBasis*vec3(nl.x,nl.z,nl.y));
            float mus=dot(up,rkSun);
            if(shade>.5){
              // The shadow: the same stone laid on the ground along the sun's rays.
              vec3 sunFlat=(transpose(rkBasis)*rkSun)/max(mus,.06);
              local=vec3(local.x-sunFlat.x*local.y,.012+.004*size,local.z-sunFlat.z*local.y);
              if(mus<=0.)local*=0.;
            }
            rkRel=root+rkBasis*local;
            vec4 mvPosition=vec4(mat3(viewMatrix)*rkRel,1.);
            gl_Position=projectionMatrix*mvPosition;
            // The ground's albedo here (the Moon shader's mare and highland), a shade lighter or darker.
            vec3 pn=rkNoise*normalize(rkEye+root);
            float m1=textureLod(noiseA,(pn*1.1+vec3(.2,.6,.4))*.125,0.).x,m2=textureLod(noiseA,(pn*9.+vec3(4.4,1.2,7.7))*.125,0.).x;
            float ground=mix(rkAlbedo.x,rkAlbedo.y,smoothstep(rkPlains.x,rkPlains.y,m1+(m2-.5)*.18))*(.8+.4*m2);
            float albedo=ground*mix(1.,1.55,fract(rock.w*29.3));
            vec3 V=normalize(-rkRel);
            float ndl=max(dot(Nw,rkSun),0.)*smoothstep(-.015,.03,mus),ndv=max(.5*(dot(Nw,V)+dot(up,V)),.05);
            float diffuse=mix(ndl,2.*ndl/(ndl+ndv),.3),surge=1.+.5*exp(-sqrt(2.*max(1.-dot(rkSun,V),0.))/.11);
            // Feet in the dust and in their own shade; faces turned from the sun take the lit ground's bounce.
            float foot=mix(.6,1.,smoothstep(0.,.5*size*squat,local.y));
            float sunlit=${glsl(SUN_LIGHT / Math.PI)}*rkLook.x;
            vRockSun=rkTint*(albedo*sunlit*diffuse*surge*foot*(1.-shade));
            vRockFill=vec3(albedo*(ground*sunlit*max(mus,0.)*(.5-.5*dot(Nw,up))*1.2*foot+.0015)*(1.-shade)+.0006*shade)
              // (a block of ice is lit through)
              +rkBody.z*vec3(.035,.115,.145)*(sunlit*smoothstep(-.02,.25,mus)*(1.-shade)+.04*shade);`
          )
          .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(cameraPosition+rkRel,1.);');
      shader.fragmentShader =
        'varying vec3 vRockSun,vRockFill;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `float rockShadow=1.;
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            DirectionalLightShadow rockLight=directionalLightShadows[0];
            rockShadow=getShadow(directionalShadowMap[0],rockLight.shadowMapSize,rockLight.shadowIntensity,rockLight.shadowBias,rockLight.shadowRadius,vDirectionalShadowCoord[0]);
          #endif
          outgoingLight=max(vRockSun*rockShadow+vRockFill,0.);
          #include <opaque_fragment>`
        );
    };
    material.customProgramCacheKey = () => `moon-rocks:${index}`;
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.userData.sharedAsset = true;
    mesh.name = 'Moon rocks';
    group.add(mesh);
    fields.push({geometry, count, tile: field.tile});
  }
  const up = new T.Vector3(),
    e1 = new T.Vector3(),
    e2 = new T.Vector3(),
    axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)],
    wrap = (v: number) => ((v % PERIOD) + PERIOD) % PERIOD;
  return {
    mesh: group,
    view(eye, craft, moon = MOON) {
      const {radius, surface} = moon,
        height = eye.length() - radius;
      uniforms.rkBody.value.set(radius, surface.rocks, surface.look === 'ice' ? 1 : 0);
      uniforms.rkAlbedo.value.set(...surface.albedo);
      uniforms.rkPlains.value.set(...surface.plains);
      uniforms.rkTint.value.set(...surface.tint[0]);
      up.copy(eye).normalize();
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
      uniforms.rkTile.value.set(wrap(eye.getComponent(b)), wrap(eye.getComponent(c)));
      uniforms.rkUp.value.set(parts[b], parts[c], parts[a]);
      uniforms.rkAlt.value = height;
      e1.copy(axes[b]).addScaledVector(up, -parts[b]).normalize();
      e2.crossVectors(e1, up);
      uniforms.rkBasis.value.set(e1.x, up.x, e2.x, e1.y, up.y, e2.y, e1.z, up.z, e2.z);
      uniforms.rkCraft.value.copy(craft).sub(eye);
      uniforms.rkEye.value.copy(eye);
      // By instance count, not visibility: the programs compile with the Moon's ground.
      for (const field of fields)
        field.geometry.instanceCount = Math.ceil(
          field.count *
            Math.min(1, surface.rocks) *
            (1 - T.MathUtils.smoothstep(height, Math.min(field.tile, 100), Math.min(field.tile * 2.5, 200)))
        );
    }
  };
}
