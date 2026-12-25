// A livery as the shaders see it: its uniforms (colours, materials, zones, marks, lettering) and the GLSL that
// finds the paint of a point in paint space (livery-plan.ts). Every material that wears the livery reads the same
// uniform objects, so repainting a craft, or dragging a slider, writes a few numbers and no material changes.
import * as T from 'three';
import {
  linearColor,
  liveryCode,
  FAMILY,
  PLATE,
  type Livery,
  type LiveryClass,
  type LiveryFrame,
  type PlacedMark
} from './livery-plan.js';
import {liveryPlan, liveryScheme, type SecondMaterial} from './livery-schemes.js';
import {
  ATLAS,
  EMBLEM_ASPECT,
  fromSystem,
  letteringAspect,
  letteringAtlas,
  type LetteringAtlas
} from './livery-atlas.js';

export const MAX_ZONES = 8,
  MAX_MARKS = 4;
/** How a skin is built, by the kind of craft its livery is for (skin-material.ts draws it). */
export const BUILD: Record<LiveryClass, number> = {
  rocket: 0,
  jet: 1,
  transport: 1,
  ship: 2,
  submarine: 3,
  rover: 4,
  lander: 5
};
/**
 * Seams of each way of building: gap or weld (m), how dark, weld 1, rivet pitch (m, 0 none); then the slope the
 * skin bends by between its frames, frames per panel, stagger of neighbouring strips, width of a strip (m).
 */
export const BUILDS: readonly {seam: T.Vector4Tuple; panel: T.Vector4Tuple}[] = [
  {seam: [0.012, 0.24, 1, 0], panel: [0.0055, 4, 0, 2.4]},
  {seam: [0.0028, 0.72, 0, 0.028], panel: [0.011, 3, 1, 0.5]},
  // (Lane B: a ship is faired. Seven times as much looked like hammered metal once the hall lit its bottom.)
  {seam: [0.012, 0.1, 1, 0], panel: [0.002, 8, 0.5, 1.6]},
  {seam: [0.007, 0.5, 0, 0], panel: [0.003, 2, 0.5, 0.8]},
  {seam: [0.003, 0.6, 0, 0.12], panel: [0.002, 3, 1, 0.8]},
  {seam: [0.005, 0.4, 0, 0], panel: [0.09, 2, 1, 0.6]}
];
const SLOTS = {base: 0, second: 1, accent: 2} as const,
  /** (roughness, metalness, clear coat, bump pattern: 0 none, 1 foil, 2 weave) of paint by its finish. */
  FINISH: Record<Livery['finish'], readonly [number, number, number, number]> = {
    gloss: [0.32, 0, 0.5, 0],
    satin: [0.47, 0, 0.2, 0],
    matt: [0.72, 0, 0, 0],
    metal: [0.34, 1, 0, 0]
  },
  SECOND: Record<SecondMaterial, readonly [number, number, number, number] | null> = {
    paint: null,
    carbon: [0.42, 0, 0.4, 2],
    metal: [0.4, 1, 0, 0],
    foil: [0.3, 1, 0, 1]
  };
/** As in livery-layout.ts. */
const INK_WHITE = new T.Vector3(0.72, 0.71, 0.68),
  INK_BLACK = new T.Vector3(0.018, 0.019, 0.022);
const vec4s = (n: number) => Array.from({length: n}, () => new T.Vector4());
let atlases = 0;
/** A texture uniform that is filled in by set(). */
const textureSlot = (): {value: T.Texture | null} => ({value: null});
/** Which lines of a rocket's lettering run down its side. */
function hungDown(marks: readonly PlacedMark[]) {
  const hung = (what: PlacedMark['what']) => marks.some(m => m.what === what && m.face === 'rocket');
  return {name: hung('name'), number: hung('number')};
}
/** Lane D: draws the lettering of a craft that is about to be shown; its look then has it at hand. */
export const prepareLettering = ({name, number}: Livery, {marks = []}: LiveryFrame): void =>
  letteringAtlas(name, number, hungDown(marks)).texture.dispose();
export class LiveryLook {
  /** Shared by every material in this livery: values are written in place. */
  readonly uniforms = {
    /** The livery's three, then the white and the black that marks may fall back on (livery-layout.ts). */
    liveryColor: {value: [0, 1, 2].map(() => new T.Vector3()).concat(INK_WHITE.clone(), INK_BLACK.clone())},
    liveryCoat: {value: vec4s(3)},
    zoneField: {value: vec4s(MAX_ZONES)},
    zoneEdge: {value: vec4s(MAX_ZONES)},
    zoneMore: {value: vec4s(MAX_ZONES)},
    zoneUse: {value: Array.from({length: MAX_ZONES}, () => new T.Vector4())},
    zoneCount: {value: 0},
    markBox: {value: vec4s(MAX_MARKS)},
    markUv: {value: vec4s(MAX_MARKS)},
    markUse: {value: vec4s(MAX_MARKS)},
    markWrap: {value: Array.from({length: MAX_MARKS}, () => new T.Vector2())},
    markCount: {value: 0},
    lettering: textureSlot(),
    /** x how the skin is built (BUILD), y half the body's width, z length of the craft, w reach of its wings. */
    craftBuild: {value: new T.Vector4()},
    /** x where the crew's cabin or glass ends (the nose), y where the body ends, before its engines, z half its height, w where it is wrapped in foil. */
    craftEnds: {value: new T.Vector4()},
    buildSeam: {value: new T.Vector4()},
    buildPanel: {value: new T.Vector4()},
    liveryWear: {value: 0}
  };
  /** The materials whose programs are made for the way this craft is built (skin-material.ts). */
  readonly worn = new Set<T.Material>();
  private atlas: LetteringAtlas | null = null;
  private written = '';
  constructor(livery: Livery, frame: LiveryFrame) {
    this.set(livery, frame);
  }
  set(livery: Livery, frame: LiveryFrame) {
    const u = this.uniforms,
      scheme = liveryScheme(livery.scheme),
      {zones} = liveryPlan(livery, frame),
      marks = frame.marks ?? [],
      paint = FINISH[livery.finish],
      coats = [paint, SECOND[scheme.secondMaterial] ?? paint, paint];
    [livery.base, livery.second, livery.accent].forEach((c, i) => {
      u.liveryColor.value[i].fromArray(linearColor(c));
      u.liveryCoat.value[i].fromArray(coats[i]);
    });
    // (The middle of the slider is a craft that is well kept: wear shows late, and then quickly.)
    u.liveryWear.value = livery.wear ** 2.5;
    u.zoneCount.value = Math.min(MAX_ZONES, zones.length);
    zones.slice(0, MAX_ZONES).forEach((z, i) => {
      const {bend, between} = z;
      u.zoneField.value[i].fromArray(z.field);
      u.zoneEdge.value[i].set(z.at, z.half, between?.[0] ?? -1e3, between?.[1] ?? 1e3);
      u.zoneMore.value[i].set(bend?.by ?? 0, bend?.from ?? 0, bend?.ahead ? -1 : 1, z.quarters ?? 0);
      u.zoneUse.value[i].set(z.on, SLOTS[z.slot], z.flat ? 1 : 0, z.wet ? 1 : z.broken ? 2 : 0);
    });
    const down = hungDown(marks),
      wanted = [
        livery.name,
        livery.number,
        fromSystem(livery.name) && down.name,
        fromSystem(livery.number) && down.number
      ].join('|');
    if (!this.atlas || this.written !== wanted) {
      this.atlas?.texture.dispose();
      this.atlas = letteringAtlas(livery.name, livery.number, down);
      this.written = wanted;
      this.atlas.texture.name = 'lettering ' + ++atlases;
    }
    u.lettering.value = this.atlas.texture;
    const atlas = this.atlas;
    u.markCount.value = Math.min(MAX_MARKS, marks.length);
    marks.slice(0, MAX_MARKS).forEach((m, i) => this.mark(m, i, livery, atlas));
    const build = BUILD[scheme.kind];
    // A craft that has become another kind (a rocket on wheels): other programs.
    if (u.craftBuild.value.x !== build) for (const m of this.worn) m.needsUpdate = true;
    u.craftBuild.value.set(build, frame.width, frame.length, frame.span);
    // Where the hull begins to be wrapped in foil, for a design that says so by one line across it.
    const wrapped =
      scheme.secondMaterial === 'foil'
        ? zones.find(z => z.slot === 'second' && z.field[0] === 1 && !z.field[2])
        : undefined;
    u.craftEnds.value.set(frame.nose, frame.tail, frame.height, wrapped ? wrapped.at - wrapped.half : 1e6);
    u.buildSeam.value.fromArray(BUILDS[build].seam);
    u.buildPanel.value.fromArray(BUILDS[build].panel);
  }
  private mark(m: PlacedMark, i: number, livery: Livery, atlas: LetteringAtlas) {
    const u = this.uniforms,
      box = atlas[m.what],
      aspect = box.w / box.h,
      // The layout kept room for the game's own letters; a system font may run longer.
      planned = m.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(livery[m.what]),
      height = m.size * Math.min(1, planned / aspect),
      // A margin round the letters, for the edge of their field and the flag's white border.
      pad = 9,
      scale = height / box.h;
    u.markBox.value[i].set(m.a, m.v, (box.w / 2 + pad) * scale, (box.h / 2 + pad) * scale);
    u.markUv.value[i].set(
      (box.x + box.w / 2) / ATLAS.width,
      (box.y + box.h / 2) / ATLAS.height,
      (box.w / 2 + pad) / ATLAS.width,
      (box.h / 2 + pad) / ATLAS.height
    );
    u.markUse.value[i].set(
      m.on & FAMILY.all,
      m.ink,
      {flank: 0, rocket: 1, wing: 2, upright: 3}[m.face],
      m.what === 'emblem' ? 1 : fromSystem(livery[m.what]) ? -1 : 0
    );
    u.markWrap.value[i].set(m.round, m.level);
  }
  dispose() {
    this.atlas?.texture.dispose();
  }
}
const looks = new Map<string, LiveryLook>(),
  KEPT = 24;
/** The look of a livery on a craft of these measures: one per code, the last ones used are kept. */
export function liveryLook(livery: Livery, frame: LiveryFrame): LiveryLook {
  const key = liveryCode(livery, false, frame);
  let look = looks.get(key);
  looks.delete(key);
  look ??= new LiveryLook(livery, frame);
  looks.set(key, look);
  if (looks.size > KEPT)
    for (const [oldest, old] of looks) {
      looks.delete(oldest);
      dropped(old);
      break;
    }
  return look;
}
/** Told when a look is no longer kept: its materials may go (dress.ts). */
let dropped: (look: LiveryLook) => void = look => look.dispose();
export function onLookDropped(run: (look: LiveryLook) => void) {
  dropped = run;
}

export const LIVERY_UNIFORMS = /* glsl */ `
uniform vec3 liveryColor[5];
uniform vec4 liveryCoat[3]; // roughness, metalness, clear coat, pattern
uniform vec4 zoneField[${MAX_ZONES}];
uniform vec4 zoneEdge[${MAX_ZONES}]; // at, half width, from station, to station
uniform vec4 zoneMore[${MAX_ZONES}]; // bend, bend from, way, quarters
uniform vec4 zoneUse[${MAX_ZONES}]; // families, slot, flat, 1 wet or 2 broken
uniform int zoneCount;
uniform vec4 markBox[${MAX_MARKS}]; // station, across, half length, half height
uniform vec4 markUv[${MAX_MARKS}];
uniform vec4 markUse[${MAX_MARKS}]; // families, ink, face, emblem
uniform vec2 markWrap[${MAX_MARKS}]; // radius of the hull it is wrapped round (0: flat), height of its axis
uniform int markCount;
uniform sampler2D lettering;
uniform vec4 craftBuild;
uniform vec4 craftEnds;
uniform vec4 buildSeam;
uniform vec4 buildPanel;
uniform float liveryWear; // 0 new, 1 worn
struct Paint { vec3 color; vec4 coat; float ground; }; // ground: 1 where only the first colour lies, no zone and no mark
/** 1 where a mark of the livery stands: rivets, seams and tape keep off it. */
float liveryMarked = 0.0;
/** How far (m) under the edge of what lies in the water; below 0: in the air. */
float liveryWet = -1.0;
/** 1 where a stripe that is broken stops: a joint, a flange, a hatch. */
float liveryBreak = 0.0;
/** How much of the point is the ink of a letter: nothing under it shows through. */
float liveryInk = 0.0;
float paintEdge(float d) { return clamp(0.5 + d / max(fwidth(d), 1e-5), 0.0, 1.0); }
/** The paint at a point of paint space: q (a, s, h), up its normal's h (on a fin its s), family one of 1, 2, 4, 8; marks 0: none. */
Paint liveryPaint(vec3 q, float up, int family, float marks) {
  Paint p;
  p.color = liveryColor[0];
  p.coat = liveryCoat[0];
  p.ground = 1.0;
  vec4 f = vec4(q.x, abs(q.y), q.z, length(q.yz));
  // (Every pixel of a craft goes through these two loops, and most zones and marks are nowhere near it: each is asked for
  // no more than it takes to pass it over. On a phone they were the dearest part of the skin.)
  float alongPx = max(fwidth(q.x), 1e-5), quarter = f.y - abs(q.z), quarterPx = max(fwidth(quarter), 1e-5);
  for (int i = 0; i < ${MAX_ZONES}; i++) {
    if (i >= zoneCount) break;
    vec4 edge = zoneEdge[i];
    float off = dot(zoneField[i], f) - edge.x, bend = zoneMore[i].x;
    if (bend != 0.0) { float beyond = max(0.0, (q.x - zoneMore[i].y) * zoneMore[i].z); off += bend * beyond * beyond; }
    float d = edge.y - abs(off), cover = paintEdge(d);
    if (cover <= 0.0) continue;
    vec4 use = zoneUse[i];
    if ((int(use.x) & family) == 0) continue;
    cover *= clamp(0.5 + min(q.x - edge.z, edge.w - q.x) / alongPx, 0.0, 1.0);
    if (use.w > 1.5) cover *= 1.0 - liveryBreak;
    if (zoneMore[i].w != 0.0) cover *= clamp(0.5 + quarter * zoneMore[i].w / quarterPx, 0.0, 1.0);
    int slot = int(use.y);
    bool whole = cover > 0.5;
    if (cover >= 0.5) liveryWet = use.w > 0.5 && use.w < 1.5 ? max(d, 0.0) : -1.0;
    p.color = mix(p.color, max(liveryColor[slot] * (1.0 - 0.82 * use.z), vec3(0.036)), cover);
    p.ground = mix(p.ground, slot == 0 ? 1.0 : 0.0, cover);
    // Anti-glare paint: black and flat whatever the finish.
    vec4 coat = use.z > 0.5 ? vec4(0.85, 0.0, 0.0, 0.0) : liveryCoat[slot];
    p.coat = vec4(mix(p.coat.xyz, coat.xyz, cover), whole ? coat.w : p.coat.w);
  }
  // One read of the lettering for all marks: the last one that covers the point.
  int hit = -1;
  vec2 at = vec2(0.0);
  // Which flank is read: that of the craft's middle plane, on a fin the side of its own that is looked at.
  float side = sign(family == 4 ? up : q.y);
  for (int i = 0; i < ${MAX_MARKS}; i++) {
    if (i >= markCount) break;
    vec4 box = markBox[i];
    // (Along the craft none reaches farther than its half length and height together, plate and all.)
    if (abs(q.x - box.x) > box.z + box.w) continue;
    vec4 use = markUse[i];
    if ((int(use.x) & family) == 0) continue;
    // Along and across as the reader sees them: flank (from port: aft to the right), rocket (from the front:
    // reading down, or upright), wing (from above, on the starboard one, tops of the letters forward). On a hull
    // what lies across is measured round it, not on a flat picture of it.
    float along_ = q.x - box.x, across_, round_ = markWrap[i].x;
    vec2 off = vec2(q.y, q.z - markWrap[i].y);
    if (round_ > 0.0 && length(off) > 1.2 * round_ + 0.08) continue;
    if (use.z < 0.5) across_ = round_ > 0.0 ? atan(off.y, abs(off.x)) * round_ : q.z;
    else if (use.z > 1.5 && use.z < 2.5) across_ = abs(q.y);
    else across_ = round_ > 0.0 ? atan(off.x * sign(off.y), abs(off.y)) * round_ : q.y * sign(q.z);
    across_ -= box.y;
    vec2 uv = use.z < 0.5 ? vec2(along_ * side, -across_)
      : use.z < 1.5 ? vec2(along_, -across_)
      : vec2(across_, along_);
    if (use.z > 1.5 && use.z < 2.5 && (up < 0.3 || q.y > 0.0)) continue;
    uv /= box.zw;
    // (A plate is a margin larger than its letters.)
    vec2 room = use.y >= ${PLATE}.0 ? 1.0 + 0.36 * box.w / box.zw : vec2(1.0);
    if (abs(uv.x) < room.x && abs(uv.y) < room.y) { hit = i; at = uv; liveryMarked = marks; }
  }
  // How the picture's pixels lie on the lettering: seen aslant they are long and narrow.
  vec2 atX = dFdx(at), atY = dFdy(at);
  if (hit >= 0 && marks > 0.0) {
    vec4 uv = markUv[hit];
    vec2 texels = uv.zw * vec2(${ATLAS.width}.0, ${ATLAS.height}.0);
    // (At the edge of a mark the neighbours are elsewhere: then as far as the skin itself goes in a pixel.)
    float most = 1.5 * length(fwidth(q)) / markBox[hit].z * texels.x;
    vec2 tX = atX * texels, tY = atY * texels;
    float lX = length(tX), lY = length(tY);
    if (lX > most) { tX = vec2(0.0); lX = most * 0.5; }
    if (lY > most) { tY = vec2(0.0); lY = most * 0.5; }
    vec2 longWay = lX > lY ? atX : atY;
    float long_ = max(lX, lY), perPixel = max(max(min(lX, lY), long_ / 4.0), 1e-3);
    if (lX > most * 0.49 && tX == vec2(0.0) || lY > most * 0.49 && tY == vec2(0.0)) longWay = vec2(0.0);
    float lod = max(log2(perPixel) - 1.0, 0.0);
    // Half as wide as the field reaches at the most: far outside a letter there is never a trace of it.
    // (The game's own letters are drawn a little bolder than they are; ideographs have no room between their strokes for that.)
    float soft = min(perPixel / 16.0, 0.72), bolder = markUse[hit].w < -0.5 ? 0.5 : 0.45 - 0.012 * min(perPixel, 5.0);
    vec4 cover = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      vec2 tap = clamp(at + longWay * (float(k) - 1.5) / 4.0, -1.0, 1.0);
      cover += 0.25 * clamp((textureLod(lettering, uv.xy + tap * uv.zw, lod) - bolder) / soft + 0.5, 0.0, 1.0);
    }
    // Letters of a few pixels fade into the paint instead of crawling.
    cover *= clamp(3.0 - perPixel * 0.12, 0.0, 1.0) * marks;
    // The far side of a rocket may stand on another colour, and be lettered in another.
    bool away = (markUse[hit].z > 0.5 && markUse[hit].z < 1.5 || markUse[hit].z > 2.5) && q.z < markWrap[hit].y;
    int inks = int(markUse[hit].y + 0.5);
    if (inks >= ${PLATE}) {
      // A plate under the letters: white, with a dark line round it and a screw at each end.
      vec2 p2 = at * markBox[hit].zw, off2 = abs(p2) - markBox[hit].zw - 0.3 * markBox[hit].w;
      cover *= step(max(abs(at.x), abs(at.y)), 1.0);
      float edge2 = max(off2.x, off2.y), pxP = max(length(fwidth(q)), 1e-5), in2 = clamp(0.5 - edge2 / pxP, 0.0, 1.0);
      vec3 face_ = vec3(0.68, 0.67, 0.64);
      face_ = mix(face_, vec3(0.05), clamp(0.5 + (edge2 + 0.006) / pxP, 0.0, 1.0));
      p.color = mix(p.color, face_, in2); p.coat = mix(p.coat, vec4(0.4, 0.0, 0.2, 0.0), in2); p.ground *= 1.0 - in2;
      inks -= ${PLATE};
    }
    int slot = away ? inks / 5 : inks % 5;
    vec3 ink = liveryColor[slot];
    // The sun of the emblem is in the third colour, where that shows on the ground it stands on.
    if (markUse[hit].w > 0.5 && distance(liveryColor[2], p.color) > 0.16) ink = mix(ink, liveryColor[2], cover.b);
    p.color = mix(p.color, ink, cover.r);
    p.coat = mix(p.coat, vec4(min(liveryCoat[0].x, 0.5), 0.0, liveryCoat[0].z, 0.0), cover.r); p.ground *= 1.0 - cover.r; liveryInk = max(cover.r, cover.b);
  }
  return p;
}
`;
