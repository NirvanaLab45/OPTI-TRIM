//! Fits the light-ion electronic-stopping parameters (a1, a5, a3, k) for every
//! element in NIST PSTAR (protons) and ASTAR (helium), and writes
//! data/proton_electronic_fit.csv and data/helium_electronic_fit.csv.
//!
//!     cargo run --release --example fit_electronic

#[path = "common/nist.rs"]
mod nist;

use opti_trim_engine::constants::{ALPHA_MASS_AMU, PROTON_MASS_AMU};
use opti_trim_engine::electronic::light_ion::{fitted_stopping, FitParams, LightIon};
use opti_trim_engine::elements;
use opti_trim_engine::units::from_mev_cm2_per_g;

/// Fit range in keV/u. Above ~500 MeV/u the density effect, which this model
/// omits, becomes noticeable.
const T_MAX_KEV_U: f64 = 500_000.0;

fn main() {
    for (prog, ion, mass, file) in [
        ("pstar", LightIon::Proton, PROTON_MASS_AMU, "proton_electronic_fit.csv"),
        ("astar", LightIon::Helium, ALPHA_MASS_AMU, "helium_electronic_fit.csv"),
    ] {
        println!("== {prog} ==");
        let mut out = String::from("z2,a1,a5,a3,k,rms_percent,max_percent\n");
        for table in nist::load(prog) {
            let Some(z2) = nist::element_z(&table.matno) else { continue };
            let (params, rms, max) = fit_element(&table, ion, mass, z2);
            let sym = &elements::by_z(z2).unwrap().symbol;
            println!(
                "Z2={z2:>2} {sym:<3} a1={:.4e} a5={:.4} a3={:.4e} k={:.4}  rms={rms:.2}% max={max:.2}%",
                params.a1, params.a5, params.a3, params.k
            );
            out.push_str(&format!(
                "{z2},{:.6e},{:.6},{:.6e},{:.6},{rms:.3},{max:.3}\n",
                params.a1, params.a5, params.a3, params.k
            ));
        }
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("data").join(file);
        std::fs::write(&path, out).expect("could not write fit file");
        println!("wrote {}", path.display());
    }
}

fn fit_element(table: &nist::Table, ion: LightIon, mass: f64, z2: u32) -> (FitParams, f64, f64) {
    let el = elements::by_z(z2).unwrap();
    // (T keV/u, S eV/(1e15 atoms/cm²))
    let points: Vec<(f64, f64)> = table
        .rows
        .iter()
        .map(|r| (r.energy_mev * 1000.0 / mass, from_mev_cm2_per_g(r.electronic, el.mass_amu)))
        .filter(|&(t, _)| t <= T_MAX_KEV_U)
        .collect();

    let to_params = |x: &[f64]| FitParams { a1: x[0].exp(), a5: x[1], a3: x[2].exp(), k: x[3].exp() };
    let model = |p: &FitParams, t: f64| fitted_stopping(p, ion, z2 as f64, el.mean_excitation_ev, t);
    let cost = |x: &[f64]| -> f64 {
        // a5 in a physical range; a3 >= 10 keV/u so the fit can't fall into a
        // degenerate small-a3 solution that interpolates badly to neighbors.
        if !(0.2..=0.8).contains(&x[1]) || x[2] < 10f64.ln() {
            return 1e9;
        }
        let p = to_params(x);
        points.iter().map(|&(t, s)| (model(&p, t) / s).ln().powi(2)).sum()
    };

    // Multi-start, restarted Nelder–Mead: the cost surface has several local minima.
    let start = FitParams::physics_default(ion, z2 as f64);
    let mut best = vec![start.a1.ln(), start.a5, start.a3.ln(), 0.0];
    let mut best_cost = f64::INFINITY;
    for a1_scale in [0.5f64, 1.0, 2.0] {
        for a5 in [0.4, 0.5, 0.6] {
            for a3 in [15.0f64, 50.0, 300.0, 3000.0] {
                let mut x = vec![(start.a1 * a1_scale).ln(), a5, a3.ln(), 0.0];
                for _ in 0..3 {
                    x = nelder_mead(&cost, &x, 0.3, 3000);
                }
                let c = cost(&x);
                if c < best_cost {
                    best_cost = c;
                    best = x;
                }
            }
        }
    }
    let p = to_params(&best);
    let errs: Vec<f64> = points.iter().map(|&(t, s)| (model(&p, t) / s - 1.0) * 100.0).collect();
    let rms = (errs.iter().map(|e| e * e).sum::<f64>() / errs.len() as f64).sqrt();
    let max = errs.iter().fold(0.0f64, |m, e| m.max(e.abs()));
    (p, rms, max)
}

fn nelder_mead(f: &dyn Fn(&[f64]) -> f64, x0: &[f64], step: f64, iters: usize) -> Vec<f64> {
    let n = x0.len();
    let mut simplex: Vec<Vec<f64>> = vec![x0.to_vec()];
    for i in 0..n {
        let mut x = x0.to_vec();
        x[i] += if i == 1 { step * 0.2 } else { step };
        simplex.push(x);
    }
    let mut values: Vec<f64> = simplex.iter().map(|x| f(x)).collect();
    for _ in 0..iters {
        let mut order: Vec<usize> = (0..=n).collect();
        order.sort_by(|&a, &b| values[a].partial_cmp(&values[b]).unwrap());
        simplex = order.iter().map(|&i| simplex[i].clone()).collect();
        values = order.iter().map(|&i| values[i]).collect();
        let centroid: Vec<f64> = (0..n).map(|j| simplex[..n].iter().map(|x| x[j]).sum::<f64>() / n as f64).collect();
        let along = |t: f64| -> Vec<f64> { (0..n).map(|j| centroid[j] + t * (simplex[n][j] - centroid[j])).collect() };
        let xr = along(-1.0);
        let fr = f(&xr);
        if fr < values[0] {
            let xe = along(-2.0);
            let fe = f(&xe);
            if fe < fr { simplex[n] = xe; values[n] = fe; } else { simplex[n] = xr; values[n] = fr; }
        } else if fr < values[n - 1] {
            simplex[n] = xr;
            values[n] = fr;
        } else {
            let xc = along(0.5);
            let fc = f(&xc);
            if fc < values[n] {
                simplex[n] = xc;
                values[n] = fc;
            } else {
                for i in 1..=n {
                    simplex[i] = (0..n).map(|j| simplex[0][j] + 0.5 * (simplex[i][j] - simplex[0][j])).collect();
                    values[i] = f(&simplex[i]);
                }
            }
        }
    }
    let best = (0..=n).min_by(|&a, &b| values[a].partial_cmp(&values[b]).unwrap()).unwrap();
    simplex[best].clone()
}
