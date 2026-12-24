// The pictures of the liveries in the paint panel: a craft of the kind a design is made for, seen from the side
// (a rocket lying down), painted point by point by the same zones the shader draws. No three.js.
import {FAMILY, linearColor, slotAt, type Livery, type LiveryClass, type LiveryFrame} from './livery-plan.js';
import {liveryPlan, liveryScheme} from './livery-schemes.js';
import {STUFF, STUFF_COLOUR, byParts, madeOf, onlyStuff} from './skin-stuff.js';

/** A silhouette: the measures its design is drawn for, and what a point of the picture shows. */
interface Model {
  frame: LiveryFrame;
  /** Height range of the picture (m). */
  low: number;
  high: number;
  /** Half height of the body at a station, and its middle. */
  body(a: number): {r: number; at: number} | null;
  /** Fins, wings and what stands on the body, outermost last: its family, or 0. */
  add?(a: number, h: number): number;
}
const frame = (o: Partial<LiveryFrame> & Pick<LiveryFrame, 'length' | 'width'>): LiveryFrame => ({
    axis: '+z',
    origin: [0, 0, 0],
    height: o.width,
    top: o.width,
    span: o.width,
    nose: 0,
    split: 0,
    tail: o.length,
    bottom: -o.width,
    finA: 0,
    finH: 0,
    finChord: 0,
    wingA: 0,
    wingS: 0,
    wingChord: 0,
    ...o
  }),
  between = (v: number, a: number, b: number) => v >= a && v <= b,
  ease = (t: number) => Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, Math.max(0, t))) ** 2));
const jet: Model = {
    frame: frame({length: 12, width: 0.75, top: 2.5, span: 4.5, nose: 3, tail: 8.6}),
    low: -1.5,
    high: 2.9,
    body: a => {
      const r = 0.75 * ease(a / 4) * (a > 7.5 ? 1 - 0.3 * ((a - 7.5) / 4.5) ** 2 : 1),
        canopy = between(a, 2.4, 5.4) ? 0.42 * Math.sin((Math.PI * (a - 2.4)) / 3) ** 0.7 : 0;
      return {r: r + canopy / 2, at: canopy / 2 - 0.12 * (1 - ease(a / 4))};
    },
    add: (a, h) =>
      between(h, 0.5, 2.5) && between(a - 0.75 * (h - 0.5), 8.6, 11.2 - 0.35 * (h - 0.5))
        ? FAMILY.fin
        : between(h, -0.3, -0.18) && between(a, 5, 8.4)
          ? FAMILY.wing
          : 0
  },
  transport: Model = {
    frame: frame({length: 40, width: 2.6, top: 9, span: 20, nose: 5, tail: 31}),
    low: -4.6,
    high: 9.8,
    body: a => {
      const r = 2.6 * ease(a / 6) * (a > 28 ? 1 - 0.78 * ((a - 28) / 12) ** 1.4 : 1);
      return {r, at: a > 28 ? 2.0 * ((a - 28) / 12) ** 1.4 : -0.5 * (1 - ease(a / 6))};
    },
    add: (a, h) =>
      between(h, 1.6, 9) && between(a - 0.72 * (h - 1.6), 30.2, 37.6 - 0.28 * (h - 1.6))
        ? FAMILY.fin
        : Math.hypot((a - 15.5) / 2.6, (h + 2.5) / 1.1) < 1
          ? FAMILY.pod
          : between(h, -1.2, -0.75) && between(a, 14.5, 23)
            ? FAMILY.wing
            : 0
  };
const MODELS: Record<LiveryClass, Model> = {
  rocket: {
    frame: frame({axis: 'up', length: 26, width: 1.25, span: 2.9, nose: 3.4, split: 9.5, tail: 24.2}),
    low: -3.6,
    high: 3.6,
    body: a =>
      a > 24.2
        ? between(a, 24.4, 26)
          ? {r: 0.55 + 0.32 * (a - 24.4), at: 0}
          : null
        : {r: 1.25 * ease(a / 3.6), at: 0},
    add: (a, h) =>
      between(Math.abs(h), 1.2, 2.9) &&
      between(a - 0.9 * (Math.abs(h) - 1.2), 21.2, 24.2 - 0.6 * (Math.abs(h) - 1.2))
        ? FAMILY.fin
        : 0
  },
  jet,
  transport,
  lander: {
    frame: frame({axis: 'up', length: 6, width: 2.1, span: 4.4, nose: 0.6, tail: 5}),
    low: -4.2,
    high: 4.2,
    body: a =>
      a < 2.6
        ? {r: 1.55 * ease((a + 0.25) / 1.1), at: 0}
        : a < 4.9
          ? {r: 2.1, at: 0}
          : a < 5.7
            ? {r: 0.7, at: 0}
            : null,
    add: (a, h) =>
      between(a, 3.4, 6) && Math.abs(Math.abs(h) - 2.1 - (a - 3.4) * 0.62) < 0.13
        ? FAMILY.pod
        : between(a, 5.85, 6) && between(Math.abs(h), 3.2, 4.1)
          ? FAMILY.pod
          : 0
  },
  rover: {
    frame: frame({length: 3.4, width: 1.2, height: 0.42, top: 1.4, nose: 0.2, tail: 3.2, bottom: -0.8}),
    low: -0.95,
    high: 1.5,
    body: a =>
      between(a, 0.1, 3.3)
        ? {r: 0.42 * Math.min(1, ease((a - 0.1) / 0.5), ease((3.3 - a) / 0.3)), at: 0}
        : null,
    add: (a, h) =>
      [0.55, 1.75, 2.95].some(c => Math.hypot(a - c, h + 0.52) < 0.38)
        ? -1
        : (between(a, 0.72, 0.8) && between(h, 0.3, 1.1)) ||
            (between(a, 0.55, 0.98) && between(h, 1.06, 1.32))
          ? FAMILY.pod
          : 0
  },
  ship: {
    frame: frame({length: 42, width: 3.8, height: 2.6, top: 9, nose: 4, tail: 40, bottom: -2.6}),
    low: -3,
    high: 9.4,
    body: a => {
      const deck = 2.6 - 1.5 * Math.min(1, a / 30) ** 1.2 + 0.4,
        keel =
          a < 9 ? deck - (deck + 2.6) * Math.min(1, a / 9) ** 0.75 : -2.6 + (a > 38 ? (a - 38) * 0.3 : 0);
      return {r: (deck - keel) / 2, at: (deck + keel) / 2};
    },
    add: (a, h) =>
      (between(h, 1, 4.6) && between(a - 0.35 * (h - 1), 13, 27.5 - 0.6 * (h - 1))) ||
      (between(h, 4.6, 7) && between(a + 0.3 * (h - 4.6), 15.8, 20.6)) ||
      (between(h, 7, 9.2) && between(a, 18, 18.4))
        ? FAMILY.body
        : 0
  },
  submarine: {
    frame: frame({length: 34, width: 1.9, top: 4.4, nose: 4.5, tail: 29}),
    low: -3,
    high: 5,
    body: a => ({
      r: 1.9 * ease(a / 5.5) * (a > 23 ? Math.max(0.1, 1 - 0.92 * ((a - 23) / 11) ** 1.3) : 1),
      at: 0
    }),
    add: (a, h) =>
      between(h, 1.4, 4.2) && between(a - 0.12 * (h - 1.4), 10, 15.6)
        ? FAMILY.fin
        : between(Math.abs(h), 0.5, 2.7) && between(a - 0.35 * Math.abs(h), 28.6, 31.2)
          ? FAMILY.fin
          : 0
  }
};
const encoded = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
/** Paints the picture of a livery on a canvas, filling it. */
export function drawLiveryPicture(canvas: HTMLCanvasElement, livery: Livery) {
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const {width: w, height: h} = canvas,
    scheme = liveryScheme(livery.scheme),
    model = MODELS[scheme.kind],
    {zones} = liveryPlan(livery, model.frame),
    colors = {
      base: linearColor(livery.base),
      second: linearColor(livery.second),
      accent: linearColor(livery.accent)
    },
    rocket = model.frame.axis === 'up',
    image = pen.createImageData(w, h),
    scale = Math.max(model.frame.length / (w * 0.92), (model.high - model.low) / (h * 0.94)),
    middle = (model.high + model.low) / 2,
    shown = byParts(livery),
    /** What the model's parts would be made of, by where they are. */
    made = (family: number, a: number): number => {
      const {frame: f} = model;
      if (!shown) return onlyStuff(livery);
      if (scheme.kind === 'transport')
        return family === FAMILY.wing ? STUFF.wing : family === FAMILY.pod ? STUFF.fairing : STUFF.none;
      if (scheme.kind === 'submarine') return family === FAMILY.body ? STUFF.tiles : STUFF.none;
      if (scheme.kind === 'rover') return family === FAMILY.body ? STUFF.anodised : STUFF.none;
      if (scheme.kind !== 'rocket' || family !== FAMILY.body || a < f.nose) return STUFF.none;
      return madeOf(
        livery,
        a < f.nose + 1.3
          ? 'adapter'
          : a < f.split - 1.4
            ? 'upper'
            : a < f.split + 1.4
              ? 'interstage'
              : a > f.tail - 1.8
                ? 'skirt'
                : 'lower'
      );
    },
    N = 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        cover = 0;
      for (let i = 0; i < N * N; i++) {
        const a = model.frame.length / 2 + (x + ((i % N) + 0.5) / N - w / 2) * scale,
          v = middle - (y + (Math.floor(i / N) + 0.5) / N - h / 2) * scale,
          trunk = a >= 0 && a <= model.frame.length ? model.body(a) : null,
          up = trunk && trunk.r > 0 ? (v - trunk.at) / trunk.r : 2,
          onBody = Math.abs(up) <= 1,
          family =
            onBody && !(model.add && model.add(a, v) === FAMILY.wing)
              ? FAMILY.body
              : (model.add?.(a, v) ?? 0);
        if (!family) continue;
        cover++;
        const out = onBody ? Math.sqrt(1 - up * up) : 0.75,
          // Light from above and in front, a rim from below.
          light = 0.34 + 0.62 * Math.max(0, (rocket ? 0.45 * up : 0.6 * up) + 0.62 * out) + 0.1 * (1 - out);
        if (family < 0) {
          r += 0.02 * light;
          g += 0.021 * light;
          b += 0.023 * light;
          continue;
        }
        const side = Math.max(0.02, out) * (trunk?.r ?? 0.1),
          slot = rocket ? slotAt(zones, family, a, v, side) : slotAt(zones, family, a, side, v),
          c = (slot === 'base' && STUFF_COLOUR.get(made(family, a))) || colors[slot];
        r += c[0] * light;
        g += c[1] * light;
        b += c[2] * light;
      }
      const o = (y * w + x) * 4;
      if (!cover) continue;
      image.data[o] = encoded(r / cover);
      image.data[o + 1] = encoded(g / cover);
      image.data[o + 2] = encoded(b / cover);
      image.data[o + 3] = (255 * cover) / (N * N);
    }
  pen.putImageData(image, 0, 0);
}
