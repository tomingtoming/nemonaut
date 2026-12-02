// Vessel heat loop. One temperature for what is inside a vessel (structure, equipment, crew space),
// beside the per-part skin temperatures of thermal.rs, which this never touches.
//   capacity · dT/dt = source − radiation · (T⁴ − ambient⁴) − convection · (T − ambient)
// source in W (engine waste heat, absorbed sunlight, electrical dissipation: summed by the caller),
// radiation in W/K⁴ (ε σ A of hull and working radiators), convection in W/K, capacity in J/K.
// Midpoint steps bounded so that the temperature moves by at most a few percent of its relaxation time,
// as in coast_cooling.rs; a result that cannot be reached within the step budget returns NaN.
#[unsafe(no_mangle)]
pub extern "C" fn vessel_heat_step(
    temperature: f64,
    capacity: f64,
    source: f64,
    radiation: f64,
    convection: f64,
    ambient: f64,
    dt: f64,
) -> f64 {
    let valid = temperature.is_finite()
        && temperature >= 3.0
        && capacity > 0.0
        && capacity.is_finite()
        && source.is_finite()
        && radiation >= 0.0
        && radiation.is_finite()
        && convection >= 0.0
        && convection.is_finite()
        && ambient >= 0.0
        && ambient.is_finite()
        && dt >= 0.0
        && dt.is_finite();
    if !valid {
        return f64::NAN;
    }
    let rate = |t: f64| {
        (source - radiation * (t.powi(4) - ambient.powi(4)) - convection * (t - ambient)) / capacity
    };
    let mut t = temperature;
    let mut left = dt;
    for _ in 0..100000 {
        if left <= 0.0 {
            return t;
        }
        // Relaxation rate of the sinks at the current temperature; a pure source has none.
        let stiffness = (4.0 * radiation * t.max(ambient).powi(3) + convection) / capacity;
        let h = if stiffness > 0.0 {
            left.min(0.04 / stiffness)
        } else {
            left
        };
        let mid = t + rate(t) * h / 2.0;
        t = (t + rate(mid) * h).max(3.0);
        left -= h;
    }
    if left <= 0.0 { t } else { f64::NAN }
}
