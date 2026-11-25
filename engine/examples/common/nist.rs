//! Shared loader for the NIST PSTAR/ASTAR reference tables in validation/nist/.
//! Included by the fit and validation tools with `#[path]`.
#![allow(dead_code)]

use std::path::PathBuf;

pub struct Row {
    pub energy_mev: f64,
    pub electronic: f64, // MeV cm²/g
    pub nuclear: f64,    // MeV cm²/g
    pub csda_range: f64, // g/cm²
    pub projected_range: f64, // g/cm²
}

pub struct Table {
    pub matno: String,
    pub name: String,
    pub rows: Vec<Row>,
}

pub fn nist_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("validation").join("nist")
}

/// Loads every table listed in `<prog>/index.csv` (prog = "pstar" or "astar").
pub fn load(prog: &str) -> Vec<Table> {
    let dir = nist_dir().join(prog);
    let index = std::fs::read_to_string(dir.join("index.csv")).expect("missing NIST index.csv");
    index
        .lines()
        .skip(1)
        .filter(|l| !l.trim().is_empty())
        .map(|line| {
            let (matno, rest) = line.split_once(',').unwrap();
            let name = rest.rsplit_once(',').unwrap().0.trim_matches('"').to_string();
            let csv = std::fs::read_to_string(dir.join(format!("{matno}.csv"))).unwrap();
            let rows = csv
                .lines()
                .skip(1)
                .filter(|l| !l.trim().is_empty())
                .map(|l| {
                    let f: Vec<f64> = l.split(',').map(|x| x.parse().unwrap()).collect();
                    Row { energy_mev: f[0], electronic: f[1], nuclear: f[2], csda_range: f[4], projected_range: f[5] }
                })
                .collect();
            Table { matno: matno.to_string(), name, rows }
        })
        .collect()
}

/// Element Z for a pure-element table (matno < 100), else None. Graphite (906) is skipped
/// in favor of amorphous carbon (006).
pub fn element_z(matno: &str) -> Option<u32> {
    let n: u32 = matno.parse().ok()?;
    (1..=92).contains(&n).then_some(n)
}

/// Formula and density for the compound tables we fetched.
pub fn compound(matno: &str) -> Option<(&'static str, f64)> {
    Some(match matno {
        "106" => ("Al2O3", 3.97),
        "185" => ("LiF", 2.635),
        "221" => ("CH2", 0.94),
        "179" => ("C22H10N2O5", 1.42),
        "245" => ("SiO2", 2.32),
        "276" => ("H2O", 1.0),
        _ => return None,
    })
}
