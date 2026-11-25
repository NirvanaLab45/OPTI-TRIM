//! Empirical corrections to heavy-ion (Z1 ≥ 3) electronic stopping.
//!
//! The effective-charge model (proton stopping × (Z1 ζ)²) is smooth in Z1, but
//! measured stopping of slow ions oscillates with the ion's atomic number (its
//! electron shell structure). Each ion gets a correction factor at five
//! reference velocities, fitted to measurements in the IAEA stopping-power
//! database (`examples/fit_heavy_ion.rs`, data in `data/heavy_ion_corrections.csv`).
//! Between the reference velocities the correction is interpolated in ln T; it
//! fades to none at 20 MeV/u. Ions without measurements are interpolated
//! between the nearest fitted ions.

use std::sync::OnceLock;

/// Fermi velocity (Bohr units) used in the effective-charge model, fitted to the
/// same measurements as a single global value.
pub const FERMI_VELOCITY: f64 = 1.54;

/// Reference velocities (keV/u) at which corrections are tabulated.
pub const BAND_T: [f64; 5] = [1.5, 11.0, 50.0, 224.0, 2000.0];
/// Velocity (keV/u) above which no correction is applied.
pub const FADE_END_T: f64 = 20_000.0;

/// ln(correction factor) at each reference velocity, for one ion.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Correction {
    pub z1: u32,
    pub ln_factor: [f64; 5],
}

const CSV: &str = include_str!("../../../data/heavy_ion_corrections.csv");

/// Fitted corrections, sorted by Z1. Empty until the fit tool has been run.
pub fn table() -> &'static [Correction] {
    static TABLE: OnceLock<Vec<Correction>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut rows: Vec<Correction> = CSV
            .lines()
            .skip(1)
            .filter(|l| !l.trim().is_empty())
            .map(|line| {
                let f: Vec<&str> = line.trim().split(',').collect();
                let mut ln_factor = [0.0; 5];
                for (i, v) in ln_factor.iter_mut().enumerate() {
                    *v = f[1 + i].parse().expect("bad number in heavy_ion_corrections.csv");
                }
                Correction { z1: f[0].parse().expect("bad Z1 in heavy_ion_corrections.csv"), ln_factor }
            })
            .collect();
        rows.sort_by_key(|r| r.z1);
        rows
    })
}

/// Correction values for `z1` from `table`: exact, or linear in Z1 between the
/// nearest fitted ions, or the nearest one at the ends.
pub fn ln_factors_for(table: &[Correction], z1: u32) -> [f64; 5] {
    if let Some(c) = table.iter().find(|c| c.z1 == z1) {
        return c.ln_factor;
    }
    let below = table.iter().rev().find(|c| c.z1 < z1);
    let above = table.iter().find(|c| c.z1 > z1);
    match (below, above) {
        (Some(a), Some(b)) => {
            let w = (z1 - a.z1) as f64 / (b.z1 - a.z1) as f64;
            std::array::from_fn(|i| a.ln_factor[i] + w * (b.ln_factor[i] - a.ln_factor[i]))
        }
        (Some(c), None) | (None, Some(c)) => c.ln_factor,
        (None, None) => [0.0; 5],
    }
}

/// ln(correction) at velocity `t_kev_u` given the five reference values.
pub fn interpolate_ln(ln_factor: &[f64; 5], t_kev_u: f64) -> f64 {
    if t_kev_u <= BAND_T[0] {
        return ln_factor[0];
    }
    if t_kev_u >= FADE_END_T {
        return 0.0;
    }
    let lt = t_kev_u.ln();
    for k in 0..4 {
        if t_kev_u <= BAND_T[k + 1] {
            let w = (lt - BAND_T[k].ln()) / (BAND_T[k + 1].ln() - BAND_T[k].ln());
            return ln_factor[k] + w * (ln_factor[k + 1] - ln_factor[k]);
        }
    }
    let w = (lt - BAND_T[4].ln()) / (FADE_END_T.ln() - BAND_T[4].ln());
    ln_factor[4] * (1.0 - w)
}

/// Multiplicative correction for ion `z1` at velocity `t_kev_u` (keV/u).
pub fn correction(z1: u32, t_kev_u: f64) -> f64 {
    interpolate_ln(&ln_factors_for(table(), z1), t_kev_u).exp()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interpolation_and_fade() {
        let d = [0.4, 0.2, 0.0, -0.2, -0.1];
        assert_eq!(interpolate_ln(&d, 0.1), 0.4);
        assert!((interpolate_ln(&d, 11.0) - 0.2).abs() < 1e-12);
        assert!((interpolate_ln(&d, 2000.0) + 0.1).abs() < 1e-12);
        assert_eq!(interpolate_ln(&d, 1e6), 0.0);
        let mid = interpolate_ln(&d, (11.0f64 * 50.0).sqrt());
        assert!((mid - 0.1).abs() < 1e-9);
    }

    #[test]
    fn neighbor_interpolation() {
        let t = [Correction { z1: 10, ln_factor: [0.0; 5] }, Correction { z1: 20, ln_factor: [1.0; 5] }];
        assert_eq!(ln_factors_for(&t, 15), [0.5; 5]);
        assert_eq!(ln_factors_for(&t, 30), [1.0; 5]);
        assert_eq!(ln_factors_for(&[], 30), [0.0; 5]);
    }
}
