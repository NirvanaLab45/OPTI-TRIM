//! Runs a simulation and prints where the ions stop, as JSON: the fraction of
//! ions stopping in each depth bin, plus the summary. Used for implant recipes.
//!
//!     cargo run --release --example depth_profile -- config.json 20000 [seed]

use opti_trim_engine::simulation::*;

fn main() {
    let path = std::env::args().nth(1).expect("usage: depth_profile config.json ions [seed]");
    let n: u64 = std::env::args().nth(2).map(|s| s.parse().expect("ion count must be a number")).unwrap_or(10_000);
    let mut cfg: SimConfig = serde_json::from_str(&std::fs::read_to_string(path).expect("could not read config")).expect("invalid config JSON");
    if let Some(seed) = std::env::args().nth(3) {
        cfg.seed = seed.parse().expect("seed must be a number");
    }
    let sim = Simulation::new(cfg).unwrap_or_else(|e| panic!("{e}"));
    let t = sim.run(0, n);
    let per_ion: Vec<f64> = t.range_hist.iter().map(|c| c / n as f64).collect();
    println!(
        "{}",
        serde_json::json!({
            "ions": n,
            "binWidthNm": t.bin_width_nm,
            "atomsPerCm3": t.atoms_per_cm3,
            "stoppedPerBin": per_ion,
            "summary": t.summary(),
        })
    );
}
