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
fn argon_sputter_yields_near_reference() {
    // NPL reference yields for 1 keV Ar at normal incidence (validation/sputter).
    // Recorded 2026-11-24 with the low-velocity falloff: Si ×0.75, Cu ×1.53,
    // Au ×1.22 (validation/SPUTTER_REPORT.md). Guard: within ×0.55–×1.8.
    for (target, npl) in [("Si", 0.874), ("Cu", 2.605), ("Au", 3.032)] {
        let s = run(18, 1.0, target, 20.0, DamageMode::Full, 400);
        let ratio = s.sputter_yield / npl;
        assert!((0.55..1.8).contains(&ratio), "{target}: yield {:.2} = ×{ratio:.2} of NPL", s.sputter_yield);
        assert!(s.energy_balance_error.abs() < 1e-9);
    }
}
