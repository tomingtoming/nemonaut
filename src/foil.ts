// Metallised blankets as they are made: sheets a forearm wide laid over each other like shingles, taped along some
// of their laps, buttoned down at the corners; the film between them slack, with soft swells and sharp folds that run
// into each other. What gets too small for the picture goes over into roughness: from afar it is a soft sheen, never
// a pattern of dots. Shared by the generated skins (skin-material.ts) and the loaded parts (part-materials.ts).
export const FOIL_GLSL = /* glsl */ `
struct Foil { vec2 slope; float rough; float dark; float tape; float tint; };
float foilHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Smooth noise from -1 to 1 with its derivative (yz). */
vec3 foilSwell(vec2 p) {
  vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = foilHash(i), b = foilHash(i + vec2(1.0, 0.0)), c = foilHash(i + vec2(0.0, 1.0)), d = foilHash(i + 1.0);
  float x = b - a, y = c - a, z = a - b - c + d;
  return vec3(2.0 * (a + x * u.x + y * u.y + z * u.x * u.y) - 1.0, 2.0 * du * (vec2(x, y) + z * u.yx));
}
/** Creased planes: the noise folded up along the lines where it passes through nothing; soft: width of the crease. */
vec2 foilFold(vec2 p, float soft) {
  vec3 n = foilSwell(p);
  return n.yz * n.x / sqrt(n.x * n.x + soft * soft);
}
/** The film at a point p (m) of a surface, px the width of a pixel there (m); lapped: 1 with sheets and tape. */
Foil foilAt(vec2 p, float px, float seed, float lapped) {
  Foil r;
  vec2 size = vec2(0.46, 0.74), g = p / size;
  float row = floor(g.x);
  g.y += foilHash(vec2(row, seed * 31.0)) * 0.9;
  vec2 cell = vec2(row, floor(g.y)), f = (g - cell) * size;
  float lot = lapped > 0.5 ? foilHash(cell + seed * 17.0) : 0.5, turn = (lot - 0.5) * 2.6;
  // The laps are not cut straight.
  f += lapped * vec2(foilSwell(vec2(g.y * 3.0, row + 0.5)).x, foilSwell(vec2(g.x * 3.0, cell.y + 0.5)).x) * 0.012;
  mat2 way = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  vec2 q = way * p + lot * 7.0;
  float near1 = clamp(0.3 / (9.0 * px) - 0.4, 0.0, 1.0), near2 = clamp(0.13 / (9.0 * px) - 0.4, 0.0, 1.0),
    near3 = clamp(0.036 / (7.0 * px) - 0.4, 0.0, 1.0);
  vec2 swell = foilSwell(q / 0.3).yz * 0.1;
  vec2 bent = q + swell * 0.25;
  vec2 s = swell * near1 + foilFold(bent / vec2(0.15, 0.21), 0.05 + 10.0 * px) * vec2(0.12, 0.085) * near2
    + foilFold(bent.yx / vec2(0.05, 0.034) + swell * 9.0 + 3.7, 0.12 + 30.0 * px).yx * vec2(0.045, 0.065) * near3;
  r.slope = s * way + lapped * (vec2(lot, fract(lot * 7.0)) - 0.5) * 0.09;
  r.rough = 0.22 + 0.05 * (1.0 - near3) + 0.09 * (1.0 - near2) + 0.06 * (1.0 - near1);
  r.dark = r.tape = 0.0;
  r.tint = 1.0 + lapped * (lot - 0.5) * 0.1;
  if (lapped > 0.5) {
    // The upper sheet ends on the lower one: its edge stands off a little, and shades it.
    float edge = min(f.x, f.y), show = clamp(0.02 / px - 0.35, 0.0, 1.0);
    vec2 way2 = f.x < f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    r.slope += way2 * 0.55 * smoothstep(0.02, 0.004, edge) * show;
    r.dark = 0.5 * smoothstep(0.007, 0.0, edge) * clamp(0.012 / px, 0.12, 1.0);
    float taped = step(0.52, foilHash(cell * 1.7 + (f.x < f.y ? 3.0 : 9.0) + seed));
    float d = abs(edge - 0.004) - 0.024;
    r.tape = taped * clamp(0.5 - d / px, 0.0, 1.0);
    r.slope *= 1.0 - 0.75 * r.tape;
    r.dark *= 1.0 - r.tape;
    // Buttons near the corners.
    vec2 c = abs(f - vec2(0.07)) ;
    float knob = length(c);
    r.dark = max(r.dark, 0.55 * smoothstep(0.019, 0.013, knob) * smoothstep(0.008, 0.012, knob) * show);
    r.slope += (f - vec2(0.07)) / max(knob, 0.004) * exp(-knob * 26.0) * 0.4 * near2;
  }
  return r;
}
`;
