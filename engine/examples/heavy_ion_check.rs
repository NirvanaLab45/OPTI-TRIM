//! Compares heavy-ion electronic stopping with a reference CSV
//! (ion_z,target_z,energy_kev,kev_per_u,electronic,nuclear; eV/(1e15 atoms/cm²))
//! and tests how much a per-target Fermi velocity explains.
//!
//!     cargo run --release --example heavy_ion_check -- reference.csv

use opti_trim_engine::electronic::effective_charge::heavy_ion_zeta;
use opti_trim_engine::electronic::light_ion::{fitted_stopping, params_for, LightIon};
use opti_trim_engine::elements;
use opti_trim_engine::stopping::default_ion_mass;
use std::collections::BTreeMap;

struct Point {
    z1: u32,
    t: f64,
    sp: f64, // proton stopping at the same velocity
    reference: f64,
}

fn model(p: &Point, z2: u32, vf: f64) -> f64 {
    let z1 = p.z1 as f64;
    p.sp * (z1 * heavy_ion_zeta(z1, z2 as f64, p.t, vf)).powi(2)
}

fn rms(v: &[f64]) -> f64 {
    (v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64).sqrt()
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: heavy_ion_check <reference.csv>");
    let csv = std::fs::read_to_string(path).unwrap();
    let mut by_target: BTreeMap<u32, Vec<Point>> = BTreeMap::new();
    for line in csv.lines().skip(1) {
        let f: Vec<f64> = line.split(',').map(|x| x.parse().unwrap()).collect();
        let (z1, z2, e, se) = (f[0] as u32, f[1] as u32, f[2], f[4]);
        let t = e / default_ion_mass(z1).unwrap();
        let el = elements::by_z(z2).unwrap();
        let sp = fitted_stopping(&params_for(LightIon::Proton, z2), LightIon::Proton, z2 as f64, el.mean_excitation_ev, t);
        by_target.entry(z2).or_default().push(Point { z1, t, sp, reference: se });
    }

    let mut all_now = Vec::new();
    let mut all_fit = Vec::new();
    let mut by_ion_fit: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    println!("Target   best v_F   RMS error now -> with fitted v_F");
    for (z2, pts) in &by_target {
        let err = |vf: f64| -> Vec<f64> { pts.iter().map(|p| (model(p, *z2, vf) / p.reference).ln()).collect() };
        let now = err(1.0);
        let (best_vf, _) = (0..=300)
            .map(|i| 0.3 + i as f64 * 0.01)
            .map(|vf| (vf, rms(&err(vf))))
            .fold((1.0, f64::INFINITY), |a, b| if b.1 < a.1 { b } else { a });
        let fit = err(best_vf);
        println!("  {:<3}     {best_vf:>5.2}     {:>5.1}% -> {:>5.1}%", elements::by_z(*z2).unwrap().symbol, rms(&now) * 100.0, rms(&fit) * 100.0);
        for (p, e) in pts.iter().zip(&fit) {
            by_ion_fit.entry(p.z1).or_default().push(*e);
        }
        all_now.extend(now);
        all_fit.extend(fit);
    }
    println!("\nOverall RMS: uncalibrated model (v_F = 1) {:.1}%, with per-target v_F {:.1}%", rms(&all_now) * 100.0, rms(&all_fit) * 100.0);

    // The engine as it actually runs (global v_F plus per-ion corrections).
    let mut engine_err = Vec::new();
    let mut engine_by_band: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for line in csv.lines().skip(1) {
        let f: Vec<f64> = line.split(',').map(|x| x.parse().unwrap()).collect();
        let (z1, z2, e, se) = (f[0] as u32, f[1] as u32, f[2], f[4]);
        let s = opti_trim_engine::electronic::electronic_stopping(z1, default_ion_mass(z1).unwrap(), z2, e);
        let r = (s / se).ln();
        engine_err.push(r);
        engine_by_band.entry((f[3].log10()).floor() as i64).or_default().push(r);
    }
    println!("Engine as shipped: overall RMS {:.1}%", rms(&engine_err) * 100.0);
    for (k, v) in &engine_by_band {
        println!("  10^{k}–10^{} keV/u: RMS {:.1}%", k + 1, rms(v) * 100.0);
    }
    println!("\nRemaining mean error by ion (with fitted v_F), low velocity (≤ 20 keV/u) and all:");
    let mut low: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    for (z2, pts) in &by_target {
        let _ = z2;
        for p in pts {
            if p.t <= 20.0 {
                low.entry(p.z1).or_default();
            }
        }
    }
    for (z1, v) in &by_ion_fit {
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        println!("  Z1={z1:>2}: mean {:+.0}%  rms {:.0}%", (mean.exp() - 1.0) * 100.0, rms(v) * 100.0);
    }
}
