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

/// Below this velocity (keV/u), slower than any stopping measurement in the
/// IAEA database used for calibration, electronic stopping falls as
/// T^LOW_VELOCITY_EXPONENT from its value here instead of the ~T^0.5
/// (velocity-proportional) extrapolation.
pub const LOW_VELOCITY_T: f64 = 0.05;

/// Exponent of the low-velocity falloff (1.0 = proportional to v²). Very slow
/// atoms are known to lose less energy to electrons than velocity-proportional
/// friction predicts (d-electrons in metals stop contributing; band-gap
/// thresholds in insulators). The value was chosen against measured sputter
/// yields (validation/SPUTTER_REPORT.md), which depend on how much energy slow
/// cascade atoms lose to electrons: 0.5 gave 0.63× measured yields on average
/// with 62% scatter; 0.9–1.2 gave 1.00–1.08× with 36–38%. It affects only
/// ions from lithium up (Z1 ≥ 3) below 0.05 keV/u (for example Au below 10 keV,
/// Si below 1.4 keV). Hydrogen and helium keep the fitted NIST behavior:
/// applying it to them lengthened low-energy proton path lengths by up to 50%
/// against NIST, and sputtering says nothing about them.
pub const LOW_VELOCITY_EXPONENT: f64 = 1.0;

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
    let calibrated = |t: f64| calibrated_stopping(z1, z2, t, target.mean_excitation_ev, params);
    if z1 >= 3 && t < LOW_VELOCITY_T {
        return calibrated(LOW_VELOCITY_T) * (t / LOW_VELOCITY_T).powf(LOW_VELOCITY_EXPONENT);
    }
    calibrated(t)
}

/// The calibrated model at velocity `t_kev_u`, without the low-velocity falloff.
fn calibrated_stopping(z1: u32, z2: u32, t_kev_u: f64, i_ev: f64, params: &FitParams) -> f64 {
    let z2f = z2 as f64;
    match z1 {
        1 => fitted_stopping(params, LightIon::Proton, z2f, i_ev, t_kev_u),
        2 => fitted_stopping(params, LightIon::Helium, z2f, i_ev, t_kev_u),
        _ => {
            let z1f = z1 as f64;
            let zeta = heavy_ion_zeta(z1f, z2f, t_kev_u, heavy_ion::FERMI_VELOCITY);
            fitted_stopping(params, LightIon::Proton, z2f, i_ev, t_kev_u) * (z1f * zeta).powi(2) * heavy_ion::correction(z1, t_kev_u)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn low_velocity_falloff_is_continuous_and_heavy_only() {
        let m = 28.0855;
        let at = |t: f64| electronic_stopping(14, m, 14, t * m);
        // Continuous at the threshold, ∝ T below it.
        let edge = at(LOW_VELOCITY_T);
        assert!((at(LOW_VELOCITY_T * (1.0 - 1e-12)) / edge - 1.0).abs() < 1e-6);
        assert!((at(LOW_VELOCITY_T / 10.0) / edge - 0.1).abs() < 1e-9);
        // Values right at the threshold after a mass round trip must not recurse.
        assert!(electronic_stopping(5, 11.009, 14, LOW_VELOCITY_T * 11.009).is_finite());
        // Hydrogen keeps its fitted velocity dependence.
        let h = |t: f64| electronic_stopping(1, 1.007, 14, t * 1.007);
        assert!(h(LOW_VELOCITY_T / 10.0) / h(LOW_VELOCITY_T) > 0.2);
    }
}
