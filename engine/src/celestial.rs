use std::cell::Cell;

thread_local! {static OUTPUT: Cell<[f64;6]> = const {Cell::new([0.0;6])};}

type V = [f64; 3];
fn add(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] + b[i])
}
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn scaled(a: V, k: f64) -> V {
    a.map(|x| x * k)
}
fn norm_sq(a: V) -> f64 {
    a[0] * a[0] + a[1] * a[1] + a[2] * a[2]
}
fn gravity(r: V, mu: f64) -> V {
    scaled(r, -mu / norm_sq(r).sqrt().max(1.0).powi(3))
}

// One step about the body that governs it, whose place and speed at both ends come from the game's world
// definition (src/bodies.ts, src/celestial.ts): the engine knows no bodies of its own.
#[unsafe(no_mangle)]
pub extern "C" fn celestial_advance(
    px: f64,
    py: f64,
    pz: f64,
    vx: f64,
    vy: f64,
    vz: f64,
    ax: f64,
    ay: f64,
    az: f64,
    dt: f64,
    mu: f64,
    start_x: f64,
    start_y: f64,
    start_z: f64,
    start_vx: f64,
    start_vy: f64,
    start_vz: f64,
    end_x: f64,
    end_y: f64,
    end_z: f64,
    end_vx: f64,
    end_vy: f64,
    end_vz: f64,
) -> usize {
    let a = [ax, ay, az];
    let r = sub([px, py, pz], [start_x, start_y, start_z]);
    let v = sub([vx, vy, vz], [start_vx, start_vy, start_vz]);
    let half = add(v, scaled(add(gravity(r, mu), a), dt / 2.));
    let next = add(r, scaled(half, dt));
    let velocity = add(
        add(half, scaled(add(gravity(next, mu), a), dt / 2.)),
        [end_vx, end_vy, end_vz],
    );
    let position = add(next, [end_x, end_y, end_z]);
    OUTPUT.with(|out| {
        out.set([
            position[0],
            position[1],
            position[2],
            velocity[0],
            velocity[1],
            velocity[2],
        ]);
        out.as_ptr() as usize
    })
}
