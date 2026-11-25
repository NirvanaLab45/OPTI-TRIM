//! Compares slow heavy-ion electronic stopping (engine vs Lindhard–Scharff)
//! with measurements, by velocity.
//!
//!     cargo run --release --example slow_ion_check -- measurements.csv

use opti_trim_engine::electronic::electronic_stopping;
use opti_trim_engine::stopping::default_ion_mass;

fn lindhard_scharff(z1: f64, z2: f64, t_kev_u: f64) -> f64 {
    opti_trim_engine::electronic::light_ion::lindhard_scharff_coefficient(z1, z2) * t_kev_u.sqrt()
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    if v.is_empty() { f64::NAN } else { v[v.len() / 2] }
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: slow_ion_check <measurements.csv>");
    let csv = std::fs::read_to_string(path).unwrap();
    let bands = [(0.0, 0.1), (0.1, 0.3), (0.3, 1.0), (1.0, 3.0), (3.0, 10.0), (10.0, 30.0)];
    // group: 0 = Z1 < 20, 1 = Z1 >= 20; per band: (engine/measured, LS/measured)
    let mut acc = vec![vec![(Vec::new(), Vec::new()); bands.len()]; 2];
    for line in csv.lines().skip(1) {
        let f: Vec<&str> = line.split(',').collect();
        let (z1, z2): (u32, u32) = (f[0].parse().unwrap(), f[2].parse().unwrap());
        let (t, s): (f64, f64) = (f[4].parse().unwrap(), f[5].parse().unwrap());
        let Some(b) = bands.iter().position(|(lo, hi)| t >= *lo && t < *hi) else { continue };
        let m1 = default_ion_mass(z1).unwrap();
        let eng = electronic_stopping(z1, m1, z2, t * m1);
        let ls = lindhard_scharff(z1 as f64, z2 as f64, t);
        let g = usize::from(z1 >= 20);
        acc[g][b].0.push((eng / s).ln());
        acc[g][b].1.push((ls / s).ln());
    }
    println!("Self-ions (cascade recoils), engine / Lindhard-Scharff:");
    println!("  ion      0.001 keV/u   0.01   0.1   1");
    for z in [4u32, 6, 13, 14, 29, 47, 74, 79] {
        let m = default_ion_mass(z).unwrap();
        let r: Vec<String> = [0.001, 0.01, 0.1, 1.0]
            .iter()
            .map(|&t| format!("{:>6.2}", electronic_stopping(z, m, z, t * m) / lindhard_scharff(z as f64, z as f64, t)))
            .collect();
        println!("  Z={z:<3}   {}", r.join("  "));
    }
    for (g, name) in ["Z1 < 20", "Z1 >= 20"].iter().enumerate() {
        println!("{name}: median ratio to measurement (n)");
        println!("  keV/u        engine   Lindhard-Scharff");
        for (b, (lo, hi)) in bands.iter().enumerate() {
            let (e, l) = &acc[g][b];
            println!("  {lo:>4}-{hi:<5}  {:>6.2}   {:>6.2}   ({})", median(e.clone()).exp(), median(l.clone()).exp(), e.len());
        }
    }
}
