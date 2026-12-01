// Paint schemes: the fixed palettes a part can be painted in. Pure data (no three.js, no DOM).
// A part stores a scheme's id in `paint`; no id, or one this build does not know, is the default scheme,
// which leaves every material exactly as the model's recipe made it. A scheme recolours a part by the ROLE
// of each of its materials (part-materials.ts gives a role to the paint, accent, trim and foil recipes);
// bare metal, glass, rubber, ablator, fabric and solar cells have no role and are never painted.
// Colours are linear RGB and stay at or below 0.8, like every paint in the game.
export type PaintRole = 'body' | 'accent' | 'trim' | 'foil';
export type PaintCoat = {
  color: [number, number, number];
  /** Bare or foil-covered metal instead of paint. */
  metal?: boolean;
  /** Crinkled foil instead of a smooth surface. */
  foil?: boolean;
  /** Roughness of the surface; without it the recipe's own. */
  roughness?: number;
  /** No clear coat: matt military and insulation finishes. */
  matt?: boolean;
};
export type PaintScheme = {
  id: string;
  /** Japanese name (translated through i18n/en.json). */
  name: string;
  /** sRGB colours of the swatch: body and accent. */
  swatch: [string, string];
  coats: Partial<Record<PaintRole, PaintCoat>>;
};
export const DEFAULT_PAINT = 'classic';
const BLACK: PaintCoat = {color: [0.012, 0.013, 0.015], roughness: 0.5},
  WHITE: PaintCoat = {color: [0.76, 0.78, 0.78]},
  GOLD_FOIL: PaintCoat = {color: [0.72, 0.42, 0.1], metal: true, foil: true, roughness: 0.3},
  SILVER_FOIL: PaintCoat = {color: [0.66, 0.67, 0.7], metal: true, foil: true, roughness: 0.28},
  BLACK_FOIL: PaintCoat = {color: [0.03, 0.028, 0.026], metal: true, foil: true, roughness: 0.42};
export const PAINT_SCHEMES: readonly PaintScheme[] = [
  {id: DEFAULT_PAINT, name: '標準ホワイト', swatch: ['#e6e9e8', '#f0531c'], coats: {}},
  {id: 'roll', name: '白黒ロール', swatch: ['#e6e9e8', '#15171a'], coats: {accent: BLACK, trim: BLACK}},
  {
    id: 'bare',
    name: '無塗装アルミ',
    swatch: ['#b9bcc0', '#6f747a'],
    coats: {
      body: {color: [0.56, 0.57, 0.59], metal: true, roughness: 0.36},
      accent: {color: [0.3, 0.31, 0.33], metal: true, roughness: 0.42}
    }
  },
  {
    id: 'insulation',
    name: '断熱オレンジ',
    swatch: ['#cc7a35', '#9a4f1c'],
    coats: {
      body: {color: [0.6, 0.2, 0.045], roughness: 0.92, matt: true},
      accent: {color: [0.33, 0.085, 0.016], roughness: 0.92, matt: true}
    }
  },
  {
    id: 'olive',
    name: '軍用オリーブ',
    swatch: ['#5d6441', '#33372a'],
    coats: {
      body: {color: [0.11, 0.13, 0.055], roughness: 0.7, matt: true},
      accent: {color: [0.035, 0.04, 0.025], roughness: 0.7, matt: true}
    }
  },
  {
    id: 'navy',
    name: '艦艇グレー',
    swatch: ['#8d9499', '#4c5359'],
    coats: {
      body: {color: [0.27, 0.3, 0.32], roughness: 0.62, matt: true},
      accent: {color: [0.075, 0.09, 0.1], roughness: 0.62, matt: true}
    }
  },
  {
    id: 'submarine',
    name: '潜水艦ブラック',
    swatch: ['#1d1f22', '#7a2018'],
    coats: {
      body: {color: [0.012, 0.013, 0.016], roughness: 0.66, matt: true},
      accent: {color: [0.19, 0.016, 0.01], roughness: 0.6, matt: true},
      trim: BLACK
    }
  },
  {
    id: 'yellow',
    name: '安全イエロー',
    swatch: ['#dfae22', '#15171a'],
    coats: {body: {color: [0.72, 0.42, 0.016]}, accent: BLACK}
  },
  {
    id: 'red',
    name: 'シグナルレッド',
    swatch: ['#c5261c', '#e6e9e8'],
    coats: {body: {color: [0.55, 0.02, 0.012]}, accent: WHITE}
  },
  {
    id: 'airliner',
    name: '旅客機ブルー',
    swatch: ['#e6e9e8', '#1f5fb8'],
    coats: {
      body: {color: [0.78, 0.79, 0.8], roughness: 0.3},
      accent: {color: [0.012, 0.11, 0.48], roughness: 0.3},
      trim: {color: [0.01, 0.045, 0.2], roughness: 0.35}
    }
  },
  {
    id: 'skyblue',
    name: 'スカイブルー',
    swatch: ['#5fa8dc', '#e6e9e8'],
    coats: {body: {color: [0.11, 0.39, 0.72], roughness: 0.32}, accent: WHITE}
  },
  {
    id: 'graphite',
    name: 'グラファイト',
    swatch: ['#33373c', '#565c63'],
    coats: {
      body: {color: [0.03, 0.034, 0.04], roughness: 0.55, matt: true},
      accent: {color: [0.09, 0.1, 0.115], roughness: 0.55, matt: true}
    }
  },
  {
    id: 'gold',
    name: '金箔断熱',
    swatch: ['#d9a441', '#8d9499'],
    coats: {body: GOLD_FOIL, accent: {color: [0.27, 0.28, 0.3], roughness: 0.6, matt: true}, foil: GOLD_FOIL}
  },
  {
    id: 'silver',
    name: '銀箔断熱',
    swatch: ['#cfd2d6', '#d9a441'],
    coats: {body: SILVER_FOIL, accent: GOLD_FOIL, foil: SILVER_FOIL}
  },
  {
    id: 'kapton',
    name: '黒カプトン',
    swatch: ['#2a2826', '#d9a441'],
    coats: {body: BLACK_FOIL, accent: GOLD_FOIL, foil: BLACK_FOIL}
  },
  {
    id: 'lander',
    name: '着陸機グレー',
    swatch: ['#8f9296', '#d9a441'],
    coats: {
      body: {color: [0.29, 0.3, 0.31], roughness: 0.66, matt: true},
      accent: GOLD_FOIL,
      foil: GOLD_FOIL
    }
  },
  {
    id: 'desert',
    name: 'デザートタン',
    swatch: ['#b9a074', '#6b563a'],
    coats: {
      body: {color: [0.48, 0.35, 0.17], roughness: 0.7, matt: true},
      accent: {color: [0.15, 0.095, 0.042], roughness: 0.7, matt: true}
    }
  },
  {
    id: 'forest',
    name: 'フォレストグリーン',
    swatch: ['#2f6b3d', '#e6e9e8'],
    coats: {body: {color: [0.028, 0.15, 0.045]}, accent: WHITE}
  },
  {
    id: 'hivis',
    name: '高視認オレンジ',
    swatch: ['#f07a1c', '#e6e9e8'],
    coats: {body: {color: [0.78, 0.2, 0.012]}, accent: WHITE, trim: WHITE}
  }
];
const byId = new Map(PAINT_SCHEMES.map(scheme => [scheme.id, scheme]));
/** A paint id as a save may carry it: short and plain. Whether this build knows it is a separate matter. */
export const isPaintId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9-]{1,24}$/.test(value);
/** The scheme of a part's `paint`; absent and unknown ids are the default scheme. */
export function paintScheme(id: string | undefined): PaintScheme {
  return (id !== undefined && byId.get(id)) || PAINT_SCHEMES[0];
}
/** The parts with `ids` painted in a scheme (the default scheme removes the field). Returns a copy. */
export function paintParts<P extends {id: string; paint?: string}>(
  parts: readonly P[],
  ids: ReadonlySet<string>,
  scheme: string
): P[] {
  const paint = paintScheme(scheme).id;
  return parts.map(p => {
    if (!ids.has(p.id)) return p;
    const copy = {...p};
    if (paint === DEFAULT_PAINT) delete copy.paint;
    else copy.paint = paint;
    return copy;
  });
}
