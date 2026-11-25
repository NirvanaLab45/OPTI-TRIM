//! Compares the engine against NIST PSTAR/ASTAR. Shared by the `validate`
//! example (writes validation/REPORT.md) and the `nist_validation` test.
//! Expects `crate::nist` to be the module in `common/nist.rs`.
#![allow(dead_code)]

use crate::nist;
use opti_trim_engine::constants::{ALPHA_MASS_AMU, PROTON_MASS_AMU};
use opti_trim_engine::electronic::electronic_stopping_with;
use opti_trim_engine::electronic::light_ion::{interpolate_params, interpolation_pool, params_for, LightIon};
use opti_trim_engine::elements;
use opti_trim_engine::stopping::{stopping_in_element, stopping_in_material};
use opti_trim_engine::target::Material;
use opti_trim_engine::units::to_mev_cm2_per_g;

/// Energy bands, in keV per atomic mass unit.
pub const BANDS: [(&str, f64, f64); 3] = [
    ("Low (< 25 keV/u)", 0.0, 25.0),
    ("Peak (25 keV/u – 1 MeV/u)", 25.0, 1_000.0),
    ("High (1 – 500 MeV/u)", 1_000.0, 500_000.0),
];

#[derive(Clone, Copy, Debug)]
pub struct Stats {
    pub rms: f64,
    pub max: f64,
}

fn stats(errs: &[f64]) -> Option<Stats> {
    if errs.is_empty() {
        return None;
    }
    let rms = (errs.iter().map(|e| e * e).sum::<f64>() / errs.len() as f64).sqrt();
    let max = errs.iter().fold(0.0f64, |m, e| m.max(e.abs()));
    Some(Stats { rms, max })
}

pub struct MaterialResult {
    pub name: String,
    pub bands: [Option<Stats>; 3],
    pub all: Stats,
}

pub struct Set {
    pub key: &'static str,
    pub title: &'static str,
    pub what: &'static str,
    pub results: Vec<MaterialResult>,
}

impl Set {
    /// Worst RMS (%) across materials within band `b` (None = all energies).
    pub fn worst_rms(&self, b: Option<usize>) -> f64 {
        self.results.iter().filter_map(|r| match b { Some(i) => r.bands[i], None => Some(r.all) }).fold(0.0, |m, s| m.max(s.rms))
    }
    /// Median RMS (%) across materials, all energies.
    pub fn median_rms(&self) -> f64 {
        let mut v: Vec<f64> = self.results.iter().map(|r| r.all.rms).collect();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        if v.is_empty() { 0.0 } else { v[v.len() / 2] }
    }
}

/// Compares `model(e_kev) -> MeV cm²/g` with `reference` column for one table.
fn compare(
    name: &str,
    table: &nist::Table,
    ion_mass: f64,
    reference: impl Fn(&nist::Row) -> f64,
    model: impl Fn(f64) -> f64,
) -> Option<MaterialResult> {
    let mut by_band: [Vec<f64>; 3] = Default::default();
    let mut all = Vec::new();
    for row in &table.rows {
        let e_kev = row.energy_mev * 1000.0;
        let t = e_kev / ion_mass;
        let r = reference(row);
        if t > BANDS[2].2 || r <= 0.0 {
            continue;
        }
        let err = (model(e_kev) / r - 1.0) * 100.0;
        if let Some(i) = BANDS.iter().position(|b| t >= b.1 && t < b.2) {
            by_band[i].push(err);
        }
        all.push(err);
    }
    Some(MaterialResult {
        name: name.to_string(),
        bands: [stats(&by_band[0]), stats(&by_band[1]), stats(&by_band[2])],
        all: stats(&all)?,
    })
}

fn element_tables(prog: &str) -> Vec<(u32, nist::Table)> {
    nist::load(prog).into_iter().filter_map(|t| nist::element_z(&t.matno).map(|z| (z, t))).collect()
}

fn compound_tables(prog: &str) -> Vec<((&'static str, f64), nist::Table)> {
    nist::load(prog).into_iter().filter_map(|t| nist::compound(&t.matno).map(|c| (c, t))).collect()
}

pub fn run() -> Vec<Set> {
    let pstar = element_tables("pstar");
    let astar = element_tables("astar");
    let mut sets = Vec::new();

    let label = |z: u32| {
        let e = elements::by_z(z).unwrap();
        format!("{} ({})", e.name, e.symbol)
    };

    // 1–4. Light ions in elements: fit quality and leave-one-out, for protons and helium.
    for (tables, ion, z1, mass, name) in [
        (&pstar, LightIon::Proton, 1u32, PROTON_MASS_AMU, "Protons"),
        (&astar, LightIon::Helium, 2, ALPHA_MASS_AMU, "Alpha particles"),
    ] {
        let (fit_key, loo_key) = match ion {
            LightIon::Proton => ("proton_fit", "proton_loo"),
            LightIon::Helium => ("alpha_fit", "alpha_loo"),
        };
        let fit_title: &'static str = Box::leak(format!("{name} in elements: fit quality").into_boxed_str());
        let loo_title: &'static str = Box::leak(format!("{name} in elements: leave-one-out prediction").into_boxed_str());
        sets.push(Set {
            key: fit_key,
            title: fit_title,
            what: "Same NIST data the parameters were fitted to. Shows how well the model's shape can match reality; not an independent test.",
            results: tables
                .iter()
                .filter_map(|(z, t)| {
                    let m = elements::by_z(*z).unwrap().mass_amu;
                    let p = params_for(ion, *z);
                    compare(&label(*z), t, mass, |r| r.electronic, |e| {
                        to_mev_cm2_per_g(electronic_stopping_with(z1, mass, *z, e, &p), m)
                    })
                })
                .collect(),
        });
        sets.push(Set {
            key: loo_key,
            title: loo_title,
            what: "Each element's own fit is removed and its parameters are interpolated from its neighbors, exactly as for the ~67 elements NIST does not cover. Estimates accuracy for those elements.",
            results: tables
                .iter()
                .filter_map(|(z, t)| {
                    let m = elements::by_z(*z).unwrap().mass_amu;
                    let p = interpolate_params(ion, &interpolation_pool(ion, Some(*z)), *z);
                    compare(&label(*z), t, mass, |r| r.electronic, |e| {
                        to_mev_cm2_per_g(electronic_stopping_with(z1, mass, *z, e, &p), m)
                    })
                })
                .collect(),
        });
    }

    // 4. Compounds via Bragg's rule.
    for (prog, key, title, z1, mass) in [
        ("pstar", "proton_compound", "Protons in compounds (Bragg's rule)", 1u32, PROTON_MASS_AMU),
        ("astar", "alpha_compound", "Alpha particles in compounds (Bragg's rule)", 2, ALPHA_MASS_AMU),
    ] {
        sets.push(Set {
            key,
            title,
            what: "Independent: compound stopping built from element stopping by Bragg's additivity rule, with no chemical-bonding correction.",
            results: compound_tables(prog)
                .iter()
                .filter_map(|((formula, density), t)| {
                    let mat = Material::from_formula(formula, Some(*density)).unwrap();
                    let m = mat.mean_mass_amu();
                    compare(&format!("{} ({formula})", t.name), t, mass, |r| r.electronic, |e| {
                        to_mev_cm2_per_g(stopping_in_material(z1, mass, &mat, e).unwrap().electronic, m)
                    })
                })
                .collect(),
        });
    }

    // 5. Nuclear stopping (ZBL universal) vs NIST, where nuclear stopping is at least 1% of total.
    for (tables, key, title, z1, mass) in [
        (&pstar, "proton_nuclear", "Nuclear stopping, protons", 1u32, PROTON_MASS_AMU),
        (&astar, "alpha_nuclear", "Nuclear stopping, alpha particles", 2, ALPHA_MASS_AMU),
    ] {
        sets.push(Set {
            key,
            title,
            what: "Independent: ZBL universal nuclear stopping vs NIST's nuclear column, at energies where nuclear stopping is at least 1% of the total.",
            results: tables
                .iter()
                .filter_map(|(z, t)| {
                    let m = elements::by_z(*z).unwrap().mass_amu;
                    compare(
                        &label(*z),
                        t,
                        mass,
                        |r| if r.nuclear >= 0.01 * (r.nuclear + r.electronic) { r.nuclear } else { 0.0 },
                        |e| to_mev_cm2_per_g(stopping_in_element(z1, mass, *z, e).unwrap().nuclear, m),
                    )
                })
                .collect(),
        });
    }

    sets
}
