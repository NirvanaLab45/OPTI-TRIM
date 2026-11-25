//! Nuclear (elastic) stopping from the ZBL universal interatomic potential.
//!
//! Reference: J. F. Ziegler, J. P. Biersack, U. Littmark, *The Stopping and Range
//! of Ions in Solids* (Pergamon, 1985), universal nuclear stopping formula.

/// ZBL reduced energy ε for a projectile of energy `e_kev` (lab frame, keV).
pub fn reduced_energy(z1: f64, m1: f64, z2: f64, m2: f64, e_kev: f64) -> f64 {
    32.53 * m2 * e_kev / (z1 * z2 * (m1 + m2) * (z1.powf(0.23) + z2.powf(0.23)))
}

/// Universal reduced nuclear stopping s_n(ε).
pub fn reduced_nuclear_stopping(eps: f64) -> f64 {
    if eps <= 0.0 {
        0.0
    } else if eps <= 30.0 {
        (1.0 + 1.1383 * eps).ln()
            / (2.0 * (eps + 0.01321 * eps.powf(0.21226) + 0.19593 * eps.sqrt()))
    } else {
        eps.ln() / (2.0 * eps)
    }
}

/// Nuclear stopping cross-section in eV/(1e15 atoms/cm²).
pub fn nuclear_stopping(z1: f64, m1: f64, z2: f64, m2: f64, e_kev: f64) -> f64 {
    if e_kev <= 0.0 {
        return 0.0;
    }
    let eps = reduced_energy(z1, m1, z2, m2, e_kev);
    8.462 * z1 * z2 * m1 * reduced_nuclear_stopping(eps)
        / ((m1 + m2) * (z1.powf(0.23) + z2.powf(0.23)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reduced_stopping_values() {
        // s_n(1) = ln(2.1383) / (2 (1 + 0.01321 + 0.19593))
        assert!((reduced_nuclear_stopping(1.0) - 0.314_27).abs() < 1e-4);
        assert_eq!(reduced_nuclear_stopping(0.0), 0.0);
        // Continuous (to ~1%) at the ε = 30 switch.
        let lo = reduced_nuclear_stopping(30.0);
        let hi = reduced_nuclear_stopping(30.000_001);
        assert!((lo / hi - 1.0).abs() < 0.02, "{lo} vs {hi}");
    }
}
