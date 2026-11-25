//! Builds data/scatter_table.bin: ln sin²(θ/2) of the ZBL universal potential
//! on a (ln ε, ln b) grid, from the exact scattering integral.
//!
//!     cargo run --release --example build_scatter_table

use opti_trim_engine::potential::*;

/// Quadrature nodes per evaluation (convergence checked against the Rutherford limit).
const NODES: usize = 512;

fn main() {
    let (e0, e1) = TABLE_EPS_RANGE;
    let (b0, b1) = TABLE_B_RANGE;
    let de = std::f64::consts::LN_10 / TABLE_EPS_POINTS_PER_DECADE;
    let db = std::f64::consts::LN_10 / TABLE_B_POINTS_PER_DECADE;
    let n_eps = ((e1 / e0).ln() / de).round() as usize + 1;
    let n_b = ((b1 / b0).ln() / db).ceil() as usize + 1;
    let start = std::time::Instant::now();
    let mut values = Vec::with_capacity(n_eps * n_b);
    for i in 0..n_eps {
        let eps = (e0.ln() + i as f64 * de).exp();
        for j in 0..n_b {
            let b = (b0.ln() + j as f64 * db).exp();
            let s = (quadrature_cm_angle(b, eps, NODES) / 2.0).sin().powi(2);
            values.push(s.max(1e-300).ln() as f32);
        }
    }
    let bytes = ScatterTable::to_bytes(n_eps, n_b, e0.ln(), de, b0.ln(), db, &values);
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("data").join("scatter_table.bin");
    std::fs::write(&path, bytes).unwrap();
    println!("{n_eps} x {n_b} table in {:.1} s -> {}", start.elapsed().as_secs_f64(), path.display());
}
