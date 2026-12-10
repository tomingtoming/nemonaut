//! Batched wing loads for a single physics step. The caller supplies the deflected surface basis in world coordinates.
use crate::mach;
use std::cell::RefCell;
use std::f64::consts::{FRAC_PI_2, PI};

/// Velocity, span, normal and forward axes, fluid density, area, aspect ratio, the inverse of the
/// speed of sound (0 in water: no compressibility), the section's thickness-to-chord ratio, and the
/// high-lift and spoiler state of the section: its lift increment at every angle below the stall
/// (deployed flaps' camber), the shift of its stall angle on the camber's side (rad), its added profile drag, and
/// the share of its lift the spoilers leave. A clean section has 0, 0, 0 and 1. Then the surface's
/// downwash inputs (see `wing_batch`): its aerodynamic centre, the index of the lifting surface it
/// belongs to (negative: none, it neither sheds nor feels a wake), that surface's root and tip on the
/// line of its aerodynamic centres, and the core radius of its trailing vortices.
const STRIDE: usize = 32;
/// The fields of a row the flight result does not depend on its downwash inputs.
const SECTION: usize = 21;
const POINT: usize = 21;
const GROUP: usize = 24;
const ROOT: usize = 25;
const TIP: usize = 28;
const CORE: usize = 31;
/// Section profile drag of an aerofoil with its gaps and roughness.
const PROFILE_DRAG: f64 = 0.01;
/// Span efficiency of the induced drag, CL²/(π·e·AR).
const OSWALD: f64 = 0.8;
/// Drag coefficient of the surface broadside to the flow.
const PLATE_DRAG: f64 = 1.2;

thread_local! {
    static ROWS: RefCell<Vec<[f64; STRIDE]>> = const { RefCell::new(Vec::new()) };
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn calculate(input: [f64; SECTION]) -> [f64; 6] {
    let [
        vx,
        vy,
        vz,
        sx,
        sy,
        sz,
        nx,
        ny,
        nz,
        fx,
        fy,
        fz,
        density,
        area,
        aspect,
        slowness,
        thickness,
        camber,
        stall_shift,
        extra_drag,
        lift_share,
    ] = input;
    let velocity = [vx, vy, vz];
    let span = [sx, sy, sz];
    let normal = [nx, ny, nz];
    let across = dot(velocity, span);
    let flow = std::array::from_fn(|i| velocity[i] - across * span[i]);
    let speed = dot(flow, flow).sqrt();
    // A missing speed of sound is a caller error: make it visible rather than subsonic.
    if slowness.is_nan() {
        return [f64::NAN; 6];
    }
    let mut result = [0.0; 6];
    if speed >= 0.05 {
        let alpha = (-dot(flow, normal)).atan2(dot(flow, [fx, fy, fz]));
        let stall = 15.0 * PI / 180.0;
        // A clean section keeps its own expressions, so that its results do not change by a rounding.
        let (stalled, cl, edge_angle) = if camber == 0.0 && stall_shift == 0.0 {
            let stalled = alpha.abs() > stall;
            let cl = if stalled {
                alpha.signum() * 1.18 * ((alpha.abs() - stall) * 1.4).min(FRAC_PI_2).cos()
            } else {
                4.5 * alpha
            };
            (stalled, cl, stall)
        } else {
            // Flaps raise the lift at every angle toward their camber and stall the section earlier on
            // that side (a panel turned over, its normal down, lifts up at negative angles); past either
            // stall the lift falls from its value at that stall as on a clean section.
            let (high, low) = if camber < 0.0 {
                (stall, -(stall + stall_shift))
            } else {
                (stall + stall_shift, -stall)
            };
            let stalled = alpha > high || alpha < low;
            let edge = if alpha > 0.0 { high } else { low };
            let cl = if stalled {
                (4.5 * edge + camber) * ((alpha - edge).abs() * 1.4).min(FRAC_PI_2).cos()
            } else {
                4.5 * alpha + camber
            };
            (stalled, cl, edge.abs())
        };
        // Spoilers spoil part of the lift; a section without them keeps all of it (a share of 1).
        let cl = cl * lift_share;
        // Attached flow pays profile and induced drag. Past the stall the separated flow adds the
        // broadside drag, from nothing at the stall to the full plate at 90°, so drag is continuous
        // through the stall and the plate is not counted while the flow is attached.
        let separated = if stalled {
            let edge = edge_angle.sin().powi(2);
            PLATE_DRAG * (alpha.sin().powi(2) - edge) / (1.0 - edge)
        } else {
            0.0
        };
        // The Mach number of the flow across the span (mach.rs): wave drag and, above Mach 1, the
        // supersonic drag due to lift. Lift itself does not change with Mach.
        // Above Mach 1 the lift costs at least the supersonic drag due to lift.
        let m = speed * slowness;
        let induced = cl * cl / (PI * OSWALD * aspect);
        let lift_drag = if m > 1.0 {
            induced.max(cl * cl * mach::supersonic_lift_drag(m))
        } else {
            induced
        };
        let cd = PROFILE_DRAG + mach::wing_wave(m, thickness) + lift_drag + separated + extra_drag;
        let direction = flow.map(|v| v * speed.recip());
        let along = dot(normal, direction);
        let lift = std::array::from_fn(|i| normal[i] - along * direction[i]);
        let length = dot(lift, lift).sqrt();
        let inverse = if length == 0.0 { 1.0 } else { length.recip() };
        let q = 0.5 * density * speed * speed * area;
        for i in 0..3 {
            result[i] = lift[i] * inverse * (q * cl) - direction[i] * (q * cd);
        }
        result[3..].copy_from_slice(&[alpha, cl, u8::from(stalled) as f64]);
    }
    result
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn vector(row: &[f64; STRIDE], at: usize) -> [f64; 3] {
    [row[at], row[at + 1], row[at + 2]]
}

/// A lifting surface's wake: a horseshoe vortex of circulation `strength` (times 1/4π) bound from
/// `root` to `tip` and trailing downstream along `downstream` from both ends, with a core of `core`.
struct Horseshoe {
    root: [f64; 3],
    tip: [f64; 3],
    downstream: [f64; 3],
    strength: f64,
    core: f64,
}

impl Horseshoe {
    /// Velocity the vortex induces at `point` (Biot-Savart, each segment's denominator softened by the
    /// core so a point on a vortex line sees a finite velocity).
    fn induced(&self, point: [f64; 3]) -> [f64; 3] {
        let core = self.core * self.core;
        // The bound segment from root to tip.
        let r0 = sub(self.tip, self.root);
        let r1 = sub(point, self.root);
        let r2 = sub(point, self.tip);
        let (l1, l2) = (dot(r1, r1).sqrt(), dot(r2, r2).sqrt());
        let mut total = [0.0; 3];
        let normal = cross(r1, r2);
        if l1 > 0.0 && l2 > 0.0 {
            let k =
                (dot(r0, r1) / l1 - dot(r0, r2) / l2) / (dot(normal, normal) + core * dot(r0, r0));
            for i in 0..3 {
                total[i] += normal[i] * k;
            }
        }
        // Trailing legs: out of the tip to downstream infinity, in from downstream infinity to the root.
        for (end, sign) in [(self.tip, 1.0), (self.root, -1.0)] {
            let r = sub(point, end);
            let length = dot(r, r).sqrt();
            if length == 0.0 {
                continue;
            }
            let normal = cross(self.downstream, r);
            let k = sign * (1.0 + dot(self.downstream, r) / length) / (dot(normal, normal) + core);
            for i in 0..3 {
                total[i] += normal[i] * k;
            }
        }
        total.map(|v| v * self.strength)
    }
}

/// The wakes of the lifting surfaces of a batch, from each row's result without downwash.
fn horseshoes(rows: &[[f64; STRIDE]], results: &[[f64; 6]]) -> Vec<(usize, Horseshoe)> {
    // Per surface: its lift, its parts' velocity and density weighted by area, and their area.
    let mut sums: Vec<(usize, [f64; 3], [f64; 3], f64, f64)> = Vec::new();
    for (row, result) in rows.iter().zip(results) {
        if row[GROUP] < 0.0 || row[GROUP].is_nan() {
            continue;
        }
        let group = row[GROUP] as usize;
        let velocity = vector(row, 0);
        let speed = dot(velocity, velocity).sqrt();
        let force = [result[0], result[1], result[2]];
        // The lift is the force across the part's own flow (its drag sheds no circulation).
        let lift = if speed > 0.0 {
            let along = dot(force, velocity) / (speed * speed);
            std::array::from_fn(|i| force[i] - along * velocity[i])
        } else {
            [0.0; 3]
        };
        let area = row[13];
        let index = match sums.iter().position(|s| s.0 == group) {
            Some(index) => index,
            None => {
                sums.push((group, [0.0; 3], [0.0; 3], 0.0, 0.0));
                sums.len() - 1
            }
        };
        let sum = &mut sums[index];
        for i in 0..3 {
            sum.1[i] += lift[i];
            sum.2[i] += velocity[i] * area;
        }
        sum.3 += row[12] * area;
        sum.4 += area;
    }
    let mut wakes = Vec::new();
    for (group, lift, momentum, density, area) in sums {
        let Some(row) = rows
            .iter()
            .find(|row| row[GROUP] >= 0.0 && row[GROUP] as usize == group)
        else {
            continue;
        };
        if !(area > 0.0) {
            continue;
        }
        // The air passes the surface opposite to its velocity through it.
        let stream = momentum.map(|v| -v / area);
        let density = density / area;
        let (root, tip) = (vector(row, ROOT), vector(row, TIP));
        let bound = sub(tip, root);
        // Kutta-Joukowski: lift = density · circulation · (stream × bound).
        let normal = cross(stream, bound);
        let scale = density * dot(normal, normal);
        let speed = dot(stream, stream).sqrt();
        if !(scale > 0.0) || !(speed > 0.0) || !scale.is_finite() {
            continue;
        }
        let circulation = dot(lift, normal) / scale;
        wakes.push((
            group,
            Horseshoe {
                root,
                tip,
                downstream: stream.map(|v| v / speed),
                strength: circulation / (4.0 * PI),
                core: row[CORE],
            },
        ));
    }
    wakes
}

#[unsafe(no_mangle)]
pub extern "C" fn wing_prepare(count: usize) -> *mut f64 {
    ROWS.with_borrow_mut(|rows| {
        rows.resize(count, [0.0; STRIDE]);
        rows.as_mut_ptr().cast()
    })
}

fn section(row: &[f64; STRIDE]) -> [f64; SECTION] {
    std::array::from_fn(|i| row[i])
}

/// Replace the first seven fields of each prepared row with its flight result and the downwash angle
/// (rad) its flow was turned by.
///
/// Downwash: every lifting surface (a group of wing parts, wing-aspect.ts) sheds a horseshoe vortex
/// bound along the line of its aerodynamic centres from root to tip and trailing downstream from both
/// ends, whose circulation carries the surface's lift at this step (Kutta-Joukowski, from its parts'
/// results without downwash: flaps, stall and spoilers count as they lift). Each part of another
/// surface feels the air those vortices move at its aerodynamic centre: downwash behind and inboard of a
/// lifting surface, upwash ahead of it and outboard of its tips, fading with the distance from the
/// wake (a tail above or below it feels less). A side panel and its mirrored twin are two horseshoes
/// whose root legs cancel, so far behind the centreline of a wing their downwash angle is the classic
/// 2·CL/(π·AR) (uniform loading). The wake leaves straight downstream (it does not follow its own
/// downwash or roll up), the surfaces feel each other's wakes once from their lift without downwash,
/// and a surface feels nothing of its own (a flap or elevator of the same surface).
#[unsafe(no_mangle)]
pub extern "C" fn wing_batch() {
    ROWS.with_borrow_mut(|rows| {
        let results: Vec<[f64; 6]> = rows.iter().map(|row| calculate(section(row))).collect();
        let wakes = horseshoes(rows, &results);
        for (row, result) in rows.iter_mut().zip(results) {
            let mut result = result;
            let mut angle = 0.0;
            if row[GROUP] >= 0.0 && wakes.iter().any(|(group, _)| *group != row[GROUP] as usize) {
                let point = vector(row, POINT);
                let mut air = [0.0; 3];
                for (group, wake) in &wakes {
                    if *group != row[GROUP] as usize {
                        let induced = wake.induced(point);
                        for i in 0..3 {
                            air[i] += induced[i];
                        }
                    }
                }
                // The part moves through air that itself moves: its velocity through the air drops by that.
                let mut input = section(row);
                let velocity = vector(row, 0);
                for i in 0..3 {
                    input[i] = velocity[i] - air[i];
                }
                let moved = [input[0], input[1], input[2]];
                let (a, b) = (dot(velocity, velocity).sqrt(), dot(moved, moved).sqrt());
                if a > 0.0 && b > 0.0 {
                    angle = (dot(velocity, moved) / (a * b)).clamp(-1.0, 1.0).acos();
                }
                result = calculate(input);
            }
            row[..6].copy_from_slice(&result);
            row[6] = angle;
        }
    })
}
