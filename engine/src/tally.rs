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
            species,
            ..Default::default()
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
        Summary {
            ions: self.ions,
            mean_depth_nm: mean,
            straggle_nm: std(self.sum_depth, self.sum_depth2),
            lateral_straggle_nm: std(self.sum_lateral, self.sum_lateral2),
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
