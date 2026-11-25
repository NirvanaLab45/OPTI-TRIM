//! OPTI-TRIM physics engine.
//!
//! Units used throughout: energy in keV (lab frame) unless named otherwise,
//! energy per mass `t` in keV/u, masses in u, stopping cross-sections in
//! eV/(1e15 atoms/cm²) (see [`units`] for conversions).

pub mod constants;
pub mod damage;
pub mod electronic;
pub mod elements;
pub mod isotopes;
pub mod nuclear;
pub mod potential;
pub mod rng;
pub mod simulation;
pub mod srim_output;
pub mod stopping;
pub mod table;
pub mod tally;
pub mod trim_in;
pub mod target;
pub mod units;

use std::cell::RefCell;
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
        stopping::default_ion_mass(z1).ok_or_else(|| JsError::new("Choose an ion from H (1) to U (92)."))?
    };
    let density = (density > 0.0).then_some(density);
    let material = target::Material::from_formula(formula, density).map_err(|e| JsError::new(&e.0))?;
    let s = stopping::stopping_in_material(z1, m1, &material, energy_kev).map_err(|e| JsError::new(&e.0))?;
    Ok(vec![s.electronic, s.nuclear])
}

/// Element data for the UI, as a JSON array of
/// {z, symbol, name, mass, density, ionMass, displacement, surfaceBinding}.
#[wasm_bindgen(js_name = elementTable)]
pub fn element_table_js() -> String {
    let items: Vec<String> = elements::all()
        .iter()
        .map(|e| {
            let b = damage::default_binding(e.z).unwrap();
            format!(
                r#"{{"z":{},"symbol":"{}","name":"{}","mass":{},"density":{},"ionMass":{},"displacement":{},"surfaceBinding":{}}}"#,
                e.z,
                e.symbol,
                e.name,
                e.mass_amu,
                e.density_g_cm3,
                isotopes::default_ion_mass(e.z).unwrap(),
                b.displacement,
                b.surface
            )
        })
        .collect();
    format!("[{}]", items.join(","))
}

/// A stopping/range table for the UI. Stopping in eV/(1e15 atoms/cm²), lengths in cm.
#[wasm_bindgen]
pub struct JsStoppingTable(table::StoppingTable);

#[wasm_bindgen]
impl JsStoppingTable {
    #[wasm_bindgen(getter, js_name = ionMass)]
    pub fn ion_mass(&self) -> f64 {
        self.0.ion_mass_amu
    }
    #[wasm_bindgen(getter)]
    pub fn density(&self) -> f64 {
        self.0.density_g_cm3
    }
    #[wasm_bindgen(getter, js_name = atomsPerCm3)]
    pub fn atoms_per_cm3(&self) -> f64 {
        self.0.atoms_per_cm3
    }
    #[wasm_bindgen(getter, js_name = meanMass)]
    pub fn mean_mass(&self) -> f64 {
        self.0.mean_mass_amu
    }
    #[wasm_bindgen(getter)]
    pub fn energies(&self) -> Vec<f64> {
        self.0.rows.iter().map(|r| r.energy_kev).collect()
    }
    #[wasm_bindgen(getter)]
    pub fn electronic(&self) -> Vec<f64> {
        self.0.rows.iter().map(|r| r.electronic).collect()
    }
    #[wasm_bindgen(getter)]
    pub fn nuclear(&self) -> Vec<f64> {
        self.0.rows.iter().map(|r| r.nuclear).collect()
    }
    #[wasm_bindgen(getter, js_name = pathLength)]
    pub fn path_length(&self) -> Vec<f64> {
        self.0.rows.iter().map(|r| r.path_length_cm).collect()
    }
    #[wasm_bindgen(getter, js_name = projectedRange)]
    pub fn projected_range(&self) -> Vec<f64> {
        self.0.rows.iter().map(|r| r.projected_range_cm).collect()
    }
    #[wasm_bindgen(getter)]
    pub fn notes(&self) -> Vec<String> {
        self.0.notes.clone()
    }
}

/// Builds a stopping/range table. `m1` 0 = default isotope mass; `density` 0 =
/// element default (required for compounds).
#[wasm_bindgen(js_name = stoppingTable)]
pub fn stopping_table_js(
    z1: u32,
    m1: f64,
    formula: &str,
    density: f64,
    e_min_kev: f64,
    e_max_kev: f64,
) -> Result<JsStoppingTable, JsError> {
    let m1 = if m1 > 0.0 {
        m1
    } else {
        stopping::default_ion_mass(z1).ok_or_else(|| JsError::new("Choose an ion from H (1) to U (92)."))?
    };
    let density = (density > 0.0).then_some(density);
    let material = target::Material::from_formula(formula, density).map_err(|e| JsError::new(&e.0))?;
    table::compute_table(z1, m1, &material, e_min_kev, e_max_kev)
        .map(JsStoppingTable)
        .map_err(|e| JsError::new(&e.0))
}

/// A Monte Carlo simulation, created once per worker from a JSON config (see
/// `simulation::SimConfig`). It keeps a running tally of every ion it has run.
#[wasm_bindgen]
pub struct JsSimulation {
    sim: simulation::Simulation,
    tally: RefCell<tally::Tally>,
}

#[wasm_bindgen]
impl JsSimulation {
    #[wasm_bindgen(constructor)]
    pub fn new(config_json: &str) -> Result<JsSimulation, JsError> {
        let cfg: simulation::SimConfig =
            serde_json::from_str(config_json).map_err(|e| JsError::new(&format!("Invalid simulation settings: {e}")))?;
        let sim = simulation::Simulation::new(cfg).map_err(|e| JsError::new(&e.0))?;
        let tally = RefCell::new(sim.empty_tally());
        Ok(JsSimulation { sim, tally })
    }

    /// Runs ions `start .. start + count` and adds them to the running tally.
    #[wasm_bindgen(js_name = runIons)]
    pub fn run_ions(&self, start: f64, count: u32) {
        let batch = self.sim.run(start as u64, count as u64);
        self.tally.borrow_mut().merge(&batch);
    }

    /// The running tally as JSON.
    #[wasm_bindgen(js_name = tallyJson)]
    pub fn tally_json(&self) -> String {
        serde_json::to_string(&*self.tally.borrow()).unwrap()
    }
}

/// Merges tally JSON strings; returns {"tally": ..., "summary": ...} as JSON.
#[wasm_bindgen(js_name = mergeTallies)]
pub fn merge_tallies_js(tallies: Vec<String>) -> Result<String, JsError> {
    let mut merged = tally::Tally::default();
    for json in &tallies {
        let t: tally::Tally = serde_json::from_str(json).map_err(|e| JsError::new(&format!("Invalid tally: {e}")))?;
        merged.merge(&t);
    }
    let summary = merged.summary();
    Ok(format!(
        r#"{{"tally":{},"summary":{}}}"#,
        serde_json::to_string(&merged).unwrap(),
        serde_json::to_string(&summary).unwrap()
    ))
}

/// SRIM-style output files for a merged tally: JSON array of [file name, text].
#[wasm_bindgen(js_name = srimOutputs)]
pub fn srim_outputs_js(config_json: &str, tally_json: &str) -> Result<String, JsError> {
    let cfg: simulation::SimConfig =
        serde_json::from_str(config_json).map_err(|e| JsError::new(&format!("Invalid simulation settings: {e}")))?;
    let t: tally::Tally = serde_json::from_str(tally_json).map_err(|e| JsError::new(&format!("Invalid tally: {e}")))?;
    Ok(serde_json::to_string(&srim_output::all(&cfg, &t)).unwrap())
}

/// Parses a SRIM `TRIM.IN`; returns {"config", "ions", "warnings"} as JSON.
#[wasm_bindgen(js_name = parseTrimIn)]
pub fn parse_trim_in_js(text: &str) -> Result<String, JsError> {
    let parsed = trim_in::parse(text).map_err(|e| JsError::new(&e.0))?;
    Ok(serde_json::to_string(&parsed).unwrap())
}

/// Writes simulation settings (JSON, as for `JsSimulation`) as a SRIM `TRIM.IN`.
#[wasm_bindgen(js_name = writeTrimIn)]
pub fn write_trim_in_js(config_json: &str, ions: f64) -> Result<String, JsError> {
    let cfg: simulation::SimConfig =
        serde_json::from_str(config_json).map_err(|e| JsError::new(&format!("Invalid simulation settings: {e}")))?;
    trim_in::write(&cfg, ions.max(1.0) as u64).map_err(|e| JsError::new(&e.0))
}

/// Atom fractions of a formula as [Z, fraction, Z, fraction, ...]; throws a
/// readable error for an invalid formula. Used for live input feedback.
#[wasm_bindgen(js_name = parseFormula)]
pub fn parse_formula_js(formula: &str) -> Result<Vec<f64>, JsError> {
    let counts = target::parse_formula(formula).map_err(|e| JsError::new(&e.0))?;
    let total: f64 = counts.iter().map(|(_, n)| n).sum();
    Ok(counts.iter().flat_map(|&(z, n)| [z as f64, n / total]).collect())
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
