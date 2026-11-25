//! Effective-charge scaling from proton to heavier-ion electronic stopping:
//! S_ion(T) = S_proton(T) · (Z1 γ)², at equal velocity (equal T in keV/u).
//!
//! Formulas from Ziegler, Biersack & Littmark (1985), "The Stopping and Range of
//! Ions in Solids", chapters on helium and heavy-ion stopping (the heavy-ion part
//! follows the Brandt–Kitagawa effective-charge theory).

/// Helium fractional effective charge squared γ², at `t_kev_u` (keV/u), target `z2`.
/// Valid for t ≥ 1 keV/u; callers scale below that.
pub fn helium_gamma_sq(t_kev_u: f64, z2: f64) -> f64 {
    let t = t_kev_u.max(1.0);
    let b = t.ln();
    let a = 0.2865 + 0.1266 * b - 0.001429 * b.powi(2) + 0.02402 * b.powi(3)
        - 0.01135 * b.powi(4)
        + 0.001475 * b.powi(5);
    let base = 1.0 - (-a.min(30.0)).exp();
    let corr = 1.0 + (0.007 + 0.00005 * z2) * (-(7.6 - b.max(0.0)).powi(2)).exp();
    base * corr * corr
}

/// Heavy-ion (Z1 ≥ 3) fractional effective charge ζ (not squared).
///
/// `v_fermi` is the target's Fermi velocity in Bohr velocity units. Until
/// per-element values are added (Phase 1b) callers pass 1.0, a typical value.
pub fn heavy_ion_zeta(z1: f64, z2: f64, t_kev_u: f64, v_fermi: f64) -> f64 {
    let z13 = z1.powf(1.0 / 3.0);
    let z23 = z1.powf(2.0 / 3.0);

    // Ion velocity relative to target electrons, in Bohr velocity units.
    let v = (t_kev_u / 25.0).sqrt() / v_fermi;
    let v_rel = if v >= 1.0 {
        v * v_fermi * (1.0 + 1.0 / (5.0 * v * v))
    } else {
        (3.0 * v_fermi / 4.0) * (1.0 + (2.0 * v * v / 3.0) - v.powi(4) / 15.0)
    };
    let y_r = (v_rel / z23).max(0.13).max(1.0 / z23);

    // Ionization fraction q.
    let a = -0.803 * y_r.powf(0.3) + 1.3167 * y_r.powf(0.6) + 0.38157 * y_r + 0.008983 * y_r * y_r;
    let q = (1.0 - (-a.min(50.0)).exp()).clamp(0.0, 1.0);

    // Screening length Λ of the bound electrons (Bohr radii · Z1^-1/3).
    let b = (0.12 + 0.025 * z1).clamp(0.32, 0.43) / z13;
    let l0 = (0.8 - q * (0.6 + z1 / 30.0).min(1.2)) / z13;
    let q_lo = (0.9 - 0.025 * z1).max(0.0);
    let q_hi = (1.0 - 0.025 * z1.min(16.0)).max(0.0);
    let l1 = if q < 0.2 {
        0.0
    } else if q < q_lo {
        b * (q - 0.2) / (q_lo - 0.200_000_1).abs()
    } else if q < q_hi {
        b
    } else {
        b * (1.0 - q) / (0.025 * z1.min(16.0))
    };
    let lambda = l0.max(l1);

    let zeta0 = q
        + (1.0 / (2.0 * v_fermi * v_fermi))
            * (1.0 - q)
            * (1.0 + (4.0 * lambda * v_fermi / 1.919).powi(2)).ln();
    let low_energy_corr =
        1.0 + (1.0 / (z1 * z1)) * (0.18 + 0.0015 * z2) * (-(7.6 - t_kev_u.max(1.0).ln().max(0.0)).powi(2)).exp();
    (zeta0 * low_energy_corr).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helium_fully_stripped_at_high_energy() {
        let g = helium_gamma_sq(10_000.0, 14.0);
        assert!((g - 1.0).abs() < 0.01, "{g}");
        assert!(helium_gamma_sq(10.0, 14.0) < helium_gamma_sq(1000.0, 14.0));
    }

    #[test]
    fn heavy_ion_charge_rises_with_velocity() {
        let lo = heavy_ion_zeta(14.0, 14.0, 10.0, 1.0);
        let hi = heavy_ion_zeta(14.0, 14.0, 10_000.0, 1.0);
        assert!(lo > 0.0 && lo < hi && hi <= 1.0, "{lo} {hi}");
        assert!(hi > 0.95);
    }
}
