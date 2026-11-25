//! Regression guard for the Monte Carlo engine (see validation/TRANSPORT_REPORT.md).

use opti_trim_engine::simulation::{DamageMode, LayerConfig, SimConfig, Simulation};

fn run(ion_z: u32, kev: f64, formula: &str, nm: f64, mode: DamageMode, ions: u64) -> opti_trim_engine::tally::Summary {
    let cfg = SimConfig {
        ion_z,
        ion_mass: None,
        energy_kev: kev,
        angle_deg: 0.0,
        layers: vec![LayerConfig { name: String::new(), thickness_nm: nm, formula: formula.into(), density: None, overrides: vec![] }],
        mode,
        seed: 2026,
        depth_bins: 50,
        trajectories: 0,
        lattice_binding_ev: 0.0,
        ion_cutoff_ev: 5.0,
    };
    Simulation::new(cfg).unwrap().run(0, ions).summary()
}

#[test]
fn proton_range_in_silicon_matches_nist() {
    // NIST PSTAR projected range of 100 keV protons in Si: 842.1 nm.
    let s = run(1, 100.0, "Si", 3000.0, DamageMode::Quick, 300);
    let diff = s.mean_depth_nm / 842.1 - 1.0;
    assert!(diff.abs() < 0.03, "mean depth {:.1} nm ({:+.1}%)", s.mean_depth_nm, diff * 100.0);
    assert!(s.energy_balance_error.abs() < 1e-9);
}

#[test]
fn nitrogen_in_sm2fe17_matches_srim() {
    // SRIM-2013 (validation/srim/cases.json): N 20 keV, 7°, Sm2Fe17 7.9 g/cm³ → 28.2 nm, 148 vacancies/ion.
    use opti_trim_engine::simulation::ElementOverride;
    let cfg = SimConfig {
        ion_z: 7,
        ion_mass: Some(14.003),
        energy_kev: 20.0,
        angle_deg: 7.0,
        layers: vec![LayerConfig {
            name: String::new(),
            thickness_nm: 500.0,
            formula: "Sm2Fe17".into(),
            density: Some(7.9),
            overrides: vec![
                ElementOverride { z: 62, displacement_ev: Some(25.0), surface_binding_ev: Some(2.16) },
                ElementOverride { z: 26, displacement_ev: Some(25.0), surface_binding_ev: Some(4.34) },
            ],
        }],
        mode: DamageMode::Quick,
        seed: 2013,
        depth_bins: 50,
        trajectories: 0,
        lattice_binding_ev: 3.0,
        ion_cutoff_ev: 5.0,
    };
    let s = Simulation::new(cfg).unwrap().run(0, 2000).summary();
    assert!((s.mean_depth_nm / 28.215 - 1.0).abs() < 0.05, "range {:.2} nm", s.mean_depth_nm);
    assert!((s.vacancies_per_ion / 148.12 - 1.0).abs() < 0.05, "vacancies {:.1}", s.vacancies_per_ion);
}

#[test]
fn argon_sputters_copper() {
    // Recorded 3.05 atoms/ion (20,000 ions) after the heavy-ion stopping
    // calibration; measured yields are roughly 2.5–3.5 (SRIM-2013 gives 4.0).
    let s = run(18, 1.0, "Cu", 20.0, DamageMode::Full, 400);
    assert!((2.4..3.6).contains(&s.sputter_yield), "yield {}", s.sputter_yield);
    assert!(s.energy_balance_error.abs() < 1e-9);
}
