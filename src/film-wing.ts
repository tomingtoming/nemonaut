// How the wing of a solar aircraft looks (shape.ts WingPanel.film): thin film over ribs, through which the ground shows, and on
// its upper side square blue cells in strings. Drawn by the skin's own measures (skin-grid.ts): `skin` along the span, `seam`
// from the leading and from the trailing edge, in metres.
import * as T from 'three';
import {bodyGravity, bodyUp} from './celestial.js';
import type {Flight} from './core.js';
import {wingSkin} from './shape-skin.js';
import type {PartShape, WingPanel} from './shape.js';

/** Metres from cell to cell, between two of them, and from rib to rib. */
const CELL = 0.16,
  GAP = 0.007,
  RIB = 3 * CELL;
/** The panel of a wing, or of a control surface cut from one, that is made of film; null: it is not. */
export function filmOf(shape: PartShape | undefined): WingPanel | null {
  const panel = shape?.kind === 'wing' ? shape : shape?.kind === 'cut' ? shape.panel : null;
  return panel?.film ? panel : null;
}
/** How far such wings are bent now: metres up at a metre from the root, growing with the square of that. */
const bend = {value: 0};
/** Metres that a wing of 16 m gives at its tip for each weight of the craft it carries, and seconds it takes to. */
const GIVES = 0.9 / 16 ** 2,
  LAG = 0.35;
/** One frame: `lift` is how many times its own weight the craft hangs on its wings; 0 as it stands in the hall. */
export function bendFilm(lift: number, dt: number): void {
  // (Standing, they droop under what they weigh themselves.)
  const wanted = GIVES * (T.MathUtils.clamp(lift, -2, 5) - 0.12);
  bend.value += (wanted - bend.value) * (dt > 0 ? 1 - Math.exp(-dt / LAG) : 1);
}
let last: {flight: Flight; time: number; vel: T.Vector3} | null = null;
/** Call once a frame of a flight: its film wings bend by what they carry. */
export function followFilm(f: Flight, dt: number): void {
  const time = f.universalTime,
    past = last?.flight === f ? time - last.time : 0;
  if (last && past > 0) {
    const up = bodyUp(f.pos, time),
      top = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
      pull = bodyGravity(f.pos, time).length(),
      // What it is pushed with beside its weight, along its own top.
      pushed =
        f.vel.clone().sub(last.vel).divideScalar(past).addScaledVector(up, pull).dot(top) /
        Math.max(0.1, pull),
      rolls = Math.min(1, ((f.telemetry.surfaceSpeed ?? 0) / 12) ** 2);
    bendFilm(f.telemetry.groundContact || f.landed ? rolls : pushed, dt);
  } else if (!last || last.flight !== f) bendFilm(0, 0);
  if (!last || last.flight !== f || past !== 0) last = {flight: f, time, vel: f.vel.clone()};
}
/**
 * In the hall: they hang as they stand. (Bent as the last flight left them their tips stood most of a metre over the shape
 * that a press finds.)
 */
export function restFilm(): void {
  if (last) bendFilm(0, 0);
  last = null;
}
/** Gives a piece of such a wing the distance of each point from the root (m), which it bends by. */
export function measureFilm(geometry: T.BufferGeometry, shape: PartShape): void {
  if (shape.kind !== 'wing' && shape.kind !== 'cut') return;
  const at = geometry.getAttribute('position'),
    root = wingSkin(shape).point(0, 0.25).x,
    along = new Float32Array(at.count);
  for (let i = 0; i < at.count; i++) along[i] = Math.max(0, at.getX(i) - root);
  geometry.setAttribute('along', new T.BufferAttribute(along, 1));
}
const materials = new Map<1 | -1, T.MeshStandardMaterial>();
/** The one material of all such wings whose upper side looks that way (WingPanel.hand). */
export function filmMaterial(hand: 1 | -1): T.MeshStandardMaterial {
  const known = materials.get(hand);
  if (known) return known;
  const made = new T.MeshStandardMaterial({
    name: 'Film wing' + (hand === 1 ? '' : ' mirrored'),
    transparent: true,
    roughness: 0.35,
    metalness: 0,
    envMapIntensity: 1
  });
  made.onBeforeCompile = shader => {
    shader.uniforms.filmBend = bend;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 skin;\nattribute vec2 seam;\nattribute float along;\nuniform float filmBend;\nvarying vec4 vFilm;\nvarying float vUpper;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvFilm = vec4(skin.x, seam, 0.);\nvUpper = normal.z * ${hand}.;
transformed.z += ${hand}. * filmBend * along * along;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vFilm;\nvarying float vUpper;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  float px_ = max(length(fwidth(vFilm.xy)), 1e-4),
    chord_ = vFilm.y + vFilm.z,
    // Whole cells from just behind the nose to just before the trailing edge.
    back_ = vFilm.y - 0.07 * chord_,
    room_ = floor((0.86 * chord_) / ${CELL}) * ${CELL};
  vec2 at_ = vec2(vFilm.x, back_) / ${CELL}, in_ = abs(fract(at_) - 0.5) * ${CELL};
  float edge_ = ${(CELL - GAP) / 2} ,
    square_ = 1. - smoothstep(edge_ - px_, edge_ + px_, max(in_.x, in_.y)),
    // Far off the gaps are finer than a pixel: what they cover on the whole.
    cell_ = mix(square_, 0.91, smoothstep(0.01, 0.05, px_)) * step(0., back_) * step(back_, room_) * step(0.08, vFilm.x),
    rib_ = 1. - smoothstep(0.009, 0.009 + 1.5 * px_, abs(fract(vFilm.x / ${RIB} + 0.5) - 0.5) * ${RIB}),
    nose_ = 1. - smoothstep(0.05 * chord_, 0.05 * chord_ + 1.5 * px_, vFilm.y),
    tail_ = 1. - smoothstep(0.02, 0.02 + 1.5 * px_, vFilm.z),
    frame_ = max(max(rib_ * 0.8, nose_), tail_),
    wire_ = (1. - smoothstep(0.0012, 0.0012 + px_, abs(in_.x - 0.026))) * (1. - smoothstep(0.004, 0.02, px_));
  vec3 film_ = vec3(0.80, 0.78, 0.68), solid_ = vec3(0.74, 0.73, 0.68),
    blue_ = mix(vec3(0.010, 0.022, 0.075), vec3(0.35, 0.37, 0.4), wire_),
    // From below the cells are what keeps the light out.
    under_ = vec3(0.20, 0.21, 0.235);
  float up_ = smoothstep(-0.05, 0.05, vUpper);
  diffuseColor.rgb = mix(mix(film_, solid_, frame_), mix(mix(under_, under_ * 0.8, rib_), blue_, up_), cell_ * mix(1., 1. - nose_, up_));
  diffuseColor.a = max(max(0.40, frame_ * 0.94), cell_ * mix(0.93, 1., up_));`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.38, 0.16, cell_ * up_);'
      );
  };
  made.customProgramCacheKey = () => 'film-wing' + hand;
  materials.set(hand, made);
  return made;
}
