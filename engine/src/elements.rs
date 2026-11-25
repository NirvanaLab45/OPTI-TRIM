//! Element data for Z = 1..92, loaded from `data/elements.csv`.
//!
//! Source: NIST X-Ray Mass Attenuation Coefficients, Table 1 (Hubbell & Seltzer),
//! which lists Z/A, mean excitation energy I and density. Atomic mass is Z / (Z/A).

use std::sync::OnceLock;

#[derive(Debug, Clone)]
pub struct Element {
    pub z: u32,
    pub symbol: String,
    pub name: String,
    /// Mean atomic mass (u), i.e. g/mol for the natural isotopic mix.
    pub mass_amu: f64,
    /// Mean excitation energy I (eV), used by the Bethe formula.
    pub mean_excitation_ev: f64,
    /// Density of the natural element at room conditions (g/cm³). Gases at ~1 atm.
    pub density_g_cm3: f64,
}

const ELEMENTS_CSV: &str = include_str!("../../data/elements.csv");

/// All elements, indexed so that `all()[z - 1].z == z`.
pub fn all() -> &'static [Element] {
    static TABLE: OnceLock<Vec<Element>> = OnceLock::new();
    TABLE.get_or_init(|| parse(ELEMENTS_CSV))
}

fn parse(csv: &str) -> Vec<Element> {
    let table: Vec<Element> = csv
        .lines()
        .skip(1)
        .filter(|line| !line.trim().is_empty())
        .map(|line| {
            let f: Vec<&str> = line.trim().split(',').collect();
            let num = |i: usize| -> f64 {
                f[i].parse().unwrap_or_else(|_| panic!("bad number in elements.csv: {line}"))
            };
            Element {
                z: f[0].parse().expect("bad Z in elements.csv"),
                symbol: f[1].to_string(),
                name: f[2].to_string(),
                mass_amu: num(4),
                mean_excitation_ev: num(5),
                density_g_cm3: num(6),
            }
        })
        .collect();
    for (i, e) in table.iter().enumerate() {
        assert_eq!(e.z as usize, i + 1, "elements.csv must list Z = 1, 2, 3, ... in order");
    }
    table
}

pub fn by_z(z: u32) -> Option<&'static Element> {
    all().get((z as usize).checked_sub(1)?)
}

pub fn by_symbol(symbol: &str) -> Option<&'static Element> {
    all().iter().find(|e| e.symbol == symbol)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_is_complete() {
        assert_eq!(all().len(), 92);
        assert_eq!(by_symbol("Si").unwrap().z, 14);
        assert!((by_z(14).unwrap().mass_amu - 28.086).abs() < 0.01);
        assert_eq!(by_z(92).unwrap().symbol, "U");
        assert!(by_z(0).is_none() && by_z(93).is_none());
    }
}
