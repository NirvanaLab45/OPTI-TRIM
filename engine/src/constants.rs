//! Physical constants (CODATA 2018 values).

/// Avogadro constant (1/mol).
pub const AVOGADRO: f64 = 6.022_140_76e23;

/// Electron rest energy m_e c² (eV).
pub const ELECTRON_REST_ENERGY_EV: f64 = 510_998.95;

/// Atomic mass unit rest energy u c² (keV).
pub const AMU_REST_ENERGY_KEV: f64 = 931_494.102_42;

/// Proton mass (u).
pub const PROTON_MASS_AMU: f64 = 1.007_276_466_6;

/// Alpha particle (⁴He nucleus) mass (u).
pub const ALPHA_MASS_AMU: f64 = 4.001_506_179_1;

/// Bethe prefactor K = 4π N_A r_e² m_e c² = 0.307075 MeV cm²/mol,
/// converted to a per-atom value in the engine's internal stopping unit,
/// eV / (10^15 atoms/cm²).
pub const BETHE_K_PER_ATOM: f64 = 0.307_075e6 * 1e15 / AVOGADRO;
