//! Converts a SRIM `TRIM.IN` to OPTI-TRIM settings (JSON), or runs it.
//!
//!     cargo run --release --example trim_in -- path/to/TRIM.IN          (print settings)
//!     cargo run --release --example trim_in -- path/to/TRIM.IN run 1000 (simulate)

use opti_trim_engine::simulation::Simulation;
use opti_trim_engine::trim_in;

fn main() {
    let path = std::env::args().nth(1).expect("usage: trim_in <TRIM.IN> [run <ions>]");
    let bytes = std::fs::read(&path).expect("could not read file");
    // SRIM writes Windows-1252; the fields we read are ASCII.
    let text: String = bytes.iter().map(|&b| b as char).collect();
    let parsed = trim_in::parse(&text).unwrap_or_else(|e| panic!("{e}"));
    for w in &parsed.warnings {
        eprintln!("warning: {w}");
    }
    if std::env::args().nth(2).as_deref() == Some("run") {
        let n: u64 = std::env::args().nth(3).map(|s| s.parse().unwrap()).unwrap_or(parsed.ions);
        let s = Simulation::new(parsed.config).unwrap().run(0, n).summary();
        println!("{}", serde_json::to_string_pretty(&s).unwrap());
    } else {
        println!("{}", serde_json::to_string_pretty(&parsed).unwrap());
    }
}
