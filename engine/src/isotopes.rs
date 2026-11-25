//! Default ion masses: the most abundant isotope of each element (or, for elements
//! with no stable isotope, the isotope nearest the standard atomic weight).
//!
//! Source: NIST Atomic Weights and Isotopic Compositions (J. S. Coursey et al.),
//! https://physics.nist.gov/Comp, loaded from `data/isotopes.csv`.

use std::sync::OnceLock;

const ISOTOPES_CSV: &str = include_str!("../../data/isotopes.csv");

/// Isotope mass (u) for Z = 1..92, indexed by Z − 1.
fn table() -> &'static [f64] {
    static TABLE: OnceLock<Vec<f64>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let masses: Vec<f64> = ISOTOPES_CSV
            .lines()
            .skip(1)
            .filter(|l| !l.trim().is_empty())
            .enumerate()
            .map(|(i, line)| {
                let f: Vec<&str> = line.split(',').collect();
                assert_eq!(f[0].parse::<usize>().unwrap(), i + 1, "isotopes.csv must be in Z order");
                f[3].parse().expect("bad mass in isotopes.csv")
            })
            .collect();
        assert_eq!(masses.len(), 92);
        masses
    })
}

/// Default ion mass (u) for element `z`.
pub fn default_ion_mass(z: u32) -> Option<f64> {
    table().get((z as usize).checked_sub(1)?).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_isotopes() {
        assert!((default_ion_mass(1).unwrap() - 1.007825).abs() < 1e-5);
        assert!((default_ion_mass(5).unwrap() - 11.009305).abs() < 1e-5); // ¹¹B
        assert!((default_ion_mass(29).unwrap() - 62.929598).abs() < 1e-5); // ⁶³Cu
        assert!((default_ion_mass(92).unwrap() - 238.050788).abs() < 1e-5); // ²³⁸U
        assert!(default_ion_mass(0).is_none() && default_ion_mass(93).is_none());
    }
}
