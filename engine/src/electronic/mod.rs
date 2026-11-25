//! Electronic (inelastic) stopping of any ion in any element.
//!
//! - Hydrogen ions: fitted proton model ([`light_ion`]).
//! - Helium ions: separately fitted helium model ([`light_ion`]).
//! - Heavier ions: proton stopping at the same velocity × (Z1 ζ)², with ζ the
//!   Brandt–Kitagawa effective charge ([`effective_charge`]), times a per-ion
//!   correction fitted to measurements ([`heavy_ion`]).

pub mod effective_charge;
pub mod heavy_ion;
pub mod light_ion;

use crate::elements;
use effective_charge::heavy_ion_zeta;
use light_ion::{fitted_stopping, params_for, FitParams, LightIon};

/// Which fitted table an ion uses.
pub fn table_for_ion(z1: u32) -> LightIon {
    if z1 == 2 { LightIon::Helium } else { LightIon::Proton }
}

/// Electronic stopping, eV/(1e15 atoms/cm²), of ion (`z1`, mass `m1` u) at lab
/// energy `e_kev` in element `z2`.
pub fn electronic_stopping(z1: u32, m1: f64, z2: u32, e_kev: f64) -> f64 {
    electronic_stopping_with(z1, m1, z2, e_kev, &params_for(table_for_ion(z1), z2))
}

/// As [`electronic_stopping`] but with explicit fit parameters for the target
/// (proton parameters for z1 ≠ 2, helium parameters for z1 = 2). Used by
/// validation to test interpolated parameters.
pub fn electronic_stopping_with(z1: u32, m1: f64, z2: u32, e_kev: f64, params: &FitParams) -> f64 {
    let Some(target) = elements::by_z(z2) else { return f64::NAN };
    if e_kev <= 0.0 {
        return 0.0;
    }
    let t = e_kev / m1; // keV/u: equal-velocity scaling
    let z2f = z2 as f64;
    match z1 {
        1 => fitted_stopping(params, LightIon::Proton, z2f, target.mean_excitation_ev, t),
        2 => fitted_stopping(params, LightIon::Helium, z2f, target.mean_excitation_ev, t),
        _ => {
            let z1f = z1 as f64;
            let zeta = heavy_ion_zeta(z1f, z2f, t, heavy_ion::FERMI_VELOCITY);
            fitted_stopping(params, LightIon::Proton, z2f, target.mean_excitation_ev, t)
                * (z1f * zeta).powi(2)
                * heavy_ion::correction(z1, t)
        }
    }
}
