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

/// Arc-dpa parameters for one element (Nordlund et al., Nat. Commun. 9, 1084
/// (2018), CC BY 4.0), with the displacement threshold they were fitted with.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ArcParams {
    pub displacement: f64,
    pub b: f64,
    pub c: f64,
}

const ARC_CSV: &str = include_str!("../../data/arc_dpa.csv");

/// Arc-dpa parameters for element `z`, if published.
pub fn arc_params(z: u32) -> Option<ArcParams> {
    static TABLE: OnceLock<Vec<(u32, ArcParams)>> = OnceLock::new();
    TABLE
        .get_or_init(|| {
            ARC_CSV
                .lines()
                .skip(1)
                .filter(|l| !l.trim().is_empty())
                .map(|line| {
                    let f: Vec<&str> = line.split(',').collect();
                    let num = |i: usize| -> f64 { f[i].parse().expect("bad number in arc_dpa.csv") };
                    (f[0].parse().unwrap(), ArcParams { displacement: num(2), b: num(3), c: num(4) })
                })
                .collect()
        })
        .iter()
        .find(|(zz, _)| *zz == z)
        .map(|(_, p)| *p)
}

/// Arc-dpa number of stable displacements for damage energy `td` (eV):
/// NRT × ξ(td), with the efficiency ξ = (1 − c)/(2E_d/0.8)^b · td^b + c above
/// 2E_d/0.8 (ξ = 1 below it), using the parameter set's own E_d.
pub fn arc_displacements(td: f64, p: &ArcParams) -> f64 {
    let ed = p.displacement;
    let threshold = 2.0 * ed / 0.8;
    if td < threshold {
        return nrt_displacements(td, ed);
    }
    let xi = (1.0 - p.c) / threshold.powf(p.b) * td.powf(p.b) + p.c;
    0.8 * td / (2.0 * ed) * xi
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arc_dpa_matches_definition() {
        let fe = arc_params(26).unwrap();
        assert_eq!((fe.displacement, fe.b, fe.c), (40.0, -0.568, 0.286));
        assert!(arc_params(14).is_none());
        // Continuous with NRT at 2E_d/0.8, and tends to c × NRT at high energy.
        let t = 2.0 * 40.0 / 0.8;
        assert!((arc_displacements(t, &fe) - nrt_displacements(t, 40.0)).abs() < 1e-9);
        let high = 1e7;
        let ratio = arc_displacements(high, &fe) / nrt_displacements(high, 40.0);
        assert!((ratio - 0.286).abs() < 0.01, "{ratio}");
        // At 10 keV damage energy, Fe keeps roughly a third to a half of NRT.
        let r10 = arc_displacements(1e4, &fe) / nrt_displacements(1e4, 40.0);
        assert!(r10 > 0.3 && r10 < 0.5, "{r10}");
    }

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
