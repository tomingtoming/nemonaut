import * as T from 'three';
// Kerbin stock physical values and baseline atmospheric curves, extracted by KittopiaTech:
// https://github.com/Kopernicus/kittopia-dumps/blob/master/Configs/Kerbin.cfg
export const PLANET = {radius: 600000, mu: 3.5316e12, atmosphereTop: 70000};
export const center = new T.Vector3(0, -PLANET.radius, 0);
export const radial = (p: T.Vector3): T.Vector3 => p.clone().sub(center);
export const altitude = (p: T.Vector3): number => radial(p).length() - PLANET.radius;
export const localUp = (p: T.Vector3): T.Vector3 => radial(p).normalize();
export function gravity(p: T.Vector3): T.Vector3 {
  const r = radial(p);
  return r.multiplyScalar(-PLANET.mu / Math.max(r.length(), 1) ** 3);
}
const pressure = [
  [0, 101.325, 0, -0.01501631],
  [1241.025, 84.02916, -0.01289846, -0.01289826],
  [2439.593, 69.68138, -0.01107876, -0.01107859],
  [3597.11, 57.78001, -0.009515483, -0.009515338],
  [4714.942, 47.90862, -0.00817254, -0.008172415],
  [5794.409, 39.72148, -0.00701892, -0.007018813],
  [6836.791, 32.93169, -0.006027969, -0.006027877],
  [7843.328, 27.30109, -0.005176778, -0.0051767],
  [8815.22, 22.63206, -0.004445662, -0.004445578],
  [10786.42, 15.3684, -0.003016528, -0.00301646],
  [12101.4, 11.87313, -0.002329273, -0.00232922],
  [13417.05, 9.172798, -0.001798594, -0.001798554],
  [16678.47, 4.842261, -0.0009448537, -0.0009448319],
  [21143.1, 2.050097, -0.0003894095, -0.0003894005],
  [26977.92, 0.6905929, -0.0001252565, -0.0001252534],
  [33593.82, 0.2201734, -3.626878e-5, -3.626788e-5],
  [42081.87, 0.05768469, -9.063159e-6, -9.062975e-6],
  [49312.13, 0.01753794, -3.029397e-6, -3.029335e-6],
  [56669.95, 0.004591824, -8.827175e-7, -8.826996e-7],
  [62300.84, 0.001497072, -3.077091e-7, -3.077031e-7],
  [70000, 0, 0, 0]
];
const temperature = [
  [0, 288.15, 0, -0.008125],
  [8815.22, 216.65, -0.008096968, 0],
  [16050.39, 216.65, 0, 0.001242164],
  [25729.23, 228.65, 0.001237475, 0.003464929],
  [37879.44, 270.65, 0.00344855, 0],
  [41129.24, 270.65, 0, -0.003444189],
  [57440.13, 214.65, -0.003422425, -0.002444589],
  [68797.88, 186.946, -0.002433851, 0],
  [70000, 186.946, 0, 0]
];
function curve(points: readonly (readonly number[])[], h: number): number {
  h = Math.max(0, h);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (h <= b[0]) {
      const width = b[0] - a[0],
        t = (h - a[0]) / width,
        t2 = t * t,
        t3 = t2 * t;
      return (
        (2 * t3 - 3 * t2 + 1) * a[1] +
        (t3 - 2 * t2 + t) * width * a[3] +
        (-2 * t3 + 3 * t2) * b[1] +
        (t3 - t2) * width * b[2]
      );
    }
  }
  return points[points.length - 1][1];
}
/**
 * The air of a body: its curves over the height, as rows of [height (m), value, slope below, slope above], and
 * what gas it is.
 */
export interface Air {
  /** In kPa. */
  readonly pressure: readonly (readonly number[])[];
  /** In K. */
  readonly temperature: readonly (readonly number[])[];
  /** kg/mol. */
  readonly molarMass: number;
  /** The ratio of the specific heats. */
  readonly heatRatio: number;
  /** Fire burns in it: engines that breathe the air run. */
  readonly oxygen: boolean;
}
export const HOME_AIR: Air = {pressure, temperature, molarMass: 0.0289644, heatRatio: 1.4, oxygen: true};
/**
 * The air of the red planet: carbon dioxide, a hundredth of home's pressure on the plains (4,500 m over the ball) and
 * twice that on the floor of the great canyon; every four kilometres half of it is gone. A descent begins to feel it
 * at 25 km; a parachute in it lets a craft fall four times as fast as at home.
 */
export const THIN_AIR: Air = {
  pressure: [
    [0, 2.5404, 0, -0.0004234],
    [2250, 1.746, -0.000291, -0.000291],
    [4500, 1.2, -0.0002, -0.0002],
    [7500, 0.72784, -0.00012131, -0.00012131],
    [11000, 0.40616, -0.000067693, -0.000067693],
    [15000, 0.20853, -0.000034756, -0.000034756],
    [19000, 0.10705, -0.000017846, -0.000017846],
    [24000, 0.046497, -0.0000077629, -0.0000077629],
    [30000, 0.016994, -0.0000028775, -0.0000028775],
    [37000, 0.0048962, -9.5879e-7, -9.5879e-7],
    [45000, 0, 0, 0]
  ],
  temperature: [
    [0, 225, 0, -0.0022],
    [20000, 183, -0.0019, -0.0019],
    [45000, 150, 0, 0]
  ],
  molarMass: 0.04401,
  heatRatio: 1.3,
  oxygen: false
};
/**
 * The air of the clouded planet: carbon dioxide too, but three times home's pressure at the ground and 480 K hot; home's
 * pressure is met 11 km up. At rest with the planet's pull, 25 degrees cooler for every five kilometres up to 50.
 */
export const THICK_AIR: Air = {
  pressure: [
    [0, 300, 0, -0.028451],
    [2500, 236.16, -0.022816, -0.022816],
    [5000, 185.05, -0.018228, -0.018228],
    [7500, 144.3, -0.014503, -0.014503],
    [10000, 111.94, -0.011489, -0.011489],
    [13000, 81.945, -0.0086342, -0.0086342],
    [16000, 59.476, -0.0064424, -0.0064424],
    [20000, 38.237, -0.0043071, -0.0043071],
    [24000, 24.137, -0.0028355, -0.0028355],
    [28000, 14.928, -0.0018346, -0.0018346],
    [33000, 7.9231, -0.0010355, -0.0010355],
    [38000, 4.0311, -0.00056382, -0.00056382],
    [44000, 1.6755, -0.00025682, -0.00025682],
    [50000, 0.63606, -0.00010831, -0.00010831],
    [57000, 0.19012, -0.000033243, -0.000033243],
    [65000, 0.045861, -0.0000082913, -0.0000082913],
    [74000, 0.0087835, -0.0000016192, -0.0000016192],
    [84000, 0.0013999, -2.5614e-7, -2.5614e-7],
    [95000, 0, 0, 0]
  ],
  temperature: [
    [0, 480, 0, -0.005],
    [50000, 230, -0.005, -0.0015],
    [70000, 200, -0.0015, -0.0004],
    [95000, 190, -0.0004, 0]
  ],
  molarMass: 0.04401,
  heatRatio: 1.3,
  oxygen: false
};
/** The molar gas constant (J/(mol·K)). */
const GAS_CONSTANT = 8.314462618;
/** Speed of sound (m/s) in air at `temperature` (K): sqrt(gamma R T / M), 340.3 m/s at 288.15 K at home. */
export const soundSpeed = (temperature: number, air = HOME_AIR): number =>
  Math.sqrt((air.heatRatio * GAS_CONSTANT * temperature) / air.molarMass);
/** The state of the air at a place. */
export interface AirState {
  pressure: number;
  temperature: number;
  density: number;
  soundSpeed: number;
  /** The density of air that an engine can burn its fuel with (kg/m³). */
  oxygen: number;
}
function airAt(air: Air, top: number, h: number): AirState {
  const temp = curve(air.temperature, h),
    p = h >= top ? 0 : Math.max(0, curve(air.pressure, h)) * 1000,
    density = (p * air.molarMass) / (GAS_CONSTANT * temp);
  return {
    pressure: p,
    temperature: temp,
    density,
    soundSpeed: soundSpeed(temp, air),
    oxygen: air.oxygen ? density : 0
  };
}
/** The air of the home planet; whoever means the air about a craft asks bodyAir. */
export const atmosphere = (h: number): AirState => airAt(HOME_AIR, PLANET.atmosphereTop, h);
/** Conditions where there is no air (the Moon, space): the 3 K of empty space and no density. */
export const VACUUM: Readonly<AirState> = Object.freeze({
  pressure: 0,
  temperature: 3,
  density: 0,
  soundSpeed: soundSpeed(3),
  oxygen: 0
});
export function orbitState(pos: T.Vector3, vel: T.Vector3) {
  const r = radial(pos),
    radius = r.length(),
    h = r.clone().cross(vel),
    evec = vel.clone().cross(h).divideScalar(PLANET.mu).sub(r.clone().divideScalar(radius)),
    e = evec.length(),
    energy = vel.lengthSq() / 2 - PLANET.mu / radius,
    p = h.lengthSq() / PLANET.mu,
    a = energy < 0 ? -PLANET.mu / (2 * energy) : Infinity;
  const pe = p / (1 + e) - PLANET.radius,
    ap = energy < 0 ? a * (1 + e) - PLANET.radius : Infinity;
  return {
    altitude: radius - PLANET.radius,
    speed: vel.length(),
    vertical: vel.dot(r) / radius,
    circularSpeed: Math.sqrt(PLANET.mu / radius),
    gravity: PLANET.mu / radius ** 2,
    eccentricity: e,
    energy,
    periapsis: pe,
    apoapsis: ap,
    period: energy < 0 ? 2 * Math.PI * Math.sqrt(a ** 3 / PLANET.mu) : Infinity,
    p,
    evec,
    normal: h.normalize(),
    radius,
    r,
    stable: energy < 0 && pe > PLANET.atmosphereTop
  };
}
/** The air of a body at a height over it: the one place that says which body has which. */
export const bodyAir = (
  body: {readonly atmosphereTop: number; readonly air?: Air},
  height: number
): Readonly<AirState> =>
  body.atmosphereTop > 0 ? airAt(body.air ?? HOME_AIR, body.atmosphereTop, height) : VACUUM;
