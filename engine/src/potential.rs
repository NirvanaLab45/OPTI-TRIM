//! Binary collisions in the ZBL universal interatomic potential.
//!
//! V(r) = Z1 Z2 e² / r · φ(r/a), with the universal screening function φ and
//! screening length a = 0.8854 a₀ / (Z1^0.23 + Z2^0.23) (Ziegler, Biersack &
//! Littmark 1985). Lengths below are in units of a ("reduced"), energies as the
//! reduced centre-of-mass energy ε = a E_cm / (Z1 Z2 e²).
//!
//! Scattering angles come from the exact classical scattering integral,
//! evaluated by Gauss–Mehler quadrature. Because the reduced variables are
//! universal, the result is precomputed once on a (ln ε, ln b) grid
//! (`data/scatter_table.bin`, built by `examples/build_scatter_table.rs`) and
//! interpolated during the simulation.
//!
//! (Biersack and Haggmark's "magic formula" was tried first and rejected: the
//! version implemented here disagreed with the exact integral by up to 65% at
//! large impact parameters.)

use std::sync::OnceLock;

/// Bohr radius (Å).
pub const BOHR_ANGSTROM: f64 = 0.529_177_210_9;
/// e²/(4πε₀) (eV·Å).
pub const E2_EV_ANGSTROM: f64 = 14.399_645;

/// ZBL universal screening length (Å).
pub fn screening_length(z1: f64, z2: f64) -> f64 {
    0.885_34 * BOHR_ANGSTROM / (z1.powf(0.23) + z2.powf(0.23))
}

const PHI_C: [f64; 4] = [0.181_75, 0.509_86, 0.280_22, 0.028_171];
const PHI_D: [f64; 4] = [3.199_8, 0.942_29, 0.402_9, 0.201_62];

/// Universal screening function φ(x).
pub fn phi(x: f64) -> f64 {
    PHI_C.iter().zip(PHI_D).map(|(c, d)| c * (-d * x).exp()).sum()
}

/// dφ/dx.
pub fn dphi(x: f64) -> f64 {
    PHI_C.iter().zip(PHI_D).map(|(c, d)| -c * d * (-d * x).exp()).sum()
}

/// Distance of closest approach x₀ (reduced), the root of
/// F(x) = 1 − φ(x)/(x ε) − b²/x² = 0.
pub fn closest_approach(b: f64, eps: f64) -> f64 {
    let f = |x: f64| 1.0 - phi(x) / (x * eps) - (b * b) / (x * x);
    let df = |x: f64| -(dphi(x) * x - phi(x)) / (x * x * eps) + 2.0 * b * b / (x * x * x);
    // Bracket: the unscreened Coulomb root is an upper bound (φ ≤ 1).
    let mut hi = 1.0 / (2.0 * eps) + (1.0 / (4.0 * eps * eps) + b * b).sqrt();
    let mut lo = 0.0_f64;
    let mut x = hi;
    for _ in 0..200 {
        let fx = f(x);
        if fx > 0.0 { hi = x } else { lo = x }
        let mut next = x - fx / df(x);
        if !(next > lo && next < hi) {
            next = 0.5 * (lo + hi);
        }
        if (next - x).abs() <= 1e-13 * x.max(1e-300) {
            return next;
        }
        x = next;
    }
    x
}

/// Centre-of-mass scattering angle (radians) from Gauss–Mehler quadrature of
/// the exact scattering integral with `n` (even) nodes.
pub fn quadrature_cm_angle(b: f64, eps: f64, n: usize) -> f64 {
    let x0 = closest_approach(b, eps);
    let mut sum = 0.0;
    for j in 1..=n / 2 {
        let u = ((2 * j - 1) as f64 * std::f64::consts::PI / (2 * n) as f64).cos();
        let ft = 1.0 - phi(x0 / u) * u / (x0 * eps) - (b * u / x0).powi(2);
        if ft > 0.0 {
            sum += ((1.0 - u * u) / ft).sqrt();
        }
    }
    (std::f64::consts::PI - 2.0 * b / x0 * (std::f64::consts::PI / n as f64) * sum).clamp(0.0, std::f64::consts::PI)
}

/// Unscreened (Rutherford) sin²(θ/2) in reduced units: tan(θ/2) = 1/(2εb).
pub fn rutherford_sin2_half(b: f64, eps: f64) -> f64 {
    let t = 1.0 / (2.0 * eps * b);
    t * t / (1.0 + t * t)
}

/// Precomputed ln sin²(θ/2) on a regular (ln ε, ln b) grid.
pub struct ScatterTable {
    n_eps: usize,
    n_b: usize,
    ln_eps0: f64,
    d_ln_eps: f64,
    ln_b0: f64,
    d_ln_b: f64,
    values: Vec<f32>,
}

/// Grid used by the table builder: ε from 1e-6 to 1e9 (20 points per decade),
/// b from 1e-8 to 40 (40 points per decade; sin² varies steeply with b at low ε).
pub const TABLE_EPS_RANGE: (f64, f64) = (1e-6, 1e9);
pub const TABLE_B_RANGE: (f64, f64) = (1e-8, 40.0);
pub const TABLE_EPS_POINTS_PER_DECADE: f64 = 20.0;
pub const TABLE_B_POINTS_PER_DECADE: f64 = 40.0;
const MAGIC: &[u8; 4] = b"OTSC";

const TABLE_BYTES: &[u8] = include_bytes!("../../data/scatter_table.bin");

impl ScatterTable {
    /// Serializes a table: "OTSC", u32 n_eps, u32 n_b, f64 ln_eps0, d_ln_eps, ln_b0, d_ln_b, then f32 values (ε-major), little-endian.
    pub fn to_bytes(n_eps: usize, n_b: usize, ln_eps0: f64, d_ln_eps: f64, ln_b0: f64, d_ln_b: f64, values: &[f32]) -> Vec<u8> {
        let mut out = Vec::with_capacity(48 + values.len() * 4);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&(n_eps as u32).to_le_bytes());
        out.extend_from_slice(&(n_b as u32).to_le_bytes());
        for v in [ln_eps0, d_ln_eps, ln_b0, d_ln_b] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for v in values {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out
    }

    fn from_bytes(bytes: &[u8]) -> Self {
        assert!(bytes.len() > 44 && &bytes[0..4] == MAGIC, "data/scatter_table.bin is missing or invalid; run `cargo run --release --example build_scatter_table`");
        let u32_at = |i: usize| u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap()) as usize;
        let f64_at = |i: usize| f64::from_le_bytes(bytes[i..i + 8].try_into().unwrap());
        let (n_eps, n_b) = (u32_at(4), u32_at(8));
        let values: Vec<f32> = bytes[44..].chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
        assert_eq!(values.len(), n_eps * n_b, "scatter table size mismatch");
        ScatterTable { n_eps, n_b, ln_eps0: f64_at(12), d_ln_eps: f64_at(20), ln_b0: f64_at(28), d_ln_b: f64_at(36), values }
    }

    /// sin²(θ/2) for reduced impact parameter `b` and reduced energy `eps`.
    pub fn sin2_half(&self, b: f64, eps: f64) -> f64 {
        let ln_b_max = self.ln_b0 + (self.n_b - 1) as f64 * self.d_ln_b;
        let ln_eps_max = self.ln_eps0 + (self.n_eps - 1) as f64 * self.d_ln_eps;
        let lb = b.max(1e-300).ln();
        if lb > ln_b_max {
            return 0.0;
        }
        let le = eps.ln();
        if le > ln_eps_max {
            return rutherford_sin2_half(b.max(1e-300), eps);
        }
        let fe = ((le - self.ln_eps0) / self.d_ln_eps).clamp(0.0, (self.n_eps - 1) as f64);
        let fb = ((lb - self.ln_b0) / self.d_ln_b).clamp(0.0, (self.n_b - 1) as f64);
        let (ie, ib) = ((fe as usize).min(self.n_eps - 2), (fb as usize).min(self.n_b - 2));
        let (we, wb) = (fe - ie as f64, fb - ib as f64);
        let v = |i: usize, j: usize| self.values[i * self.n_b + j] as f64;
        let ln_s = (1.0 - we) * ((1.0 - wb) * v(ie, ib) + wb * v(ie, ib + 1)) + we * ((1.0 - wb) * v(ie + 1, ib) + wb * v(ie + 1, ib + 1));
        ln_s.exp().min(1.0)
    }
}

/// The shared scattering table.
pub fn scatter_table() -> &'static ScatterTable {
    static TABLE: OnceLock<ScatterTable> = OnceLock::new();
    TABLE.get_or_init(|| ScatterTable::from_bytes(TABLE_BYTES))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screening_function_limits() {
        assert!((phi(0.0) - 1.0).abs() < 1e-3);
        assert!(phi(10.0) < 0.01);
    }

    #[test]
    fn closest_approach_solves_equation() {
        for &(b, eps) in &[(0.0, 0.1), (0.5, 1.0), (2.0, 10.0), (5.0, 0.01), (0.01, 1000.0)] {
            let x = closest_approach(b, eps);
            let f = 1.0 - phi(x) / (x * eps) - (b * b) / (x * x);
            assert!(f.abs() < 1e-9, "b={b} eps={eps} x={x} f={f}");
        }
    }

    #[test]
    fn quadrature_limits() {
        // Head-on collisions reverse; high-energy collisions approach Rutherford.
        assert!((quadrature_cm_angle(0.0, 1.0, 128) - std::f64::consts::PI).abs() < 1e-6);
        let s = (quadrature_cm_angle(1e-6, 1e8, 128) / 2.0).sin().powi(2);
        assert!((s / rutherford_sin2_half(1e-6, 1e8) - 1.0).abs() < 0.01);
    }

    /// The interpolated table must match the exact integral at off-grid points.
    #[test]
    fn table_matches_quadrature() {
        let table = scatter_table();
        let mut worst: (f64, f64, f64) = (0.0, 0.0, 0.0);
        let mut seed = 0.123_f64;
        for _ in 0..600 {
            seed = (seed * 9301.0 + 0.4927).fract();
            let eps = 10f64.powf(-5.5 + 14.0 * seed);
            seed = (seed * 9301.0 + 0.4927).fract();
            let b = 10f64.powf(-6.0 + 7.5 * seed);
            let exact = (quadrature_cm_angle(b, eps, 256) / 2.0).sin().powi(2);
            if exact < 1e-8 {
                continue;
            }
            let err = (table.sin2_half(b, eps) / exact - 1.0).abs();
            if err > worst.0 {
                worst = (err, b, eps);
            }
        }
        assert!(worst.0 < 0.01, "worst relative error in sin²(θ/2): {:.4} at b={:.3e} eps={:.3e}", worst.0, worst.1, worst.2);
    }
}
