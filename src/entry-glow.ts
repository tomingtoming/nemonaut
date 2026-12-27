// How strongly the air glows before a craft, 0 to 1: what is seen of it (flight-fx.ts) and what is heard of it
// (sound-ear.ts). Pure.

/** Heat flux (W/m²) at which the sheath starts to show and at which it is at full strength. */
const SHEATH_FLUX = [25e3, 320e3] as const;
/** Speeds through the air (m/s) between which the plasma effects fade in. */
const HYPERSONIC = [1300, 1900] as const;
/** Climb rates (m/s) between which the plasma effects fade out. */
const CLIMB = [20, 120] as const;
const smoothstep = (x: number, from: number, to: number): number => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/**
 * Air glows only behind a strong shock: plasma belongs to hypersonic flight. The thermal model's flux is
 * also high at an ascent's maximum dynamic pressure (dense air, Mach 1–3), where a real rocket shows no
 * glow at all, so the sheath and the flux-driven skin glow fade in between about Mach 4 and Mach 6.
 * A climbing vessel is leaving the air that heats it: an ascent passes the same speeds as a shallow
 * entry on this small planet, and must not light up, so the effect also fades out with the climb rate.
 */
export const hypersonic = (speed: number, climb: number): number =>
  smoothstep(speed, HYPERSONIC[0], HYPERSONIC[1]) * (1 - smoothstep(climb, CLIMB[0], CLIMB[1]));
/** `flux`: the highest on the craft (W/m²). */
export const entryGlow = (flux: number, speed: number, climb: number): number =>
  Math.max(0, Math.min(1, (flux - SHEATH_FLUX[0]) / (SHEATH_FLUX[1] - SHEATH_FLUX[0]))) ** 0.7 *
  hypersonic(speed, climb);
