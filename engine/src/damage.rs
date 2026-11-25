//! Displacement-damage models and per-element binding energies.

use std::sync::OnceLock;

/// Default binding energies for an element (eV).
#[derive(Debug, Clone, Copy)]
pub struct Binding {
    /// Displacement threshold E_d: energy needed to knock an atom off its site.
    pub displacement: f64,
    /// Surface binding energy E_s: energy an atom needs to leave the surface.
    pub surface: f64,
}

const BINDING_CSV: &str = include_str!("../../data/binding_energies.csv");

/// Defaults from `data/binding_energies.csv` (sources listed per value there).
pub fn default_binding(z: u32) -> Option<Binding> {
    static TABLE: OnceLock<Vec<Binding>> = OnceLock::new();
    let table = TABLE.get_or_init(|| {
        BINDING_CSV
            .lines()
            .skip(1)
            .filter(|l| !l.trim().is_empty())
            .map(|line| {
                let f: Vec<&str> = line.split(',').collect();
                Binding { displacement: f[2].parse().unwrap(), surface: f[4].parse().unwrap() }
            })
            .collect()
    });
    table.get((z as usize).checked_sub(1)?).copied()
}

/// Lindhard–Robinson damage energy (eV): the part of a recoil's energy `t_ev`
/// that ends up in atomic motion rather than electronic excitation, for a recoil
/// of atomic number `z` and mass `m` (u) in a matrix of the same element
/// (Norgett, Robinson & Torrens, Nucl. Eng. Des. 33, 50 (1975)).
pub fn damage_energy(t_ev: f64, z: f64, m: f64) -> f64 {
    if t_ev <= 0.0 {
        return 0.0;
    }
    let e_l = 86.931 * z.powf(7.0 / 3.0);
    let eps = t_ev / e_l;
    let k = 0.1337 * z.powf(1.0 / 6.0) * (z / m).sqrt();
    let g = 3.4008 * eps.powf(1.0 / 6.0) + 0.40244 * eps.powf(0.75) + eps;
    t_ev / (1.0 + k * g)
}

/// NRT number of displacements for damage energy `td` and threshold `ed` (eV).
pub fn nrt_displacements(td: f64, ed: f64) -> f64 {
    if td < ed {
        0.0
    } else if td < 2.0 * ed / 0.8 {
        1.0
    } else {
        0.8 * td / (2.0 * ed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_loaded() {
        let fe = default_binding(26).unwrap();
        assert_eq!(fe.displacement, 40.0);
        assert!((fe.surface - 4.28).abs() < 1e-9);
        assert!(default_binding(0).is_none() && default_binding(93).is_none());
    }

    #[test]
    fn damage_energy_behaves() {
        // Low energy: almost all nuclear. High energy: much lost to electrons.
        assert!(damage_energy(100.0, 26.0, 55.85) / 100.0 > 0.8);
        let high = damage_energy(1e6, 26.0, 55.85) / 1e6;
        assert!(high < 0.6 && high > 0.2, "{high}");
        assert_eq!(nrt_displacements(30.0, 40.0), 0.0);
        assert_eq!(nrt_displacements(90.0, 40.0), 1.0);
        assert!((nrt_displacements(1000.0, 40.0) - 10.0).abs() < 1e-9);
    }
}
