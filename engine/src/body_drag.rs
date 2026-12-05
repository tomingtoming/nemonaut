//! Body drag geometry and direction cache owned by each live model: the faces facing the wind and
//! the bases behind blunt aft ends. Skin friction does not depend on the wind; body-drag.ts adds it.
use crate::mach;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

type Vec3 = [f64; 3];
// center, half sizes, three local unit axes, drag coefficient of the +Y face, of the -Y face, the
// kind of each (0 bluff, 1 faired, 2 disc; mach.rs), the subsonic base drag coefficient of the +Y
// and the -Y end when it faces aft (0: no base drag), and whether an engine fires out of the -Y end
// (nonzero: its plume fills the base, so it has no base drag). The caller may rewrite the last
// field between calls.
type BoxRow = [f64; 22];
const ROW: usize = 22;
const BASE: usize = 19;
const FIRING: usize = 21;
// Per exposed face for the cached wind: area times incidence and exposed share, the incidence
// (cosine between the wind and the face normal), the subsonic coefficient and the kind.
type Face = [f64; 4];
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
        for &[weight, incidence, coefficient, kind] in &self.faces {
            area += weight * mach::face(coefficient, kind, mach * incidence);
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
    fn exposed(&self, index: usize, axis: usize, side: f64, ray: Vec3, flip: f64) -> usize {
        let b = &self.boxes[index];
        let u = (axis + 1) % 3;
        let v = (axis + 2) % 3;
        let mut exposed = 0;
        for i in 0..4 {
            for j in 0..4 {
                let mut local = [0.0; 3];
                local[axis] = side * b[3 + axis];
                local[u] = b[3 + u] * ((i as f64 + 0.5) / 2.0 - 1.0);
                local[v] = b[3 + v] * ((j as f64 + 0.5) / 2.0 - 1.0);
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
            for axis in 0..3 {
                let incident = self.projected[index][axis];
                if incident.abs() < 1e-6 {
                    continue;
                }
                let u = (axis + 1) % 3;
                let v = (axis + 2) % 3;
                let weight =
                    |count: usize| 4.0 * b[3 + u] * b[3 + v] * incident.abs() * count as f64 / 16.0;
                let exposed = self.exposed(index, axis, incident.signum(), wind, 1.0);
                if exposed != 0 {
                    // The ends of the part's axis carry the coefficients of its shape; a side is a bluff face.
                    let (coefficient, kind) = if axis != 1 {
                        (0.4, 0.0)
                    } else if incident > 0.0 {
                        (b[15], b[17])
                    } else {
                        (b[16], b[18])
                    };
                    faces.push([weight(exposed), incident.abs(), coefficient, kind]);
                }
                // The end of the part's axis facing aft, if its shape has base drag: rays downstream.
                if axis == 1 {
                    let end = usize::from(incident > 0.0);
                    if b[BASE + end] > 0.0 {
                        let open = self.exposed(index, axis, -incident.signum(), leeward, -1.0);
                        if open != 0 {
                            bases.push((weight(open), index, end));
                        }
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
