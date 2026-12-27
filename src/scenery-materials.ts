// Procedural surface detail for the scenery models (space-center.glb, launchpad.glb) and the runway.
// The models are flat-coloured and merged per material, without usable UVs, so every source material is
// replaced by a MeshStandardMaterial whose shader adds joints, stains, panels, windows and lamps from the
// vertex position and normal in MODEL coordinates (the floating origin and the planet's rotation never
// reach the pattern). One recipe per source material name; one set of materials per SceneryContext, because
// the campus model is shared by two renderers that need their own night and time uniforms.
// No DOM here: the node tests build the pad and the campus copies through these functions.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {followContentTier, textureAnisotropy} from './render-quality.js';

type Uniforms = Record<string, T.IUniform<unknown>>;
export type SceneryContext = {
  /** Distinguishes the compiled programs of two contexts. */
  key: string;
  noise: T.IUniform<T.Texture>;
  /** Seconds, for blinking lamps. */
  time: T.IUniform<number>;
  /** 0 by day, 1 when lamps and windows are lit. */
  night: T.IUniform<number>;
  /** Height of the render target in pixels (kept by the context's lamp glows). */
  viewport: T.IUniform<number>;
  /** The pad's deck centre in the coordinates of the model the pad meshes belong to. */
  padOrigin: T.Vector3;
  /** Height of the ground under the buildings, in model coordinates. */
  ground: number;
  /** Extra shading after lighting (the overview's cloud shadows and haze), with its own uniforms. */
  atmosphere?: {pars: string; shade: string; uniforms: Uniforms};
  materials: Map<string, T.MeshStandardMaterial>;
};

let noise: T.DataTexture | undefined;
/**
 * 256² tiling noise, sampled instead of computing hashes per fragment: R and G hold two independent
 * fractal noises, A a blotchier one, B white noise (grain).
 */
export function sceneryNoise(): T.DataTexture {
  if (noise) return noise;
  const size = 256,
    data = new Uint8Array(size * size * 4);
  let seed = 40503;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const fractal = (octaves: number[]) => {
    const field = new Float32Array(size * size);
    let amplitude = 1;
    for (const cells of octaves) {
      const lattice = Float32Array.from({length: cells * cells}, random),
        at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)];
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const u = (x / size) * cells,
            v = (y / size) * cells,
            i = Math.floor(u),
            j = Math.floor(v),
            fu = u - i,
            fv = v - j,
            a = fu * fu * (3 - 2 * fu),
            b = fv * fv * (3 - 2 * fv);
          field[y * size + x] +=
            amplitude *
            ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
              (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
        }
      amplitude *= 0.55;
    }
    let low = Infinity,
      high = -Infinity;
    for (const v of field) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    return field.map(v => (v - low) / (high - low));
  };
  const r = fractal([4, 8, 16, 32, 64]),
    g = fractal([5, 10, 20, 40, 80]),
    a = fractal([3, 6, 12]);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = r[i] * 255;
    data[i * 4 + 1] = g[i] * 255;
    data[i * 4 + 2] = random() * 255;
    data[i * 4 + 3] = a[i] * 255;
  }
  noise = new T.DataTexture(data, size, size, T.RGBAFormat);
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.magFilter = T.LinearFilter;
  noise.minFilter = T.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  const made = noise;
  followContentTier(() => {
    made.anisotropy = textureAnisotropy();
    made.needsUpdate = true;
  });
  return noise;
}

export function sceneryContext(
  key: string,
  padOrigin: T.Vector3,
  ground: number,
  atmosphere?: SceneryContext['atmosphere']
): SceneryContext {
  return {
    key,
    noise: {value: sceneryNoise()},
    time: {value: 0},
    night: {value: 0},
    viewport: {value: 900},
    padOrigin,
    ground,
    atmosphere,
    materials: new Map()
  };
}

// Recipes. Available: scP (position above the material's origin), scNn (normal), scFlat (1 on floors and
// roofs), scUv (metres across the face: xz on floors, along-the-wall and height on walls), scAa (its
// footprint per pixel), scLo/scMid/scFine (noise at 80 m, 11 m and 1.4 m), scHash(cell). They change scC
// (albedo), scRough/scMetal (factors), scEmit (factor on the source emissive) and scGlow (added radiance).
// Every repeating mark fades to nothing before it gets finer than the pixels (scAa is metres per pixel):
// a far wall of tie holes or ribs that is only dimmed still beats against the pixel grid.
const concrete = `
  scC *= .5 + .3 * scMid + .22 * scLo + .2 * (scFine - .5);
  float scWallF = 1. - scFlat;
  // One more noise sample: rain streaks down walls, damp and oil on floors.
  vec4 scWear = scN(scFlat > .5 ? scUv * .031 + .37 : vec2(scUv.x * .33, scUv.y * .017) + .2);
  // Walls: formwork lifts every 1.2 m with rows of tie holes, pour joints every 6 m, rain streaks.
  float scNear = 1. - smoothstep(.02, .09, scAa);
  float scLift = scLine(abs(fract(scUv.y / 1.2) - .5) * 1.2, .012, scAa) * scNear;
  vec2 scTie = (fract(scUv / vec2(1.2, .6)) - .5) * vec2(1.2, .6);
  float scHole = (1. - smoothstep(.022, .04 + scAa, length(scTie))) * (1. - smoothstep(.012, .045, scAa));
  float scPour = scLine(abs(fract(scUv.x / 6.) - .5) * 6., .015, scAa) * (1. - smoothstep(.08, .4, scAa));
  scC *= 1. - scWallF * (.3 * scLift + .55 * scHole + .35 * scPour);
  scC *= 1. + scWallF * .1 * scLine(abs(abs(fract(scUv.y / 1.2) - .5) * 1.2 - .035), .012, scAa) * scNear;
  scC *= 1. + scWallF * (.2 * scHash(floor(vec2(scUv.x / 6., scUv.y / 1.2))) - .1) * (1. - smoothstep(.15, .5, scAa));
  float scStreak = smoothstep(.5, .85, scWear.a) * scWallF;
  scC *= 1. - .26 * scStreak;
  scC *= mix(1., mix(.5, 1., smoothstep(0., 1.6, scP.y)), scWallF);
  // Floors: slab joints with a light arris and dirt gathered along them, slab-to-slab tone, damp
  // blotches and glossy oil stains.
  vec2 scG = abs(fract(scUv / 6.) - .5) * 6.;
  float scJ = min(scG.x, scG.y), scJf = scFlat * (1. - smoothstep(.25, 1.2, scAa));
  scC *= 1. - .6 * scLine(scJ, .035, scAa) * scJf;
  scC *= 1. + .14 * scLine(abs(scJ - .1), .03, scAa) * scJf;
  scC *= 1. - .2 * (1. - smoothstep(0., .55, scJ)) * smoothstep(.35, .75, scMid) * scFlat;
  scC *= mix(1., .86 + .28 * scHash(floor(scUv / 6. + .5)), scFlat * (1. - smoothstep(1., 3., scAa)));
  float scBlot = smoothstep(.5, .85, scWear.a) * scFlat;
  float scOil = smoothstep(.7, .78, scWear.r * .7 + scMid * .3) * scFlat;
  scC *= 1. - .14 * scBlot;
  scC = mix(scC, scC * vec3(.62, .6, .57), scOil * .7);
  scRough = mix(.95 + .25 * scMid, .38, max(scOil, scBlot * .45));
  #ifdef SC_PAD
    float scR = length(scP.xz);
    // Blast scorch: a dark heart, radial tongues, and soot thrown along the two flame channels and out
    // of the deflectors at their north ends.
    float scTongue = scN(vec2(atan(scP.z, scP.x) * .55, scR * .011)).r;
    float scBurn = (1. - smoothstep(7., 30., scR)) * (.3 + 1.1 * scTongue);
    float scChannel = 1. - smoothstep(2.5, 9., abs(abs(scP.x) - 14.));
    scBurn = max(scBurn, scChannel * (1. - smoothstep(11., 37., abs(scP.z))) * (.4 + .8 * scLo));
    scBurn = max(scBurn, scChannel * (1. - smoothstep(4., 20., abs(scP.z + 22.))) * (.25 + 1.1 * scTongue) * scFlat);
    scBurn = max(scBurn, (1. - smoothstep(9., 15., scR)) * .75);
    scC = mix(scC, scC * vec3(.2, .17, .15), clamp(scBurn, 0., .88));
    scRough = mix(scRough, 1.2, clamp(scBurn, 0., 1.));
    // Blast walls (either side of each channel): soot rising from the foot, a hazard band under the top.
    float scBlast = step(abs(abs(abs(scP.x) - 14.) - 2.8), .45) * step(abs(scP.z), 12.3);
    scC *= 1. - scBlast * scWallF * .55 * (1. - smoothstep(.1, 1.3, scP.y - .5 * scStreak));
    float scBand = scBlast * scWallF * smoothstep(1.42, 1.44, scP.y) * (1. - smoothstep(1.7, 1.72, scP.y));
    float scStripe = fract((scUv.x + scP.y) * 1.1);
    vec3 scHazard = mix(vec3(.75, .5, .04), vec3(.03), smoothstep(.5 - scAa, .5 + scAa, scStripe) * (1. - smoothstep(1. - scAa * 2., 1., scStripe)));
    scHazard = mix(scHazard, vec3(.2, .14, .03), smoothstep(.15, .45, scAa));
    scC = mix(scC, scHazard * (.6 + .5 * scMid) * (1. - .5 * scStreak), scBand * (.55 + .45 * step(.3, scFine)));
    // Deflector faces: baked brown-black where the flame hits, streaked upward.
    float scDeflect = step(abs(abs(scP.x) - 14.), 2.56) * step(abs(scP.z + 14.3), 2.15) * step(.06, scP.y);
    scC = mix(scC, vec3(.035, .028, .024) * (.6 + .9 * scMid), scDeflect * (.55 + .4 * scTongue));
    // Tyre tracks of the transporter between the gate and the deck.
    float scTyre = (1. - smoothstep(.1, .34, abs(abs(scP.x + .5 * sin(scP.z * .11)) - 2.3))) * smoothstep(9., 13., scP.z) * scFlat;
    scC *= 1. - .4 * scTyre * smoothstep(.25, .6, scWear.g);
    // Rust and lime running down from the fixings of the pipe supports and mast footings is left to
    // the steel; here only the damp fan each deluge nozzle leaves toward the deck.
    vec2 scNoz = abs(scP.xz) - 9.6;
    scC *= 1. - .22 * scFlat * (1. - smoothstep(.3, 3.2, length(scNoz))) * smoothstep(.3, .7, scWear.g);
  #endif
`;
// Tar-sealed cracks: iso-lines of the blotchy noise, kept to patches so they do not read as contours.
export const asphaltCracks = `(scLine(abs(scN(scUv * .11).a - .5), .006, .012) * smoothstep(.5, .68, scN(scUv * .017 + .6).g))`;
const asphalt = `
  scC *= .7 + .34 * scFine + .3 * scMid;
  scC = mix(scC, scC * 1.45 + .008, .5 * smoothstep(.45, .9, scLo));
  scC *= 1. - .55 * ${asphaltCracks} * scFlat;
  scRough = .9 + .2 * scFine;
`;
const scorched = `
  scC *= .6 + .8 * scMid;
  scC += vec3(.012, .007, .004) * smoothstep(.4, .9, scLo) + .006 * scFine;
  scRough = .8 + .4 * scMid;
  #ifdef SC_PAD
    // The deck under the engines: an ablated pale heart, soot spokes thrown outward, a ring of
    // heat-browned refractory, and the joints of its segments.
    float scR = length(scP.xz), scA = atan(scP.z, scP.x);
    // Noise along the direction from the centre (a circle in the texture: no seam where the angle wraps).
    float scSpoke = scN(normalize(scP.xz + 1e-4) * 1.1 + scR * .03).r;
    scC = mix(scC, vec3(.075, .068, .06) * (.6 + .8 * scFine), (1. - smoothstep(.6, 3.2, scR + 1.5 * (scSpoke - .5))) * .7);
    scC = mix(scC, vec3(.06, .038, .026) * (.5 + scMid), smoothstep(2.5, 4.5, scR) * (1. - smoothstep(5., 7.8, scR)) * smoothstep(.45, .75, scSpoke) * .55);
    scC *= .78 + .4 * smoothstep(.25, .75, scSpoke);
    float scSeg = min(abs(fract(scA / .5236) - .5) * .5236 * max(scR, .5), abs(scR - 4.));
    scC *= 1. - .35 * scLine(scSeg, .025, scAa) * step(scR, 8.1) * (1. - smoothstep(.1, .5, scAa));
    scRough = mix(scRough, 1.3, .5);
  #endif
`;
const steel = `
  scC *= .82 + .36 * scMid;
  #ifdef SC_PAD
    vec2 scT = abs(scP.xz - vec2(-22., -12.));
    if (max(scT.x, scT.y) < 4.4 && scP.y > 1. && distance(scC, vec3(.12, .21, .23) * (.82 + .36 * scMid)) < .05) {
      // Obstruction marking on the service tower's structural steel (the vertices the model paints
      // steel blue; rails, stairs, screens and pipes keep their own paint): seven bands, red at both ends.
      scC = mix(vec3(.5, .07, .04), vec3(.7, .7, .66), step(.5, fract(scP.y / 9.714))) * (.8 + .4 * scMid);
      scMetal = .35;
    }
  #endif
  float scRust = smoothstep(.66, .86, scN(scUv * .037 + scP.zx * .011).r * .6 + scN(scUv * .13 + .4).a * .25 + scFine * .15);
  scC = mix(scC, vec3(.23, .1, .045) * (.7 + .6 * scFine), scRust * .32);
  scRough = mix(.8 + .3 * scMid, 1.35, scRust);
  scMetal *= .55 * (1. - scRust * .8);
`;
const cladding = `
  scC *= .88 + .16 * scMid + .1 * scLo;
  float scWall = 1. - scFlat;
  // Profiled sheet: fine vertical ribs (gone before they get finer than two pixels), then panels with a
  // shadowed seam and a lit lip beside it.
  scC *= 1. + scWall * .07 * sin(scUv.x * 15.7) * (1. - smoothstep(.03, .1, scAa));
  vec2 scPn = scUv / vec2(3.2, 2.4);
  vec2 scPg = abs(fract(scPn) - .5) * vec2(3.2, 2.4);
  float scPd = min(scPg.x, scPg.y), scPf = scWall * (1. - smoothstep(.2, .8, scAa));
  scC *= 1. - .45 * scLine(scPd, .03, scAa) * scPf;
  scC *= 1. + .1 * scLine(abs(scPd - .09), .03, scAa) * scPf;
  scC *= mix(1., .9 + .16 * scHash(floor(scPn + .5)), scWall * (1. - smoothstep(.5, 1.5, scAa)));
  // Weather: streaks of dirt washed down the sheet, darker under the eaves line of every panel row,
  // rust blooming at a few seams, grime splashed up from the ground.
  float scRun = scN(vec2(scUv.x * .33, scUv.y * .017)).a;
  scC *= 1. - .18 * scWall * smoothstep(.5, .85, scRun);
  scC = mix(scC, vec3(.3, .16, .07) * (.7 + .6 * scFine), scWall * .3 * smoothstep(.72, .9, scRun * .6 + scMid * .4) * (1. - smoothstep(.0, .5, scPg.y)));
  scC *= mix(1., mix(.5, 1., smoothstep(0., 3., scP.y)), scWall);
  scRough = .8 + .35 * scMid;
  // Night: ground floods wash the walls, in pools along the base.
  scGlow += scC * vec3(1., .8, .55) * scNight * scWall * exp(-max(scP.y, 0.) / 11.) *
    (.3 + .7 * pow(max(.5 + .5 * cos(scUv.x * .7), 0.), 2.)) * 1.5;
`;
// Windows with a room behind them: the room's back wall is found along the view ray (interior mapping,
// one cell per window), so it slides against the frame as the eye moves. By day the pane is a tinted
// mirror of the sky; lit rooms differ in colour and level and many stay dark.
const glazing = `
  vec2 scCell = vec2(1.6, 1.9);
  vec2 scW = scUv / scCell, scWc = floor(scW), scWf = fract(scW) - .5;
  float scPane = 1. - scFlat;
  float scFrame = max(smoothstep(.4, .45, abs(scWf.x)), smoothstep(.43, .47, abs(scWf.y))) * scPane;
  vec3 scV = normalize(vScEye);
  vec2 scVt = vec2(abs(scNn.x) > abs(scNn.z) ? scV.z : scV.x, scV.y) / max(dot(scV, scNn), .15);
  vec2 scHit = scWf - scVt * 1.1 / scCell;
  float scBack = step(max(abs(scHit.x), abs(scHit.y)), .5);
  // Back wall with a ceiling light; past its edge the ray lands on a side wall, ceiling or floor.
  float scRoom = mix(.28 + .3 * step(.5, scHit.y), .5 + .5 * smoothstep(.1, .42, scHit.y) - .25 * step(.5, scHash(scWc + floor(scHit * 3.))), scBack);
  float scOn = step(scHash(scWc), .5 * scNight) * (1. - scFrame) * scPane;
  vec3 scLamp = mix(vec3(1., .7, .4), vec3(.72, .85, 1.), step(.75, scHash(scWc + 7.3)));
  scGlow += scLamp * scOn * scRoom * (1.2 + 3. * scHash(scWc + 3.1)) * mix(.45, 1., scNight);
  scC = mix(vec3(.3, .4, .46) * (.8 + .4 * scLo), vec3(.06, .065, .07), scFrame);
  scMetal = mix(1.7, .3, scFrame);
  scRough = mix(.45, 3., scFrame);
`;
const paint = `
  scC *= .7 + .3 * smoothstep(.3, .62, scN(scUv * .33).r * .6 + scFine * .4);
  scC *= .9 + .2 * scMid;
`;
const foliage = `
  scC *= .62 + .7 * scN(scP.xz * .23).g;
  scC = mix(scC, scC * vec3(1.25, 1.15, .6), .45 * scLo);
  scC *= .7 + .4 * smoothstep(-.5, .8, scNn.y);
  scRough = 1.4;
`;
const plain = `scC *= .86 + .28 * scMid;`;
// Lamps: the source emissive colour times a day and a night level.
const lamp = `scEmit = mix(scLampLevels.x, scLampLevels.y, scNight);`;
// A short flash every 1.6 s, day and night.
const beacon = `scEmit = .5 + 16. * pow(max(0., sin(scTime * 3.927)), 24.);`;
const RECIPES = {concrete, asphalt, scorched, steel, cladding, glazing, paint, foliage, plain, lamp, beacon};
type Recipe = keyof typeof RECIPES;
const RECIPE_OF: Record<string, Recipe> = {
    'Weathered warm concrete': 'concrete',
    'Concrete variation': 'concrete',
    'Warm limestone concrete': 'concrete',
    'Paving stone': 'concrete',
    Asphalt: 'asphalt',
    'Service road': 'asphalt',
    'Scorched graphite': 'scorched',
    'Oxidised blue steel': 'steel',
    'Blue grey steel': 'steel',
    'Oxidised fasteners': 'steel',
    'Ivory cladding': 'cladding',
    'Warm white paint': 'cladding',
    'Blue glazing': 'glazing',
    'Road markings': 'paint',
    'Taxiway yellow': 'paint',
    'Safety ochre': 'paint',
    'Signal vermilion': 'paint',
    'Coastal tree canopy': 'foliage',
    'Coastal scrub': 'foliage',
    'Warm floodlight': 'lamp',
    'Airfield lamps': 'lamp',
    'Warning beacon': 'beacon'
  },
  /** Level of the lamps by day and by night. */
  LAMP_LEVELS: Record<string, T.Vector2Tuple> = {'Warm floodlight': [0.3, 11], 'Airfield lamps': [0.4, 8]};
/**
 * One of several recipes, chosen by a uniform: a program is linked for all of them and not for each. A phone takes an eighth of
 * a second over every link, with its picture standing still; a branch that a whole draw call takes the same way costs it nothing.
 */
export function recipeBy(chosen: string, recipes: readonly string[]): string {
  return recipes
    .map(
      (recipe, i) =>
        (i ? 'else ' : '') + (i < recipes.length - 1 ? `if (${chosen} == ${i}) ` : '') + `{${recipe}}`
    )
    .join('\n');
}
/** Materials of the launch complex: their origin is the deck centre and they get the pad's own lights. */
const PAD_MATERIALS = new Set([
  'Oxidised blue steel',
  'Safety ochre',
  'Scorched graphite',
  'Service road',
  'Warm floodlight',
  'Warm white paint',
  'Weathered warm concrete'
]);
/** The recipes the pad's materials have, and all others: two programs. */
const ON_PAD: readonly Recipe[] = [
    'concrete',
    'asphalt',
    'scorched',
    'steel',
    'cladding',
    'paint',
    'lamp',
    'plain'
  ],
  ELSEWHERE: readonly Recipe[] = [
    'concrete',
    'asphalt',
    'scorched',
    'steel',
    'cladding',
    'glazing',
    'paint',
    'foliage',
    'lamp',
    'beacon',
    'plain'
  ],
  paintBook = (recipes: readonly Recipe[]) =>
    recipeBy(
      'scPaint',
      recipes.map(name => RECIPES[name])
    );
/** Pad layers that lie flat on the ground or far from the deck: they never need to cast a shadow. */
export const FLAT_PAD_MATERIALS = new Set([
  'Safety ochre',
  'Scorched graphite',
  'Service road',
  'Warm floodlight'
]);
// The fourth floodlight mast and the tower's work lights are not real lights (the pad's budget is three):
// their diffuse light on the pad's own surfaces is added here, unshadowed. 350 = 1100 cd / pi, the radiance
// scale of the real masts.
const padLights = `
  #ifdef SC_PAD
    vec3 scMast = vec3(-30., 10.7, -26.) - scP;
    // Only on the deck and what stands on it: the ground beyond has no such light.
    // The same cone as the three real floodlights (launchpad-scenery.ts): aimed at the deck's middle.
    float scCone = smoothstep(.7648, 1., dot(-normalize(scMast), vec3(.7504, -.1176, .6503)));
    float scLit = max(dot(scNn, normalize(scMast)), 0.) * 730. / (dot(scMast, scMast) + 6.) * scCone *
      (1. - smoothstep(36., 40., max(abs(scP.x), abs(scP.z))));
    vec2 scTw = abs(scP.xz - vec2(-22., -12.));
    float scWork = step(max(scTw.x, scTw.y), 7.5) * step(1., scP.y) * (.25 + .75 * exp(-3. * fract((scP.y - 2.) / 4.)));
    scGlow += scC * scNight * (vec3(1., .86, .62) * scLit + vec3(.72, .84, 1.) * scWork * .9);
  #endif
`;
const pars = `
varying vec3 vScPos;
varying vec3 vScNormal;
varying vec3 vScEye;
uniform sampler2D scNoise;
uniform float scTime, scNight;
uniform vec3 scOrigin;
vec4 scN(vec2 p) { return texture2D(scNoise, p); }
float scHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float scLine(float d, float w, float aa) { return 1. - smoothstep(w, w + aa, d); }
`;

export type SceneryRecipe = {
  /** Program cache key of the recipe. */
  name: string;
  recipe: string;
  pad?: boolean;
  /** Extra fragment declarations and uniforms the recipe needs. */
  pars?: string;
  uniforms?: Uniforms;
  /** Extra vertex code after the position is set (may change `transformed`), and its declarations. */
  vertex?: string;
  vertexPars?: string;
};
/** Adds a recipe's procedural shading to a material (in place). */
export function patchScenery<M extends T.MeshStandardMaterial>(
  material: M,
  context: SceneryContext,
  {
    name,
    recipe,
    pad = false,
    pars: extraPars = '',
    uniforms = {},
    vertex = '',
    vertexPars = ''
  }: SceneryRecipe
): M {
  const origin = pad ? context.padOrigin : new T.Vector3(0, context.ground, 0),
    atmosphere = context.atmosphere;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, atmosphere?.uniforms, {
      scNoise: context.noise,
      scTime: context.time,
      scNight: context.night,
      scViewport: context.viewport,
      scOrigin: {value: origin}
    });
    shader.vertexShader =
      'varying vec3 vScPos;\nvarying vec3 vScNormal;\nvarying vec3 vScWorld;\nvarying vec3 vScEye;\n' +
      'attribute float scThin;\nuniform float scViewport;\n' +
      vertexPars +
      '\n' +
      shader.vertexShader
        .replace(
          '#include <project_vertex>',
          // To the eye, in model axes (camera-relative, so the floating origin costs no precision).
          '#include <project_vertex>\nvScEye = -mvPosition.xyz * mat3(modelViewMatrix);'
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vScPos = (instanceMatrix * vec4(position, 1.)).xyz;
          vScNormal = mat3(instanceMatrix) * normal;
        #else
          vScPos = position;
          vScNormal = normal;
        #endif
        vScWorld = (modelMatrix * vec4(vScPos, 1.)).xyz;
        // Rods, wires and rails thinner than a pixel and a half are swollen to that width: under MSAA
        // a sub-pixel member breaks into dashes, worst when it is lit against the night.
        if (scThin > 0.) {
          float scReach = length((modelViewMatrix * vec4(position, 1.)).xyz) * 1.5 / (projectionMatrix[1][1] * scViewport);
          transformed += normal * max(scReach - scThin, 0.);
        }
        ${vertex}`
        );
    shader.fragmentShader =
      (pad ? '#define SC_PAD\n' : '') +
      pars +
      'varying vec3 vScWorld;\n' +
      (atmosphere?.pars ?? '') +
      extraPars +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 scP = vScPos - scOrigin;
          vec3 scNn = normalize(vScNormal);
          // Floor patterns fade in and wall patterns out across the tilt where the projection changes,
          // so neither shows a seam on a curved roof or tank.
          float scFlat = smoothstep(.55, .85, abs(scNn.y));
          vec2 scUv = abs(scNn.y) > .85 ? scP.xz : vec2(abs(scNn.x) > abs(scNn.z) ? scP.z : scP.x, scP.y);
          float scAa = max(fwidth(scUv.x), fwidth(scUv.y));
          vec3 scC = diffuseColor.rgb, scGlow = vec3(0.);
          float scRough = 1., scMetal = 1., scEmit = 1.;
          float scLo = scN(scUv * .013).r, scMid = scN(scUv * .09).g, scFine = scN(scUv * .71).b;
          ${recipe}
          ${padLights}
          diffuseColor.rgb = scC;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * scRough, .05, 1.);'
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\nmetalnessFactor *= scMetal;'
        )
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n// Far lamp faces are left to their sprites (see lampGlows): as stray bright pixels they only glare.\ntotalEmissiveRadiance = totalEmissiveRadiance * mix(min(scEmit, 1.), scEmit, 1. - smoothstep(250., 700., length(vViewPosition))) + scGlow;'
        )
        .replace(
          '#include <opaque_fragment>',
          (atmosphere ? atmosphere.shade : '') + '\n#include <opaque_fragment>'
        );
  };
  material.customProgramCacheKey = () => `scenery:${context.key}:${name}:${pad}`;
  return material;
}

const sources = new WeakMap<T.Material, T.MeshStandardMaterial>();
/** The context's dressed material for a model material (or for one dressed for another context). */
export function sceneryMaterial(material: T.Material, context: SceneryContext): T.Material {
  const source = sources.get(material) ?? material;
  if (!(source instanceof T.MeshStandardMaterial)) return material;
  let dressed = context.materials.get(source.name);
  if (!dressed) {
    dressed = source.clone();
    // The models' emissive strength was tuned for the old direct rendering: the recipes set the level.
    dressed.emissiveIntensity = 1;
    dressed.envMapIntensity = 0.6;
    // The models export double-sided; every layer behind the nearest is shaded in full on `low` (and
    // inside one merged mesh on every tier), so only the faces turned to the eye are drawn. Shadows keep
    // both sides: a single-sided sheet must still shade the ground.
    dressed.side = T.FrontSide;
    dressed.shadowSide = T.DoubleSide;
    const pad = PAD_MATERIALS.has(source.name),
      book = pad ? ON_PAD : ELSEWHERE;
    patchScenery(dressed, context, {
      name: 'paints',
      recipe: paintBook(book),
      pad,
      pars: 'uniform int scPaint;\nuniform vec2 scLampLevels;\n',
      uniforms: {
        scPaint: {value: book.indexOf(RECIPE_OF[source.name] ?? 'plain')},
        scLampLevels: {value: new T.Vector2(...(LAMP_LEVELS[source.name] ?? [1, 1]))}
      }
    });
    sources.set(dressed, source);
    context.materials.set(source.name, dressed);
  }
  return dressed;
}

const baked = new WeakMap<T.BufferGeometry, T.BufferGeometry>();
/**
 * Gives every mesh under `root` its context material. The recipes read model coordinates from the
 * vertices, so a mesh's own offset (the exporter leaves each merged mesh at its centre) is moved into a
 * copy of its geometry; the meshes' parents must not be transformed below `root`.
 */
export function dressScenery(root: T.Object3D, context: SceneryContext) {
  root.traverse(o => {
    if (!(o instanceof T.Mesh) || o === root) return;
    o.updateMatrix();
    if (!o.matrix.equals(identity)) {
      const source: T.BufferGeometry = o.geometry,
        geometry = baked.get(source) ?? source.clone().applyMatrix4(o.matrix);
      baked.set(source, geometry);
      o.geometry = geometry;
      o.position.set(0, 0, 0);
      o.quaternion.identity();
      o.scale.set(1, 1, 1);
      o.updateMatrix();
    }
    markThinMembers(o.geometry);
    if (o.material instanceof T.Material) o.material = sceneryMaterial(o.material, context);
  });
}
const marked = new WeakSet<T.BufferGeometry>();
/**
 * Adds the `scThin` attribute the scenery shader widens thin members by: per vertex, the radius of the
 * rod it belongs to, or 0. A connected piece counts as a rod when its surface area is that of a cylinder
 * thinner than 13 cm along its longest extent (wires, rails, posts, braces, lamp masts).
 */
export function markThinMembers(geometry: T.BufferGeometry) {
  if (marked.has(geometry)) return;
  marked.add(geometry);
  const position = geometry.attributes.position,
    index = geometry.index,
    count = position.count,
    corners = index ? index.count : count,
    corner = (i: number) => (index ? index.getX(i) : i);
  // Flat-shaded faces do not share vertices: join pieces through coincident positions.
  const parent = Int32Array.from({length: count}, (_, i) => i),
    find = (i: number) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    },
    welded = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position.getX(i) * 500)},${Math.round(position.getY(i) * 500)},${Math.round(position.getZ(i) * 500)}`,
      first = welded.get(key);
    if (first === undefined) welded.set(key, i);
    else parent[find(i)] = find(first);
  }
  for (let i = 0; i + 2 < corners; i += 3) {
    const a = find(corner(i));
    parent[find(corner(i + 1))] = a;
    parent[find(corner(i + 2))] = a;
  }
  const area = new Float64Array(count),
    low = new Float64Array(count * 3).fill(Infinity),
    high = new Float64Array(count * 3).fill(-Infinity),
    a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3();
  for (let i = 0; i + 2 < corners; i += 3) {
    a.fromBufferAttribute(position, corner(i));
    b.fromBufferAttribute(position, corner(i + 1));
    c.fromBufferAttribute(position, corner(i + 2));
    area[find(corner(i))] += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  for (let i = 0; i < count; i++) {
    const root = find(i) * 3;
    for (let k = 0; k < 3; k++) {
      const v = position.getComponent(i, k);
      low[root + k] = Math.min(low[root + k], v);
      high[root + k] = Math.max(high[root + k], v);
    }
  }
  const thin = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const root = find(i),
      length = Math.hypot(
        high[root * 3] - low[root * 3],
        high[root * 3 + 1] - low[root * 3 + 1],
        high[root * 3 + 2] - low[root * 3 + 2]
      ),
      radius = area[root] / (2 * Math.PI * length);
    if (length > 0.8 && radius < 0.13) thin[i] = Math.max(radius, 0.005);
  }
  geometry.setAttribute('scThin', new T.BufferAttribute(thin, 1));
}
const identity = new T.Matrix4();

export type Lamp = {
  position: T.Vector3Tuple;
  /** Radiance at night (HDR: 4 to 16 blooms). */
  color: T.Vector3Tuple;
  /** Radius of the glow in metres and its smallest size on screen in pixels. */
  size: number;
  minPixels?: number;
  /** Angular rate of a flashing lamp in rad/s (0: steady). */
  flash?: number;
  /** Level by day as a fraction of the night level. */
  day?: number;
};
/**
 * Lamp glows as one draw call of additive sprites: geometry of a lamp's real size turns sub-pixel and
 * flickers under MSAA a few hundred metres away, a sprite with a minimum pixel size stays a steady dot.
 * `tick` runs before every draw (the object is never culled), for whatever follows the same clock.
 */
export function lampGlows(
  lamps: readonly Lamp[],
  context: SceneryContext,
  tick?: (object: T.Points, camera: T.Camera, renderer: T.WebGLRenderer) => void
) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      lamps.flatMap(l => l.position),
      3
    )
  );
  geometry.setAttribute(
    'lampColor',
    new T.Float32BufferAttribute(
      lamps.flatMap(l => l.color),
      3
    )
  );
  geometry.setAttribute(
    'lampShape',
    new T.Float32BufferAttribute(
      lamps.flatMap(l => [l.size, l.minPixels ?? 2, l.flash ?? 0, l.day ?? 0]),
      4
    )
  );
  const viewport = context.viewport;
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    ...ADDED_LIGHT,
    uniforms: {scNight: context.night, scTime: context.time, scViewport: viewport},
    vertexShader: `attribute vec3 lampColor; attribute vec4 lampShape;
      uniform float scNight, scTime, scViewport;
      varying vec3 vColor;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mvPosition;
        float level = mix(lampShape.w, 1., scNight);
        if (lampShape.z > 0.) level *= .03 + pow(max(0., sin(scTime * lampShape.z)), 24.);
        float pixels = lampShape.x * projectionMatrix[1][1] * scViewport / max(-mvPosition.z, .1);
        gl_PointSize = clamp(pixels, lampShape.y, 128.);
        // Held at its minimum size a far lamp would keep its full light: let it fade, slowly.
        vColor = lampColor * level * clamp(sqrt(pixels / lampShape.y), .3, 1.);
        // From high altitude the sprites would pile into one blob: gone beyond 12 km.
        vColor *= 1. - smoothstep(4000., 12000., -mvPosition.z);
        // A sprite held at its minimum size stays under the bloom threshold: a few far pixels of full
        // lamp radiance bloom into a glare many times the lamp's size.
        vColor = min(vColor, vec3(2.2 + 14. * clamp(pixels / lampShape.y - 1., 0., 1.)));
        #include <logdepthbuf_vertex>
      }`,
    // A lamp seen through a lens: a small hot core (HDR, so the bloom carries its glow), a tight halo, and
    // a faint horizontal streak. The halo stays under the bloom threshold: a rack of six does not add up
    // to a disc many times the fixture's size.
    fragmentShader: `varying vec3 vColor;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = (gl_PointCoord - .5) * 2.;
        float r = length(p);
        float core = exp(-r * r * 22.),
          halo = .07 * pow(max(1. - r, 0.), 3.),
          streak = .1 * exp(-abs(p.y) * 26.) * pow(max(1. - abs(p.x), 0.), 2.);
        gl_FragColor = vec4(vColor * core + min(vColor, vec3(6.)) * (halo + streak), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const points = new T.Points(geometry, material);
  points.frustumCulled = false;
  points.userData.sharedAsset = true;
  const size = new T.Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    viewport.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y;
    tick?.(points, camera, renderer);
  };
  return points;
}

const skirts = new WeakMap<SceneryContext, T.MeshStandardMaterial>();
/**
 * A soft band of worn, darker ground around a paved rectangle (x0, z0, x1, z1 in the parent's
 * coordinates): it takes the hard edge off an apron lying on terrain of any colour. `height` gives the
 * ground's y at a point, `step` the longest segment along a side (for strips that follow the planet's curve).
 */
export function groundSkirt(
  context: SceneryContext,
  [x0, z0, x1, z1]: readonly [number, number, number, number],
  margin: number,
  height: (x: number, z: number) => number,
  step = Infinity
): T.Mesh {
  const corners = [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1]
  ];
  // Perimeter points with the outward direction of the fading edge (diagonal at the corners).
  const ring: [x: number, z: number, nx: number, nz: number][] = [];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i],
      [bx, bz] = corners[(i + 1) % 4],
      [px, pz] = corners[(i + 3) % 4],
      length = Math.hypot(bx - ax, bz - az),
      pieces = Math.max(1, Math.ceil(length / step)),
      tx = (bx - ax) / length,
      tz = (bz - az) / length,
      before = Math.hypot(ax - px, az - pz);
    ring.push([ax, az, tz + (az - pz) / before, -tx - (ax - px) / before]);
    for (let k = 1; k < pieces; k++)
      ring.push([ax + ((bx - ax) * k) / pieces, az + ((bz - az) * k) / pieces, tz, -tx]);
  }
  const positions: number[] = [],
    colors: number[] = [],
    index: number[] = [];
  for (const [x, z, nx, nz] of ring) {
    const ox = x + nx * margin,
      oz = z + nz * margin;
    positions.push(x, height(x, z), z, ox, height(ox, oz), oz);
    colors.push(1, 1, 1, 1, 1, 1, 1, 0);
  }
  for (let i = 0; i < ring.length; i++) {
    const a = i * 2,
      b = ((i + 1) % ring.length) * 2;
    index.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  let material = skirts.get(context);
  if (!material) {
    material = patchScenery(
      new T.MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        roughness: 1,
        metalness: 0,
        side: T.DoubleSide,
        // (Flat: nothing of it lies behind itself, so one pass and one program do.)
        forceSinglePass: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }),
      context,
      {
        name: 'skirt',
        recipe: `
          // A gravel verge against the paving, then trodden earth thinning into the terrain.
          float scVerge = smoothstep(.72, .86, diffuseColor.a + .12 * (scN(scP.xz * .21).r - .5));
          scC = mix(vec3(.12, .105, .085), vec3(.3, .28, .25) * (.55 + .9 * scN(scP.xz * 2.3).b), scVerge) *
            (.7 + .6 * scN(scP.xz * .09).g) * (.8 + .4 * scFine);
          diffuseColor.a = max(clamp(diffuseColor.a * 2.2 - .7 * scN(scP.xz * .035).r, 0., 1.) * .6, scVerge * .95);
          // Centimetres above the terrain: fade out before depth precision makes it shimmer.
          diffuseColor.a *= 1. - smoothstep(1500., 5000., length(vViewPosition));
          // Floodlit, the band would draw the apron's outline in light on unlit terrain: nearly gone at night.
          diffuseColor.a *= 1. - .8 * scNight;`
      }
    );
    skirts.set(context, material);
  }
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Ground skirt';
  mesh.receiveShadow = true;
  mesh.userData.sharedAsset = true;
  return mesh;
}

/**
 * A wide, soft pool of lamp light on the ground around a floodlit place, added to whatever terrain lies
 * under it (the terrain's own shader takes no point lights). One additive disc, lit only at night.
 */
export function lightPool(
  context: SceneryContext,
  radius: number,
  height: (x: number, z: number) => number
): T.Mesh {
  const geometry = new T.CircleGeometry(radius, 48).rotateX(-Math.PI / 2),
    position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) position.setY(i, height(position.getX(i), position.getZ(i)));
  const mesh = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      ...ADDED_LIGHT,
      uniforms: {scNight: context.night, scRadius: {value: radius}},
      vertexShader: `varying vec2 vPool;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vPool = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `varying vec2 vPool; uniform float scNight, scRadius;
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          float fall = 1. - smoothstep(.25, 1., length(vPool) / scRadius);
          gl_FragColor = vec4(vec3(.026, .022, .013) * fall * fall * scNight, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    })
  );
  mesh.name = 'Light pool';
  mesh.userData.sharedAsset = true;
  return mesh;
}
