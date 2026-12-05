//! Body drag geometry and direction cache owned by each live model: the faces facing the wind and
//! the bases behind blunt aft ends. Skin friction does not depend on the wind; body-drag.ts adds it.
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
// coefficient whose faired transonic rise the end follows).
type BoxRow = [f64; 28];
const ROW: usize = 28;
const BASE: usize = 19;
const FIRING: usize = 21;
const CROSSFLOW: usize = 22;
const BASE_SPAN: usize = 23;
const END_AREA: usize = 25;
const WAVE: usize = 26;
/// Drag coefficient of a box's side face broadside to the wind, on the face area.
const SIDE_FACE: f64 = 0.4;
// Per exposed face for the cached wind: area times incidence and exposed share, the incidence
// (cosine between the wind and the face normal), the subsonic coefficient, the kind and the wave
// drag basis.
type Face = [f64; 5];
// Per exposed aft end for the cached wind: area times incidence and exposed share, the box and the
// end (0 +Y, 1 -Y).
type Base = (f64, usize, usize);

#[derive(Default)]
struct Model {
    boxes: Vec<BoxRow>,
    projected: Vec<Vec3>,
    faces: Vec<Face>,
    bases: Vec<Base>,
    last: Option<Vec3>,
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

impl Model {
    /// Drag area (Cd times area) for wind along `direction` at free-stream Mach `mach`. The exposed
    /// faces are cached by direction only; each face then sees the Mach number along its normal.
    fn area(&mut self, direction: Vec3, mach: f64) -> f64 {
        // A missing Mach number is a caller error: make it visible rather than subsonic.
        if mach.is_nan() {
            return f64::NAN;
        }
        let length_sq = dot(direction, direction);
        if length_sq < 1e-12 {
            return 0.0;
        }
        let wind = direction.map(|x| x * length_sq.sqrt().recip());
        let cached = self.last.is_some_and(|last| {
            let delta: Vec3 = std::array::from_fn(|i| wind[i] - last[i]);
            dot(delta, delta) < 1e-6
        });
        if !cached {
            self.expose(wind);
        }
        let mut area = 0.0;
        for &[weight, incidence, coefficient, kind, wave] in &self.faces {
            area += weight * mach::face(coefficient, wave, kind, mach * incidence);
        }
        // Base drag of the exposed aft ends, at the free-stream Mach number; none behind a firing engine.
        for &(weight, index, end) in &self.bases {
            let b = &self.boxes[index];
            if end == 1 && b[FIRING] != 0.0 {
                continue;
            }
            area += weight * b[BASE + end] * mach::base(mach);
        }
        area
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

    fn expose(&mut self, wind: Vec3) {
        for (b, projected) in self.boxes.iter().zip(&mut self.projected) {
            *projected = std::array::from_fn(|i| dot(wind, local_axis(b, i)));
        }
        let leeward = wind.map(|x| -x);
        let mut faces = Vec::new();
        let mut bases = Vec::new();
        for (index, b) in self.boxes.iter().enumerate() {
            let p = self.projected[index];
            // Crossflow on the sides: the wind's component across the part's axis, sin α, presses
            // on them with sin²α (Allen and Perkins' viscous crossflow); the drag along the wind is
            // that normal force times sin α. The normal force's other part, a body lift, is not
            // modelled.
            let crossflow = b[CROSSFLOW];
            if crossflow > 0.0 {
                let across = (p[0] * p[0] + p[2] * p[2]).sqrt();
                if across > 1e-6 {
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
                        let open = self.exposed(index, axis, incident.signum(), wind, 1.0, 1.0);
                        seen += area * open as f64 / 16.0;
                        total += area;
                    }
                    if seen > 0.0 {
                        let planform = width * 2.0 * b[4] * seen / total;
                        faces.push([
                            planform * across * across * across,
                            across,
                            crossflow,
                            0.0,
                            crossflow,
                        ]);
                    }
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
                if axis != 1 {
                    // A box's side: the same crossflow law on the face, the incidence cubed.
                    let exposed = self.exposed(index, axis, incident.signum(), wind, 1.0, 1.0);
                    if exposed != 0 {
                        let weight = face * incident * incident * exposed as f64 / 16.0;
                        faces.push([weight, incident.abs(), SIDE_FACE, 0.0, SIDE_FACE]);
                    }
                    continue;
                }
                // The ends of the part's axis carry the coefficients of its shape, on the end's area.
                let exposed = self.exposed(index, axis, incident.signum(), wind, 1.0, 1.0);
                if exposed != 0 {
                    let (coefficient, kind, wave) = if incident > 0.0 {
                        (b[15], b[17], b[WAVE])
                    } else {
                        (b[16], b[18], b[WAVE + 1])
                    };
                    let weight = face * b[END_AREA] * exposed as f64 / 16.0;
                    faces.push([weight, incident.abs(), coefficient, kind, wave]);
                }
                // The end facing aft, if its shape has base drag: rays downstream from its own disc.
                let end = usize::from(incident > 0.0);
                if b[BASE + end] > 0.0 {
                    let span = b[BASE_SPAN + end];
                    let open = self.exposed(index, axis, -incident.signum(), leeward, -1.0, span);
                    if open != 0 {
                        bases.push((face * open as f64 / 16.0, index, end));
                    }
                }
            }
        }
        self.faces = faces;
        self.bases = bases;
        self.last = Some(wind);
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
                faces: Vec::new(),
                bases: Vec::new(),
                last: None,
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

#[unsafe(no_mangle)]
pub extern "C" fn drag_release(id: u32) {
    MODELS.with_borrow_mut(|models| models.remove(&id));
}
