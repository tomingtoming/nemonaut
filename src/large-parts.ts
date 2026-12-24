// Explicit catalog sizes, not a per-vessel visual scale. Existing craft stay unchanged.
interface LargeVariant {
  base: string;
  scale: number;
  /** Scale along the part's Y axis (its length), when it differs from `scale` (across it). */
  axialScale?: number;
  /** Gameplay dry mass follows the area ratio, volume ratio, or an individually tuned multiplier. */
  massScale: 'area' | 'volume' | number;
  fuel?: number;
  thrust?: number;
  battery?: number;
  /** Thrust against Mach at a fixed air density (catalog.ts thrustMachCurve), when it differs from the base's. */
  thrustMachCurve?: readonly (readonly [number, number])[];
  name: string;
  code: string;
  /** A slotted flap (catalog.ts fowler) at these settings (degrees down). */
  flap?: {
    angles: readonly [number, number, number];
    fowler: NonNullable<ScalablePart['fowler']>;
  };
  spoilers?: boolean;
  /** A trimmable horizontal stabilizer (stabilizer-trim.ts), pivoting about its rear spar. */
  trimmable?: boolean;
  /** Drop the base part's control axis: a flap cut from an aileron does not roll the craft. */
  fixed?: boolean;
  /** Another part's model, where the variant has none of its own. */
  model?: string;
  desc?: string;
}
/**
 * A single-slotted flap of an airliner (Boeing 737 and A320 class, from memory): the section lift it adds at
 * take-off, approach and landing settings, about 1.3 at 40° (with the wing's flapped span this is a wing
 * CLmax 0.8-1.2 higher), the stall 1-3° earlier, and its profile drag, about 0.09 at the landing setting.
 */
export const SLOTTED_FLAP = {
  angles: [10, 25, 40],
  fowler: {camber: [0.4, 0.9, 1.3], stall: [-1, -2, -3], drag: [0.01, 0.04, 0.09]}
} as const;
/**
 * Thrust lapse of a high-bypass turbofan at a fixed air density (CFM56, GE90 class): the ram drag of the
 * large air flow grows with the flight speed faster than the gross thrust, so thrust falls steeply
 * through take-off speeds (about 0.86 at Mach 0.25, near published take-off lapse) and flattens as ram
 * compression helps, about 0.72 by Mach 0.8: the 20-30 % fall such engines show at cruise Mach before
 * the density lapse.
 */
const HIGH_BYPASS_LAPSE = [
  [0, 1],
  [0.1, 0.93],
  [0.25, 0.86],
  [0.4, 0.8],
  [0.6, 0.75],
  [0.8, 0.72],
  [1, 0.7]
] as const;
export const LARGE_VARIANTS = {
  transportCockpit: {
    base: 'cockpit',
    scale: 4.8,
    massScale: 25,
    battery: 12500,
    name: '輸送機コックピット',
    code: 'TC-6'
  },
  transportFuselage: {
    base: 'tank',
    scale: 4.8,
    massScale: 25,
    fuel: 45000,
    name: '輸送機燃料胴体',
    code: 'AF-45000'
  },
  transportTail: {base: 'nose', scale: 4.8, massScale: 25, name: '輸送機テールコーン', code: 'TT-6'},
  // Closes a 3.75 m fuselage behind side-mounted engines: 4.5 m long and as heavy as the adapter and 2.5 m
  // cone that closed it before. Those were 3.25 m long; the new cone's middle, where the tail stands, is
  // where the old cone's was, so the tail arm is the same and the craft 1.25 m longer.
  tailConeLarge: {base: 'tailCone', scale: 3, massScale: 6, name: '大型テールコーン', code: 'TL-4.5'},
  transportWingRoot: {
    base: 'wing',
    scale: 7,
    massScale: 'area',
    name: '大型内翼区画',
    code: 'WI-14',
    spoilers: true
  },
  enginePylon: {base: 'truss', scale: 1.5, massScale: 4, name: 'エンジンパイロン', code: 'PY-15'},
  transportWing: {
    base: 'wing',
    scale: 7,
    massScale: 'area',
    name: '大型外翼区画',
    code: 'TW-14',
    spoilers: true
  },
  // A 180 kN high-bypass nacelle, 2.5 m across and 4.8 m long, as the RB211-535 or PW2037 class (about
  // 190 and 170 kN, fans 1.9-2.0 m, nacelles about 2.5 m across and 5 m long; from memory). Scaled 3 times
  // all round it stood 3.75 m across, and its nacelle cost 6 kN of drag at cruise.
  transportJet: {
    base: 'jet',
    scale: 2,
    axialScale: 4,
    massScale: 10,
    thrust: 180000,
    thrustMachCurve: HIGH_BYPASS_LAPSE,
    name: '輸送機ターボファン',
    code: 'TF-180'
  },
  transportStabilizer: {
    base: 'stabilizer',
    scale: 5,
    massScale: 'area',
    name: '大型安定板 9 m',
    code: 'TS-9',
    trimmable: true
  },
  transportElevator: {
    base: 'elevator',
    scale: 5,
    massScale: 'area',
    name: '大型エレベーター 9 m',
    code: 'TE-9'
  },
  // The Colossus' horizontal tail (15.3 m a side, 8.9 m chord with the elevator): a tail volume of about
  // 0.8, as on the 777, A350 and C-17 (0.8-1.0, from memory). The 9 m stabilizer stays for the fins.
  transportTailplane: {
    base: 'stabilizer',
    scale: 8.5,
    massScale: 'area',
    name: '大型水平安定板 15.3 m',
    code: 'TS-15.3',
    trimmable: true
  },
  transportTailElevator: {
    base: 'elevator',
    scale: 8.5,
    massScale: 'area',
    name: '大型エレベーター 15.3 m',
    code: 'TE-15.3'
  },
  cockpitLarge: {
    base: 'cockpit',
    scale: 3,
    massScale: 'area',
    battery: 4500,
    name: '大型コックピット',
    code: 'FC-6'
  },
  fuselageLarge: {
    base: 'tank',
    scale: 3,
    massScale: 'area',
    fuel: 16200,
    name: '大型航空燃料胴体',
    code: 'AF-16200'
  },
  // A 90 kN high-bypass nacelle, 1.875 m across and 3.6 m long, as the CFM56-3 class (89-104 kN, fan
  // 1.52 m, nacelle about 1.9 m across and 3.5-4 m long; from memory).
  jetLarge: {
    base: 'jet',
    scale: 1.5,
    axialScale: 3,
    massScale: 5,
    thrust: 90000,
    thrustMachCurve: HIGH_BYPASS_LAPSE,
    name: '大型ターボファン',
    code: 'TF-90'
  },
  wingLarge: {base: 'wing', scale: 3, massScale: 'area', name: '大型主翼', code: 'SW-6', spoilers: true},
  stabilizerLarge: {
    base: 'stabilizer',
    scale: 3,
    massScale: 'area',
    name: '大型安定板',
    code: 'ST-5.4',
    trimmable: true
  },
  // The Albatross's horizontal tail (a tail volume of about 0.9); the 5.4 m stabilizer stays for its fin.
  tailplaneLarge: {
    base: 'stabilizer',
    scale: 10 / 3,
    massScale: 'area',
    name: '大型水平安定板 6 m',
    code: 'ST-6',
    trimmable: true
  },
  tailElevatorLarge: {
    base: 'elevator',
    scale: 10 / 3,
    massScale: 'area',
    name: '大型エレベーター 6 m',
    code: 'EL-6'
  },
  elevatorLarge: {base: 'elevator', scale: 3, massScale: 'area', name: '大型エレベーター', code: 'EL-5.4'},
  aileronLarge: {base: 'aileron', scale: 3, massScale: 'area', name: '大型エルロン', code: 'AL-4.2'},
  // A trailing-edge flap the size of the large aileron, for the inner wing beside it.
  flapLarge: {
    base: 'aileron',
    scale: 3,
    massScale: 'area',
    name: '大型フラップ',
    code: 'FP-4.2',
    flap: SLOTTED_FLAP,
    fixed: true,
    model: 'aileronLarge',
    desc: '主翼後縁の隙間付きフラップ。Fで離陸・進入・着陸の3段。取り付けた主翼の揚力も増やす。'
  },
  // The large aileron drooping with the flaps as well (a flaperon, as on the 787's inner wing): on a wing
  // whose aileron leaves no room for a flap.
  flaperonLarge: {
    base: 'aileron',
    scale: 3,
    massScale: 'area',
    name: '大型フラッペロン',
    code: 'FR-4.2',
    flap: SLOTTED_FLAP,
    model: 'aileronLarge',
    desc: 'エルロンとフラップを兼ねる後縁舵面。左右差でロール、Fで3段に下がり主翼の揚力を増やす。'
  },
  rudderLarge: {base: 'rudder', scale: 3, massScale: 'area', name: '大型ラダー', code: 'RD-2.4'},
  nosegearLarge: {base: 'nosegear', scale: 3, massScale: 'area', name: '大型操向前脚', code: 'NG-2.1'},
  maingearLarge: {base: 'maingear', scale: 3, massScale: 'area', name: '大型主脚', code: 'MG-2.1'},
  marineCabin: {
    base: 'cockpit',
    scale: 4,
    massScale: 'volume',
    battery: 32000,
    name: '大型水密操縦区画',
    code: 'MC-8'
  },
  marineFrame: {base: 'truss', scale: 4, massScale: 'volume', name: '大型船体フレーム', code: 'MF-4'},
  hullLarge: {base: 'pontoon', scale: 4, massScale: 'volume', name: '大型浮力船体', code: 'HL-12'},
  ballastLarge: {base: 'ballast', scale: 4, massScale: 'volume', name: '大型バラスト区画', code: 'BT-67.2'},
  propellerLarge: {
    base: 'propeller',
    scale: 4,
    massScale: 'volume',
    thrust: 384000,
    name: '大型可動スクリュー',
    code: 'MP-384'
  }
} satisfies Record<string, LargeVariant>;
export interface ScalablePart {
  name: string;
  thrustMachCurve?: readonly (readonly [number, number])[];
  code: string;
  size: number[];
  surfaceMount?: readonly [number, number, number, number, number, number];
  surfaceEmbed?: number;
  bodyMount?: readonly [number, number, number, number, number, number];
  skinProfile?: readonly (readonly [number, number])[];
  attachmentNodes?: readonly (readonly [number, number, number, number, number, number])[];
  stackDiameters?: readonly [number | null, number | null];
  stackRectangles?: readonly [readonly [number, number] | null, readonly [number, number] | null];
  desc?: string;
  model?: string;
  mass?: number;
  fuel?: number;
  thrust?: number;
  thrustMedium?: 'independent' | 'air' | 'water';
  battery?: number;
  volume?: number;
  planingArea?: number;
  ballast?: number;
  ac?: number[];
  massCenter?: number[];
  chord?: number;
  screwPivot?: number[];
  dragBox?: {size: number[]; center?: number[]};
  hingePivot?: number[];
  wing?: number;
  flapAngles?: readonly [number, number, number];
  fowler?: {
    camber: readonly [number, number, number];
    stall: readonly [number, number, number];
    drag: readonly [number, number, number];
  };
  spoilers?: boolean;
  trimmable?: boolean;
  controlAxis?: string;
  maxDeflection?: number;
  wheel?: boolean;
  gimbal?: number;
  gimbalPivot?: number[];
}
function requiredVolume(volume: number | undefined): number {
  if (volume === undefined) throw Error('バラスト区画の排水容積が定義されていません');
  return volume;
}
export function installLargeParts(parts: Record<string, ScalablePart>): void {
  for (const [id, spec] of Object.entries<LargeVariant>(LARGE_VARIANTS)) {
    const {base, scale: s, massScale, name, code} = spec,
      a = spec.axialScale ?? s,
      d = structuredClone(parts[base]),
      // A point or extent in the part's axes: X and Z across it, Y along it.
      point = (v: readonly number[]): number[] => v.map((x, i) => x * (i === 1 ? a : s));
    delete d.model;
    d.name = name;
    d.code = code;
    d.size = point(d.size);
    if (d.attachmentNodes)
      d.attachmentNodes = d.attachmentNodes.map(([x, y, z, nx, ny, nz]) => [x * s, y * a, z * s, nx, ny, nz]);
    if (d.stackRectangles) {
      const scaleEnd = (end: readonly [number, number] | null): readonly [number, number] | null =>
        end === null ? null : [end[0] * s, end[1] * s];
      d.stackRectangles = [scaleEnd(d.stackRectangles[0]), scaleEnd(d.stackRectangles[1])];
    }
    if (d.surfaceMount) {
      const [x, y, z, nx, ny, nz] = d.surfaceMount;
      d.surfaceMount = [x * s, y * a, z * s, nx, ny, nz];
    }
    if (d.surfaceEmbed) d.surfaceEmbed *= s;
    if (d.bodyMount) {
      const [x, y, z, nx, ny, nz] = d.bodyMount;
      d.bodyMount = [x * s, y * a, z * s, nx, ny, nz];
    }
    if (d.skinProfile) d.skinProfile = d.skinProfile.map(([y, r]) => [y * a, r * s]);
    if (d.stackDiameters) {
      const [top, bottom] = d.stackDiameters;
      d.stackDiameters = [top === null ? null : top * s, bottom === null ? null : bottom * s];
    }
    if (d.mass !== undefined)
      d.mass *= massScale === 'area' ? s ** 2 : massScale === 'volume' ? s * s * a : massScale;
    for (const key of ['fuel', 'thrust', 'battery'] as const) {
      const rating = spec[key];
      if (rating !== undefined) d[key] = rating;
    }
    if (spec.thrustMachCurve) d.thrustMachCurve = spec.thrustMachCurve;
    for (const key of ['volume', 'ballast'] as const) if (d[key]) d[key] *= s * s * a;
    for (const key of ['ac', 'massCenter', 'hingePivot', 'screwPivot'] as const)
      if (d[key]) d[key] = point(d[key]);
    if (d.dragBox)
      d.dragBox = {size: point(d.dragBox.size), center: d.dragBox.center && point(d.dragBox.center)};
    if (d.chord) d.chord *= a;
    if (d.wing) d.wing *= s * a;
    if (d.planingArea) d.planingArea *= s * a;
    if (id === 'transportWingRoot') {
      d.wing = 156.8;
      d.chord = 11.2;
      d.ac = [0, 0, 0];
      d.massCenter = [0, 0, 0];
    }
    d.desc = d.wing
      ? `面積 ${d.wing.toFixed(2)} m²。大型胴体用。重心からの配置と気流で効きが変わります。`
      : d.fuel
        ? `直径 ${d.size[0]} m・燃料 ${d.fuel} kg。複数基の航空エンジンへ供給。`
        : d.ballast
          ? `排水容積 ${requiredVolume(d.volume).toFixed(1)} m³。注排水 ${d.ballast} kgで浮沈を調整。`
          : d.volume
            ? `長さ ${d.size[1]} m・排水容積 ${d.volume.toFixed(1)} m³。組み合わせて船体を構成。`
            : d.thrust
              ? `推力 ${(d.thrust / 1000).toFixed(0)} kN。${d.thrustMedium === 'water' ? '水中専用・可動推進器で操向。' : '大気中専用。接続した燃料胴体から供給。'}`
              : d.wheel
                ? '大型航空機用。接地・自由転動・制動。前脚のみA/D操向。飛行中は格納可能。'
                : '大型機の独立した組立部品。接続・保存・質量計算に対応。';
    if (spec.flap) {
      d.flapAngles = spec.flap.angles;
      d.fowler = spec.flap.fowler;
    }
    if (spec.spoilers) d.spoilers = true;
    if (spec.trimmable) {
      d.trimmable = true;
      d.hingePivot = [0, -d.size[1] / 2, 0];
    }
    if (spec.fixed) {
      delete d.controlAxis;
      delete d.maxDeflection;
    }
    if (spec.model) d.model = spec.model;
    if (spec.desc) d.desc = spec.desc;
    if (id === 'propellerLarge') {
      d.gimbal = 25;
      d.gimbalPivot = [0, 0, 0];
    }
    parts[id] = d;
  }
}
