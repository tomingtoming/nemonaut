//! Body drag and lift geometry and exposure cache owned by each live model: the faces facing the
//! wind, the bases behind blunt aft ends, and the normal forces of bodies at an angle to the wind.
//! Skin friction does not depend on the wind; body-drag.ts adds it.
//!
//! Body lift (Allen and Perkins): a body of revolution at an angle α to the wind feels a normal force
//! across its axis, against the wind's component across it, of two parts.
//! - Viscous crossflow: CROSSFLOW_DRAG·sin²α on the planform, at the part's centre (the sides' drag
//!   along the wind is its sin α share, as before).
//! - Potential (slender-body theory): sin 2α·cos(α/2) on the cross-section the body gains along the
//!   wind, where it gains it: at the part whose windward end meets the wind (a nose, a cockpit, the
//!   exposed ring of a wider stage), at the part's centre. A body closing downstream on a faired end
//!   (a tail cone) gives that lift back there, so a closed fuselage carries a destabilising couple and
//!   little net lift; a blunt base gives nothing back (the flow separates), so a rocket keeps
//!   sin 2α·cos(α/2) on its base area. The potential term does not change with the Mach number.
//!   Over the craft no more is given back than was gained: a capsule's faired top behind its flat
//!   heat shield (a disc, not a slender body) gains nothing, so it gives nothing back.
//!
//! A box's flat side pushes along its own normal, so it lifts as well as drags. The ends' pressure drag,
//! the bases and the skin friction act along the wind through the centre of mass.
use crate::mach;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

type Vec3 = [f64; 3];
// center, half sizes, three local unit axes, drag coefficient of the +Y face, of the -Y face, the
// kind of each (0 bluff, 1 faired, 2 disc; mach.rs), the subsonic base drag coefficient of the +Y
// and the -Y end when it faces aft (0: no base drag), and whether an engine fires out of the -Y end
// (nonzero: its plume fills the base, so it has no base drag; the caller may rewrite this field
// between calls), the crossflow drag coefficient on the planform of a body of revolution about its
// Y axis (0: not round, its sides are box faces), the share of the box face's side that the +Y and
// the -Y end's own diameter spans (where its base is sampled), and the share of the box face that
// an end face covers (π/4 for a round part), and the +Y and -Y ends' wave drag basis (the subsonic
// coefficient whose faired transonic rise the end follows), and whether the part is a slender body of
// revolution with potential lift (1) or not (0).
type BoxRow = [f64; 29];
const ROW: usize = 29;
const BASE: usize = 19;
const FIRING: usize = 21;
const CROSSFLOW: usize = 22;
const BASE_SPAN: usize = 23;
const END_AREA: usize = 25;
const WAVE: usize = 26;
const POTENTIAL: usize = 28;
/// Drag coefficient of a box's side face broadside to the wind, on the face area.
const SIDE_FACE: f64 = 0.4;
// The quantum of the wind direction (a unit vector's components, about 0.06°) at which faces are
// exposed: the exposure is found for the wind rounded to it, so it is a function of the current wind
// alone (a restored flight finds the same faces as the live one), and it is reused while the wind
// stays within one quantum. The forces themselves follow the exact wind.
const QUANTUM: f64 = 1024.0;
// Per box, for the rounded wind: the share (of 16 points) of the face meeting the wind on each axis
// that the wind reaches, of the aft end along Y that is open to the air downstream (all of it), and of
// that end's base span.
#[derive(Clone, Copy, Default)]
struct Exposure {
    side: [usize; 3],
    lee_end: usize,
    lee_base: usize,
}

#[derive(Default)]
struct Model {
    boxes: Vec<BoxRow>,
    projected: Vec<Vec3>,
    exposure: Vec<Exposure>,
    key: Option<[i64; 3]>,
    /// The last call's whole force (Cd·A, m², along the force), the moment of its normal forces about
    /// the vessel origin (m³), and the sum of those normal forces (m²). The rest of the force (the
    /// ends, the bases) acts along the wind through the centre of mass, which the caller knows: the
    /// moment about the centre of mass is the moment less the centre's cross the normal forces.
    result: [f64; 9],
}

thread_local! {
    static MODELS: RefCell<BTreeMap<u32, Model>> = const {RefCell::new(BTreeMap::new())};
    static NEXT: Cell<u32> = const {Cell::new(1)};
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn local_axis(b: &BoxRow, axis: usize) -> Vec3 {
    let start = 6 + 3 * axis;
    [b[start], b[start + 1], b[start + 2]]
}

/// Whether the ray from `start` along `projected` (the ray direction in the box's axes) meets the box.
fn blocks(b: &BoxRow, projected: Vec3, start: Vec3) -> bool {
    let offset = std::array::from_fn(|i| start[i] - b[i]);
    let mut near = 0.0_f64;
    let mut far = f64::INFINITY;
    for axis in 0..3 {
        let origin = dot(offset, local_axis(b, axis));
        let half = b[3 + axis];
        let direction = projected[axis];
        if direction.abs() < 1e-10 {
            if origin.abs() > half + 1e-8 {
                return false;
            }
        } else {
            let a = (-half - origin) / direction;
            let z = (half - origin) / direction;
            near = near.max(a.min(z));
            far = far.min(a.max(z));
            if far < near {
                return false;
            }
        }
    }
    true
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

impl Model {
    /// Drag area (Cd times area) along the wind for wind along `direction` (the vessel's motion
    /// through the air) at free-stream Mach `mach`; the whole force and its moment are left in
    /// `result`. Which faces are exposed is found for the wind rounded to QUANTUM and kept while it
    /// stays there; their forces follow the exact wind, each face at the Mach number along its normal.
    fn area(&mut self, direction: Vec3, mach: f64) -> f64 {
        // A missing Mach number is a caller error: make it visible rather than subsonic.
        if mach.is_nan() {
            self.result = [f64::NAN; 9];
            return f64::NAN;
        }
        self.result = [0.0; 9];
        let length_sq = dot(direction, direction);
        if length_sq < 1e-12 {
            return 0.0;
        }
        let wind = direction.map(|x| x * length_sq.sqrt().recip());
        let key = wind.map(|x| (x * QUANTUM).round() as i64);
        if self.key != Some(key) {
            let rounded = key.map(|k| k as f64 / QUANTUM);
            let length = dot(rounded, rounded).sqrt();
            self.expose(rounded.map(|x| x / length));
            self.key = Some(key);
        }
        // Along the wind: the ends' pressure drag and the bases, through the centre of mass.
        let mut area = 0.0;
        let mut force = [0.0; 3];
        let mut moment = [0.0; 3];
        // The potential lift gained and given back over the craft, and where it is given back.
        let mut gained = 0.0;
        let mut returned = 0.0;
        let mut given_back: Vec<(f64, Vec3, Vec3)> = Vec::new();
        // Across it, or along a face's normal: `size` (Cd·A) along `direction` at the part's centre.
        let mut push = |size: f64, direction: Vec3, point: Vec3| {
            let part = direction.map(|x| x * size);
            let turn = cross(point, part);
            for i in 0..3 {
                force[i] += part[i];
                moment[i] += turn[i];
            }
        };
        for (b, e) in self.boxes.iter().zip(&self.exposure) {
            let p: Vec3 = std::array::from_fn(|i| dot(wind, local_axis(b, i)));
            let center = [b[0], b[1], b[2]];
            // Crossflow on the sides: the wind's component across the part's axis, sin α, presses
            // on them with sin²α (Allen and Perkins' viscous crossflow), against that component.
            let crossflow = b[CROSSFLOW];
            let across = (p[0] * p[0] + p[2] * p[2]).sqrt();
            // Against the wind's component across the part's axis, as a unit vector.
            let against: Vec3 = if across > 1e-6 {
                let axis = local_axis(b, 1);
                std::array::from_fn(|i| -(wind[i] - p[1] * axis[i]) / across)
            } else {
                [0.0; 3]
            };
            if crossflow > 0.0 && across > 1e-6 {
                // A round part: its planform across the wind, whatever its roll.
                let (ux, uz) = (p[0] / across, p[2] / across);
                let width = 2.0 * ((b[5] * ux).powi(2) + (b[3] * uz).powi(2)).sqrt();
                let mut seen = 0.0;
                let mut total = 0.0;
                for axis in [0, 2] {
                    let incident = p[axis];
                    if incident.abs() < 1e-6 {
                        continue;
                    }
                    let u = (axis + 1) % 3;
                    let v = (axis + 2) % 3;
                    let area = 4.0 * b[3 + u] * b[3 + v] * incident.abs();
                    seen += area * e.side[axis] as f64 / 16.0;
                    total += area;
                }
                if seen > 0.0 {
                    let planform = width * 2.0 * b[4] * seen / total;
                    let size = planform
                        * across
                        * across
                        * mach::face(crossflow, crossflow, 0.0, mach * across);
                    push(size, against, center);
                }
            }
            // Potential lift where the body gains cross-section along the wind: its windward end if
            // the wind meets it; given back off its leeward end if that end closes faired into open
            // air (after the loop: no more than was gained).
            if b[POTENTIAL] != 0.0 && across > 1e-6 && p[1].abs() > 1e-6 {
                let along = p[1].abs();
                let factor = 2.0 * across * along * ((across.atan2(along)) / 2.0).cos();
                let end_face = 4.0 * b[3] * b[5] * b[END_AREA];
                let gain = end_face * e.side[1] as f64 / 16.0 * factor;
                if gain > 0.0 {
                    push(gain, against, center);
                    gained += gain;
                }
                let lee_end = usize::from(p[1] > 0.0);
                if b[17 + lee_end] == 1.0 && e.lee_end != 0 {
                    let back = end_face * e.lee_end as f64 / 16.0 * factor;
                    given_back.push((back, against, center));
                    returned += back;
                }
            }
            for axis in 0..3 {
                let incident = p[axis];
                if incident.abs() < 1e-6 || (axis != 1 && crossflow > 0.0) {
                    continue;
                }
                let u = (axis + 1) % 3;
                let v = (axis + 2) % 3;
                let face = 4.0 * b[3 + u] * b[3 + v] * incident.abs();
                let exposed = e.side[axis] as f64 / 16.0;
                if axis != 1 {
                    // A box's side: the same crossflow law on the face, along its normal (inward from
                    // the face meeting the wind), the incidence cubed along the wind.
                    if exposed != 0.0 {
                        let normal = local_axis(b, axis).map(|x| -x * incident.signum());
                        let size = face
                            * incident.abs()
                            * exposed
                            * mach::face(SIDE_FACE, SIDE_FACE, 0.0, mach * incident.abs());
                        push(size, normal, center);
                    }
                    continue;
                }
                // The ends of the part's axis carry the coefficients of its shape, on the end's area.
                if exposed != 0.0 {
                    let (coefficient, kind, wave) = if incident > 0.0 {
                        (b[15], b[17], b[WAVE])
                    } else {
                        (b[16], b[18], b[WAVE + 1])
                    };
                    area += face
                        * b[END_AREA]
                        * exposed
                        * mach::face(coefficient, wave, kind, mach * incident.abs());
                }
                // The end facing aft, if its shape has base drag, at the free-stream Mach number;
                // none behind a firing engine.
                let end = usize::from(incident > 0.0);
                if b[BASE + end] > 0.0 && !(end == 1 && b[FIRING] != 0.0) {
                    area += face * e.lee_base as f64 / 16.0 * b[BASE + end] * mach::base(mach);
                }
            }
        }
        // A body gives back no more potential lift than it gained: a faired end behind a blunt or
        // flat face (a capsule behind its heat shield) gains nothing to give back.
        let share = if returned > gained {
            gained / returned
        } else {
            1.0
        };
        for (back, against, center) in given_back {
            push(-back * share, against, center);
        }
        let normal = force;
        for i in 0..3 {
            force[i] -= wind[i] * area;
        }
        self.result = [
            force[0], force[1], force[2], moment[0], moment[1], moment[2], normal[0], normal[1],
            normal[2],
        ];
        -dot(force, wind)
    }

    /// Share (of 16 points) of the face of box `index` on `axis` at side `side` (±1) from which a
    /// ray along `ray` (world) leaves the craft without meeting another box.
    /// Samples cover `span` of the face's extent about its centre (1: the whole face).
    fn exposed(
        &self,
        index: usize,
        axis: usize,
        side: f64,
        ray: Vec3,
        flip: f64,
        span: f64,
    ) -> usize {
        let b = &self.boxes[index];
        let u = (axis + 1) % 3;
        let v = (axis + 2) % 3;
        let mut exposed = 0;
        for i in 0..4 {
            for j in 0..4 {
                let mut local = [0.0; 3];
                local[axis] = side * b[3 + axis];
                local[u] = span * b[3 + u] * ((i as f64 + 0.5) / 2.0 - 1.0);
                local[v] = span * b[3 + v] * ((j as f64 + 0.5) / 2.0 - 1.0);
                let start = std::array::from_fn(|k| {
                    b[k] + (local[0] * b[6 + k] + local[1] * b[9 + k] + local[2] * b[12 + k])
                        + ray[k] * 1e-7
                });
                if !self.boxes.iter().enumerate().any(|(n, other)| {
                    n != index && blocks(other, self.projected[n].map(|x| x * flip), start)
                }) {
                    exposed += 1;
                }
            }
        }
        exposed
    }

    /// Find which faces the wind along `wind` (a unit vector) reaches, and which aft ends are open
    /// downstream.
    fn expose(&mut self, wind: Vec3) {
        for (b, projected) in self.boxes.iter().zip(&mut self.projected) {
            *projected = std::array::from_fn(|i| dot(wind, local_axis(b, i)));
        }
        let leeward = wind.map(|x| -x);
        let exposure = (0..self.boxes.len())
            .map(|index| {
                let b = &self.boxes[index];
                let p = self.projected[index];
                let side = std::array::from_fn(|axis| {
                    self.exposed(index, axis, p[axis].signum(), wind, 1.0, 1.0)
                });
                // The aft end along Y: all of it if a slender body may close faired there, and its
                // own base span if it has base drag.
                let end = usize::from(p[1] > 0.0);
                let lee_end = if b[POTENTIAL] != 0.0 && b[17 + end] == 1.0 {
                    self.exposed(index, 1, -p[1].signum(), leeward, -1.0, 1.0)
                } else {
                    0
                };
                let lee_base = if b[BASE + end] > 0.0 {
                    self.exposed(index, 1, -p[1].signum(), leeward, -1.0, b[BASE_SPAN + end])
                } else {
                    0
                };
                Exposure {
                    side,
                    lee_end,
                    lee_base,
                }
            })
            .collect();
        self.exposure = exposure;
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn drag_create(count: usize) -> u32 {
    let id = NEXT.with(|next| {
        let id = next.get();
        next.set(id.checked_add(1).expect("body drag handle exhausted"));
        id
    });
    MODELS.with_borrow_mut(|models| {
        models.insert(
            id,
            Model {
                boxes: vec![[0.0; ROW]; count],
                projected: vec![[0.0; 3]; count],
                exposure: vec![Exposure::default(); count],
                key: None,
                result: [0.0; 9],
            },
        )
    });
    id
}

#[unsafe(no_mangle)]
pub extern "C" fn drag_rows(id: u32) -> *mut f64 {
    MODELS.with_borrow_mut(|models| {
        models.get_mut(&id).map_or(std::ptr::null_mut(), |model| {
            model.boxes.as_mut_ptr().cast()
        })
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn drag_area(id: u32, x: f64, y: f64, z: f64, mach: f64) -> f64 {
    MODELS.with_borrow_mut(|models| {
        models
            .get_mut(&id)
            .map_or(f64::NAN, |model| model.area([x, y, z], mach))
    })
}

/// The force, moment and normal force of a model's last `drag_area` call (see Model::result).
#[unsafe(no_mangle)]
pub extern "C" fn drag_result(id: u32) -> *const f64 {
    MODELS.with_borrow(|models| {
        models
            .get(&id)
            .map_or(std::ptr::null(), |model| model.result.as_ptr())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn drag_release(id: u32) {
    MODELS.with_borrow_mut(|models| models.remove(&id));
}
