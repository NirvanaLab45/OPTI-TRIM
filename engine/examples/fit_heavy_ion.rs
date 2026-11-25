//! Calibrates heavy-ion (Z1 >= 3) electronic stopping against measurements
//! extracted from the IAEA stopping-power database.
//!
//!     cargo run --release --example fit_heavy_ion -- measurements.csv [--write]
//!
//! Input CSV: ion_z,ion_a,target_z,phase,kev_per_u,electronic,error_pct,ref_id,year
//! (electronic in eV/(1e15 atoms/cm²)); produced by validation/iaea/extract_iaea.ps1.

use opti_trim_engine::electronic::effective_charge::heavy_ion_zeta;
use opti_trim_engine::electronic::heavy_ion;
use opti_trim_engine::electronic::light_ion::{fitted_stopping, params_for, LightIon};
use opti_trim_engine::elements;
use std::collections::BTreeMap;

pub struct Point {
    pub z1: u32,
    pub z2: u32,
    pub t: f64,
    pub sp: f64,
    pub measured: f64,
}

pub fn load(path: &str) -> Vec<Point> {
    let csv = std::fs::read_to_string(path).expect("cannot read measurements CSV");
    csv.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split(',').collect();
            let (z1, z2): (u32, u32) = (f[0].parse().ok()?, f[2].parse().ok()?);
            let (t, s): (f64, f64) = (f[4].parse().ok()?, f[5].parse().ok()?);
            let el = elements::by_z(z2)?;
            let sp = fitted_stopping(&params_for(LightIon::Proton, z2), LightIon::Proton, z2 as f64, el.mean_excitation_ev, t);
            Some(Point { z1, z2, t, sp, measured: s })
        })
        // Above 50 MeV/u heavy ions are fully stripped and the model is plain proton scaling.
        .filter(|p| p.t <= 50_000.0)
        .collect()
}

fn ln_ratio(p: &Point, vf: f64) -> f64 {
    let z1 = p.z1 as f64;
    (p.sp * (z1 * heavy_ion_zeta(z1, p.z2 as f64, p.t, vf)).powi(2) / p.measured).ln()
}

fn rms(v: &[f64]) -> f64 {
    (v.iter().map(|x| x * x).sum::<f64>() / v.len().max(1) as f64).sqrt()
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    if v.is_empty() { f64::NAN } else { v[v.len() / 2] }
}

pub const BANDS: [(f64, f64); 5] = [(0.0, 5.0), (5.0, 25.0), (25.0, 100.0), (100.0, 500.0), (500.0, 50_000.0)];

fn main() {
    let path = std::env::args().nth(1).expect("usage: fit_heavy_ion <measurements.csv>");
    let pts = load(&path);
    println!("{} measurements, {} ions", pts.len(), pts.iter().map(|p| p.z1).collect::<std::collections::BTreeSet<_>>().len());

    // Robust: ignore gross outliers (more than 3x off) when scoring.
    let score = |vf: f64| -> f64 {
        let v: Vec<f64> = pts.iter().map(|p| ln_ratio(p, vf)).filter(|x| x.abs() < 3f64.ln()).collect();
        rms(&v)
    };
    let mut best = (1.0, score(1.0));
    for i in 0..=200 {
        let vf = 0.5 + i as f64 * 0.01;
        let s = score(vf);
        if s < best.1 {
            best = (vf, s);
        }
    }
    println!("RMS vs experiment: v_F = 1.00 -> {:.1}%, best global v_F = {:.2} -> {:.1}%", score(1.0) * 100.0, best.0, best.1 * 100.0);

    for vf in [1.0, best.0] {
        println!("\nv_F = {vf:.2}: median ratio model/measured (and RMS %) by velocity band");
        for (lo, hi) in BANDS {
            let v: Vec<f64> = pts.iter().filter(|p| p.t >= lo && p.t < hi).map(|p| ln_ratio(p, vf)).collect();
            println!("  {lo:>6}-{hi:<6} keV/u: n={:>6}  median {:.2}  rms {:.0}%", v.len(), median(v.clone()).exp(), rms(&v) * 100.0);
        }
    }

    // ---- Per-ion corrections at the reference velocities (engine's FERMI_VELOCITY) ----
    let vf = heavy_ion::FERMI_VELOCITY;
    let band_of = |t: f64| -> Option<usize> {
        if t >= heavy_ion::FADE_END_T {
            return None;
        }
        let lt = t.ln();
        Some((0..5).min_by(|&a, &b| (lt - heavy_ion::BAND_T[a].ln()).abs().partial_cmp(&(lt - heavy_ion::BAND_T[b].ln()).abs()).unwrap()).unwrap())
    };
    let mut groups: BTreeMap<u32, [Vec<f64>; 5]> = BTreeMap::new();
    for p in &pts {
        let r = ln_ratio(p, vf);
        if r.abs() >= 3f64.ln() {
            continue; // gross outlier
        }
        if let Some(b) = band_of(p.t) {
            groups.entry(p.z1).or_default()[b].push(r);
        }
    }
    // Per band: median correction, shrunk toward "no correction" when a band
    // has few points. Bands with fewer than MIN_POINTS are filled afterwards by
    // interpolating in Z1 between ions that do have data in that band.
    const SHRINK: f64 = 20.0;
    const MIN_POINTS: usize = 5;
    let measured: Vec<(u32, [Option<f64>; 5])> = groups
        .iter()
        .map(|(z1, bands)| {
            (*z1, std::array::from_fn(|b| {
                let v = &bands[b];
                (v.len() >= MIN_POINTS).then(|| -median(v.clone()) * v.len() as f64 / (v.len() as f64 + SHRINK))
            }))
        })
        .collect();
    let corrections: Vec<heavy_ion::Correction> = measured
        .iter()
        .map(|(z1, vals)| heavy_ion::Correction {
            z1: *z1,
            ln_factor: std::array::from_fn(|b| {
                vals[b].unwrap_or_else(|| {
                    let have: Vec<heavy_ion::Correction> = measured
                        .iter()
                        .filter_map(|(z, v)| v[b].map(|x| heavy_ion::Correction { z1: *z, ln_factor: [x; 5] }))
                        .collect();
                    heavy_ion::ln_factors_for(&have, *z1)[0]
                })
            }),
        })
        .collect();

    let evaluate = |table: &[heavy_ion::Correction], z1: u32, p: &Point| -> f64 {
        ln_ratio(p, vf) + heavy_ion::interpolate_ln(&heavy_ion::ln_factors_for(table, z1), p.t)
    };
    println!("\nWith v_F = {vf:.2}: RMS of ln(model/measured), excluding >3x outliers");
    println!("  band (keV/u)       before   fitted   leave-one-ion-out");
    for (lo, hi) in BANDS {
        let sel: Vec<&Point> = pts.iter().filter(|p| p.t >= lo && p.t < hi && ln_ratio(p, vf).abs() < 3f64.ln()).collect();
        let before: Vec<f64> = sel.iter().map(|p| ln_ratio(p, vf)).collect();
        let fitted: Vec<f64> = sel.iter().map(|p| evaluate(&corrections, p.z1, p)).collect();
        let loo: Vec<f64> = sel
            .iter()
            .map(|p| {
                let others: Vec<_> = corrections.iter().copied().filter(|c| c.z1 != p.z1).collect();
                evaluate(&others, p.z1, p)
            })
            .collect();
        println!("  {lo:>6}-{hi:<6}      {:>5.1}%   {:>5.1}%   {:>5.1}%", rms(&before) * 100.0, rms(&fitted) * 100.0, rms(&loo) * 100.0);
    }

    if std::env::args().any(|a| a == "--write") {
        let mut out = String::from("z1,ln_1p5,ln_11,ln_50,ln_224,ln_2000,n_points\n");
        for c in &corrections {
            let n: usize = groups[&c.z1].iter().map(|v| v.len()).sum();
            out += &format!("{},{}\n", c.z1, c.ln_factor.iter().map(|x| format!("{x:.4}")).chain(std::iter::once(n.to_string())).collect::<Vec<_>>().join(","));
        }
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("data").join("heavy_ion_corrections.csv");
        std::fs::write(&path, out).unwrap();
        println!("\nwrote {} ({} ions)", path.display(), corrections.len());
    }

    println!("\nPer-ion median model/measured with v_F = {:.2}, before correction (n in brackets):", best.0);
    println!("  Z1      <5 keV/u     5-25        25-100      100-500     >500");
    let mut by_ion: BTreeMap<u32, Vec<&Point>> = BTreeMap::new();
    for p in &pts {
        by_ion.entry(p.z1).or_default().push(p);
    }
    for (z1, ps) in &by_ion {
        let mut line = format!("  {:<3} {:<3}", z1, elements::by_z(*z1).unwrap().symbol);
        for (lo, hi) in BANDS {
            let v: Vec<f64> = ps.iter().filter(|p| p.t >= lo && p.t < hi).map(|p| ln_ratio(p, best.0)).collect();
            if v.len() >= 5 {
                line += &format!("  {:>5.2} ({:>4})", median(v.clone()).exp(), v.len());
            } else {
                line += "       -     ";
            }
        }
        println!("{line}");
    }
}
