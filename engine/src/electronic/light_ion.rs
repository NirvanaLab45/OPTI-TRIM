//! Electronic stopping of light ions (protons and helium) in elements.
//!
//! Model: the Biersack–Varelas interpolation 1/S = 1/S_low + 1/S_high, with
//!   S_low  = a1 · T^a5                            (velocity-proportional regime)
//!   S_high = k · K z² Z2/β² · [ln(1 + a3/T + 2 m_e c² β²γ² / I) − β²]
//! where T is energy per mass (keV/u), z the ion charge and I the target's mean
//! excitation energy. S_high tends to the relativistic Bethe formula at high
//! energy; the a3/T term keeps it finite near the stopping maximum.
//!
//! a1, a5, a3, k are fitted per target element, separately for protons (NIST
//! PSTAR) and helium (NIST ASTAR), by `examples/fit_electronic.rs`. Elements NIST
//! does not cover are interpolated from their neighbors.

use crate::constants::{AMU_REST_ENERGY_KEV, BETHE_K_PER_ATOM, ELECTRON_REST_ENERGY_EV};
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LightIon {
    Proton,
    Helium,
}

impl LightIon {
    /// Ion charge squared, z².
    pub fn z_sq(self) -> f64 {
        match self {
            LightIon::Proton => 1.0,
            LightIon::Helium => 4.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FitParams {
    pub a1: f64,
    pub a5: f64,
    pub a3: f64,
    pub k: f64,
}

/// Lindhard–Scharff constant: 8π e² a₀ / sqrt(T₀) in eV/(1e15 atoms/cm²) per
/// sqrt(keV/u), where T₀ = ½ u v₀² = 24.80 keV/u is the energy per mass at the
/// Bohr velocity. (8π · 14.39964 eV·Å · 0.529177 Å = 19.151 eV/(1e15 atoms/cm²),
/// divided by sqrt(24.80).)
///
/// Note: the often-quoted 1.212 belongs to a different energy unit; using it
/// with T in keV/u underestimates by √10. It was used here until 2026-11-24,
/// which only affected diagnostics: in the engine the constant cancels in the
/// interpolation of fitted parameters.
pub const LINDHARD_SCHARFF_CONSTANT: f64 = 3.8457;

/// Lindhard–Scharff low-energy stopping coefficient for ion `z1` in `z2`:
/// S = c · sqrt(T), with T in keV/u and S in eV/(1e15 atoms/cm²).
pub fn lindhard_scharff_coefficient(z1: f64, z2: f64) -> f64 {
    LINDHARD_SCHARFF_CONSTANT * z1.powf(7.0 / 6.0) * z2 / (z1.powf(2.0 / 3.0) + z2.powf(2.0 / 3.0)).powf(1.5)
}

impl FitParams {
    /// Physics-only starting point: Lindhard–Scharff low-energy stopping, plain Bethe.
    pub fn physics_default(ion: LightIon, z2: f64) -> Self {
        let z1 = match ion {
            LightIon::Proton => 1.0,
            LightIon::Helium => 2.0,
        };
        FitParams { a1: lindhard_scharff_coefficient(z1, z2), a5: 0.5, a3: 100.0, k: 1.0 }
    }
}

/// (β², β²γ²) for a particle with kinetic energy `t_kev_u` per atomic mass unit.
pub fn beta2_and_beta2gamma2(t_kev_u: f64) -> (f64, f64) {
    let gamma = 1.0 + t_kev_u / AMU_REST_ENERGY_KEV;
    let g2 = gamma * gamma;
    (1.0 - 1.0 / g2, g2 - 1.0)
}

/// Electronic stopping, eV/(1e15 atoms/cm²), for explicit parameters.
pub fn fitted_stopping(p: &FitParams, ion: LightIon, z2: f64, i_ev: f64, t_kev_u: f64) -> f64 {
    if t_kev_u <= 0.0 {
        return 0.0;
    }
    let s_low = p.a1 * t_kev_u.powf(p.a5);
    let (b2, bg2) = beta2_and_beta2gamma2(t_kev_u);
    let log_term = (1.0 + p.a3 / t_kev_u + 2.0 * ELECTRON_REST_ENERGY_EV * bg2 / i_ev).ln() - b2;
    let s_high = p.k * BETHE_K_PER_ATOM * ion.z_sq() * z2 / b2 * log_term;
    if s_high <= 0.0 {
        return s_low;
    }
    1.0 / (1.0 / s_low + 1.0 / s_high)
}

const PROTON_CSV: &str = include_str!("../../../data/proton_electronic_fit.csv");
const HELIUM_CSV: &str = include_str!("../../../data/helium_electronic_fit.csv");

fn parse_table(csv: &str) -> Vec<(u32, FitParams)> {
    let mut rows: Vec<(u32, FitParams)> = csv
        .lines()
        .skip(1)
        .filter(|l| !l.trim().is_empty())
        .map(|line| {
            let f: Vec<&str> = line.trim().split(',').collect();
            let num = |i: usize| -> f64 { f[i].parse().expect("bad number in electronic fit table") };
            (
                f[0].parse().expect("bad Z2 in electronic fit table"),
                FitParams { a1: num(1), a5: num(2), a3: num(3), k: num(4) },
            )
        })
        .collect();
    rows.sort_by_key(|r| r.0);
    rows
}

/// Fitted parameters for `ion`, sorted by Z2. Empty until the fit tool has run.
pub fn fitted_table(ion: LightIon) -> &'static [(u32, FitParams)] {
    static PROTON: OnceLock<Vec<(u32, FitParams)>> = OnceLock::new();
    static HELIUM: OnceLock<Vec<(u32, FitParams)>> = OnceLock::new();
    match ion {
        LightIon::Proton => PROTON.get_or_init(|| parse_table(PROTON_CSV)),
        LightIon::Helium => HELIUM.get_or_init(|| parse_table(HELIUM_CSV)),
    }
}

/// Parameters for `z2` from `table`: exact match, else interpolation between the
/// nearest fitted neighbors, else the nearest fitted element, else physics defaults.
///
/// a1 is interpolated as its ratio to the Lindhard–Scharff baseline, so the
/// smooth Z2 trend comes from physics and only the correction is interpolated.
/// a3 is interpolated geometrically; a5 and k linearly.
pub fn interpolate_params(ion: LightIon, table: &[(u32, FitParams)], z2: u32) -> FitParams {
    if let Some((_, p)) = table.iter().find(|(z, _)| *z == z2) {
        return *p;
    }
    let base = |z: u32| FitParams::physics_default(ion, z as f64).a1;
    let below = table.iter().rev().find(|(z, _)| *z < z2);
    let above = table.iter().find(|(z, _)| *z > z2);
    let (pa, za, pb, zb, w) = match (below, above) {
        (Some((za, pa)), Some((zb, pb))) => (pa, *za, pb, *zb, (z2 - za) as f64 / (zb - za) as f64),
        (Some((z, p)), None) | (None, Some((z, p))) => (p, *z, p, *z, 0.0),
        (None, None) => return FitParams::physics_default(ion, z2 as f64),
    };
    let lerp = |a: f64, b: f64| a + w * (b - a);
    let glerp = |a: f64, b: f64| (a.ln() + w * (b.ln() - a.ln())).exp();
    FitParams {
        a1: base(z2) * glerp(pa.a1 / base(za), pb.a1 / base(zb)),
        a5: lerp(pa.a5, pb.a5),
        a3: glerp(pa.a3, pb.a3),
        k: lerp(pa.k, pb.k),
    }
}

/// The fitted entries usable for interpolating to `z2`, without `exclude`
/// (used by leave-one-out validation).
///
/// Tried and rejected (2026-11-24): interpolating solids only from solids and
/// gases only from gases. It made proton leave-one-out errors worse overall.
pub fn interpolation_pool(ion: LightIon, exclude: Option<u32>) -> Vec<(u32, FitParams)> {
    fitted_table(ion).iter().copied().filter(|(z, _)| Some(*z) != exclude).collect()
}

/// Parameters the engine uses for `ion` in target element `z2`.
pub fn params_for(ion: LightIon, z2: u32) -> FitParams {
    interpolate_params(ion, fitted_table(ion), z2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_and_edge_interpolation() {
        let a = FitParams { a1: 1.0, a5: 0.4, a3: 10.0, k: 1.0 };
        let b = FitParams { a1: 4.0, a5: 0.6, a3: 1000.0, k: 1.2 };
        let t = [(10, a), (20, b)];
        assert_eq!(interpolate_params(LightIon::Proton, &t, 10), a);
        let mid = interpolate_params(LightIon::Proton, &t, 15);
        assert!((mid.a5 - 0.5).abs() < 1e-12 && (mid.k - 1.1).abs() < 1e-12);
        assert!((mid.a3 - 100.0).abs() < 1e-9);
        // Beyond the table: nearest element's correction, applied to the new baseline.
        let far = interpolate_params(LightIon::Proton, &t, 30);
        assert!((far.a5 - b.a5).abs() < 1e-12 && (far.a3 / b.a3 - 1.0).abs() < 1e-12 && (far.k - b.k).abs() < 1e-12);
    }

    #[test]
    fn tends_to_bethe_at_high_energy() {
        // 100 MeV/u protons in Al: plain Bethe ≈ 0.2535 eV/(1e15 atoms/cm²); helium is 4×.
        let p = FitParams { a1: 1e6, a5: 0.45, a3: 0.0, k: 1.0 };
        let sp = fitted_stopping(&p, LightIon::Proton, 13.0, 166.0, 100_000.0);
        assert!((sp / 0.2535 - 1.0).abs() < 0.01, "{sp}");
        let sh = fitted_stopping(&p, LightIon::Helium, 13.0, 166.0, 100_000.0);
        assert!((sh / sp - 4.0).abs() < 0.01);
    }
}
