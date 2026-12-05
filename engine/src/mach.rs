//! Compressibility of the drag: factors on the subsonic drag coefficients against the Mach number.
//!
//! A game model built from textbook shapes, not fitted to measurements. Everything below the onset
//! Mach of each curve is exactly 1 (or 0 for an added term), so subsonic flight is unchanged.
//!
//! - Bluff faces (flat, blunt, the 0.4 of a box face) follow the stagnation pressure coefficient,
//!   the peak pressure on a blunt forebody (modified Newtonian theory, Lees): isentropic below Mach
//!   1 and the Rayleigh pitot formula above, 1 at rest, 1.28 at Mach 1, 1.66 at Mach 2 and 1.84 in
//!   the hypersonic limit (gamma 1.4). It is blended in from Mach 0.6 to 1, where real blunt
//!   bodies keep their subsonic drag until about Mach 0.6.
//! - Discs (heat shields, Cd 1.1 at rest) carry that rise on their forebody share only (0.75 of
//!   1.1); the rest is base suction, held constant. The disc reaches 1.57 times its subsonic drag
//!   in the hypersonic limit, Cd 1.7, about a flat disc's supersonic drag.
//! - Faired faces (nose cones, cockpits, nacelles: any end face below 0.4) gain wave drag: flat to
//!   the drag-divergence Mach 0.8, a smooth rise to 2.8 times at Mach 1.1, then a fall that keeps
//!   0.3 of the rise in the hypersonic limit and is about 1/sqrt(M²-1) in between. A nose cone on a
//!   cylinder (0.15 on its circle) then runs 0.15 / 0.42 / 0.29 / 0.26 at Mach 0.8 / 1.1 / 2 / 3.
//!   The rise is that of the face's wave drag basis (catalog axialWaveDrag), its subsonic
//!   coefficient unless a part declares one: a cockpit or inlet blended into its body has almost no
//!   subsonic pressure drag but meets the wave drag of its shape. A faired face never pays more than
//!   a bluff face would at the same Mach number.
//! - Wings (unswept: the game has no sweep) gain zero-lift wave drag set by the section's
//!   thickness-to-chord ratio t/c (wing-aspect.ts): from the drag-divergence Mach 0.87 - t/c (Korn's
//!   relation for a conventional section at zero lift) to 7 (t/c)² at Mach 1.15 (0.07 at 10%), then
//!   falling close to Ackeret's thin-aerofoil wave drag, 16/3 (t/c)² / sqrt(M²-1) for a biconvex
//!   section, which also scales as (t/c)². Above Mach 1 the lift costs at least Ackeret's supersonic
//!   drag due to lift, CL² sqrt(M²-1)/4.
//! - Base drag (the aft end of a blunt body, body_drag.rs) is the suction of the dead air behind
//!   it, Cd 0.12 on the base area at low speed (Hoerner, Fluid-Dynamic Drag ch. 3: 0.029 /
//!   sqrt(forebody friction drag coefficient) for a cylinder with a flat base, about 0.1-0.2). It
//!   holds to Mach 0.8, rises to 2.5 times at Mach 1 (a base pressure coefficient about -0.3), then
//!   falls, and never exceeds a vacuum behind the base, 2 / (gamma M²) = 1/(0.7 M²): 0.16 at Mach 3.
//!
//! Every function uses only + - * / and sqrt, so the TypeScript reference reproduces it exactly.

/// Below this Mach number every factor is exactly 1.
pub const ONSET: f64 = 0.6;
/// Highest Mach number the curves are evaluated at; beyond it they are flat.
const MACH_CAP: f64 = 50.0;
/// Bluff faces: the stagnation-pressure rise is blended in from ONSET to this Mach number.
const BLUFF_FULL: f64 = 1.0;
/// Disc: share of the subsonic drag carried by the forebody pressure.
const DISC_FOREBODY: f64 = 0.68;
/// Faired faces: drag-divergence Mach, peak Mach, peak factor, share of the rise kept at high
/// Mach, and the width of the fall (Mach²).
const FAIRED: (f64, f64, f64, f64, f64) = (0.8, 1.1, 2.8, 0.3, 0.1);
/// Wings: Korn's constant (drag-divergence Mach at zero thickness), peak Mach, peak wave drag
/// coefficient per (t/c)², width of the fall (Mach²).
const WING: (f64, f64, f64, f64) = (0.87, 1.15, 7.0, 0.17);
/// Section thickness ratio of the wing curve exported for tests.
const CURVE_THICKNESS: f64 = 0.1;
/// Drag coefficient of a bluff box face (body_drag.rs).
const BLUFF_FACE: f64 = 0.4;
/// Base drag coefficient at low speed, on the base area (body-drag.ts BASE_DRAG).
const BASE_LOW: f64 = 0.12;
/// Base drag: divergence Mach, peak Mach, peak factor, width of the fall (Mach²).
const BASE: (f64, f64, f64, f64) = (0.8, 1.0, 2.5, 0.5);

fn smoothstep(x: f64) -> f64 {
    let t = x.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// x^3.5 with one square root.
fn pow35(x: f64) -> f64 {
    x * x * x * x.sqrt()
}

/// Stagnation pressure coefficient (p0 - p) / q of air (gamma 1.4) at Mach `m`.
pub fn stagnation_pressure(m: f64) -> f64 {
    let m = m.min(MACH_CAP);
    if m <= 0.0 {
        return 1.0;
    }
    let m2 = m * m;
    let ratio = if m < 1.0 {
        pow35(1.0 + 0.2 * m2)
    } else {
        pow35(5.76 * m2 / (5.6 * m2 - 0.8)) * (2.8 * m2 - 0.4) / 2.4
    };
    (ratio - 1.0) / (0.7 * m2)
}

/// Factor on the drag of a bluff face whose normal sees Mach `m`.
pub fn bluff(m: f64) -> f64 {
    if !(m > ONSET) {
        return 1.0;
    }
    1.0 + smoothstep((m - ONSET) / (BLUFF_FULL - ONSET)) * (stagnation_pressure(m) - 1.0)
}

/// Factor on the drag of a disc face.
pub fn disc(m: f64) -> f64 {
    if !(m > ONSET) {
        return 1.0;
    }
    1.0 + DISC_FOREBODY * (bluff(m) - 1.0)
}

/// Transonic hump: 0 up to `divergence`, rising smoothly to 1 at `peak`, then falling as
/// `floor + (1 - floor) sqrt(width / (width + (m - peak)²))`. Continuous with a continuous slope.
fn hump(m: f64, divergence: f64, peak: f64, floor: f64, width: f64) -> f64 {
    let m = m.min(MACH_CAP);
    if !(m > divergence) {
        0.0
    } else if m < peak {
        smoothstep((m - divergence) / (peak - divergence))
    } else {
        let over = m - peak;
        floor + (1.0 - floor) * (width / (width + over * over)).sqrt()
    }
}

/// Factor on the drag of a faired face before the bluff cap.
pub fn faired(m: f64) -> f64 {
    let (divergence, peak, factor, floor, width) = FAIRED;
    if !(m > divergence) {
        return 1.0;
    }
    1.0 + (factor - 1.0) * hump(m, divergence, peak, floor, width)
}

/// Drag coefficient of a body face with subsonic coefficient `coefficient`, of `kind` (0 bluff,
/// 1 faired, 2 disc), whose normal sees Mach `m`. A faired face's transonic rise is that of a face
/// whose subsonic coefficient is `wave`: the wave drag follows the shape's fineness, not its subsonic
/// pressure drag, which a nose blended into its body nearly lacks.
pub fn face(coefficient: f64, wave: f64, kind: f64, m: f64) -> f64 {
    if !(m > ONSET) {
        return coefficient;
    }
    if kind == 2.0 {
        coefficient * disc(m)
    } else if kind == 1.0 {
        (coefficient + wave * (faired(m) - 1.0)).min(BLUFF_FACE * bluff(m))
    } else {
        coefficient * bluff(m)
    }
}

/// Factor on the base drag of an aft end at free-stream Mach `m`: its subsonic base drag is
/// BASE_LOW on the base area, and the base pressure never falls below a vacuum.
pub fn base(m: f64) -> f64 {
    let (divergence, peak, factor, width) = BASE;
    if !(m > divergence) {
        return 1.0;
    }
    let m = m.min(MACH_CAP);
    let rise = 1.0 + (factor - 1.0) * hump(m, divergence, peak, 0.0, width);
    rise.min(1.0 / (0.7 * BASE_LOW * m * m))
}

/// Zero-lift wave drag coefficient at Mach `m` (flow across the span) of a wing whose section has
/// the thickness-to-chord ratio `thickness`.
pub fn wing_wave(m: f64, thickness: f64) -> f64 {
    let (korn, peak, coefficient, width) = WING;
    let divergence = korn - thickness;
    if !(m > divergence) {
        return 0.0;
    }
    coefficient * thickness * thickness * hump(m, divergence, peak, 0.0, width)
}

/// Ackeret's supersonic drag due to lift per CL², sqrt(M²-1)/4; 0 up to Mach 1.
pub fn supersonic_lift_drag(m: f64) -> f64 {
    if !(m > 1.0) {
        return 0.0;
    }
    let m = m.min(MACH_CAP);
    (m * m - 1.0).sqrt() / 4.0
}

/// One curve for tests: 0 bluff, 1 faired (before the cap), 2 disc, 3 wing wave drag (10% section), 4 stagnation
/// pressure coefficient, 5 supersonic drag due to lift per CL², 6 base drag factor.
#[unsafe(no_mangle)]
pub extern "C" fn drag_mach_curve(kind: u32, m: f64) -> f64 {
    match kind {
        0 => bluff(m),
        1 => faired(m),
        2 => disc(m),
        3 => wing_wave(m, CURVE_THICKNESS),
        4 => stagnation_pressure(m),
        5 => supersonic_lift_drag(m),
        6 => base(m),
        _ => f64::NAN,
    }
}
