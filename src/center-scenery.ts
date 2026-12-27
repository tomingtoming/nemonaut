// The setting of the space-centre overview: sky dome with sun and drifting clouds, a static low sun with
// one fitted shadow map, coastal terrain out to the horizon, sea with shallows and glint, instanced
// woodland, beacon glows and the facility highlight. Everything is added to the scene, never under the
// campus model: the model alone is what facility picking raycasts and what the highlight box measures.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import type {RenderQuality} from './render-quality.js';
import {
  dressScenery,
  lampGlows,
  patchScenery,
  sceneryContext,
  type Lamp,
  type SceneryContext
} from './scenery-materials.js';
import {campusBeacons, campusPadOrigin, hangarGables} from './campus-scenery.js';
import {
  EXTENT,
  LAND_LEVEL,
  SHORE,
  campusWoodland,
  farHeight,
  modelHillHeight,
  plant,
  plantInstances,
  seededRandom,
  shoreX,
  smoothstep
} from './scenery-vegetation.js';

/** Direction to the sun: low over the land, side-lighting the campus from the default view. */
export const CENTER_SUN = new T.Vector3(-0.85, 0.52, 0.42).normalize();
const SUN_COLOR = new T.Color(1, 0.74, 0.47);
const WATER_LEVEL = -1.5,
  CLOUD_DECK = 1500;
/** Ground height `seaward` metres past the grass edge: beach, then the seabed falling away. */
const bedHeight = (seaward: number) =>
  LAND_LEVEL - 3.2 * smoothstep(seaward, 0, 26) - 9 * smoothstep(seaward, 20, 400);
const f = (n: number) => n.toFixed(1);
const shoreGlsl = `
float scShore(float z) {
  float x = ${f(SHORE[0][1])};
  ${SHORE.slice(1)
    .map(
      ([z1, x1], i) =>
        `x += ${f(x1 - SHORE[i][1])} * clamp((z - ${f(SHORE[i][0])}) / ${f(z1 - SHORE[i][0])}, 0., 1.);`
    )
    .join('\n  ')}
  return x;
}
float scBed(float seaward) {
  return ${f(LAND_LEVEL)} - 3.2 * smoothstep(0., 26., seaward) - 9. * smoothstep(20., 400., seaward);
}
`;
// Clear-sky radiance toward d (no disc, no clouds) and the cloud cover over a point of the cloud deck.
// Needs scSun, scNoise and scTime declared.
const skyGlsl = `
vec3 scSkyColor(vec3 d) {
  float h = clamp(d.y, 0., 1.), s = max(dot(d, scSun), 0.);
  vec3 c = mix(vec3(.4, .56, .78), vec3(.045, .15, .42), pow(h, .5));
  float toward = max(dot(normalize(d.xz + 1e-5), normalize(scSun.xz)), 0.);
  c += vec3(1., .52, .2) * pow(toward, 4.) * pow(1. - h, 8.) * .55;
  return c + vec3(1., .74, .46) * (pow(s, 10.) * .16 + pow(s, 90.) * .6);
}
// Colour of the air between the eye and something far away in direction d.
vec3 scHazeColor(vec3 d) {
  float toward = max(dot(normalize(d.xz + 1e-5), normalize(scSun.xz)), 0.);
  return vec3(.42, .56, .76) + vec3(.22, .11, .02) * toward * toward;
}
float scCloud(vec2 p) {
  vec2 q = p * .00009 + scTime * vec2(.0013, .0005);
  float n = texture2D(scNoise, q).r * .6 + texture2D(scNoise, q * 3.1 + .31).g * .28 +
    texture2D(scNoise, q * 9.3 + scTime * .0007).a * .12;
  return smoothstep(.5, .74, n);
}
`;
const HAZE = 0.00008;
const atmosphereShade = `
{
  vec3 scView = vScWorld - cameraPosition;
  float scDist = length(scView);
  outgoingLight *= 1. - .5 * scCloud(vScWorld.xz + scSun.xz / scSun.y * (${f(CLOUD_DECK)} - vScWorld.y));
  outgoingLight = mix(outgoingLight, scHazeColor(scView),
    1. - exp(-scDist * ${HAZE}));
}
`;
// Grass with dry and bare patches, woodland on the high ground, rock on steep slopes, dune grass giving
// way to sand that darkens where it is wet. Reads world coordinates (vScPos of meshes at the origin).
const terrain = `
  vec2 scXz = vScPos.xz;
  float scBig = scN(scXz * .0011).r, scPatch = scN(scXz * .0083).g, scTurf = scN(scXz * .13).b;
  float scClump = scN(scXz * .041).a, scBlade = scN(scXz * .93).b;
  scC = mix(vec3(.06, .15, .04), vec3(.25, .27, .08), smoothstep(.3, .75, scBig * .55 + scPatch * .45));
  // Clover-dark and straw-pale clumps a few metres across, then bare earth where the turf is thin.
  scC = mix(scC, vec3(.04, .11, .03), .45 * smoothstep(.55, .8, scClump));
  scC = mix(scC, vec3(.26, .27, .1), .35 * smoothstep(.6, .85, scN(scXz * .027 + 2.7).r));
  scC = mix(scC, vec3(.24, .2, .12), .5 * smoothstep(.76, .9, scPatch * .5 + scN(scXz * .031).a * .5));
  scC *= (.62 + .5 * scTurf) * (.75 + .5 * scBlade);
  // Mown strips beside the runway and the main avenue.
  float scMown = (1. - smoothstep(22., 30., abs(vScPos.z - 145.))) * step(-125., vScPos.x) * step(vScPos.x, 185.);
  scC *= 1. + scMown * (.1 * sign(sin(vScPos.z * .52)) + .08);
  float scHigh = vScPos.y, scSteep = 1. - scNn.y;
  // Woodland: canopy-textured, thinning at the tree line; scree and rock ribs above and on steep faces.
  float scWood = smoothstep(.42, .6, scN(scXz * .0023 + 4.1).a + .25 * scN(scXz * .019).r - .12);
  scWood = max(scWood * smoothstep(900., 2200., length(scXz)), smoothstep(6., 45., scHigh));
  scWood *= 1. - smoothstep(190., 300., scHigh + 90. * scPatch);
  // Crowns from two turned lookups of the tile. Their repeat (20 and 60 m) shows as a lattice on a far
  // hillside, so past a few metres per pixel the canopy goes to its mean, drifting only at field scale.
  float scCrowns = .4 + 1.3 * scN(mat2(.8, .6, -.6, .8) * scXz * .047).g * scN(mat2(.6, -.8, .8, .6) * scXz * .0173).r * 2.;
  vec3 scCanopy = vec3(.03, .08, .032) * mix(scCrowns, 1.05 * (.8 + .4 * scBig), smoothstep(.6, 3., scAa));
  scC = mix(scC, scCanopy, scWood * .92);
  vec3 scRock = mix(vec3(.3, .27, .23), vec3(.17, .16, .15), scN(vec2(scXz.x * .004 + scHigh * .03, scXz.y * .02)).g) * (.6 + .8 * scN(scXz * .09).r);
  scC = mix(scC, scRock, max(smoothstep(.16, .36, scSteep + .08 * (scClump - .5)), smoothstep(230., 330., scHigh + 110. * scPatch) * .85));
  float scSea = vScPos.x - scShore(vScPos.z);
  vec3 scSand = vec3(.4, .34, .23) * (.82 + .36 * scTurf) * (.9 + .2 * scPatch);
  // Wind ripples, a line of wrack at the high-water mark, darker where wet.
  scSand *= 1. + .07 * sin(scSea * 2.1 + 5. * scClump);
  scSand = mix(scSand, vec3(.12, .1, .07), .55 * (1. - smoothstep(.0, 1.1, abs(scSea - 13. - 4. * scClump))) * step(.4, scBlade));
  scSand *= mix(.5, 1., smoothstep(${f(WATER_LEVEL - 0.1)}, ${f(WATER_LEVEL + 1.1)}, vScPos.y));
  scC = mix(scC, scSand, smoothstep(-16., 3., scSea + (scPatch - .5) * 22.));
`;

function landGeometry(): T.BufferGeometry {
  const across: number[] = [],
    along: number[] = [0];
  for (const off of [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 32, 40, 55, 80, 130, 250, 500, 1200])
    across.push(off);
  for (const off of [5, 12, 22, 40, 70, 110, 160, 220, 290, 370, 460, 560, 680, 820, 980]) across.push(-off);
  for (let off = 1180; off < EXTENT * 1.2; off *= 1.2) across.push(-off);
  across.sort((a, b) => a - b);
  for (let z = 30; z < EXTENT; z = z < 1500 ? z + 30 : z * 1.22) along.push(z, -z);
  along.push(EXTENT, -EXTENT);
  along.sort((a, b) => a - b);
  const positions: number[] = [],
    index: number[] = [];
  for (const z of along)
    for (const off of across) {
      const x = shoreX(z) + off;
      positions.push(x, off > 0 ? bedHeight(off) : Math.max(LAND_LEVEL, farHeight(x, z)), z);
    }
  const n = across.length;
  for (let j = 0; j + 1 < along.length; j++)
    for (let i = 0; i + 1 < n; i++) {
      const a = j * n + i;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
const TREES: Record<RenderQuality['tier'], number> = {low: 1500, medium: 3500, high: 9000};

export class CenterScenery {
  declare context: SceneryContext;
  declare scene: T.Scene;
  declare sky: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  declare sun: T.DirectionalLight;
  declare time: T.IUniform<number>;
  constructor(scene: T.Scene, renderer: T.WebGLRenderer, quality: RenderQuality) {
    this.scene = scene;
    const sun = {value: CENTER_SUN},
      disc = {value: 0};
    this.context = sceneryContext('center', campusPadOrigin, 1, {
      pars: 'uniform vec3 scSun;\n' + skyGlsl,
      shade: atmosphereShade,
      uniforms: {scSun: sun}
    });
    // Late afternoon: a few windows and the lamps are already on.
    this.context.night.value = 0.3;
    this.time = this.context.time;
    const {noise, time} = this.context;
    this.sky = new T.Mesh(
      new T.SphereGeometry(1, 32, 16),
      new T.ShaderMaterial({
        side: T.BackSide,
        depthTest: false,
        depthWrite: false,
        uniforms: {scSun: sun, scNoise: noise, scTime: time, scDisc: disc},
        vertexShader: `varying vec3 vDirection;
          void main() { vDirection = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: `varying vec3 vDirection;
          uniform vec3 scSun; uniform sampler2D scNoise; uniform float scTime, scDisc;
          ${skyGlsl}
          void main() {
            vec3 d = normalize(vDirection), color = scSkyColor(d);
            float s = max(dot(d, scSun), 0.), cover = 0.;
            if (d.y > .004) {
              vec2 p = cameraPosition.xz + d.xz * (${f(CLOUD_DECK)} - cameraPosition.y) / d.y;
              cover = scCloud(p);
              // Lit from the sun's side: a second sample toward the sun stands in for self-shadowing.
              float shade = clamp(scCloud(p + scSun.xz * 300.) * .7 + cover * .3, 0., 1.);
              vec3 cloud = mix(vec3(1.9, 1.5, 1.12), vec3(.4, .44, .58), shade) + vec3(1., .75, .5) * pow(s, 5.) * (1. - cover);
              cloud = mix(scHazeColor(d), cloud, smoothstep(.0, .2, d.y));
              cover *= smoothstep(.004, .05, d.y);
              color = mix(color, cloud, cover);
            }
            color += vec3(1., .85, .6) * smoothstep(.99955, .99985, s) * 28. * (1. - cover) * scDisc;
            gl_FragColor = vec4(color, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      })
    );
    this.sky.scale.setScalar(30000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    // Image-based ambient and reflections from the sky itself (without the disc: the sun is a light).
    let environment: T.WebGLRenderTarget | null = null;
    const captureEnvironment = () => {
      const pmrem = new T.PMREMGenerator(renderer),
        skyOnly = new T.Scene();
      disc.value = 0;
      skyOnly.add(this.sky);
      environment?.dispose();
      environment = pmrem.fromScene(skyOnly, 0, 1, 40000);
      scene.environment = environment.texture;
      pmrem.dispose();
      disc.value = 1;
      scene.add(this.sky);
    };
    captureEnvironment();
    scene.environmentIntensity = 0.55;
    this.sun = new T.DirectionalLight(SUN_COLOR, 6.5);
    // One static shadow map fitted to the campus: neither the light nor any caster moves, so it is
    // rendered once after loading (see dress) and can afford the larger size on the desktop.
    const size = quality.shadowMapSize * (quality.tier === 'high' && quality.shadowMapSize >= 2048 ? 2 : 1);
    this.sun.target.position.set(-30, 0, 5);
    this.sun.position.copy(this.sun.target.position).addScaledVector(CENTER_SUN, 700);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(size, size);
    Object.assign(this.sun.shadow.camera, {
      left: -340,
      right: 340,
      top: 300,
      bottom: -300,
      near: 50,
      far: 1300
    });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.35;
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.needsUpdate = true;
    scene.add(this.sun, this.sun.target);
    // A lost and restored WebGL context comes back with empty render targets: the environment and the
    // static shadow map were drawn once, so draw them again (an empty shadow map darkens the campus).
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      captureEnvironment();
      this.sun.shadow.needsUpdate = true;
    });

    const land = new T.Mesh(landGeometry(), this.terrainMaterial());
    land.receiveShadow = true;
    scene.add(land);
    const sea = new T.Mesh(
      new T.PlaneGeometry(EXTENT * 2.4, EXTENT * 2.4).rotateX(-Math.PI / 2),
      this.seaMaterial(sun)
    );
    sea.position.y = WATER_LEVEL;
    scene.add(sea);
    this.plantTrees(scene, TREES[quality.tier]);
    scene.add(lampGlows(beacons, this.context));
  }
  terrainMaterial() {
    return patchScenery(
      new T.MeshStandardMaterial({roughness: 1, metalness: 0, envMapIntensity: 0.7}),
      this.context,
      {
        name: 'terrain',
        recipe: terrain,
        pars: shoreGlsl
      }
    );
  }
  seaMaterial(sun: T.IUniform<T.Vector3>) {
    const {noise, time} = this.context;
    return new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {scSun: sun, scNoise: noise, scTime: time, scSunColor: {value: SUN_COLOR}},
      vertexShader: `varying vec3 vWorld;
        void main() { vWorld = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.); }`,
      fragmentShader: `varying vec3 vWorld;
        uniform vec3 scSun, scSunColor; uniform sampler2D scNoise; uniform float scTime;
        ${skyGlsl}
        ${shoreGlsl}
        void main() {
          float seaward = vWorld.x - scShore(vWorld.z);
          // The water line breathes up and down the beach.
          float depth = ${f(WATER_LEVEL)} + .12 * sin(scTime * .9 + vWorld.z * .02) - scBed(seaward);
          if (depth < 0.) discard;
          vec3 view = cameraPosition - vWorld;
          float dist = length(view);
          view /= dist;
          vec2 p = vWorld.xz;
          vec4 a = texture2D(scNoise, p * .011 + scTime * vec2(.011, .006)),
            b = texture2D(scNoise, p * .037 - scTime * vec2(.013, -.009)),
            c = texture2D(scNoise, p * .0021 + scTime * vec2(-.002, .003));
          vec2 slope = (a.rg - .5) * .16 + (b.ga - .5) * .1 + (c.rg - .5) * .14;
          vec3 n = normalize(vec3(slope.x, 1., slope.y));
          vec3 r = reflect(-view, n);
          r.y = abs(r.y);
          float fresnel = .02 + .98 * pow(1. - clamp(dot(n, view), 0., 1.), 5.);
          vec3 sky = scSkyColor(r);
          float clouds = scCloud(vWorld.xz + r.xz * (${f(CLOUD_DECK)} / max(r.y, .05)));
          sky = mix(sky, vec3(1.3, 1.2, 1.05), clouds * .6 * smoothstep(.05, .3, r.y));
          float shade = 1. - .5 * scCloud(vWorld.xz + scSun.xz / scSun.y * ${f(CLOUD_DECK)});
          vec3 body = mix(vec3(.05, .25, .25), vec3(.006, .045, .085), 1. - exp(-depth * .6)) * (.4 + .8 * shade);
          vec3 color = mix(body, sky, fresnel);
          float glint = pow(max(dot(r, scSun), 0.), 700.) * 28. + pow(max(dot(r, scSun), 0.), 40.) * .5;
          color += scSunColor * glint * shade;
          // Foam: a lacy swash thinning with depth, and broken crests fading in over the shallows.
          float lace = smoothstep(.35, .75, b.r * .6 + a.g * .4 + .25 * sin(seaward * .9 + scTime * .7 + c.r * 9.));
          float swash = exp(-depth * 2.6) * (.35 + .65 * lace);
          float wave = sin(seaward * .19 + scTime * .7 + a.a * 6. + c.g * 4.);
          float crest = smoothstep(.6, 1., wave) * (1. - smoothstep(25., 120., seaward)) * smoothstep(1., 8., seaward) * (.3 + .7 * lace) * exp(-depth * .3);
          float foam = clamp(swash + crest * .7, 0., 1.);
          // Glitter: wavelets that happen to face the sun flash, in a broad path around its reflection.
          float facing = max(dot(r, scSun), 0.);
          float spark = step(.93, texture2D(scNoise, p * .19 + scTime * vec2(.05, .03)).b * .5 + texture2D(scNoise, p * .071 - scTime * vec2(.04, .06)).b * .5 + .28 * pow(facing, 6.));
          color += scSunColor * spark * pow(facing, 5.) * 14. * shade;
          color = mix(color, vec3(1.4, 1.32, 1.18) * shade * (.75 + .25 * lace), foam);
          float alpha = max(max(1. - exp(-depth * 1.1), fresnel), foam);
          color = mix(color, scHazeColor(-view), 1. - exp(-dist * ${HAZE}));
          gl_FragColor = vec4(color, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
  }
  plantTrees(scene: T.Scene, count: number) {
    const random = seededRandom(613),
      plants = [...campusWoodland().slice(0, count)];
    // The avenue and windbreak rows the campus model plants as plain blobs (hidden in dress): the same
    // places (assets-source/space_center_details.py), as trees of the woodland's kinds.
    const row = (x: number, z: number, height: number) =>
      plants.push({...plant(random, x, z, 0), kind: random() < 0.3 ? 1 : 0, height: height * 1.5});
    for (let x = -210; x < 20; x += 20) row(x, 118, 6 + (((x % 3) + 3) % 3));
    for (let y = -115; y < 100; y += 18) row(-235, -y, 7);
    for (let x = -200; x < 10; x += 20) row(x, -94, 6);
    for (const [x, y] of [
      [180, 15],
      [190, 25],
      [180, 35],
      [172, 27]
    ])
      row(x, -y, 5);
    // Scrub and the odd wind-bent tree in clumps behind the beach, where the turf gives way to sand.
    for (let clump = 0; clump < 46; clump++) {
      const cz = -1300 + 2600 * random(),
        cx = shoreX(cz) - 6 - 70 * random() ** 2;
      if (cx > 150 && cz > -128 && cz < 182 && random() < 0.6) continue;
      for (let i = 0, n = 2 + Math.floor(7 * random()); i < n; i++) {
        const p = plant(random, cx + 14 * (random() - 0.5), cz + 14 * (random() - 0.5), 0);
        plants.push(
          random() < 0.8 ? {...p, kind: 3, height: 1.2 + 2 * random()} : {...p, height: p.height * 0.6}
        );
      }
    }
    const trees = plantInstances(this.context, plants, p =>
      Math.max(modelHillHeight(p.x, p.z), farHeight(p.x, p.z), LAND_LEVEL)
    );
    for (const mesh of trees.children) {
      // An impostor is one quad turned to the eye: it casts (as an upright card) but cannot receive.
      mesh.castShadow = true;
      // Instances spread over kilometres around the eye: never worth a culling test.
      mesh.frustumCulled = false;
    }
    scene.add(trees);
    scene.add(this.rocks(random));
  }
  /** Boulders in loose clusters along the beach and the swash line, one draw. */
  rocks(random: () => number) {
    const material = patchScenery(
      new T.MeshStandardMaterial({color: '#6f6a60', roughness: 1, metalness: 0}),
      this.context,
      {
        name: 'rock',
        recipe: `scC *= .55 + .7 * scN(vScPos.xz * .31 + vScPos.y * .2).g; scC *= .7 + .4 * smoothstep(-.4, .8, scNn.y);`
      }
    );
    const spots: T.Matrix4[] = [],
      turn = new T.Quaternion(),
      axis = new T.Vector3();
    for (let cluster = 0; cluster < 60; cluster++) {
      const cz = -1500 + 3000 * random(),
        seaward = 2 + 30 * random();
      for (let i = 0, n = 1 + Math.floor(9 * random() ** 2); i < n; i++) {
        const z = cz + 16 * (random() - 0.5),
          off = seaward + 9 * (random() - 0.5),
          size = 0.5 + 2.6 * random() ** 2.2;
        turn.setFromAxisAngle(
          axis.set(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
          random() * 6.3
        );
        spots.push(
          new T.Matrix4().compose(
            new T.Vector3(shoreX(z) + off, bedHeight(off) + size * 0.15, z),
            turn,
            new T.Vector3(
              size * (0.7 + 0.6 * random()),
              size * (0.45 + 0.4 * random()),
              size * (0.7 + 0.6 * random())
            )
          )
        );
      }
    }
    const rocks = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), material, spots.length);
    for (const [i, m] of spots.entries()) rocks.setMatrixAt(i, m);
    rocks.castShadow = rocks.receiveShadow = true;
    rocks.frustumCulled = false;
    return rocks;
  }
  /** Gives the loaded campus model its materials and shadow roles, and renders the shadow map once. */
  dress(model: T.Object3D) {
    dressScenery(model, this.context);
    const terrainMaterial = this.terrainMaterial();
    model.traverse(o => {
      if (!(o instanceof T.Mesh) || !(o.material instanceof T.Material)) return;
      const name = o.material.name;
      // The scenery's own land and sea replace the model's flat ground planes.
      if (/^(Coastal grass|Shoreline|Blue ocean|Coastal tree canopy|Tree trunks)$/.test(name))
        o.visible = false;
      if (name === 'Inland vegetation') o.material = terrainMaterial;
      o.castShadow = o.visible && !/^(Inland vegetation|Road markings|Taxiway yellow|Asphalt)$/.test(name);
      o.receiveShadow = name !== 'Inland vegetation';
    });
    const gables = hangarGables(this.context);
    if (gables) this.scene.add(gables);
    this.sun.shadow.needsUpdate = true;
  }
  update(camera: T.Camera, seconds: number) {
    this.time.value = seconds % 3600;
    this.sky.position.copy(camera.position);
  }
}
// Obstruction and navigation lights (model coordinates): VAB roof corners, control tower mast, tracking
// dishes, and the pad tower's flashing beacon, which the pad model also carries as a mesh.
const beacons: Lamp[] = [
  ...campusBeacons,
  {position: [107, 34.3, 47], color: [16, 0.6, 0.25], size: 1.6, minPixels: 3, flash: 2.4, day: 1},
  {position: [83, 37.95, -80], color: [16, 0.6, 0.25], size: 1.6, minPixels: 3, flash: 3.927, day: 1}
];

/**
 * Highlight of the facility under the pointer or keyboard focus: a pulsing curtain of light rising from
 * the footprint of its bounding box, with a bright foot line and a scan line. Additive, so it never hides
 * the building; the box comes from the caller's picking state.
 */
export class FacilityGlow {
  declare mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  declare level: number;
  declare shown: boolean;
  declare last: number;
  constructor(scene: T.Scene) {
    const positions: number[] = [],
      uvs: number[] = [],
      sides: number[] = [];
    const corners = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5]
    ];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i],
        [bx, bz] = corners[(i + 1) % 4];
      positions.push(ax, 0, az, bx, 0, bz, bx, 1, bz, ax, 0, az, bx, 1, bz, ax, 1, az);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
      for (let k = 0; k < 6; k++) sides.push(i % 2);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('side', new T.Float32BufferAttribute(sides, 1));
    this.mesh = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        ...ADDED_LIGHT,
        uniforms: {uTime: {value: 0}, uLevel: {value: 0}, uSize: {value: new T.Vector3(1, 1, 1)}},
        vertexShader: `attribute float side; uniform vec3 uSize; varying vec3 vCurtain;
          void main() {
            vCurtain = vec3(uv.x * mix(uSize.x, uSize.z, side), uv.y, mix(uSize.x, uSize.z, side));
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }`,
        fragmentShader: `uniform float uTime, uLevel; uniform vec3 uSize; varying vec3 vCurtain;
          void main() {
            float v = clamp(vCurtain.y, 0., 1.), metres = v * uSize.y;
            float pulse = .72 + .28 * sin(uTime * 3.2);
            float curtain = pow(1. - v, 2.6) * .3;
            float foot = (1. - smoothstep(0., 1.1, metres));
            float scan = (1. - smoothstep(0., .05, abs(v - fract(uTime * .4)))) * (1. - v) * .45;
            float corner = (1. - smoothstep(0., 9., min(vCurtain.x, vCurtain.z - vCurtain.x))) * pow(1. - v, 1.5) * .55;
            vec3 color = vec3(1., .56, .24) * (curtain + scan + corner) * pulse * 1.9 + vec3(1., .78, .5) * foot * 3.2;
            gl_FragColor = vec4(color * uLevel, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      })
    );
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.level = 0;
    this.shown = false;
    this.last = 0;
    scene.add(this.mesh);
  }
  /** Follows the highlighted facility's bounds; null fades the glow out. */
  show(box: T.Box3 | null) {
    this.shown = !!box;
    if (!box) return;
    const size = box.getSize(new T.Vector3()),
      height = T.MathUtils.clamp(size.y * 0.45, 9, 26);
    box.getCenter(this.mesh.position);
    this.mesh.position.y = Math.max(box.min.y, 1) + 0.25;
    this.mesh.scale.set(size.x + 5, height, size.z + 5);
    this.mesh.material.uniforms.uSize.value.copy(this.mesh.scale);
  }
  update(seconds: number) {
    const dt = Math.min(0.1, Math.max(0, seconds - this.last));
    this.last = seconds;
    this.level = T.MathUtils.clamp(this.level + (this.shown ? dt : -dt) / 0.18, 0, 1);
    this.mesh.visible = this.level > 0;
    this.mesh.material.uniforms.uTime.value = seconds % 3600;
    this.mesh.material.uniforms.uLevel.value = this.level;
  }
}
