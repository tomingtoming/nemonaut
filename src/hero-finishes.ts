// Finishes of the hero parts' machinery. A detailed engine shows some fifteen different surfaces; one
// material each would be fifteen draw calls. Instead all hardware of a node is one mesh of the material
// `Hero hardware`, and every vertex carries the number of its finish: the vertex shader looks the finish up
// in the tables below. Only surfaces a paint scheme may recolour keep materials of their own names
// (part-materials.ts LOOKS).
// The models carry one attribute for this, `_tone` (four normalized bytes, written by
// assets-source/nemonaut_hero.py): heat tint, soot, finish number, baked openness (1 open, 0 enclosed).
// Models without it get the neutral value.

import {ShaderChunk} from 'three';
/** Material name of the merged hardware meshes. */
export const HERO_HARDWARE = 'Hero hardware';
export const HERO_FINISH_COUNT = 88;
/** Extra detail patterns of the part shader, after part-materials.ts PATTERN. */
export const HERO_PATTERN = {
  tubes: 5,
  braid: 6,
  quilt: 7,
  seam: 8,
  plies: 9,
  bayX: 10,
  bayZ: 11,
  lit: 12,
  cabin: 13,
  grain: 14
} as const;

type Finish = readonly [
  name: string,
  color: readonly [number, number, number],
  metalness: number,
  roughness: number,
  brushing: number,
  pattern: number,
  grime: number
];
/** Linear albedo (specular colour for metals). The order is the file format: append, never reorder. */
export const HERO_FINISHES: readonly Finish[] = [
  ['neutral', [0.5, 0.5, 0.5], 0, 0.6, 0, 0, 0],
  ['steel', [0.58, 0.565, 0.54], 1, 0.36, 0.5, 0, 0.2],
  ['titanium', [0.4, 0.385, 0.37], 1, 0.42, 0.1, 0, 0.2],
  ['cast', [0.76, 0.75, 0.725], 1, 0.5, 0, 0, 0.2],
  ['bell', [0.52, 0.49, 0.45], 1, 0.34, 0, HERO_PATTERN.tubes, 0.15],
  ['niobium', [0.1, 0.094, 0.091], 0.55, 0.5, 0.2, 0, 0.3],
  ['copper', [0.72, 0.4, 0.25], 1, 0.34, 0.2, 0, 0.2],
  ['graphite', [0.055, 0.058, 0.062], 0.1, 0.5, 0, 0, 0.3],
  ['white', [0.74, 0.73, 0.7], 0, 0.42, 0, 0, 0.3],
  ['accent', [0.72, 0.13, 0.025], 0, 0.42, 0, 0, 0.25],
  ['rubber', [0.021, 0.021, 0.022], 0, 0.82, 0, 0, 0.4],
  ['fabric', [0.38, 0.375, 0.36], 0, 0.88, 0, 2, 0.4],
  ['foilGold', [0.86, 0.56, 0.2], 1, 0.3, 0, 3, 0.15],
  ['foilSilver', [0.78, 0.77, 0.75], 1, 0.3, 0, 3, 0.15],
  ['aluminium', [0.68, 0.69, 0.7], 1, 0.42, 0.1, 0, 0.05],
  ['cork', [0.2, 0.135, 0.085], 0, 0.93, 0, 4, 0.3],
  ['cable', [0.028, 0.029, 0.032], 0, 0.6, 0, 0, 0.1],
  ['ptfe', [0.6, 0.6, 0.57], 0, 0.5, 0, 0, 0.1],
  ['primer', [0.24, 0.26, 0.16], 0, 0.6, 0, 0, 0.3],
  ['chrome', [0.72, 0.73, 0.74], 1, 0.09, 0, 0, 0.02],
  ['brass', [0.62, 0.46, 0.2], 1, 0.34, 0.1, 0, 0.2],
  ['anodBlue', [0.05, 0.13, 0.36], 0.85, 0.36, 0, 0, 0.05],
  ['tag', [0.55, 0.025, 0.02], 0, 0.6, 0, 0, 0],
  ['tyre', [0.036, 0.036, 0.0365], 0, 0.88, 0, 0, 0.1],
  ['darkGlass', [0.012, 0.016, 0.02], 0, 0.06, 0, 0, 0],
  ['ceramic', [0.42, 0.41, 0.385], 0, 0.9, 0, HERO_PATTERN.quilt, 0.35],
  ['carbon', [0.032, 0.033, 0.036], 0.1, 0.38, 0, HERO_PATTERN.braid, 0.1],
  ['braid', [0.5, 0.49, 0.46], 1, 0.46, 0, HERO_PATTERN.braid, 0.2],
  ['hot', [0.5, 0.45, 0.4], 1, 0.4, 0.2, 0, 0.3],
  ['yellow', [0.68, 0.42, 0.03], 0, 0.45, 0, 0, 0.3],
  ['interior', [0.11, 0.115, 0.12], 0, 0.7, 0, 0, 0.2],
  ['void', [0.006, 0.006, 0.006], 0, 0.95, 0, 0, 0],
  ['kapton', [0.5, 0.21, 0.035], 0.25, 0.32, 0, 3, 0.1],
  ['fastener', [0.62, 0.61, 0.59], 1, 0.5, 0, 0, 0.1],
  ['pyrolytic', [0.075, 0.075, 0.078], 0.1, 0.66, 0, HERO_PATTERN.plies, 0.2],
  ['nickel', [0.56, 0.52, 0.46], 1, 0.36, 0.1, 0, 0.2],
  // (Lane C: a gap is darker than any paint: at a tenth it was a pale wire on black.)
  ['seam', [0.14, 0.14, 0.145], 0, 0.95, 0, HERO_PATTERN.seam, 0],
  ['anodBlack', [0.032, 0.033, 0.037], 0.4, 0.42, 0, 0, 0],
  // Cooled walls by their number of tubes, given as 100 + tubes.
  ['tubes160', [0.55, 0.52, 0.48], 1, 0.34, 0, 260, 0.4],
  ['tubes220', [0.55, 0.52, 0.48], 1, 0.34, 0, 320, 0.4],
  ['tubes300', [0.55, 0.52, 0.48], 1, 0.34, 0, 400, 0.4],
  ['tubes400', [0.55, 0.52, 0.48], 1, 0.34, 0, 500, 0.4],
  ['paleCeramic', [0.55, 0.52, 0.46], 0, 0.85, 0, 0, 0.6],
  ['compressor', [0.5, 0.5, 0.51], 0.9, 0.38, 0.3, 0, 0],
  ['liner', [0.62, 0.62, 0.6], 0, 0.6, 0, 0, 0],
  ['lens', [0.8, 0.82, 0.8], 0, 0.06, 0, 0, 0],
  // The opening of a gear bay: the shader looks into a box behind it (its long side along X or Z).
  ['bayX', [0.42, 0.43, 0.38], 0, 0.8, 0, HERO_PATTERN.bayX, 0],
  ['bayZ', [0.42, 0.43, 0.38], 0, 0.8, 0, HERO_PATTERN.bayZ, 0],
  // Cockpits: seat cushions, straps, the lines on a display (lit).
  ['canvas', [0.11, 0.12, 0.085], 0, 0.95, 0, HERO_PATTERN.cabin, 0.2],
  ['strap', [0.3, 0.29, 0.24], 0, 0.9, 0, HERO_PATTERN.cabin, 0.2],
  ['suit', [0.2, 0.215, 0.165], 0, 0.92, 0, HERO_PATTERN.cabin, 0.1],
  ['helmet', [0.7, 0.7, 0.68], 0, 0.25, 0, HERO_PATTERN.cabin, 0],
  // Gear: semi-gloss paint, plated links, forgings, painted hubs, the lettering of a tyre.
  ['gloss', [0.7, 0.7, 0.685], 0, 0.24, 0, 0, 0.05],
  ['cadmium', [0.62, 0.54, 0.36], 1, 0.36, 0, 0, 0.1],
  ['forged', [0.4, 0.4, 0.41], 1, 0.46, 0, 0, 0.1],
  ['hub', [0.46, 0.475, 0.49], 0, 0.3, 0, 0, 0.1],
  ['mould', [0.075, 0.075, 0.078], 0, 0.75, 0, 0, 0],
  ['bayPaint', [0.36, 0.4, 0.3], 0, 0.55, 0, 0, 0.2],
  ['rescue', [0.6, 0.15, 0.03], 0, 0.7, 0, 0, 0.1],
  // Ships and lamps: cast bronze, galvanised steel, deck paint, tarpaulin, inflated tubes, lit lamps by colour.
  ['bronze', [0.62, 0.4, 0.17], 1, 0.3, 0.3, 0, 0.1],
  ['galvanised', [0.5, 0.52, 0.53], 1, 0.5, 0, 0, 0.1],
  ['deckGrey', [0.17, 0.185, 0.195], 0, 0.85, 0, 0, 0.3],
  ['tarpaulin', [0.045, 0.1, 0.2], 0, 0.85, 0, 2, 0.1],
  ['tubeOrange', [0.62, 0.13, 0.02], 0, 0.55, 0, 0, 0.1],
  ['lampWhite', [2.6, 2.4, 2.0], 0, 0.3, 0, HERO_PATTERN.lit, 0],
  ['lampRed', [2.8, 0.08, 0.05], 0, 0.3, 0, HERO_PATTERN.lit, 0],
  ['lampGreen', [0.05, 2.4, 0.5], 0, 0.3, 0, HERO_PATTERN.lit, 0],
  ['lampAmber', [3, 1.1, 0.08], 0, 0.3, 0, HERO_PATTERN.lit, 0],
  ['cells', [0.02, 0.035, 0.12], 0.4, 0.22, 0, 1, 0],
  ['screen', [0.1, 0.75, 0.42], 0, 0.5, 0, HERO_PATTERN.lit, 0],
  // Walls of a manned cabin under its own dim lamp: brown in the shade by day, seen from afar at night.
  ['cabinLit', [0.062, 0.048, 0.029], 0, 0.8, 0, HERO_PATTERN.lit, 0],
  // Crews without a space suit: skin, hair, shirt, dark cloth, overalls.
  ['face', [0.47, 0.27, 0.18], 0, 0.55, 0, HERO_PATTERN.cabin, 0],
  ['faceDeep', [0.17, 0.085, 0.05], 0, 0.55, 0, HERO_PATTERN.cabin, 0],
  ['hair', [0.024, 0.017, 0.013], 0, 0.6, 0, 0, 0],
  ['shirt', [0.62, 0.64, 0.67], 0, 0.88, 0, HERO_PATTERN.cabin, 0],
  ['navy', [0.02, 0.028, 0.06], 0, 0.88, 0, HERO_PATTERN.cabin, 0],
  ['overall', [0.4, 0.115, 0.022], 0, 0.88, 0, HERO_PATTERN.cabin, 0],
  // Grains that glow by themselves.
  ['grain', [0.9, 0.012, 0.004], 0, 0.42, 0, HERO_PATTERN.grain, 0]
];

/** The tables as uniform arrays: (colour, metalness) and (roughness, brushing, pattern, grime) per finish. */
export function heroFinishTables(): {surface: Float32Array; detail: Float32Array} {
  const surface = new Float32Array(HERO_FINISH_COUNT * 4),
    detail = new Float32Array(HERO_FINISH_COUNT * 4);
  for (const [i, [, color, metalness, ...rest]] of HERO_FINISHES.entries()) {
    surface.set([...color, metalness], i * 4);
    detail.set(rest, i * 4);
  }
  return {surface, detail};
}

/**
 * The tone of a surface, in the detail shader's scope: temper colours of heated steel, soot, both broken up
 * by the noise so that no edge runs straight.
 */
export const TONE_FRAGMENT = /* glsl */ `
  {
    float heat = vPartTone.x, soot = vPartTone.y;
    #ifdef PART_HERO
    // (On a bay's patch these channels carry the box behind it.)
    if (vHeroDetail.z > 9.5 && vHeroDetail.z < 11.5) heat = soot = 0.0;
    #endif
    if (heat > 0.004) {
      // Oxide colours by temperature: straw, bronze, purple, blue, then a dull grey-brown scale.
      float h = clamp(heat + (grain.g - 0.5) * 0.06 * heat, 0.0, 1.0);
      vec3 oxide = mix(vec3(1.0), vec3(0.92, 0.79, 0.58), smoothstep(0.02, 0.28, h));
      oxide = mix(oxide, vec3(0.66, 0.47, 0.33), smoothstep(0.28, 0.46, h));
      oxide = mix(oxide, vec3(0.42, 0.33, 0.4), smoothstep(0.46, 0.6, h));
      oxide = mix(oxide, vec3(0.32, 0.38, 0.52), smoothstep(0.6, 0.74, h));
      oxide = mix(oxide, vec3(0.27, 0.25, 0.23), smoothstep(0.78, 0.95, h));
      diffuseColor.rgb *= oxide;
      roughnessFactor += 0.16 * smoothstep(0.75, 1.0, h);
    }
    if (soot > 0.004) {
      float s = clamp(soot * (0.75 + 0.5 * cloud.g) + (grain.g - 0.5) * 0.25 * soot, 0.0, 1.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.017, 0.0155, 0.0145), s);
      roughnessFactor = mix(roughnessFactor, 0.92, s * 0.85);
      metalnessFactor *= 1.0 - 0.9 * s;
    }
  }
`;
/**
 * What only hardware has: a surface whose marks have a cause. Machining lines follow the turning, dirt
 * sits where the baked openness is low, thin streaks run down from there; no cloud of dirt anywhere.
 * Patterns fade to a rougher plain surface before their lines get as thin as pixels.
 */
export const HERO_PATTERN_FRAGMENT = /* glsl */ `
  roughnessFactor = vHeroDetail.x + (grain.g - 0.5) * 0.05;
  if (vHeroDetail.y > 0.0) {
    float around = atan(pp.z, pp.x) * 0.15915, fine = clamp(0.003 / px, 0.0, 1.0),
      line = texture2D(partNoise, vec2(around * 0.5, pp.y * 11.0)).g * (tw.x + tw.z)
        + texture2D(partNoise, vec2(around * 0.5, length(pp.xz) * 11.0)).g * tw.y;
    roughnessFactor += (line - 0.5) * 0.22 * vHeroDetail.y * fine;
  }
  {
    float crevice = 1.0 - smoothstep(0.08, 0.5, vPartTone.w);
    diffuseColor.rgb *= 1.0 - 0.3 * crevice;
    roughnessFactor += 0.12 * crevice;
    float streaks = smoothstep(0.55, 0.8, texture2D(partNoise, vec2(atan(pp.z, pp.x) * 9.0, pp.y * 0.5)).g);
    diffuseColor.rgb *= 1.0 - 0.09 * vHeroDetail.w * streaks * (tw.x + tw.z);
    roughnessFactor += 0.1 * vHeroDetail.w * streaks * (tw.x + tw.z);
  }
  if (partDetail.z > 99.0 || (partDetail.z > 4.5 && partDetail.z < 5.5)) {
    // Channel wall of a cooled nozzle: a fixed number of tubes from the throat to the lip, widening with it.
    float radius = length(pp.xz), around = atan(pp.z, pp.x), count = partDetail.z > 99.0 ? partDetail.z - 100.0 : 220.0,
      width = 6.2832 * radius / count, across = max(px * radius / max(0.001, abs(radius)), 1e-5),
      phase = around * count * 0.5, tube = abs(sin(phase)), show = clamp((width / across - 2.5) / 4.5, 0.0, 1.0),
      // (lane G: half a pixel in the wave's own measure; the crease between two tubes is drawn no sharper)
      blur = 3.1416 * across / width, side = clamp(sin(phase) / max(blur, 0.001), -1.0, 1.0);
    diffuseColor.rgb *= mix(0.92, 0.72 + 0.28 * smoothstep(-0.5 * blur, 0.45 + blur, tube), show);
    // The angle's screen derivative, taken from the position: atan jumps at the seam behind.
    vec2 turn = vec2(dot(dFdx(pp.xz), vec2(-pp.z, pp.x)), dot(dFdy(pp.xz), vec2(-pp.z, pp.x))) / max(radius * radius, 1e-5);
    slope += width * 0.1 * cos(phase) * side * count * 0.5 * turn * show;
    roughnessFactor += 0.1 * (1.0 - show);
  } else if (partDetail.z > 13.5) {
    // Grains side by side, each with its own light, deep red. (On a wreck its colour is taken down, and the light with it.)
    vec2 q = flatUv / vec2(0.0085, 0.0074);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec3 lot = fract(sin(vec3(dot(floor(q), vec2(12.9898, 78.233)), dot(floor(q), vec2(39.346, 11.135)), dot(floor(q), vec2(73.156, 52.235)))) * 43758.5453);
    float off = length(fract(q) - 0.5 - 0.22 * (lot.xy - 0.5)), wide = 0.3 + 0.16 * lot.z, show = clamp(0.005 / px - 0.5, 0.0, 1.0),
      each = (1.0 - smoothstep(0.35 * wide, wide, off)) * (0.25 + 1.5 * lot.z * lot.z), pile = 0.35 + 1.3 * cloud.g;
    totalEmissiveRadiance += vHeroSurface.rgb * diffuse * 1.35 * mix(0.42, each, show) * pile * (1.0 - 0.8 * vPartTone.y);
    diffuseColor.rgb *= vec3(0.22, 0.6, 0.6);
  } else if (partDetail.z > 12.5) {
    // Pilot and seat, in the light of the instruments: nothing by day, at night all there is to see of them.
    totalEmissiveRadiance += min(vHeroSurface.rgb, 0.35) * vec3(0.12, 0.19, 0.14);
  } else if (partDetail.z > 11.5) {
    // A lit display.
    totalEmissiveRadiance += vHeroSurface.rgb * 1.6;
    diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.6)) * 0.4;
  } else if (partDetail.z > 9.5) {
    // The opening of a gear bay: the flat patch shows the inside of a box behind it (interior mapping). The box
    // comes per vertex: half width, place along the length, length.
    float hw = vPartTone.x * 2.0, len = vPartTone.w * 8.0, deep = min(1.7 * hw, 0.9);
    bool alongZ = partDetail.z > 10.5;
    vec3 eye = pp - vPartEye;
    vec3 ray = normalize(alongZ ? eye : eye.zyx);
    ray.y = max(ray.y, 0.02);
    vec3 q0 = vec3(alongZ ? pp.x : pp.z, 0.0, vPartTone.y * len);
    q0.x = clamp(q0.x, -hw, hw);
    vec3 wall = vec3((sign(ray.x) * hw - q0.x) / (abs(ray.x) < 1e-4 ? 1e-4 : ray.x), deep / ray.y,
      ((ray.z > 0.0 ? len : 0.0) - q0.z) / (abs(ray.z) < 1e-4 ? 1e-4 : ray.z));
    float hitAt = min(wall.x, min(wall.y, wall.z));
    vec3 q = q0 + ray * hitAt;
    bool roof = wall.y <= wall.x && wall.y <= wall.z;
    // Frames every 0.24 m, a stringer, lines and a harness under the roof.
    float frame = abs(fract(q.z / 0.24) - 0.5) * 0.24, detailPx = clamp(0.01 / px - 0.3, 0.0, 1.0);
    float ribs = 1.0 - smoothstep(0.012, 0.018, 0.12 - frame);
    vec3 paint = vHeroSurface.rgb;
    float shade = 1.0;
    if (roof) {
      for (int i = 0; i < 4; i++) {
        float at = (float(i) - 1.4) * hw * 0.42, r = i == 1 ? 0.028 : 0.014, off = (q.x - at) / r;
        if (abs(off) < 1.0) { paint = i == 2 ? vec3(0.42, 0.2, 0.04) : vec3(0.46, 0.47, 0.48); shade = 0.55 + 0.45 * sqrt(1.0 - off * off); ribs = 0.0; }
        else if (abs(off) < 1.8) shade *= 0.7;
      }
    }
    paint = mix(paint, paint * 0.55, ribs * detailPx);
    float edge = min(min(hw - abs(q.x), min(q.z, len - q.z)), deep - q.y + (roof ? 1.0 : 0.0));
    float dark = mix(1.5, 0.75, smoothstep(0.0, deep, q.y)) * (0.4 + 0.6 * smoothstep(0.0, 0.12, edge));
    diffuseColor.rgb = paint * shade * dark;
    roughnessFactor = 0.95;
    metalnessFactor = 0.0;
  } else if (partDetail.z > 8.5) {
    // Carbon-carbon: broad plies laid on the bias, faint, darker where they overlap.
    float around = atan(pp.z, pp.x) * 5.0 + pp.y * 3.2, lap = abs(fract(around) - 0.5) * 2.0;
    diffuseColor.rgb *= 1.0 - 0.22 * smoothstep(0.86, 0.98, lap);
    roughnessFactor += 0.05 * smoothstep(0.86, 0.98, lap);
  } else if (partDetail.z > 5.5 && partDetail.z < 6.5) {
    // Woven strands on the diagonal.
    vec2 q = vec2(flatUv.x + flatUv.y, flatUv.x - flatUv.y) / 0.0065;
    float over = mod(floor(q.x) + floor(q.y), 2.0), show = clamp(0.0022 / px - 0.6, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 + (over - 0.5) * 0.3 * show;
    roughnessFactor += (over - 0.5) * 0.12 * show;
  } else if (partDetail.z > 7.5) {
    // A panel gap drawn as a thin strip, dark on every paint. (Narrower than a pixel it goes under the skin instead of
    // flickering: part-materials.ts. It used to pale there, a white wire on a dark craft.)
    roughnessFactor = 1.0;
  } else if (partDetail.z > 6.5) {
    // Quilted blanket: pillows between stitched seams.
    vec2 q = flatUv / 0.075, a = abs(fract(q) - 0.5) * 2.0;
    float seam = max(a.x, a.y), show = clamp(0.02 / px - 0.8, 0.0, 1.0);
    height -= 0.0022 * smoothstep(0.5, 0.95, seam) * show;
    diffuseColor.rgb *= 1.0 - 0.25 * smoothstep(0.88, 1.0, seam) * show;
    height += 0.0015 * (grain.g - 0.5) * show;
  }
`;
/**
 * three's light loop with the point lights capped: the lamp of an exhaust stands a metre from the engine that
 * makes it, and by the inverse square alone it burned the whole engine to white.
 */
const capped = (most: number): string =>
  ShaderChunk.lights_fragment_begin.replace(
    'getPointLightInfo( pointLight, geometryPosition, directLight );',
    `getPointLightInfo( pointLight, geometryPosition, directLight );
    directLight.color /= 1.0 + max( directLight.color.r, max( directLight.color.g, directLight.color.b ) ) / ${most.toFixed(1)};`
  );
export const CAPPED_LIGHTS = capped(2.5);
/** The same for the skin round the engines, which is to glow with them: without it every edge there was a white dot. */
export const SKIN_LIGHTS = capped(24);
/** Replaces three's aomap_fragment: the baked openness dims ambient light, and a little of the direct. */
export const OPENNESS_FRAGMENT = /* glsl */ `
{
  #ifdef PART_HERO
  // Machinery stands in air that is lit from all sides: what is baked never closes it off altogether.
  float open = vHeroDetail.z > 9.5 && vHeroDetail.z < 11.5 ? 1.0 : mix(0.24, 1.0, vPartTone.w);
  #else
  float open = vPartTone.w;
  #endif
  reflectedLight.indirectDiffuse *= open;
  reflectedLight.directDiffuse *= mix(1.0, open, 0.35);
  reflectedLight.directSpecular *= mix(1.0, open, 0.45);
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= open;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float viewDot = saturate(dot(geometryNormal, geometryViewDir));
    reflectedLight.indirectSpecular *= computeSpecularOcclusion(viewDot, open, material.roughness);
  #endif
}
`;
