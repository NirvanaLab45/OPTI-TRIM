//! Stopping and range tables (the engine behind the "Stopping / Range" calculator).
//!
//! Path length (CSDA range): R(E) = ∫₀ᴱ dE' / S(E'), with S the total stopping.
//!
//! Projected range: the mean penetration depth along the initial direction. The
//! mean cosine of the ion's direction decays through small-angle nuclear
//! scattering, at a rate per unit energy of
//!     φ(E) = Σᵢ xᵢ M2ᵢ S_n,i(E) / (2 M1 E S(E)),
//! so the projected range obeys dRp/dE = 1/S − φ Rp (Lindhard–Scharff–Schiøtt
//! first-order theory). The small-angle approximation underestimates deflection
//! when the target atoms are much heavier than the ion; validation/REPORT.md
//! shows the effect. Range straggling comes with the Monte Carlo engine (Phase 3).

use crate::electronic::light_ion::fitted_table;
use crate::electronic::table_for_ion;
use crate::elements;
use crate::stopping::stopping_in_element;
use crate::target::{EngineError, Material};

/// Lowest and highest energies a table may cover.
pub const MIN_ENERGY_KEV: f64 = 0.01;
pub const MAX_ENERGY_KEV_PER_U: f64 = 2_000_000.0;

/// Energy below which the range integral uses an analytic power-law tail (keV).
const INTEGRATION_START_KEV: f64 = 0.001;
const POINTS_PER_DECADE: f64 = 200.0;

#[derive(Debug, Clone)]
pub struct TableRow {
    pub energy_kev: f64,
    /// eV/(1e15 atoms/cm²)
    pub electronic: f64,
    /// eV/(1e15 atoms/cm²)
    pub nuclear: f64,
    /// Path length (CSDA range), cm
    pub path_length_cm: f64,
    /// Projected range, cm
    pub projected_range_cm: f64,
}

#[derive(Debug, Clone)]
pub struct StoppingTable {
    pub ion_z: u32,
    pub ion_mass_amu: f64,
    pub density_g_cm3: f64,
    pub atoms_per_cm3: f64,
    pub mean_mass_amu: f64,
    pub rows: Vec<TableRow>,
    /// Plain-language notes on the accuracy of this particular table.
    pub notes: Vec<String>,
}

/// "Nice" energies between `e_min` and `e_max` (keV): 1, 1.25, 1.5, … 9 per
/// decade, plus both end points.
pub fn energy_grid(e_min: f64, e_max: f64) -> Vec<f64> {
    const STEPS: [f64; 19] = [1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0, 8.0, 9.0];
    let mut grid = vec![e_min];
    let mut decade = 10f64.powf(e_min.log10().floor());
    'outer: loop {
        for s in STEPS {
            let e = s * decade;
            if e > e_max * (1.0 - 1e-9) {
                break 'outer;
            }
            if e > e_min * (1.0 + 1e-9) {
                grid.push(e);
            }
        }
        decade *= 10.0;
    }
    if e_max > e_min {
        grid.push(e_max);
    }
    grid
}

pub fn compute_table(z1: u32, m1: f64, material: &Material, e_min_kev: f64, e_max_kev: f64) -> Result<StoppingTable, EngineError> {
    if !(e_min_kev >= MIN_ENERGY_KEV) {
        return Err(EngineError(format!("The lowest energy must be at least {MIN_ENERGY_KEV} keV (10 eV).")));
    }
    if !(e_max_kev > e_min_kev) {
        return Err(EngineError("The highest energy must be above the lowest energy.".into()));
    }
    if e_max_kev / m1 > MAX_ENERGY_KEV_PER_U * (1.0 + 1e-9) {
        return Err(EngineError(format!(
            "The highest energy for this ion is {} keV (2 GeV per atomic mass unit).",
            format_sig(MAX_ENERGY_KEV_PER_U * m1)
        )));
    }

    let curve = range_curve(z1, m1, material, e_max_kev)?;
    let atoms_per_cm3 = material.atoms_per_cm3();
    let to_cm = 1e15 / atoms_per_cm3;
    let mut rows = Vec::new();
    for e in energy_grid(e_min_kev, e_max_kev) {
        let mut s = crate::stopping::Stopping { electronic: 0.0, nuclear: 0.0 };
        for &(z2, x) in &material.components {
            let c = stopping_in_element(z1, m1, z2, e)?;
            s.electronic += x * c.electronic;
            s.nuclear += x * c.nuclear;
        }
        rows.push(TableRow {
            energy_kev: e,
            electronic: s.electronic,
            nuclear: s.nuclear,
            path_length_cm: curve.path_at(e) * to_cm,
            projected_range_cm: curve.projected_at(e) * to_cm,
        });
    }

    Ok(StoppingTable {
        ion_z: z1,
        ion_mass_amu: m1,
        density_g_cm3: material.density_g_cm3,
        atoms_per_cm3,
        mean_mass_amu: material.mean_mass_amu(),
        rows,
        notes: accuracy_notes(z1, m1, material, e_min_kev, e_max_kev),
    })
}

/// Path length and projected range as functions of energy, in 1e15 atoms/cm²
/// (multiply by 1e15 / atoms-per-cm³ for cm).
pub struct RangeCurve {
    energies: Vec<f64>,
    path: Vec<f64>,
    proj: Vec<f64>,
}

impl RangeCurve {
    pub fn path_at(&self, e_kev: f64) -> f64 {
        log_interp(&self.energies, &self.path, e_kev)
    }
    pub fn projected_at(&self, e_kev: f64) -> f64 {
        log_interp(&self.energies, &self.proj, e_kev)
    }
}

/// Integrates the range equations from (near) zero up to `e_max_kev`.
pub fn range_curve(z1: u32, m1: f64, material: &Material, e_max_kev: f64) -> Result<RangeCurve, EngineError> {
    // Fine log-spaced integration grid from INTEGRATION_START_KEV to e_max.
    let lo = INTEGRATION_START_KEV;
    let n = ((e_max_kev / lo).log10() * POINTS_PER_DECADE).ceil() as usize + 1;
    let ratio = (e_max_kev / lo).powf(1.0 / (n - 1) as f64);
    let mut energies = Vec::with_capacity(n);
    let mut total = Vec::with_capacity(n);
    let mut phi = Vec::with_capacity(n); // φ(E) in 1/eV
    for i in 0..n {
        let e = if i == n - 1 { e_max_kev } else { lo * ratio.powi(i as i32) };
        let (s, deflect) = total_and_deflection(z1, m1, material, e)?;
        energies.push(e);
        total.push(s);
        phi.push(deflect / (e * 1000.0 * s));
    }

    // Power-law tail below the grid: S ∝ E^a ⇒ R = E/(S(1−a)), Rp = R(1−a)/(1−a+κ).
    let a = ((total[1] / total[0]).ln() / (energies[1] / energies[0]).ln()).clamp(0.0, 0.9);
    let kappa = phi[0] * energies[0] * 1000.0;
    let mut path = vec![0.0; n]; // 1e15 atoms/cm²
    let mut proj = vec![0.0; n];
    path[0] = energies[0] * 1000.0 / (total[0] * (1.0 - a));
    proj[0] = path[0] * (1.0 - a) / (1.0 - a + kappa);
    for i in 1..n {
        let de = (energies[i] - energies[i - 1]) * 1000.0; // eV
        let d_path = 0.5 * de * (1.0 / total[i] + 1.0 / total[i - 1]);
        let d_phi = 0.5 * de * (phi[i] + phi[i - 1]);
        path[i] = path[i - 1] + d_path;
        let decay = (-d_phi).exp();
        let gain = if d_phi > 1e-9 { d_path * (1.0 - decay) / d_phi } else { d_path };
        proj[i] = proj[i - 1] * decay + gain;
    }
    Ok(RangeCurve { energies, path, proj })
}

/// Total stopping per average atom and Σ xᵢ M2ᵢ S_n,i / (2 M1) at energy `e` (keV).
fn total_and_deflection(z1: u32, m1: f64, material: &Material, e: f64) -> Result<(f64, f64), EngineError> {
    let mut s_total = 0.0;
    let mut deflect = 0.0;
    for &(z2, x) in &material.components {
        let s = stopping_in_element(z1, m1, z2, e)?;
        let m2 = elements::by_z(z2).unwrap().mass_amu;
        s_total += x * s.total();
        deflect += x * m2 * s.nuclear / (2.0 * m1);
    }
    Ok((s_total, deflect))
}

/// Interpolates y(x) linearly in log–log space; `xs` ascending and positive.
fn log_interp(xs: &[f64], ys: &[f64], x: f64) -> f64 {
    let i = match xs.iter().position(|&v| v >= x) {
        Some(0) => return ys[0],
        Some(i) => i,
        None => return *ys.last().unwrap(),
    };
    let f = (x / xs[i - 1]).ln() / (xs[i] / xs[i - 1]).ln();
    (ys[i - 1].ln() + f * (ys[i].ln() - ys[i - 1].ln())).exp()
}

fn format_sig(x: f64) -> String {
    if x >= 1000.0 { format!("{:.0}", x) } else { format!("{:.3}", x) }
}

fn accuracy_notes(z1: u32, m1: f64, material: &Material, e_min_kev: f64, e_max_kev: f64) -> Vec<String> {
    let mut notes = Vec::new();
    if z1 > 2 {
        notes.push(
            "Electronic stopping for ions heavier than helium is scaled from protons with an effective-charge model and has not yet been checked against measurements.".into(),
        );
    }
    let fitted = fitted_table(table_for_ion(z1));
    let interpolated: Vec<&str> = material
        .components
        .iter()
        .filter(|(z, _)| !fitted.iter().any(|(fz, _)| fz == z))
        .map(|(z, _)| elements::by_z(*z).unwrap().symbol.as_str())
        .collect();
    if !interpolated.is_empty() && e_min_kev / m1 < 1000.0 {
        notes.push(format!(
            "No reference data for {} yet: its stopping is interpolated from neighboring elements. Below about 1 MeV/u expect errors of 10–30%.",
            interpolated.join(", ")
        ));
    }
    if material.components.len() > 1 && e_min_kev / m1 < 1000.0 {
        notes.push("Compound stopping is added up from its elements (Bragg's rule), ignoring chemical bonding. Below about 1 MeV/u this can be off by up to ~30%.".into());
    }
    if e_max_kev / m1 > 500_000.0 {
        notes.push("Above 500 MeV/u accuracy decreases: the density-effect correction is not yet modeled.".into());
    }
    notes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_is_nice_and_bounded() {
        let g = energy_grid(10.0, 100.0);
        assert_eq!(g.first(), Some(&10.0));
        assert_eq!(g.last(), Some(&100.0));
        assert!(g.contains(&12.5) && g.contains(&90.0));
        assert!(g.windows(2).all(|w| w[1] > w[0]));
        let g = energy_grid(3.3, 7.0);
        assert_eq!(g, vec![3.3, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0]);
    }

    #[test]
    fn ranges_increase_and_projected_is_shorter() {
        let si = Material::from_formula("Si", None).unwrap();
        let t = compute_table(1, 1.007276, &si, 1.0, 10_000.0).unwrap();
        assert!(t.rows.windows(2).all(|w| w[1].path_length_cm > w[0].path_length_cm));
        assert!(t.rows.iter().all(|r| r.projected_range_cm <= r.path_length_cm * 1.0001));
        assert!(t.notes.is_empty(), "{:?}", t.notes);
    }

    #[test]
    fn rejects_bad_ranges() {
        let si = Material::from_formula("Si", None).unwrap();
        assert!(compute_table(1, 1.0, &si, 0.001, 10.0).is_err());
        assert!(compute_table(1, 1.0, &si, 10.0, 5.0).is_err());
        assert!(compute_table(1, 1.0, &si, 10.0, 1e8).is_err());
    }
}
