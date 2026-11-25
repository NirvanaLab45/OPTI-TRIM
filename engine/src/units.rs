//! Unit conversions for stopping powers.
//!
//! The engine works internally in **eV / (10^15 atoms/cm²)**, the stopping
//! cross-section unit SRIM users know. Converting to length or mass units needs
//! the target's mean atomic mass and density.

use crate::constants::AVOGADRO;

/// Atoms per cm³ for a material of the given density (g/cm³) and mean atomic mass (u).
pub fn atom_density_per_cm3(density_g_cm3: f64, mean_mass_amu: f64) -> f64 {
    density_g_cm3 * AVOGADRO / mean_mass_amu
}

/// eV/(1e15 atoms/cm²) → eV/Å.
pub fn to_ev_per_angstrom(s: f64, atoms_per_cm3: f64) -> f64 {
    s * 1e-15 * atoms_per_cm3 * 1e-8
}

/// eV/(1e15 atoms/cm²) → keV/µm (numerically 10 × eV/Å).
pub fn to_kev_per_micron(s: f64, atoms_per_cm3: f64) -> f64 {
    to_ev_per_angstrom(s, atoms_per_cm3) * 10.0
}

/// eV/(1e15 atoms/cm²) → MeV cm²/g (the unit NIST PSTAR/ASTAR use).
pub fn to_mev_cm2_per_g(s: f64, mean_mass_amu: f64) -> f64 {
    s * 1e-15 * AVOGADRO / mean_mass_amu * 1e-6
}

/// MeV cm²/g → eV/(1e15 atoms/cm²).
pub fn from_mev_cm2_per_g(s: f64, mean_mass_amu: f64) -> f64 {
    s / (1e-15 * AVOGADRO / mean_mass_amu * 1e-6)
}

/// eV/(1e15 atoms/cm²) → MeV/(mg/cm²).
pub fn to_mev_per_mg_cm2(s: f64, mean_mass_amu: f64) -> f64 {
    to_mev_cm2_per_g(s, mean_mass_amu) * 1e-3
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_known_value() {
        // 1 eV/(1e15 atoms/cm²) in Si (28.086 u, 2.33 g/cm³, 4.996e22 atoms/cm³)
        // = 4.996e7 eV/cm = 0.4996 eV/Å = 4.996 keV/µm.
        let n = atom_density_per_cm3(2.33, 28.086);
        assert!((to_ev_per_angstrom(1.0, n) - 0.4996).abs() < 1e-3);
        assert!((to_kev_per_micron(1.0, n) - 4.996).abs() < 1e-2);
        let s = 7.5;
        assert!((from_mev_cm2_per_g(to_mev_cm2_per_g(s, 28.086), 28.086) - s).abs() < 1e-12);
    }
}
