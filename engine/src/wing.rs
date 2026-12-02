//! Batched wing loads for a single physics step. The caller supplies the deflected surface basis in world coordinates.
use std::cell::RefCell;
use std::f64::consts::{FRAC_PI_2, PI};

/// Velocity, span, normal and forward axes, fluid density, area, aspect ratio.
const STRIDE: usize = 15;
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

fn calculate(input: [f64; STRIDE]) -> [f64; 6] {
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
    ] = input;
    let velocity = [vx, vy, vz];
    let span = [sx, sy, sz];
    let normal = [nx, ny, nz];
    let across = dot(velocity, span);
    let flow = std::array::from_fn(|i| velocity[i] - across * span[i]);
    let speed = dot(flow, flow).sqrt();
    let mut result = [0.0; 6];
    if speed >= 0.05 {
        let alpha = (-dot(flow, normal)).atan2(dot(flow, [fx, fy, fz]));
        let stall = 15.0 * PI / 180.0;
        let stalled = alpha.abs() > stall;
        let cl = if stalled {
            alpha.signum() * 1.18 * ((alpha.abs() - stall) * 1.4).min(FRAC_PI_2).cos()
        } else {
            4.5 * alpha
        };
        // Attached flow pays profile and induced drag. Past the stall the separated flow adds the
        // broadside drag, from nothing at the stall to the full plate at 90°, so drag is continuous
        // through the stall and the plate is not counted while the flow is attached.
        let separated = if stalled {
            let edge = stall.sin().powi(2);
            PLATE_DRAG * (alpha.sin().powi(2) - edge) / (1.0 - edge)
        } else {
            0.0
        };
        let cd = PROFILE_DRAG + cl * cl / (PI * OSWALD * aspect) + separated;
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

#[unsafe(no_mangle)]
pub extern "C" fn wing_prepare(count: usize) -> *mut f64 {
    ROWS.with_borrow_mut(|rows| {
        rows.resize(count, [0.0; STRIDE]);
        rows.as_mut_ptr().cast()
    })
}

/// Replace the first six fields of each prepared row with its flight result.
#[unsafe(no_mangle)]
pub extern "C" fn wing_batch() {
    ROWS.with_borrow_mut(|rows| {
        for row in rows {
            let result = calculate(*row);
            row[..6].copy_from_slice(&result);
        }
    })
}
