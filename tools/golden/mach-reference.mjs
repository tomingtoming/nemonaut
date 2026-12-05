// Independent JavaScript copy of engine/src/mach.rs (the Mach factors on drag) for the parity tests.
// Same operations in the same order, so the results agree with the kernel exactly.
export const ONSET = 0.6;
const MACH_CAP = 50,
  BLUFF_FULL = 1,
  DISC_FOREBODY = 0.68,
  FAIRED = [0.8, 1.1, 2.8, 0.3, 0.1],
  WING = [0.87, 1.15, 7, 0.17],
  CURVE_THICKNESS = 0.1,
  BLUFF_FACE = 0.4,
  BASE_LOW = 0.12,
  BASE = [0.8, 1, 2.5, 0.5];
const smoothstep = x => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};
const pow35 = x => x * x * x * Math.sqrt(x);
export function stagnationPressure(m) {
  m = Math.min(m, MACH_CAP);
  if (m <= 0) return 1;
  const m2 = m * m,
    ratio = m < 1 ? pow35(1 + 0.2 * m2) : (pow35((5.76 * m2) / (5.6 * m2 - 0.8)) * (2.8 * m2 - 0.4)) / 2.4;
  return (ratio - 1) / (0.7 * m2);
}
export function bluff(m) {
  if (!(m > ONSET)) return 1;
  return 1 + smoothstep((m - ONSET) / (BLUFF_FULL - ONSET)) * (stagnationPressure(m) - 1);
}
export function disc(m) {
  if (!(m > ONSET)) return 1;
  return 1 + DISC_FOREBODY * (bluff(m) - 1);
}
function hump(m, divergence, peak, floor, width) {
  m = Math.min(m, MACH_CAP);
  if (!(m > divergence)) return 0;
  if (m < peak) return smoothstep((m - divergence) / (peak - divergence));
  const over = m - peak;
  return floor + (1 - floor) * Math.sqrt(width / (width + over * over));
}
export function faired(m) {
  const [divergence, peak, factor, floor, width] = FAIRED;
  if (!(m > divergence)) return 1;
  return 1 + (factor - 1) * hump(m, divergence, peak, floor, width);
}
/**
 * Drag coefficient of a body face of `kind` (0 bluff, 1 faired, 2 disc) whose normal sees Mach `m`; a
 * faired face rises as one of subsonic coefficient `wave` would (mach.rs face).
 */
export function face(coefficient, wave, kind, m) {
  if (!(m > ONSET)) return coefficient;
  if (kind === 2) return coefficient * disc(m);
  if (kind === 1) return Math.min(coefficient + wave * (faired(m) - 1), BLUFF_FACE * bluff(m));
  return coefficient * bluff(m);
}
export function base(m) {
  const [divergence, peak, factor, width] = BASE;
  if (!(m > divergence)) return 1;
  m = Math.min(m, MACH_CAP);
  const rise = 1 + (factor - 1) * hump(m, divergence, peak, 0, width);
  return Math.min(rise, 1 / (0.7 * BASE_LOW * m * m));
}
export function wingWave(m, thickness) {
  const [korn, peak, coefficient, width] = WING,
    divergence = korn - thickness;
  if (!(m > divergence)) return 0;
  return coefficient * thickness * thickness * hump(m, divergence, peak, 0, width);
}
export function supersonicLiftDrag(m) {
  if (!(m > 1)) return 0;
  m = Math.min(m, MACH_CAP);
  return Math.sqrt(m * m - 1) / 4;
}
/** The curves in the order of the kernel's drag_mach_curve export. */
export const curves = [
  bluff,
  faired,
  disc,
  m => wingWave(m, CURVE_THICKNESS),
  stagnationPressure,
  supersonicLiftDrag,
  base
];
