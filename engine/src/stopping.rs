//! Top-level stopping-power API.

use crate::electronic::electronic_stopping;
use crate::elements;
use crate::nuclear::nuclear_stopping;
use crate::target::{EngineError, Material};

/// Stopping cross-sections in eV/(1e15 atoms/cm²).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stopping {
    pub electronic: f64,
    pub nuclear: f64,
}

impl Stopping {
    pub fn total(&self) -> f64 {
        self.electronic + self.nuclear
    }
}

/// Default ion mass (u) for element `z1`. Uses the natural mean atomic mass for
/// now; SRIM defaults to the most abundant isotope (planned for Phase 2).
pub fn default_ion_mass(z1: u32) -> Option<f64> {
    elements::by_z(z1).map(|e| e.mass_amu)
}

/// Stopping of ion (`z1`, `m1` u) with lab energy `e_kev` in element `z2`.
pub fn stopping_in_element(z1: u32, m1: f64, z2: u32, e_kev: f64) -> Result<Stopping, EngineError> {
    check_ion(z1, m1, e_kev)?;
    let target = elements::by_z(z2).ok_or_else(|| EngineError(format!("Target Z = {z2} is outside 1–92.")))?;
    Ok(Stopping {
        electronic: electronic_stopping(z1, m1, z2, e_kev),
        nuclear: nuclear_stopping(z1 as f64, m1, z2 as f64, target.mass_amu, e_kev),
    })
}

/// Stopping in a material, per average target atom, combining elements with
/// Bragg's additivity rule (no chemical-bonding correction yet).
pub fn stopping_in_material(z1: u32, m1: f64, material: &Material, e_kev: f64) -> Result<Stopping, EngineError> {
    let mut sum = Stopping { electronic: 0.0, nuclear: 0.0 };
    for &(z2, fraction) in &material.components {
        let s = stopping_in_element(z1, m1, z2, e_kev)?;
        sum.electronic += fraction * s.electronic;
        sum.nuclear += fraction * s.nuclear;
    }
    Ok(sum)
}

fn check_ion(z1: u32, m1: f64, e_kev: f64) -> Result<(), EngineError> {
    if elements::by_z(z1).is_none() {
        return Err(EngineError(format!("Ion Z = {z1} is outside 1–92.")));
    }
    if !(m1 > 0.0 && m1.is_finite()) {
        return Err(EngineError("Ion mass must be a positive number.".into()));
    }
    if !(e_kev >= 0.0 && e_kev.is_finite()) {
        return Err(EngineError("Energy must be zero or positive.".into()));
    }
    Ok(())
}
