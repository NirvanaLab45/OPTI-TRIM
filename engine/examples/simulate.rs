//! Runs a simulation from the command line and prints the summary.
//!
//!     cargo run --release --example simulate -- config.json 1000
//!
//! config.json uses the same format as the web app, for example:
//!     {"ionZ":18,"energyKeV":1,"layers":[{"thicknessNm":20,"formula":"Cu"}],"mode":"full"}

use opti_trim_engine::simulation::*;

fn main() {
    let json = std::env::args()
        .nth(1)
        .map(|p| std::fs::read_to_string(p).expect("could not read config file"))
        .unwrap_or_else(|| r#"{"ionZ":18,"energyKeV":1,"layers":[{"thicknessNm":20,"formula":"Cu"}],"mode":"full","trajectories":0}"#.into());
    let n: u64 = std::env::args().nth(2).map(|s| s.parse().expect("ion count must be a number")).unwrap_or(500);
    let cfg: SimConfig = serde_json::from_str(&json).expect("invalid config JSON");
    let sim = Simulation::new(cfg).unwrap_or_else(|e| panic!("{e}"));
    let t0 = std::time::Instant::now();
    let t = sim.run(0, n);
    println!("{}", serde_json::to_string_pretty(&t.summary()).unwrap());
    println!("{:.2} ms/ion", t0.elapsed().as_secs_f64() * 1000.0 / n as f64);
}
