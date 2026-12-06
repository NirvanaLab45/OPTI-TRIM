//! Accumulated simulation results. Every field is additive, so tallies from
//! separate batches or workers merge exactly into the tally of one big run.

use serde::{Deserialize, Serialize};

/// Maximum backscatter/transmission samples kept (energy, angle) per tally.
pub const MAX_SAMPLES: usize = 4000;

/// Maximum per-atom exit records kept per kind (lowest ion numbers first, so the
/// kept set doesn't depend on how the run was split).
pub const MAX_EXITS: usize = 1000;

/// One atom leaving the target, for SRIM-style BACKSCAT/TRANSMIT/SPUTTER lists:
/// [ion number, Z, energy eV, x nm, y nm, z nm, cos x, cos y, cos z].
/// The position is where it crosses the surface.
pub type ExitRecord = [f64; 9];

/// Per-ion results whose spread is tracked for error bars: indices into
/// [`Tally::current`] and [`Tally::per_ion_sq`].
pub mod per_ion {
    pub const VACANCIES: usize = 0;
    pub const REPLACEMENTS: usize = 1;
    pub const INTERSTITIALS: usize = 2;
    pub const NRT: usize = 3;
    pub const ARC: usize = 4;
    pub const DAMAGE_ENERGY: usize = 5;
    pub const SPUTTERED: usize = 6;
    pub const COUNT: usize = 7;
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trajectory {
    pub ion_index: u64,
    /// Ion path, (depth, y, z) in nm.
    pub ion: Vec<[f32; 3]>,
    /// Recoil paths (full-cascade mode), (depth, y, z) in nm.
    pub recoils: Vec<Vec<[f32; 3]>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tally {
    pub ions: u64,
    pub depth_bins: usize,
    pub bin_width_nm: f64,
    /// Target element symbols; index i labels per-species arrays.
    pub species: Vec<String>,
    /// Energy of all ions launched (eV).
    pub energy_in: f64,

    // Primary ions
    pub stopped: u64,
    pub backscattered: u64,
    pub transmitted: u64,
    /// Stopped ions per depth bin.
    pub range_hist: Vec<f64>,
    /// Sums over stopped ions (nm, nm²) for mean range and straggling.
    pub sum_depth: f64,
    pub sum_depth2: f64,
    /// Third and fourth powers of depth (nm³, nm⁴), for the error of the straggling.
    #[serde(default)]
    pub sum_depth3: f64,
    #[serde(default)]
    pub sum_depth4: f64,
    pub sum_lateral: f64,
    pub sum_lateral2: f64,
    pub sum_radial: f64,
    pub sum_radial2: f64,
    pub backscatter_energy: f64,
    pub transmit_energy: f64,
    /// (energy eV, angle from surface normal in degrees)
    pub backscatter_samples: Vec<[f64; 2]>,
    pub transmit_samples: Vec<[f64; 2]>,
    /// Per-atom exit records (see [`ExitRecord`]), up to [`MAX_EXITS`] each.
    #[serde(default)]
    pub backscatter_exits: Vec<ExitRecord>,
    #[serde(default)]
    pub transmit_exits: Vec<ExitRecord>,
    #[serde(default)]
    pub sputter_exits: Vec<ExitRecord>,
    /// Stopped ions per depth bin: sums of |y|, y² and radial distance (nm, nm²).
    #[serde(default)]
    pub lateral_abs: Vec<f64>,
    #[serde(default)]
    pub lateral_sq: Vec<f64>,
    #[serde(default)]
    pub radial: Vec<f64>,

    // Damage, per depth bin
    /// [species][bin]
    pub vacancies: Vec<Vec<f64>>,
    pub replacements: Vec<f64>,
    pub interstitials: Vec<f64>,

    // Displacement-damage estimates from primary knock-on atoms (the ion's own
    // displacing collisions), per depth bin, in both damage modes.
    /// NRT displacements.
    #[serde(default)]
    pub nrt_displacements: Vec<f64>,
    /// Arc-dpa displacements (zero where no target element has parameters).
    #[serde(default)]
    pub arc_displacements: Vec<f64>,
    /// Lindhard damage energy of primary knock-ons (eV).
    #[serde(default)]
    pub damage_energy: Vec<f64>,
    /// Target atom density at each bin's center (atoms/cm³); not additive.
    #[serde(default)]
    pub atoms_per_cm3: Vec<f64>,
    /// True when every target element has arc-dpa parameters.
    #[serde(default)]
    pub arc_available: bool,

    // Energy deposition, eV per depth bin
    /// Energy the ion gives to target atoms in collisions.
    #[serde(default)]
    pub recoil_from_ion: Vec<f64>,
    /// [species][bin]: energy received by target atoms of each element in all
    /// collisions (by the ion and by recoils).
    #[serde(default)]
    pub recoil_received: Vec<Vec<f64>>,
    pub ionization_ion: Vec<f64>,
    pub ionization_recoil: Vec<f64>,
    pub phonon_ion: Vec<f64>,
    pub phonon_recoil: Vec<f64>,

    // Target atoms leaving the target
    /// Sputtered atoms per species.
    pub sputtered: Vec<f64>,
    pub sputter_energy: f64,
    pub surface_binding_loss: f64,
    pub recoils_transmitted: u64,
    pub recoil_transmit_energy: f64,

    pub collisions: u64,
    pub trajectories: Vec<Trajectory>,

    /// Sum over ions of the square of each ion's total for the [`per_ion`]
    /// quantities, for their standard errors.
    #[serde(default)]
    pub per_ion_sq: Vec<f64>,
    /// Totals of the ion being simulated (scratch; not merged or saved).
    #[serde(skip)]
    pub current: [f64; per_ion::COUNT],
}

fn add_vec(a: &mut Vec<f64>, b: &[f64]) {
    if a.len() < b.len() {
        a.resize(b.len(), 0.0);
    }
    for (x, y) in a.iter_mut().zip(b) {
        *x += y;
    }
}

impl Tally {
    pub fn new(species: Vec<String>, depth_bins: usize, bin_width_nm: f64) -> Self {
        let n = species.len();
        Tally {
            depth_bins,
            bin_width_nm,
            range_hist: vec![0.0; depth_bins],
            vacancies: vec![vec![0.0; depth_bins]; n],
            replacements: vec![0.0; depth_bins],
            interstitials: vec![0.0; depth_bins],
            nrt_displacements: vec![0.0; depth_bins],
            arc_displacements: vec![0.0; depth_bins],
            damage_energy: vec![0.0; depth_bins],
            lateral_abs: vec![0.0; depth_bins],
            lateral_sq: vec![0.0; depth_bins],
            radial: vec![0.0; depth_bins],
            recoil_from_ion: vec![0.0; depth_bins],
            recoil_received: vec![vec![0.0; depth_bins]; n],
            ionization_ion: vec![0.0; depth_bins],
            ionization_recoil: vec![0.0; depth_bins],
            phonon_ion: vec![0.0; depth_bins],
            phonon_recoil: vec![0.0; depth_bins],
            sputtered: vec![0.0; n],
            per_ion_sq: vec![0.0; per_ion::COUNT],
            species,
            ..Default::default()
        }
    }

    /// Starts the per-ion totals for a new ion.
    pub fn begin_ion(&mut self) {
        self.current = [0.0; per_ion::COUNT];
    }

    /// Adds the finished ion's per-ion totals to the sums of squares.
    pub fn end_ion(&mut self) {
        if self.per_ion_sq.len() < per_ion::COUNT {
            self.per_ion_sq.resize(per_ion::COUNT, 0.0);
        }
        for (sq, x) in self.per_ion_sq.iter_mut().zip(self.current) {
            *sq += x * x;
        }
    }

    /// Adds `other` into `self`.
    pub fn merge(&mut self, other: &Tally) {
        if self.species.is_empty() {
            self.species = other.species.clone();
            self.depth_bins = other.depth_bins;
            self.bin_width_nm = other.bin_width_nm;
        }
        self.ions += other.ions;
        self.energy_in += other.energy_in;
        self.stopped += other.stopped;
        self.backscattered += other.backscattered;
        self.transmitted += other.transmitted;
        add_vec(&mut self.range_hist, &other.range_hist);
        self.sum_depth += other.sum_depth;
        self.sum_depth2 += other.sum_depth2;
        self.sum_depth3 += other.sum_depth3;
        self.sum_depth4 += other.sum_depth4;
        add_vec(&mut self.per_ion_sq, &other.per_ion_sq);
        self.sum_lateral += other.sum_lateral;
        self.sum_lateral2 += other.sum_lateral2;
        self.sum_radial += other.sum_radial;
        self.sum_radial2 += other.sum_radial2;
        self.backscatter_energy += other.backscatter_energy;
        self.transmit_energy += other.transmit_energy;
        for (mine, theirs) in [
            (&mut self.backscatter_samples, &other.backscatter_samples),
            (&mut self.transmit_samples, &other.transmit_samples),
        ] {
            let room = MAX_SAMPLES.saturating_sub(mine.len());
            mine.extend(theirs.iter().take(room));
        }
        for (mine, theirs) in [
            (&mut self.backscatter_exits, &other.backscatter_exits),
            (&mut self.transmit_exits, &other.transmit_exits),
            (&mut self.sputter_exits, &other.sputter_exits),
        ] {
            mine.extend(theirs.iter().copied());
            // Stable sort: atoms from one ion keep their order.
            mine.sort_by(|a, b| a[0].total_cmp(&b[0]));
            mine.truncate(MAX_EXITS);
        }
        add_vec(&mut self.lateral_abs, &other.lateral_abs);
        add_vec(&mut self.lateral_sq, &other.lateral_sq);
        add_vec(&mut self.radial, &other.radial);
        add_vec(&mut self.recoil_from_ion, &other.recoil_from_ion);
        if self.recoil_received.len() < other.recoil_received.len() {
            self.recoil_received.resize(other.recoil_received.len(), vec![0.0; self.depth_bins]);
        }
        for (v, o) in self.recoil_received.iter_mut().zip(&other.recoil_received) {
            add_vec(v, o);
        }
        if self.vacancies.len() < other.vacancies.len() {
            self.vacancies.resize(other.vacancies.len(), vec![0.0; self.depth_bins]);
        }
        for (v, o) in self.vacancies.iter_mut().zip(&other.vacancies) {
            add_vec(v, o);
        }
        add_vec(&mut self.replacements, &other.replacements);
        add_vec(&mut self.interstitials, &other.interstitials);
        add_vec(&mut self.nrt_displacements, &other.nrt_displacements);
        add_vec(&mut self.arc_displacements, &other.arc_displacements);
        add_vec(&mut self.damage_energy, &other.damage_energy);
        if self.atoms_per_cm3.is_empty() {
            self.atoms_per_cm3 = other.atoms_per_cm3.clone();
            self.arc_available = other.arc_available;
        }
        add_vec(&mut self.ionization_ion, &other.ionization_ion);
        add_vec(&mut self.ionization_recoil, &other.ionization_recoil);
        add_vec(&mut self.phonon_ion, &other.phonon_ion);
        add_vec(&mut self.phonon_recoil, &other.phonon_recoil);
        add_vec(&mut self.sputtered, &other.sputtered);
        self.sputter_energy += other.sputter_energy;
        self.surface_binding_loss += other.surface_binding_loss;
        self.recoils_transmitted += other.recoils_transmitted;
        self.recoil_transmit_energy += other.recoil_transmit_energy;
        self.collisions += other.collisions;
        self.trajectories.extend(other.trajectories.iter().cloned());
        self.trajectories.sort_by_key(|t| t.ion_index);
    }

    /// Total energy accounted for (eV); equals `energy_in` when energy is conserved.
    pub fn energy_accounted(&self) -> f64 {
        let s = |v: &Vec<f64>| v.iter().sum::<f64>();
        s(&self.ionization_ion)
            + s(&self.ionization_recoil)
            + s(&self.phonon_ion)
            + s(&self.phonon_recoil)
            + self.backscatter_energy
            + self.transmit_energy
            + self.sputter_energy
            + self.surface_binding_loss
            + self.recoil_transmit_energy
    }

    pub fn summary(&self) -> Summary {
        let n = self.ions.max(1) as f64;
        let ns = self.stopped.max(1) as f64;
        let mean = self.sum_depth / ns;
        let std = |sum: f64, sum2: f64| (sum2 / ns - (sum / ns).powi(2)).max(0.0).sqrt();
        let s = |v: &Vec<f64>| v.iter().sum::<f64>();
        let e = self.energy_in.max(1e-300);
        let vac_by: Vec<f64> = self.vacancies.iter().map(|v| s(v) / n).collect();

        // Standard errors of the means (1σ). A per-ion quantity with total
        // `sum` and sum of squared per-ion totals `sq`: sqrt(var / n).
        let sq = |k: usize| self.per_ion_sq.get(k).copied().unwrap_or(0.0);
        let se_mean = |sum: f64, sq: f64, count: f64| {
            if count < 2.0 {
                return 0.0;
            }
            let m = sum / count;
            ((sq / count - m * m).max(0.0) * count / (count - 1.0) / count).sqrt()
        };
        let se_fraction = |k: u64| {
            let p = k as f64 / n;
            (p * (1.0 - p) / n).sqrt()
        };
        let straggle = std(self.sum_depth, self.sum_depth2);
        // Error of a standard deviation: sqrt(Var(s²)) / 2s, with Var(s²) ≈ (μ4 − σ⁴)/n
        // from the fourth central moment (exact for any distribution to order 1/n).
        let straggle_err = if self.stopped >= 2 && straggle > 0.0 {
            let (m1, m2, m3, m4) = (mean, self.sum_depth2 / ns, self.sum_depth3 / ns, self.sum_depth4 / ns);
            let mu4 = m4 - 4.0 * m1 * m3 + 6.0 * m1 * m1 * m2 - 3.0 * m1.powi(4);
            ((mu4 - straggle.powi(4)).max(0.0) / ns).sqrt() / (2.0 * straggle)
        } else {
            0.0
        };
        let lateral = std(self.sum_lateral, self.sum_lateral2);
        let errors = Errors {
            mean_depth_nm: se_mean(self.sum_depth, self.sum_depth2, self.stopped as f64),
            straggle_nm: straggle_err,
            // Normal-distribution estimate: σ/√(2n).
            lateral_straggle_nm: if self.stopped >= 2 { lateral / (2.0 * ns).sqrt() } else { 0.0 },
            mean_radial_nm: se_mean(self.sum_radial, self.sum_radial2, self.stopped as f64),
            stopped_fraction: se_fraction(self.stopped),
            backscatter_fraction: se_fraction(self.backscattered),
            transmit_fraction: se_fraction(self.transmitted),
            sputter_yield: se_mean(s(&self.sputtered), sq(per_ion::SPUTTERED), self.ions as f64),
            vacancies_per_ion: se_mean(vac_by.iter().sum::<f64>() * n, sq(per_ion::VACANCIES), self.ions as f64),
            replacements_per_ion: se_mean(s(&self.replacements), sq(per_ion::REPLACEMENTS), self.ions as f64),
            interstitials_per_ion: se_mean(s(&self.interstitials), sq(per_ion::INTERSTITIALS), self.ions as f64),
            nrt_displacements_per_ion: se_mean(s(&self.nrt_displacements), sq(per_ion::NRT), self.ions as f64),
            arc_displacements_per_ion: self.arc_available.then(|| se_mean(s(&self.arc_displacements), sq(per_ion::ARC), self.ions as f64)),
            damage_energy_per_ion: se_mean(s(&self.damage_energy), sq(per_ion::DAMAGE_ENERGY), self.ions as f64),
        };
        Summary {
            errors,
            ions: self.ions,
            mean_depth_nm: mean,
            straggle_nm: straggle,
            lateral_straggle_nm: lateral,
            mean_radial_nm: self.sum_radial / ns,
            stopped_fraction: self.stopped as f64 / n,
            backscatter_fraction: self.backscattered as f64 / n,
            transmit_fraction: self.transmitted as f64 / n,
            sputter_yield: s(&self.sputtered) / n,
            sputter_yield_by_species: self.sputtered.iter().map(|x| x / n).collect(),
            vacancies_per_ion: vac_by.iter().sum(),
            vacancies_per_ion_by_species: vac_by,
            replacements_per_ion: s(&self.replacements) / n,
            interstitials_per_ion: s(&self.interstitials) / n,
            nrt_displacements_per_ion: s(&self.nrt_displacements) / n,
            arc_displacements_per_ion: self.arc_available.then(|| s(&self.arc_displacements) / n),
            damage_energy_per_ion: s(&self.damage_energy) / n,
            energy: EnergyPartition {
                ionization_ion: s(&self.ionization_ion) / e,
                ionization_recoil: s(&self.ionization_recoil) / e,
                phonon_ion: s(&self.phonon_ion) / e,
                phonon_recoil: s(&self.phonon_recoil) / e,
                backscattered: self.backscatter_energy / e,
                transmitted: (self.transmit_energy + self.recoil_transmit_energy) / e,
                sputtered: (self.sputter_energy + self.surface_binding_loss) / e,
            },
            energy_balance_error: if self.ions > 0 { self.energy_accounted() / e - 1.0 } else { 0.0 },
            collisions_per_ion: self.collisions as f64 / n,
        }
    }
}

/// Headline results derived from a tally. Fractions of incident energy in `energy`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub ions: u64,
    pub mean_depth_nm: f64,
    pub straggle_nm: f64,
    pub lateral_straggle_nm: f64,
    pub mean_radial_nm: f64,
    pub stopped_fraction: f64,
    pub backscatter_fraction: f64,
    pub transmit_fraction: f64,
    pub sputter_yield: f64,
    pub sputter_yield_by_species: Vec<f64>,
    pub vacancies_per_ion: f64,
    pub vacancies_per_ion_by_species: Vec<f64>,
    pub replacements_per_ion: f64,
    pub interstitials_per_ion: f64,
    pub nrt_displacements_per_ion: f64,
    /// None when some target element has no arc-dpa parameters.
    pub arc_displacements_per_ion: Option<f64>,
    /// Lindhard damage energy of primary knock-ons per ion (eV).
    pub damage_energy_per_ion: f64,
    pub energy: EnergyPartition,
    pub energy_balance_error: f64,
    pub collisions_per_ion: f64,
    /// Statistical uncertainty (1σ standard error) of each headline result.
    pub errors: Errors,
}

/// One-standard-error statistical uncertainties of [`Summary`] results, same units.
/// They shrink as 1/√ions; they don't include errors of the physics models.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Errors {
    pub mean_depth_nm: f64,
    pub straggle_nm: f64,
    pub lateral_straggle_nm: f64,
    pub mean_radial_nm: f64,
    pub stopped_fraction: f64,
    pub backscatter_fraction: f64,
    pub transmit_fraction: f64,
    pub sputter_yield: f64,
    pub vacancies_per_ion: f64,
    pub replacements_per_ion: f64,
    pub interstitials_per_ion: f64,
    pub nrt_displacements_per_ion: f64,
    pub arc_displacements_per_ion: Option<f64>,
    pub damage_energy_per_ion: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnergyPartition {
    pub ionization_ion: f64,
    pub ionization_recoil: f64,
    pub phonon_ion: f64,
    pub phonon_recoil: f64,
    pub backscattered: f64,
    pub transmitted: f64,
    pub sputtered: f64,
}
