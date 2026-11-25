//! Checks how much of the ZBL nuclear stopping the transport's collision model
//! delivers: N ∫₀^pmax T(p) 2πp dp per unit path, versus the full universal
//! nuclear stopping (all impact parameters).
//!
//!     cargo run --release --example nuclear_budget

use opti_trim_engine::elements;
use opti_trim_engine::nuclear::nuclear_stopping;
use opti_trim_engine::potential::{scatter_table, screening_length, E2_EV_ANGSTROM};
use opti_trim_engine::target::Material;

fn main() {
    println!("self-recoil  energy     fraction of ZBL S_n inside pmax   S_n(transport)/S_n(ZBL, all p)");
    for z in [6u32, 14, 29, 79] {
        let el = elements::by_z(z).unwrap();
        let m = el.mass_amu;
        let mat = Material::from_formula(&el.symbol, None).unwrap();
        let n = mat.atoms_per_cm3() * 1e-24; // atoms/Å³
        let step = n.powf(-1.0 / 3.0);
        let pmax = 1.0 / (std::f64::consts::PI * n * step).sqrt();
        let a = screening_length(z as f64, z as f64);
        let gamma = 1.0; // equal masses
        let eps_per_ev = a * 0.5 / ((z * z) as f64 * E2_EV_ANGSTROM);
        for e_ev in [10.0, 30.0, 100.0, 300.0, 1000.0, 10000.0] {
            // ∫ T(p) 2πp dp from 0 to P, in eV·Å² (trapezoid on a fine sqrt grid).
            let integral = |p_hi: f64| -> f64 {
                let k = 4000;
                let mut sum = 0.0;
                let mut prev = (0.0, 0.0);
                for i in 1..=k {
                    let p = p_hi * (i as f64 / k as f64).powi(2);
                    let t = gamma * e_ev * scatter_table().sin2_half(p / a, e_ev * eps_per_ev);
                    let f = t * 2.0 * std::f64::consts::PI * p;
                    sum += 0.5 * (f + prev.1) * (p - prev.0);
                    prev = (p, f);
                }
                sum
            };
            let inside = integral(pmax);
            let all = integral(40.0 * a); // table edge: effectively all p
            // ZBL S_n in eV·Å² per atom (1 eV/(1e15 atoms/cm²) = 10 eV·Å²).
            let zbl = nuclear_stopping(z as f64, m, z as f64, m, e_ev / 1000.0) * 10.0;
            println!("  {:<3}  {:>7} eV        {:>5.2}                         {:>5.2}  (all p: {:.2})", el.symbol, e_ev, inside / all, inside / zbl, all / zbl);
        }
    }
}
