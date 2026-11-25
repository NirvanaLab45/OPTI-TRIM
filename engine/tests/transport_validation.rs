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
fn argon_sputters_copper() {
    // Recorded 2.12 atoms/ion (2000 ions); experiments give roughly 2–3.
    let s = run(18, 1.0, "Cu", 20.0, DamageMode::Full, 400);
    assert!((1.6..2.7).contains(&s.sputter_yield), "yield {}", s.sputter_yield);
    assert!(s.energy_balance_error.abs() < 1e-9);
}
