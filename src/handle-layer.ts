// Handles drawn over the hall as crisp marks of constant size: rings, arrows, dots, knobs and strips given in the
// scene, projected onto an SVG layer each frame, and picked by their distance to the pointer on the screen. It
// knows nothing of shapes (shape-handles.ts makes the handles and says what a pull does).
import * as T from 'three';
import type {FlightPart} from './core.js';
import {layGrips, type Room} from './grip-layout.js';
import {sceneCore} from './scene.js';

/** The sign on a handle's grip where its mark does not say enough. */
export type Glyph = 'across' | 'upright' | 'corner' | 'nose' | 'tail' | 'flow' | 'size' | 'free';
export type Mark = 'ring' | 'arrow' | 'dot' | 'knob' | 'strip' | 'more' | 'plus' | 'link';
/** A grab as the pointer goes on: the screen point, and the keys held. */
export interface Pull {
  x: number;
  y: number;
  /** Alt: no attraction. */
  free: boolean;
  /** Shift: fine steps. */
  fine: boolean;
  /** Ctrl or Cmd: what is near comes along. */
  wide: boolean;
  ray: T.Ray;
}
export interface Handle {
  /** Keeps its element, its hover and its drag from frame to frame. */
  key: string;
  mark: Mark;
  glyph?: Glyph;
  /** Only drawn, never taken. */
  idle?: boolean;
  /** What it changes, beside the pointer. */
  label: string;
  /** Where it stands; a ring and a strip have a path as well. */
  at: T.Vector3;
  path?: readonly T.Vector3[];
  /** An arrow stands this many pixels off its point along this direction. */
  toward?: T.Vector3;
  /** What a tap of a finger on its grip does; without it a tap does nothing. */
  tap?: () => void;
  /** What a click with Shift, and a double click, do. */
  shiftTap?: () => void;
  /** Called when a pull on it has been kept, with the craft as it was before. */
  kept?: (before: readonly FlightPart[]) => void;
  doubleTap?: () => void;
  /** Begins a pull: what each move does; null refuses. */
  grab(pull: Pull): ((pull: Pull) => void) | null;
}
const SVG = 'http://www.w3.org/2000/svg',
  OFF = 30,
  /** Reach of a mark (px) for a mouse; a finger has twice that. */
  REACH: Record<Mark, number> = {
    dot: 11,
    knob: 12,
    arrow: 14,
    ring: 8,
    strip: 9,
    more: 14,
    plus: 13,
    link: 12
  },
  /** Of two marks in reach the smaller one is meant. */
  RANK: Record<Mark, number> = {dot: 0, knob: 0, arrow: 0, ring: 6, strip: 8, more: 0, plus: 0, link: 1},
  /** How near a grip a finger may land. */
  FINGER = 25;
interface Drawn {
  handle: Handle;
  points: {x: number; y: number}[];
  element: SVGElement;
  /** For a finger: the disc that is taken, which may stand off what it moves, and the line between them. */
  grip: {x: number; y: number; element: SVGElement; line: SVGElement} | null;
}
let layer: SVGSVGElement | null = null;
const drawn = new Map<string, Drawn>();
let hovered = '';
const project = new T.Vector3();
export function toScreen(v: T.Vector3): {x: number; y: number; ahead: boolean} {
  const {camera, canvas} = sceneCore();
  project.copy(v).project(camera);
  return {
    x: ((project.x + 1) / 2) * canvas.clientWidth,
    y: ((1 - project.y) / 2) * canvas.clientHeight,
    ahead: project.z < 1
  };
}
function svg(): SVGSVGElement {
  if (!layer) {
    layer = document.createElementNS(SVG, 'svg');
    layer.id = 'shapeHandles';
    layer.setAttribute('aria-hidden', 'true');
    sceneCore().canvas.after(layer);
  }
  return layer;
}
function make({mark, glyph}: Handle): SVGElement {
  const tag = mark === 'ring' || mark === 'strip' ? 'path' : mark === 'dot' ? 'circle' : 'g',
    e = document.createElementNS(SVG, tag);
  e.classList.add('handle', mark);
  if (mark === 'dot') e.setAttribute('r', '5.5');
  if (mark === 'more') return e;
  if (mark === 'plus') {
    const disc = document.createElementNS(SVG, 'circle'),
      cross = document.createElementNS(SVG, 'path');
    disc.setAttribute('r', '9');
    cross.setAttribute('d', 'M-4.5 0H4.5M0 -4.5V4.5');
    e.append(disc, cross);
  }
  if (mark === 'link') {
    const disc = document.createElementNS(SVG, 'circle'),
      sign = document.createElementNS(SVG, 'path');
    disc.setAttribute('r', '10');
    sign.setAttribute('d', GLYPHS[glyph ?? 'link']);
    sign.setAttribute('transform', 'scale(.72)');
    e.append(disc, sign);
  }
  if (mark === 'arrow') {
    const shaft = document.createElementNS(SVG, 'path');
    shaft.setAttribute('d', 'M-24 0H-2');
    const head = document.createElementNS(SVG, 'path');
    head.setAttribute('d', 'M-7 -5.5L11 0L-7 5.5Z');
    e.append(shaft, head);
  }
  if (mark === 'knob') {
    const box = document.createElementNS(SVG, 'path');
    box.setAttribute('d', 'M0 -7.5L7.5 0L0 7.5L-7.5 0Z');
    e.append(box);
  }
  return e;
}
const GLYPHS: Record<Mark | Glyph, string> = {
  across: 'M-9 -5V5M9 -5V5M-6 0H6M-3 -3L-6 0L-3 3M3 -3L6 0L3 3',
  upright: 'M-5 -9H5M-5 9H5M0 -6V6M-3 -3L0 -6L3 -3M-3 3L0 6L3 3',
  corner: 'M-7 7V-1A6 6 0 0 1 -1 -7H7',
  nose: 'M-7 5L0 -5L7 5M-7 8H7',
  tail: 'M-7 -5L0 5L7 -5M-7 -8H7',
  ring: 'M-8 0A8 8 0 1 0 8 0A8 8 0 1 0 -8 0M-3.5 0H3.5M0 -3.5V3.5',
  arrow: 'M-8 0H8M3.5 -4.5L8 0L3.5 4.5',
  dot: 'M-3 0A3 3 0 1 0 3 0A3 3 0 1 0 -3 0',
  knob: 'M0 -8V8M-8 0H8M-3 -5L0 -8L3 -5M-3 5L0 8L3 5M-5 -3L-8 0L-5 3M5 -3L8 0L5 3',
  strip: 'M-8 0H8',
  plus: 'M-7 0H7M0 -7V7',
  link: 'M-8 0H8',
  // The outline across the joint: one curve, a corner, two ends.
  flow: 'M-9 6C-3 6 3 -6 9 -6M0 -9V-6M0 6V9',
  size: 'M-9 6L0 -3H9M0 -9V-6M0 6V9',
  free: 'M-9 6H-2M2 -6H9M0 -9V-5M0 5V9',
  more: 'M-8 -5H8M-8 0H8M-8 5H8M-3 -7V-3M4 -2V2M-1 3V7'
};
function makeGrip({mark, glyph: sign}: Handle): {element: SVGElement; line: SVGElement} {
  const element = document.createElementNS(SVG, 'g'),
    disc = document.createElementNS(SVG, 'circle'),
    glyph = document.createElementNS(SVG, 'path'),
    line = document.createElementNS(SVG, 'path');
  element.classList.add('grip', mark);
  line.classList.add('gripLine');
  disc.setAttribute('r', '19');
  glyph.setAttribute('d', GLYPHS[sign ?? mark]);
  element.append(disc, glyph);
  return {element, line};
}
/** Puts the grips for a finger beside the handles, clear of each other and of the panels. */
function drawGrips(room: Room) {
  const list = [...drawn.values()].filter(d => d.handle.mark !== 'strip' && !d.handle.idle),
    from = list.map(({handle, points}) => {
      const p = handle.path ? toScreen(handle.at) : points[0];
      if (!handle.toward) return {x: p.x, y: p.y};
      const base = toScreen(handle.at);
      return {x: base.x, y: base.y, toward: {x: p.x - base.x, y: p.y - base.y}};
    }),
    spots = layGrips(from, room);
  for (const [i, d] of list.entries()) {
    const {x, y} = spots[i];
    if (!d.grip) {
      const made = makeGrip(d.handle);
      d.grip = {x, y, ...made};
      svg().prepend(made.line);
      svg().append(made.element);
    }
    Object.assign(d.grip, {x, y});
    d.grip.element.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
    d.grip.element.lastElementChild?.setAttribute(
      'transform',
      d.handle.mark === 'arrow'
        ? `rotate(${((Math.atan2(from[i].toward?.y ?? 0, from[i].toward?.x ?? 1) * 180) / Math.PI).toFixed(1)})`
        : ''
    );
    d.grip.line.setAttribute(
      'd',
      `M${from[i].x.toFixed(1)} ${from[i].y.toFixed(1)}L${x.toFixed(1)} ${y.toFixed(1)}`
    );
  }
}
const drop = ({element, grip}: Drawn) => {
  element.remove();
  grip?.element.remove();
  grip?.line.remove();
};
let called: {word: string; until: number} | null = null;
/** Lights up for some seconds the handles whose key has this word in it: here it is that one can pull. */
export function callHandles(word: string): void {
  called = {word, until: performance.now() + 6000};
  for (const [key, {element}] of drawn) element.classList.toggle('called', key.includes(word));
  setTimeout(() => {
    if (called && performance.now() < called.until - 50) return;
    called = null;
    for (const {element} of drawn.values()) element.classList.remove('called');
  }, 6000);
}
/** Where the handles stand that are taken by the hand (px of the picture), for what must not lie on them. */
export const handleSpots = (): {x: number; y: number}[] =>
  [...drawn.values()].flatMap(({handle, points}) =>
    handle.idle || handle.mark === 'ring' || handle.mark === 'strip' ? [] : [points[0]]
  );
/** Draws the handles of this frame; an empty list puts them away. `room`: with grips for a finger, inside it. */
export function drawHandles(handles: readonly Handle[], room: Room | null = null): void {
  if (!handles.length && !drawn.size) return;
  const host = svg(),
    seen = new Set<string>();
  for (const handle of handles) {
    const old = drawn.get(handle.key),
      element =
        old?.handle.mark === handle.mark && old.handle.glyph === handle.glyph ? old.element : make(handle),
      spots = (handle.path ?? [handle.at]).map(toScreen);
    if (old && old.element !== element) drop(old);
    if (!spots.every(p => p.ahead)) continue;
    seen.add(handle.key);
    let points: {x: number; y: number}[] = spots;
    if (handle.path) {
      const d = spots.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('');
      element.setAttribute('d', d + (handle.mark === 'ring' ? 'Z' : ''));
    } else if (handle.toward) {
      const tip = toScreen(handle.at.clone().add(handle.toward)),
        dx = tip.x - spots[0].x,
        dy = tip.y - spots[0].y,
        length = Math.hypot(dx, dy),
        // Seen along its axis an arrow points aside, so that it can still be taken.
        [ux, uy] = length > 4 ? [dx / length, dy / length] : [0.7, -0.7],
        x = spots[0].x + ux * OFF,
        y = spots[0].y + uy * OFF;
      points = [{x, y}];
      element.setAttribute(
        'transform',
        `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((Math.atan2(uy, ux) * 180) / Math.PI).toFixed(1)})`
      );
    } else element.setAttribute('transform', `translate(${spots[0].x.toFixed(1)} ${spots[0].y.toFixed(1)})`);
    if (!element.isConnected) host.append(element);
    element.classList.toggle('hover', handle.key === hovered);
    element.classList.toggle('idle', !!handle.idle);
    element.classList.toggle('called', !!called && handle.key.includes(called.word));
    drawn.set(handle.key, {
      handle,
      points,
      element,
      grip: old && old.element === element ? old.grip : null
    });
  }
  for (const [key, d] of drawn)
    if (!seen.has(key)) {
      drop(d);
      drawn.delete(key);
    }
  host.classList.toggle('fingers', !!room);
  if (room) drawGrips(room);
  else
    for (const d of drawn.values()) {
      if (d.handle.idle) continue;
      d.grip?.element.remove();
      d.grip?.line.remove();
      d.grip = null;
    }
}
function away(p: {x: number; y: number}, {points, handle}: Drawn): number {
  if (points.length < 2) return Math.hypot(points[0].x - p.x, points[0].y - p.y);
  let least = Infinity;
  const count = handle.mark === 'ring' ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length],
      dx = b.x - a.x,
      dy = b.y - a.y,
      t = T.MathUtils.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-6, dx * dx + dy * dy), 0, 1);
    least = Math.min(least, Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y));
  }
  return least;
}
let still = false;
/** The marks stand back: fainter, and with less reach, so that the part between them is taken as easily. */
export function quietHandles(on: boolean): void {
  still = on;
  layer?.classList.toggle('quiet', on);
}
export const quiet = (): boolean => still;
/** The handle under a point of the page. */
/** The handle under the pointer; `more`: also one that is so many pixels farther off. */
export function handleAt(
  e: {clientX: number; clientY: number; pointerType?: string},
  more = 0
): Handle | null {
  if (!drawn.size) return null;
  const r = sceneCore().canvas.getBoundingClientRect(),
    p = {x: e.clientX - r.left, y: e.clientY - r.top},
    finger = e.pointerType === 'touch';
  let best: Handle | null = null,
    least = Infinity;
  for (const d of drawn.values()) {
    // A finger takes the grips alone, so that the part itself stays free for the view and the long press.
    const distance = finger && d.grip ? Math.hypot(d.grip.x - p.x, d.grip.y - p.y) : away(p, d);
    if (
      distance > (finger && d.grip ? FINGER : REACH[d.handle.mark] * (finger ? 2 : still ? 0.75 : 1) + more)
    )
      continue;
    const value = distance + RANK[d.handle.mark];
    if (value < least) {
      least = value;
      best = d.handle;
    }
  }
  return best;
}
export function hoverHandle(key: string): void {
  if (key === hovered) return;
  drawn.get(hovered)?.element.classList.remove('hover');
  hovered = key;
  drawn.get(key)?.element.classList.add('hover');
}
export const hoveredHandle = (): string => hovered;
/** Where each mark stands on the page: for the tests in the browser. */
export function debugHandles(): Record<string, [number, number]> {
  const r = sceneCore().canvas.getBoundingClientRect();
  return Object.fromEntries(
    [...drawn].map(([key, {points, grip}]) => {
      const p = grip ?? points[Math.floor(points.length * 0.42)];
      return [key, [r.left + p.x, r.top + p.y]];
    })
  );
}
