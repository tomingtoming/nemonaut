// The designed liveries: each is a graphic design over the whole craft, drawn from the craft's own measures
// (livery-plan.ts LiveryFrame), with its own colours, material of the second colour and up to three lines the
// player can move. Pure data and arithmetic: no three.js, no DOM.
import {
  FAMILY,
  USUAL_WEAR,
  type Livery,
  type LiveryClass,
  type LiveryFinish,
  type LiveryFrame,
  type LiveryMark,
  type LiveryPlan,
  type LiveryZone,
  type Way
} from './livery-plan.js';

/** What the second colour is made of: paint like the rest, or a material of its own. */
export type SecondMaterial = 'paint' | 'carbon' | 'metal' | 'foil';
export interface LiveryScheme {
  id: string;
  /** Japanese name (translated through i18n/en.json). */
  name: string;
  kind: LiveryClass;
  colors: readonly [base: number, second: number, accent: number];
  finish: LiveryFinish;
  secondMaterial: SecondMaterial;
  /** The first colour is no paint over everything: each part shows the material it is made of
   * (skin-stuff.ts); a rocket built the way that suits it, or the one named here. */
  built?: true | Way;
  /** Names of the lines its sliders move (Japanese). */
  lines: readonly string[];
  /** Lettering it is drawn with until the player writes their own. */
  number: string;
  plan(f: LiveryFrame, k: readonly [number, number, number]): LiveryPlan;
}
const {body, wing, fin, pod, all} = FAMILY,
  /** Far beyond any craft (m): the open side of a half plane. */
  FAR = 400,
  A = [1, 0, 0, 0] as const,
  S = [0, 1, 0, 0] as const,
  H = [0, 0, 1, 0] as const,
  R = [0, 0, 0, 1] as const;
type Field = LiveryZone['field'];
type Extra = Partial<Pick<LiveryZone, 'bend' | 'between' | 'quarters' | 'flat' | 'wet' | 'broken'>>;
const over = (
    slot: LiveryZone['slot'],
    on: number,
    field: Field,
    from: number,
    x: Extra = {}
  ): LiveryZone => ({
    slot,
    on,
    field,
    at: from + FAR,
    half: FAR,
    ...x
  }),
  under = (slot: LiveryZone['slot'], on: number, field: Field, to: number, x: Extra = {}): LiveryZone => ({
    slot,
    on,
    field,
    at: to - FAR,
    half: FAR,
    ...x
  }),
  line = (
    slot: LiveryZone['slot'],
    on: number,
    field: Field,
    at: number,
    width: number,
    x: Extra = {}
  ): LiveryZone => ({slot, on, field, at, half: width / 2, ...x}),
  mix = (from: number, to: number, k: number) => from + (to - from) * k,
  /** A line that leans aft as it rises (radians from upright). */
  lean = (angle: number): Field => [1, 0, -Math.tan(angle), 0];

/** Station of the seam a rocket's design hangs on: where the stages part, or a little below the crew's cabin. */
const seamOf = (f: LiveryFrame): number =>
  f.split > f.nose + 4.4 * f.width ? f.split : Math.max(f.split, f.nose) + 0.9 * f.width;
/**
 * Lettering of a rocket: the name reads down the first stage between the seam and `foot`, the emblem and the number
 * stand on the stage above, or over the name where there is none.
 */
function rocketMarks(f: LiveryFrame, slot: LiveryMark['slot'], foot: number, size = 0.46): LiveryMark[] {
  const d = 2 * f.width,
    staged = f.split > f.nose + 4.4 * f.width,
    from = seamOf(f) + 0.25 * d,
    run = Math.max(0.5 * d, foot - from),
    high = Math.min(0.5 * d, 0.14 * (f.tail - f.nose)),
    emblem = staged ? f.nose + 0.4 * (f.split - f.nose) : from + 0.6 * high;
  return [
    {
      what: 'name',
      slot,
      on: body,
      face: 'rocket',
      a: from + run * 0.5,
      v: 0,
      size: size * d,
      fit: run * 0.86
    },
    {what: 'emblem', slot: 'second', on: body, face: 'upright', a: emblem, v: 0, size: high, fit: 0.72 * d},
    {
      what: 'number',
      slot,
      on: body,
      face: 'upright',
      // Two fifths of the name's letters: large and small, and nothing between.
      a: emblem + 0.5 * high + 0.44 * size * d,
      v: 0,
      size: 0.4 * size * d,
      fit: 0.72 * d
    }
  ];
}
/** Lettering of a rocket that shows its materials: all of it on the white of the first stage, emblem over number over name. */
function builtMarks(f: LiveryFrame): LiveryMark[] {
  const d = 2 * f.width,
    [emblem, number, name] = rocketMarks(f, 'second', f.tail - 1.5 * d).sort(
      (a, b) => ORDER.indexOf(a.what) - ORDER.indexOf(b.what)
    );
  if (f.tail - Math.max(f.split, f.nose) < 6.4 * f.width)
    // (No room for a number that reads down: it is as wide as one sees round a tank.)
    return [name, emblem, {...number, fit: 0.47 * d}];
  // Under the wall between the stages, or right under what the only stage carries.
  const top = f.split + (f.nose > f.split - 0.5 ? 0.62 : 1.12) * d,
    // (The number reads down where it is long, and it mostly is.)
    from = top + 1.2 * d,
    run = Math.max(0.5 * d, f.tail - 1.5 * d - from);
  return [
    {...name, a: from + run / 2, fit: 0.95 * run},
    {...emblem, a: top},
    {...number, a: top + 0.5 * emblem.size + 1.1 * number.size}
  ];
}
const ORDER = ['emblem', 'number', 'name'];
/** Lettering of an aircraft: the name along the flank, number and flag on the fin. */
function airMarks(
  f: LiveryFrame,
  o: {
    name: number;
    at: number;
    size: number;
    slot?: LiveryMark['slot'];
    tail?: LiveryMark['slot'];
    /** (Lane B: a jet's back is a narrow ridge; its name stands on the trunk of its air intake.) */
    duct?: true;
  }
): LiveryMark[] {
  const finHeight = f.top - f.height;
  return [
    {
      what: 'name',
      slot: o.slot ?? 'second',
      on: body,
      face: 'flank',
      a: o.at,
      v: o.name,
      size: o.size,
      fit: f.length * 0.34,
      ...(o.duct && {duct: o.duct})
    },
    {
      what: 'number',
      slot: o.tail ?? 'base',
      on: fin,
      face: 'flank',
      a: f.finA,
      v: f.finH,
      size: Math.min(0.5, finHeight * 0.17),
      fit: f.finChord * 0.72
    },
    {
      what: 'number',
      slot: 'second',
      on: wing,
      face: 'wing',
      a: f.wingA,
      v: f.wingS,
      size: Math.min(1.6, f.wingChord * 0.42),
      fit: f.span * 0.36
    },
    {
      // The flag over the number.
      what: 'emblem',
      slot: 'second',
      on: fin,
      face: 'flank',
      a: f.finA + 0.11 * finHeight,
      v: f.finH + 0.23 * finHeight,
      size: Math.min(1.2, 0.16 * finHeight),
      fit: f.finChord * 0.5
    }
  ];
}
export const LIVERY_SCHEMES: readonly LiveryScheme[] = [
  {
    // White tanks, black where the stages part and at the foot, one signal band at the stage split.
    id: 'meridian',
    name: '子午線',
    kind: 'rocket',
    colors: [0xe6e9ec, 0x1c1f24, 0xd8431b],
    finish: 'satin',
    secondMaterial: 'paint',
    built: true,
    lines: ['線の太さ'],
    number: 'NM-01',
    plan(f, k) {
      const d = 2 * f.width,
        wide = mix(0.02, 0.1, k[0]) * d;
      return {
        zones: [
          // The meridian: one line down either side from the cabin to the engines, over tank and carbon alike. It ends at a ring: of the
          // skirt, or on a craft without one the last of its tank.
          line('accent', body, H, 0, wide, {
            broken: true,
            between: [f.nose, f.tail - (f.tail - f.nose > 5 * d ? 0.68 : 0) * d]
          })
        ],
        marks: builtMarks(f)
      };
    }
  },
  {
    // The measuring pattern of the first moon rockets: black and white quarters, changing places twice.
    id: 'column',
    name: '市松の柱',
    kind: 'rocket',
    colors: [0xeceae4, 0x17181a, 0xb3202a],
    finish: 'satin',
    secondMaterial: 'paint',
    built: 'moon',
    lines: ['市松の高さ', '上の環'],
    number: 'SA-07',
    plan(f, k) {
      const d = 2 * f.width,
        foot = Math.min(mix(1, 3, k[0]) * d, 0.5 * (f.tail - f.nose) * mix(0.3, 1, k[0])),
        ring = seamOf(f),
        high = mix(0.3, 1.5, k[1]) * d;
      return {
        zones: [
          over('second', body, A, f.tail - foot, {quarters: 1}),
          over('second', body, A, f.tail - foot * 0.42),
          over('base', body, A, f.tail - foot * 0.42, {quarters: 1}),
          line('second', body, A, ring + 0.2 * d, high, {quarters: -1}),
          line('second', body, A, ring - high * 0.5 + 0.1 * d, 0.1 * d),
          over('second', wing | fin, S, 0, {quarters: 1}),
          // High on a tall one two more blocks: from far below one counts its turns by them.
          ...(f.split > 8 * f.width || f.split > 9
            ? [line('second', body, A, 0.6 * f.split, 0.11 * f.split, {quarters: 1})]
            : [])
        ],
        // Its flag flies on the white of the last stage, where nothing else is.
        marks: rocketMarks(f, 'accent', f.tail - 0.45 * foot, 0.4).map(m =>
          m.what === 'emblem' && f.split > 4 * f.width ? {...m, a: f.split - 0.53 * d, size: 0.15 * d} : m
        )
      };
    }
  },
  {
    // Sprayed foam left bare on the big tank, a white upper stage, engines in black.
    id: 'ember',
    name: '焼成タンク',
    kind: 'rocket',
    colors: [0xb2622c, 0xe8e5de, 0x22252a],
    finish: 'matt',
    secondMaterial: 'paint',
    built: 'cryogenic',
    lines: ['白い上段', '黒い裾'],
    number: 'EX-3',
    plan(f, k) {
      const d = 2 * f.width,
        top = seamOf(f) + mix(-1.2, 1.2, k[0]) * d,
        foot = f.tail - mix(0.1, 1.3, k[1]) * d;
      return {
        zones: [
          under('second', body, A, top),
          line('accent', body, A, top, 0.06 * d),
          over('accent', body, A, foot),
          over('second', wing | fin, A, 0)
        ],
        marks: rocketMarks(f, 'second', foot, 0.42).map(m =>
          m.what === 'emblem' ? {...m, slot: 'accent' as const} : m
        )
      };
    }
  },
  {
    // Night and day: graphite below a long slant, white above, a thin bright line between.
    id: 'terminator',
    name: '明暗境界',
    kind: 'rocket',
    colors: [0xe6e4de, 0x1b2430, 0x4fb3c9],
    finish: 'gloss',
    secondMaterial: 'paint',
    lines: ['境界の高さ', '傾き'],
    number: 'TR-12',
    plan(f, k) {
      const slope = mix(0.6, 4.5, k[1]),
        at = mix(f.nose, f.tail, mix(0.15, 0.85, k[0])),
        field: Field = [1, 0, -slope, 0],
        n = Math.hypot(1, slope);
      return {
        zones: [
          over('second', body | pod, field, at),
          line('accent', body | pod, field, at - 0.1 * f.width * n, 0.075 * f.width * n),
          over('second', wing | fin, A, 0),
          over('accent', wing | fin, R, mix(f.width, f.span, 0.86))
        ],
        marks: rocketMarks(f, 'accent', f.tail, 0.4)
      };
    }
  },
  {
    // Rings of one colour where the stages part, wide, narrow and narrower, and tips of the fins to match.
    id: 'signal',
    name: '三重の環',
    kind: 'rocket',
    colors: [0xe6e9ec, 0x1c1f24, 0x1f5fae],
    finish: 'satin',
    secondMaterial: 'paint',
    built: true,
    lines: ['環の位置', '環の太さ'],
    number: 'TN-05',
    plan(f, k) {
      const d = 2 * f.width,
        w = mix(0.1, 0.32, k[1]) * d,
        at = seamOf(f) + mix(-1.25, 0.61, k[0]) * d;
      return {
        zones: [
          line('accent', body, A, at, w, {broken: true}),
          line('accent', body, A, at - 0.95 * w, 0.3 * w, {broken: true}),
          line('accent', body, A, at - 1.4 * w, 0.14 * w, {broken: true}),
          // Steel mirrors what stands about it: what must be read stands on a black field.
          ...(f.tail - f.split > 6.4 * f.width && f.split > 0
            ? [line('second', body, A, f.split + 1.55 * d, 1.92 * d, {broken: true})]
            : []),
          over('accent', wing | fin, R, mix(f.width, f.span, 0.8))
        ],
        marks: builtMarks(f)
      };
    }
  },
  {
    // Nothing but the material and a name: one field of colour at the foot, fins and all.
    id: 'bareline',
    name: '素のまま',
    kind: 'rocket',
    colors: [0xe6e9ec, 0x1c1f24, 0xd9a21b],
    finish: 'satin',
    secondMaterial: 'paint',
    built: true,
    lines: ['裾の色'],
    number: 'LS-11',
    plan(f, k) {
      const d = 2 * f.width;
      return {
        zones: [
          over('accent', wing | fin, S, 0),
          // What it carries wears the same band as its foot.
          ...(f.split > 2 * d && f.nose > f.split - 0.5
            ? [line('accent', body, A, f.split - 1.15 * d, 0.1 * d, {broken: true})]
            : []),
          // (On a craft of one tank low down: its number has the rest.)
          line(
            'accent',
            body,
            A,
            f.tail - (f.split ? mix(0.75, 1.9, k[0]) : mix(0.1, 0.6, k[0])) * d,
            0.1 * d,
            {
              broken: true
            }
          )
        ],
        marks: builtMarks(f)
      };
    }
  },
  {
    // Pearl over graphite: the belly climbs behind the wing and takes the whole tail.
    id: 'kestrel',
    name: '隼',
    kind: 'jet',
    colors: [0xe9e7e1, 0x2a2e35, 0xe0531d],
    finish: 'gloss',
    secondMaterial: 'paint',
    built: true,
    lines: ['腹の線', '尾への立ち上がり', '翼端'],
    number: 'NK-21',
    plan(f, k) {
      const low = mix(-0.75, 0.35, k[0]) * f.height,
        from = mix(0.35, 0.8, k[1]) * f.length,
        rise = -(f.height * 1.9) / (0.3 * f.length) ** 2,
        bend = {by: rise, from};
      return {
        zones: [
          under('second', body | pod, H, low, {bend}),
          line('accent', body | pod, H, low + 0.07 * f.height, 0.06 * f.height, {bend}),
          over('second', body, [0, -2.2, 1, 0], -0.05 * f.height, {
            flat: true,
            between: [0.03 * f.length, f.nose]
          }),
          over('second', fin, A, 0),
          over('accent', fin, H, mix(f.height, f.top, 0.84)),
          over('accent', wing, S, mix(f.width, f.span, mix(0.98, 0.78, k[2])))
        ],
        marks: airMarks(f, {duct: true, name: 0.5 * f.height, at: 0.36 * f.length, size: 0.44 * f.height})
      };
    }
  },
  {
    // Aerobatic team: signal red, white swept darts that grow along body and wings.
    id: 'display',
    name: '曲技飛行',
    kind: 'jet',
    colors: [0xb5161b, 0xf0eee9, 0x16233f],
    finish: 'gloss',
    secondMaterial: 'paint',
    built: true,
    lines: ['矢の太さ', '尾の境目'],
    number: '7',
    plan(f, k) {
      const w = mix(0.1, 0.42, k[0]) * f.height,
        grow = -0.55 * w,
        tail = mix(0.62, 0.92, k[1]) * f.length;
      return {
        zones: [
          // Two lines that open from a point at the nose: a dart.
          under('second', body, [0.012 - (2 * w) / f.length, 0, 1, 0], -0.02 * f.height),
          under('base', body, [0.012 + (0.6 * w) / f.length, 0, 1, 0], grow),
          line('second', wing, [0.35, 1, 0, 0], 0.35 * f.length + 0.55 * f.span, 0.2 * f.span),
          line('accent', wing, [0.35, 1, 0, 0], 0.35 * f.length + 0.68 * f.span, 0.035 * f.span),
          over('accent', body | fin, lean(0.6), tail),
          line('second', body | fin, lean(0.6), tail - 0.012 * f.length, 0.014 * f.length)
        ],
        marks: airMarks(f, {
          duct: true,
          name: 0.5 * f.height,
          at: 0.36 * f.length,
          size: 0.4 * f.height,
          slot: 'second',
          tail: 'second'
        })
      };
    }
  },
  {
    // Low visibility: two greys, a dark radome and coaming, markings that keep to themselves.
    id: 'patrol',
    name: '低視認グレー',
    kind: 'jet',
    colors: [0x8b949a, 0x5b646c, 0x2f353b],
    finish: 'matt',
    secondMaterial: 'paint',
    lines: ['二色の境', '機首'],
    number: '204',
    plan(f, k) {
      const line_ = mix(-0.4, 0.7, k[0]) * f.height;
      return {
        zones: [
          over('second', body | pod, H, line_, {
            bend: {by: f.height / (0.45 * f.length) ** 2, from: 0.55 * f.length}
          }),
          over('second', wing, S, 0, {between: [0, 0.56 * f.length]}),
          under('accent', body, lean(-0.25), mix(0.05, 0.14, k[1]) * f.length),
          over('accent', body, [0, -2, 1, 0], -0.05 * f.height, {flat: true, between: [0, f.nose]}),
          over('second', fin, H, mix(f.height, f.top, 0.8))
        ],
        marks: airMarks(f, {
          duct: true,
          name: 0.1 * f.height,
          at: 0.45 * f.length,
          size: 0.14 * f.height,
          slot: 'accent',
          tail: 'accent'
        })
      };
    }
  },
  {
    // Heavy lifter: pale grey, darker belly swept up under the ramp, the tail in the owner's colour.
    id: 'overland',
    name: '重輸送',
    kind: 'transport',
    colors: [0xe2e7ea, 0x69747d, 0x1f4e8c],
    finish: 'gloss',
    secondMaterial: 'paint',
    built: true,
    lines: ['腹の線', '尾の境目'],
    number: 'HL-35',
    plan(f, k) {
      const low = mix(-0.7, 0.2, k[0]) * f.height,
        tail = mix(0.56, 0.86, k[1]) * f.length;
      return {
        zones: [
          over('second', pod, A, 0),
          // Against glare: flat black from the radome to the glass, as wide as the two pilots look over.
          under('second', body, [0, 1, -0.7, 0], 0.36 * f.width - 0.7 * 0.5 * f.height, {
            between: [0.36 * f.nose, 0.8 * f.nose],
            flat: true
          }),
          under('second', body, H, low, {
            bend: {by: -(1.3 * f.height) / (0.28 * f.length) ** 2, from: 0.66 * f.length}
          }),
          over('accent', body | fin, lean(0.62), tail),
          line('accent', body | fin, lean(0.62), tail - 0.018 * f.length, 0.014 * f.length),
          line('accent', body | fin, lean(0.62), tail - 0.036 * f.length, 0.006 * f.length),
          over('accent', wing, S, mix(f.width, f.span, 0.95))
        ],
        marks: airMarks(f, {name: 0.5 * f.height, at: 0.34 * f.length, size: 0.36 * f.height, slot: 'accent'})
      };
    }
  },
  {
    // The classic airliner: white crown, polished belly, a double cheat line that runs into the fin.
    id: 'jetliner',
    name: '銀腹の旅客機',
    kind: 'transport',
    colors: [0xefeeea, 0xc4c8cc, 0x14305c],
    finish: 'gloss',
    secondMaterial: 'metal',
    built: true,
    lines: ['帯の高さ', '帯の太さ', '尾の境目'],
    number: 'NL-702',
    plan(f, k) {
      const at = mix(-0.35, 0.4, k[0]) * f.height,
        w = mix(0.06, 0.3, k[1]) * f.height,
        tail = mix(0.74, 0.92, k[2]) * f.length,
        // The line dips to the nose and sweeps up into the fin.
        bend = {by: -(1.4 * f.height) / (0.24 * f.length) ** 2, from: 0.74 * f.length};
      return {
        zones: [
          under('second', body | pod, H, at),
          line('accent', body, H, at, w, {bend}),
          line('accent', body, H, at + 0.75 * w, 0.18 * w, {bend}),
          over('accent', fin, lean(0.5), tail - 0.12 * f.length),
          line('base', fin, H, mix(f.height, f.top, 0.72), 0.05 * (f.top - f.height))
        ],
        marks: airMarks(f, {
          name: 0.62 * f.height,
          at: 0.36 * f.length,
          size: 0.4 * f.height,
          slot: 'accent'
        })
      };
    }
  },
  {
    // Test and rescue: white with day-glow nose, tail band and wing tips, each edged in black.
    id: 'rescue',
    name: '高視認レスキュー',
    kind: 'transport',
    colors: [0xeeece6, 0x1d2024, 0xf0561a],
    finish: 'gloss',
    secondMaterial: 'paint',
    lines: ['機首の帯', '尾の帯', '翼端'],
    number: 'R-118',
    plan(f, k) {
      const nose = mix(0.08, 0.26, k[0]) * f.length,
        tail = mix(0.6, 0.84, k[1]) * f.length,
        tip = mix(f.width, f.span, mix(0.95, 0.6, k[2])),
        band = 0.11 * f.length;
      return {
        zones: [
          under('accent', body, lean(-0.35), nose),
          line('second', body, lean(-0.35), nose, 0.01 * f.length),
          line('second', body, lean(0.55), tail, 1.14 * band),
          line('accent', body, lean(0.55), tail, band),
          over('accent', fin, H, mix(f.height, f.top, 0.78)),
          over('accent', wing, S, tip),
          line('second', wing, S, tip, 0.018 * f.span)
        ],
        marks: airMarks(f, {name: 0.6 * f.height, at: 0.36 * f.length, size: 0.38 * f.height, tail: 'second'})
      };
    }
  },
  {
    // Thermal blankets above, amber film below, a dark underside against the engine's heat.
    id: 'regolith',
    name: '金箔の着陸機',
    kind: 'lander',
    colors: [0xdedbd2, 0xe6bd74, 0xc8371c],
    finish: 'matt',
    secondMaterial: 'foil',
    built: true,
    lines: ['箔の高さ', '帯の位置'],
    number: 'LM-5',
    plan(f, k) {
      const edge = mix(0.25, 0.8, k[0]) * f.length;
      return {
        zones: [
          over('second', all, A, edge),
          line('accent', body, A, mix(0.06, 0.95, k[1] * 0.8) * edge, 0.1 * f.width)
        ],
        marks: [
          {
            what: 'name',
            slot: 'accent',
            on: body,
            // Down either side: up the front goes the crew's way in.
            face: 'flank',
            a: 0.62 * edge,
            v: 0,
            size: 0.2 * f.width,
            fit: 0.6 * edge
          },
          {
            what: 'emblem',
            slot: 'accent',
            on: body,
            face: 'upright',
            a: 0.72 * edge,
            v: 0.52 * f.width,
            size: 0.34 * f.width,
            fit: 0.6 * f.width
          }
        ]
      };
    }
  },
  {
    // Surveyor's vehicle: white body, graphite deck edge, bright ends that show which way it points.
    id: 'traverse',
    name: '踏査車',
    kind: 'rover',
    colors: [0xe6e3da, 0xd9a24a, 0xe8791b],
    finish: 'satin',
    secondMaterial: 'foil',
    built: true,
    lines: ['前後の帯', '側面の線'],
    number: 'RV-4',
    plan(f, k) {
      const end = mix(0.05, 0.25, k[0]) * f.length;
      return {
        zones: [
          // (On its body alone: what is bolted to it has a colour of its own.)
          under('second', body, H, mix(-0.9, 0.3, k[1]) * f.height),
          under('accent', body, lean(-0.5), end),
          line('second', body, lean(-0.5), end + 0.03 * f.length, 0.018 * f.length),
          over('accent', body, lean(0.5), f.length - end)
        ],
        marks: [
          {
            what: 'name',
            slot: 'second',
            on: all,
            face: 'flank',
            a: 0.5 * f.length,
            v: 0.35 * f.height,
            size: 0.34 * f.height,
            fit: 0.4 * f.length
          }
        ]
      };
    }
  },
  {
    // White hull over anti-fouling red with a black boot-top; two slashes forward, leaning into the sea.
    id: 'cutter',
    name: '巡視船',
    kind: 'ship',
    colors: [0xe9e8e4, 0x7a1f1a, 0xd9421a],
    finish: 'gloss',
    secondMaterial: 'paint',
    lines: ['喫水線', '斜線の位置'],
    number: 'PC 33',
    plan(f, k) {
      const water = mix(f.bottom, f.height, mix(0.2, 0.7, k[0])),
        slash = mix(0.12, 0.6, k[1]) * f.length,
        w = 0.055 * f.length;
      return {
        zones: [
          line('accent', body, lean(-0.52), slash, w),
          line('accent', body, lean(-0.52), slash + 0.95 * w, 0.3 * w),
          under('second', all, H, water, {wet: true}),
          // The boot-top: a black line where the water plays.
          line('second', all, H, water + 0.045 * f.height, 0.09 * f.height, {flat: true})
        ],
        marks: shipMarks(f, mix(water, f.height, 0.55), 0.34 * (f.height - water), 'second')
      };
    }
  },
  {
    // Research vessel: deep blue hull, white line at the sheer, white house above.
    id: 'soundings',
    name: '海洋調査船',
    kind: 'ship',
    colors: [0xeceae5, 0x17375e, 0xe3a51f],
    finish: 'gloss',
    secondMaterial: 'paint',
    lines: ['青の高さ', '帯の幅'],
    number: 'RV 08',
    plan(f, k) {
      const sheer = mix(f.bottom, f.height, mix(0.55, 1, k[0])),
        bend = {by: -(0.5 * f.height) / (0.4 * f.length) ** 2, from: 0.4 * f.length, ahead: true};
      return {
        zones: [
          under('second', all, H, sheer, {bend}),
          line('accent', all, H, sheer - mix(0.04, 0.2, k[1]) * f.height, mix(0.03, 0.14, k[1]) * f.height, {
            bend
          })
        ],
        marks: shipMarks(f, sheer - 0.42 * f.height, 0.3 * f.height, 'base')
      };
    }
  },
  {
    // Black above, oxide red below, divided straight along the length; draught marks and one small sign of colour.
    id: 'abyss',
    name: '深海の黒',
    kind: 'submarine',
    colors: [0x1c1f23, 0x5e1f19, 0xc9ccca],
    finish: 'satin',
    secondMaterial: 'paint',
    built: true,
    lines: ['二色の境'],
    number: 'S 34',
    plan(f, k) {
      return {
        // Oxide red as far as the stern tapers, where its edge runs down in a sweep and out under the keel (lane B: it was cut
        // off upright): the planes and the screw's duct are black like the back.
        zones: [
          under('second', all, H, f.bottom + mix(0.1, 1.5, k[0]) * f.width, {
            wet: true,
            bend: {by: (1.5 * f.width) / (0.17 * f.length) ** 2, from: 0.7 * f.length},
            between: [-FAR, 0.9 * f.length]
          })
        ],
        marks: [
          {
            what: 'number',
            slot: 'accent',
            on: fin | pod | body,
            face: 'flank',
            a: 0.36 * f.length,
            v: mix(f.height, f.top, 0.42),
            size: Math.min(0.9, 0.26 * (f.top - f.height)),
            fit: 0.16 * f.length
          },
          {
            what: 'name',
            slot: 'accent',
            on: body,
            face: 'flank',
            // On the parallel side, over the red: the stern draws in, and pulls letters out of line.
            a: 0.55 * f.length,
            v: f.bottom + 1.3 * f.width,
            size: 0.26 * f.width,
            fit: 0.24 * f.length
          }
        ]
      };
    }
  },
  {
    // Deep diver of science: strong yellow, white crown, black bands that measure her in a camera's picture.
    id: 'bathys',
    name: '有人潜水船',
    kind: 'submarine',
    colors: [0xe2a313, 0x1c2126, 0xeeece6],
    finish: 'gloss',
    secondMaterial: 'paint',
    lines: ['白い背', '帯の位置'],
    number: 'DSV-2',
    plan(f, k) {
      const at = mix(0.5, 0.9, k[1]) * f.length;
      return {
        zones: [
          over('accent', all, H, mix(0.35, 1.05, k[0]) * f.height),
          line('second', body, A, at, 0.035 * f.length),
          line('second', body, A, at + 0.055 * f.length, 0.018 * f.length),
          under('second', body, H, -0.82 * f.height)
        ],
        marks: [
          {
            what: 'name',
            slot: 'second',
            on: body,
            face: 'flank',
            a: 0.36 * f.length,
            v: 0,
            size: 0.34 * f.height,
            fit: 0.34 * f.length
          },
          {
            what: 'emblem',
            slot: 'second',
            on: body,
            face: 'flank',
            a: 0.6 * f.length,
            v: 0,
            size: 0.4 * f.height,
            fit: 0.1 * f.length
          }
        ]
      };
    }
  }
];
/** Lettering of a ship at one height of the hull: the number large at the bow, the name at the stern. */
function shipMarks(f: LiveryFrame, v: number, size: number, slot: LiveryMark['slot']): LiveryMark[] {
  return [
    {what: 'number', slot, on: body, face: 'flank', a: 0.2 * f.length, v, size, fit: 0.2 * f.length},
    {
      what: 'name',
      slot,
      on: body,
      face: 'flank',
      a: 0.8 * f.length,
      v,
      size: 0.6 * size,
      fit: 0.26 * f.length
    }
  ];
}
const byId = new Map(LIVERY_SCHEMES.map(s => [s.id, s]));
/** The design with this id; the first one for an id this build does not know. */
export const liveryScheme = (id: string): LiveryScheme => byId.get(id) ?? LIVERY_SCHEMES[0];
export const isScheme = (id: string): boolean => byId.has(id);
/** The design a craft of a kind wears before anyone has painted it. */
export const defaultScheme = (kind: LiveryClass): LiveryScheme =>
  LIVERY_SCHEMES.find(s => s.kind === kind) ?? LIVERY_SCHEMES[0];
/** A design as drawn: its own colours, finish and number, lines in their places. */
export function schemeLivery(scheme: LiveryScheme, name = ''): Livery {
  const [base, second, accent] = scheme.colors;
  return {
    scheme: scheme.id,
    base,
    second,
    accent,
    finish: scheme.finish,
    places: [0.5, 0.5, 0.5],
    name,
    number: scheme.number,
    shows: {name: true, number: true, emblem: true},
    wear: USUAL_WEAR
  };
}
/** The areas and marks of a livery on a craft of these measures. */
export function liveryPlan(livery: Livery, frame: LiveryFrame): LiveryPlan {
  const plan = liveryScheme(livery.scheme).plan(frame, livery.places);
  return {
    zones: plan.zones,
    // No fin, no number on it.
    marks: plan.marks.filter(
      m =>
        m.size > 0 &&
        m.fit > 0 &&
        livery.shows[m.what] &&
        (m.what === 'emblem' || livery[m.what].trim() !== '')
    )
  };
}

/**
 * The number a craft of this name wears while its owner has not written one: in the manner of the design's, and its
 * own, so that no two craft in the hall are called the same.
 */
export function ownNumber(number: string, name: string): string {
  let seed = 7;
  for (const c of name) seed = (Math.imul(seed, 31) + (c.codePointAt(0) ?? 0)) >>> 0;
  return !name
    ? number
    : number.replace(/\d+/g, run => {
        const low = 10 ** (run.length - 1),
          many = 9 * low;
        seed = Math.imul(seed ^ (seed >>> 13), 2654435761) >>> 0;
        return String((run.length > 1 ? low : 1) + (seed % many));
      });
}
/** A livery with the letters it is really painted with: what its owner left open comes from the craft's name. */
export function lettered(livery: Livery, name: string): Livery {
  const called = livery.name || name;
  return {
    ...livery,
    name: called,
    number:
      livery.number === liveryScheme(livery.scheme).number ? ownNumber(livery.number, called) : livery.number
  };
}
