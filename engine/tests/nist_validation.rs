//! Regression guard: fails if accuracy against NIST PSTAR/ASTAR gets worse than
//! the levels recorded on 2026-11-24 (see validation/REPORT.md). The limits are
//! the measured values plus a small margin. Tighten them when the model improves.

#[path = "../examples/common/nist.rs"]
mod nist;
#[path = "../examples/common/validation.rs"]
mod validation;

/// (test key, max median RMS %, max worst RMS % per band: low, peak, high)
const LIMITS: &[(&str, f64, [f64; 3])] = &[
    ("proton_fit", 2.5, [3.5, 5.0, 5.0]),
    ("alpha_fit", 2.0, [2.5, 5.5, 3.5]),
    ("proton_loo", 8.0, [65.0, 35.0, 6.0]),
    ("alpha_loo", 12.5, [165.0, 30.0, 4.5]),
    ("proton_compound", 10.5, [30.0, 17.0, 4.0]),
    ("alpha_compound", 10.5, [20.0, 15.0, 4.0]),
    ("proton_path", 3.0, [17.0, 16.5, 4.5]),
    ("proton_projected", 3.5, [12.0, 15.0, 4.5]),
    ("alpha_path", 2.5, [19.5, 15.0, 4.0]),
    ("alpha_projected", 2.0, [17.5, 14.0, 4.0]),
    ("proton_nuclear", 8.5, [21.0, 1.0, 1.0]),
    ("alpha_nuclear", 3.5, [5.0, 6.0, 1.0]),
];

#[test]
fn accuracy_against_nist_has_not_regressed() {
    let sets = validation::run();
    let mut failures = Vec::new();
    for &(key, max_median, band_limits) in LIMITS {
        let set = sets.iter().find(|s| s.key == key).unwrap_or_else(|| panic!("missing test set {key}"));
        assert!(!set.results.is_empty(), "{key}: no materials compared");
        let median = set.median_rms();
        if median > max_median {
            failures.push(format!("{key}: median RMS {median:.2}% > {max_median}%"));
        }
        for (b, &limit) in band_limits.iter().enumerate() {
            let worst = set.worst_rms(Some(b));
            if worst > limit {
                failures.push(format!("{key}: band {} worst RMS {worst:.2}% > {limit}%", validation::BANDS[b].0));
            }
        }
    }
    assert!(failures.is_empty(), "Accuracy regressed:\n{}", failures.join("\n"));
}
