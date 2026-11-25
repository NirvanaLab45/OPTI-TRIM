//! OPTI-TRIM physics engine.
//!
//! Units used throughout: energy in keV (lab frame) unless named otherwise,
//! energy per mass `t` in keV/u, masses in u, stopping cross-sections in
//! eV/(1e15 atoms/cm²) (see [`units`] for conversions).

pub mod constants;
pub mod electronic;
pub mod elements;
pub mod nuclear;
pub mod stopping;
pub mod target;
pub mod units;

use wasm_bindgen::prelude::*;

/// Engine version, taken from Cargo.toml.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Returns the engine version so the UI can show which build it is talking to.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    VERSION.to_string()
}

/// Adds two numbers. Used by the UI as a round-trip check that the engine
/// loaded and can compute.
#[wasm_bindgen]
pub fn add(a: f64, b: f64) -> f64 {
    a + b
}

/// Stopping of ion `z1` (mass `m1` u; 0 = default mass) at `energy_kev` in the
/// material `formula` (density g/cm³; 0 = element default).
/// Returns [electronic, nuclear] in eV/(1e15 atoms/cm²).
#[wasm_bindgen(js_name = stoppingPower)]
pub fn stopping_power_js(
    z1: u32,
    m1: f64,
    formula: &str,
    density: f64,
    energy_kev: f64,
) -> Result<Vec<f64>, JsError> {
    let m1 = if m1 > 0.0 {
        m1
    } else {
        stopping::default_ion_mass(z1).ok_or_else(|| JsError::new("Ion Z must be 1–92."))?
    };
    let density = (density > 0.0).then_some(density);
    let material = target::Material::from_formula(formula, density).map_err(|e| JsError::new(&e.0))?;
    let s = stopping::stopping_in_material(z1, m1, &material, energy_kev).map_err(|e| JsError::new(&e.0))?;
    Ok(vec![s.electronic, s.nuclear])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_matches_cargo() {
        assert_eq!(engine_version(), env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn add_works() {
        assert_eq!(add(2.0, 3.0), 5.0);
        assert_eq!(add(-1.5, 0.5), -1.0);
    }
}
