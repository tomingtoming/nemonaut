import * as T from 'three';
import {PLANET} from './planet.js';
import {RUNWAY} from './runway-navigation.js';
import {groundScenery, remoteFloodlights} from './launchpad-scenery.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {
  asphaltCracks,
  lampGlows,
  patchScenery,
  recipeBy,
  type Lamp,
  type SceneryRecipe,
  groundSkirt
} from './scenery-materials.js';

type Strip = [x: number, z: number, width: number, length: number];
const START = RUNWAY.center - RUNWAY.length / 2,
  END = RUNWAY.center + RUNWAY.length / 2,
  EDGE = RUNWAY.width / 2;
const glsl = (n: number) => n.toFixed(1);
// Diffuse light of the two apron masts on the pavement (350 = 1100 cd / pi, as on the pad). The real
// lights that reach the craft are the pad's, moved here while the eye is at the runway.
// Apron floodlight masts beside the taxiway junction, where a craft waits on the threshold: set back
// from the runway shoulder, clear of an aircraft's wing tips and of the view along the runway.
const MASTS: readonly T.Vector3Tuple[] = [
  [36, 15, -19],
  [36, 15, 19]
];
const mastLight = MASTS.map(
  ([x, y, z]) => `{ vec3 scMast = vec3(${glsl(x)}, ${glsl(y)}, ${glsl(z)}) - scP;
      scGlow += (scC + .01) * vec3(1., .86, .62) * scNight * max(scMast.y, 0.) / length(scMast) * 350. / (dot(scMast, scMast) + 6.); }`
).join('\n');
// Site coordinates: x across, z along the runway. Seal-coated asphalt with tar-filled cracks, tyre rubber
// in both touchdown zones (two bands where the main wheels land and a faint one under the nose wheel, in
// short broken skids), a paler worn centre, and at night the pools of the edge lamps (60 m apart).
const asphalt = `
    scC *= .7 + .34 * scFine + .3 * scMid;
    scC = mix(scC, scC * 1.6 + .012, .5 * smoothstep(.45, .9, scLo));
    scC *= 1. + .12 * (1. - smoothstep(0., 6., abs(scP.x))) * scMid;
    scC *= 1. - .55 * ${asphaltCracks};
    float scAlong = min(scP.z - ${glsl(START)}, ${glsl(END)} - scP.z);
    float scOff = (abs(scP.x) - 3.3) / 1.5, scMidway = scP.x / .8;
    float scTrack = exp(-scOff * scOff) + .35 * exp(-scMidway * scMidway);
    float scRubber = smoothstep(40., 200., scAlong) * (1. - smoothstep(330., 620., scAlong)) * scTrack;
    scRubber *= smoothstep(.3, .7, scN(vec2(scP.x * 1.9, scP.z * .013)).r) * (.5 + .5 * scMid);
    scC = mix(scC, vec3(.012), .62 * scRubber);
    scRough = .9 + .2 * scFine - .25 * scRubber;
    vec2 scPool = vec2(abs(scP.x) - ${glsl(EDGE + 1.2)}, mod(scP.z - ${glsl(START)} + 30., 60.) - 30.);
    scGlow += (scC + .015) * vec3(1., .9, .72) * scNight * 9. / (1. + dot(scPool, scPool) * .1);
    ${mastLight}
  `,
  paint = `
    scC *= .62 + .38 * smoothstep(.28, .6, scN(scUv * .33).r * .6 + scFine * .4);
    scC *= .9 + .2 * scMid;
    vec2 scPool = vec2(abs(scP.x) - ${glsl(EDGE + 1.2)}, mod(scP.z - ${glsl(START)} + 30., 60.) - 30.);
    scGlow += (scC + .015) * vec3(1., .9, .72) * scNight * 9. / (1. + dot(scPool, scPool) * .1);
    ${mastLight}
  `;
const mast = 'scC *= .8 + .4 * scMid; scRough = .8;';
/** Asphalt, markings and the lamps' masts are one program (scenery-materials.ts, recipeBy). */
const pavementRecipe = (chosen: number): SceneryRecipe => ({
  name: 'runway',
  recipe: recipeBy('scPavement', [asphalt, paint, mast]),
  pars: 'uniform int scPavement;\n',
  uniforms: {scPavement: {value: chosen}}
});
const ASPHALT = 0,
  MARKING = 1,
  MAST = 2;
const surface = (color: T.ColorRepresentation, chosen: number) =>
  patchScenery(
    new T.MeshStandardMaterial({color, roughness: 0.9, metalness: 0}),
    groundScenery,
    pavementRecipe(chosen)
  );
function pavement(parent: T.Group, name: string, color: number, height: number, strips: Strip[]) {
  const vertices: number[] = [];
  for (const [x, z, width, length] of strips) {
    for (const [u, v] of [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [1, -1]
    ]) {
      const px = x + (u * width) / 2,
        pz = z + (v * length) / 2;
      vertices.push(px, height - (px * px + pz * pz) / (2 * PLANET.radius), pz);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, surface(color, name === 'SPH taxiway' ? ASPHALT : MARKING));
  mesh.name = name;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

// Segments run clockwise from the top, followed by the middle bar.
// Local coordinates are right and forward as seen on final approach.
const bars: Strip[] = [
  [0, 5, 2.8, 0.7],
  [1.1, 2.5, 0.6, 5],
  [1.1, -2.5, 0.6, 5],
  [0, -5, 2.8, 0.7],
  [-1.1, -2.5, 0.6, 5],
  [-1.1, 2.5, 0.6, 5],
  [0, 0, 2.8, 0.7]
];
const digits = {'0': '012345', '9': '012356', '2': '01346', '7': '012'} as const;

/** Edge, centre-line, threshold, approach, glide-path and taxiway lamps: lit from dusk to dawn. */
function runwayLamps(): Lamp[] {
  const lamps: Lamp[] = [];
  const add = (x: number, z: number, color: T.Vector3Tuple, size = 0.45, minPixels = 2.2) =>
    lamps.push({
      position: [x, 0.3 - (x * x + z * z) / (2 * PLANET.radius), z],
      color,
      size,
      minPixels
    });
  for (let z = START; z <= END; z += 60) for (const x of [-1, 1]) add(x * (EDGE + 1.2), z, [7, 6.4, 5.2]);
  for (let z = START + 30; z < END; z += 30) add(0, z, [4.5, 4.3, 3.8], 0.3, 1.6);
  for (let x = -EDGE; x <= EDGE; x += 3) {
    add(x, START - 1.5, [1.2, 9, 2.4]);
    add(x, END + 1.5, [10, 1, 0.6]);
  }
  for (let z = START - 30; z >= START - 270; z -= 30)
    for (const x of z < START - 150 ? [0] : [-1.5, 0, 1.5]) add(x, z, [8, 7.4, 6.2], 0.5, 2.4);
  for (const [i, x] of [-21, -18.5, -16, -13.5].entries())
    add(x, START + 300, i < 2 ? [9, 8.6, 7.6] : [10, 1, 0.6], 0.55, 2.4);
  for (const [x, y, z] of MASTS)
    for (const dz of [-0.9, 0.9])
      lamps.push({position: [x - 0.7, y - 0.4, z + dz], color: [9, 7.2, 4.2], size: 1.1, minPixels: 3});
  for (let x = EDGE + 5; x < 43; x += 8) for (const z of [-8.3, 8.3]) add(x, z, [0.7, 2.2, 10], 0.35, 1.8);
  return lamps;
}

export function addRunwayMarkings(site: T.Group) {
  const edge = RUNWAY.width / 2;
  // The runway strip itself is laid by the flight world: give it the asphalt of the taxiway.
  for (const o of site.children)
    if (o instanceof T.Mesh && o.geometry instanceof T.PlaneGeometry) o.material = surface(0x2c3134, ASPHALT);
  site.add(lampGlows(runwayLamps(), groundScenery));
  // The masts themselves: pole, crossbar and two lamp housings each.
  const steel = surface(0x26343a, MAST),
    parts: T.BufferGeometry[] = [];
  for (const [x, y, z] of MASTS) {
    parts.push(new T.CylinderGeometry(0.11, 0.22, y, 8).translate(x, y / 2, z));
    parts.push(new T.BoxGeometry(0.9, 0.5, 0.9).translate(x, 0.25, z));
    parts.push(new T.BoxGeometry(0.14, 1.2, 3.2).translate(x - 0.12, y - 0.3, z));
    for (const dz of [-1, 0, 1])
      for (const dy of [-0.3, 0.3])
        parts.push(new T.BoxGeometry(0.45, 0.48, 0.8).translate(x - 0.4, y - 0.3 + dy, z + dz));
  }
  const masts = new T.Mesh(mergeGeometries(parts), steel);
  masts.name = 'Apron floodlight masts';
  masts.castShadow = true;
  masts.userData.sharedAsset = true;
  site.add(masts);
  site.updateMatrix();
  const toPad = (x: number, y: number, z: number) =>
    new T.Vector3(x, y, z).applyMatrix4(site.matrix).sub(new T.Vector3(0, PLANET.radius, 0));
  remoteFloodlights.push(MASTS.map(([x, y, z]) => toPad(x - 1, y - 0.6, z)));
  // Graded shoulders: the strip does not end in a knife edge on the terrain.
  site.add(
    groundSkirt(
      groundScenery,
      [-EDGE, START, EDGE, END],
      7,
      (x, z) => 0.02 - (x * x + z * z) / (2 * PLANET.radius),
      40
    )
  );
  const apron = 43; // 0.5 m inside the SPH apron, in runway-site coordinates.
  pavement(site, 'SPH taxiway', 0x44494a, 0.025, [[(edge + apron) / 2, 0, apron - edge, 15]]);
  pavement(site, 'Taxiway centerline', 0xe6bd4a, 0.04, [[(edge + apron) / 2, 0, apron - edge, 0.24]]);
  const paint: Strip[] = [];
  for (let z = RUNWAY.center - RUNWAY.length / 2 + 65; z < RUNWAY.center + RUNWAY.length / 2 - 60; z += 22)
    paint.push([0, z, 0.25, 8]);
  pavement(site, 'Runway centerline', 0xd8d7bd, 0.04, paint);
  for (const end of [
    ['0', '9'],
    ['2', '7']
  ] as const) {
    const forward = end[0] === '0' ? 1 : -1;
    const threshold = RUNWAY.center - (forward * RUNWAY.length) / 2;
    const marks: Strip[] = [];
    for (const x of [-5.7, -3.4, 3.4, 5.7]) marks.push([x, threshold + forward * 10, 1, 12]);
    for (const [i, digit] of end.entries()) {
      for (const bar of digits[digit]) {
        const [x, z, width, length] = bars[Number(bar)];
        marks.push([-forward * (x + (i - 0.5) * 4.3), threshold + forward * (34 + z), width, length]);
      }
    }
    pavement(site, 'Runway ' + end.join(''), 0xe8e5d5, 0.04, marks);
  }
}
