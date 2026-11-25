//! Regression guard for heavy-ion electronic stopping, checked against SRIM-2013
//! SR Module tables (validation/srim/sr_module_heavy_ions.csv). The engine's
//! corrections are fitted to IAEA measurements, not to these tables, so this is
//! an independent check. Recorded 2026-11-24: 14.9% RMS overall (32.2% before
//! the calibration).

use opti_trim_engine::electronic::electronic_stopping;
use opti_trim_engine::stopping::default_ion_mass;

#[test]
fn heavy_ion_stopping_close_to_srim() {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../validation/srim/sr_module_heavy_ions.csv");
    let csv = std::fs::read_to_string(path).unwrap();
    let mut all = Vec::new();
    let mut fast = Vec::new();
    for line in csv.lines().skip(1) {
        let f: Vec<f64> = line.split(',').map(|x| x.parse().unwrap()).collect();
        let (z1, z2, e, t, se) = (f[0] as u32, f[1] as u32, f[2], f[3], f[4]);
        let r = (electronic_stopping(z1, default_ion_mass(z1).unwrap(), z2, e) / se).ln();
        all.push(r);
        if t >= 100.0 {
            fast.push(r);
        }
    }
    let rms = |v: &[f64]| (v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64).sqrt();
    assert!(all.len() > 3000);
    assert!(rms(&all) < 0.165, "overall RMS {:.1}%", rms(&all) * 100.0);
    assert!(rms(&fast) < 0.09, "RMS at >= 100 keV/u {:.1}%", rms(&fast) * 100.0);
}
