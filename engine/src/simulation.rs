//! Monte Carlo ion transport in the binary collision approximation (BCA), the
//! method TRIM uses. Each ion moves through an amorphous, layered target in
//! steps of one atomic spacing: it loses energy continuously to electrons along
//! the step, then makes one elastic collision with a target atom chosen at
//! random, with a random impact parameter. Knocked-on atoms (recoils) are
//! followed the same way in full-cascade mode.
//!
//! Geometry: depth x into the target (surface at x = 0, layers stacked along x),
//! lateral y and z. Internal lengths are Å and energies eV.

use crate::damage::{arc_displacements, arc_params, damage_energy, default_binding, nrt_displacements, ArcParams};
use crate::electronic::electronic_stopping;
use crate::elements;
use crate::potential::{scatter_table, screening_length, E2_EV_ANGSTROM};
use crate::rng::Rng;
use crate::tally::{per_ion, ExitRecord, Tally, Trajectory, MAX_EXITS, MAX_SAMPLES};
use crate::target::{EngineError, Material};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DamageMode {
    /// Follow only the ion; estimate vacancies from each recoil with the NRT/Kinchin–Pease formula.
    Quick,
    /// Follow every recoil atom (full collision cascade).
    Full,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementOverride {
    pub z: u32,
    #[serde(default)]
    pub displacement_ev: Option<f64>,
    #[serde(default)]
    pub surface_binding_ev: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerConfig {
    #[serde(default)]
    pub name: String,
    pub thickness_nm: f64,
    pub formula: String,
    #[serde(default)]
    pub density: Option<f64>,
    #[serde(default)]
    pub overrides: Vec<ElementOverride>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimConfig {
    pub ion_z: u32,
    #[serde(default)]
    pub ion_mass: Option<f64>,
    #[serde(rename = "energyKeV")]
    pub energy_kev: f64,
    /// Angle of incidence from the surface normal (degrees).
    #[serde(default)]
    pub angle_deg: f64,
    pub layers: Vec<LayerConfig>,
    pub mode: DamageMode,
    #[serde(default = "default_seed")]
    pub seed: u64,
    #[serde(default = "default_bins")]
    pub depth_bins: usize,
    /// Record full paths for ions with index below this.
    #[serde(default = "default_trajectories")]
    pub trajectories: u64,
    /// Energy a displaced atom loses to its old site (eV).
    #[serde(default)]
    pub lattice_binding_ev: f64,
    /// Ions are considered stopped below this energy (eV).
    #[serde(default = "default_cutoff")]
    pub ion_cutoff_ev: f64,
}

fn default_seed() -> u64 { 1 }
fn default_bins() -> usize { 100 }
fn default_trajectories() -> u64 { 50 }
fn default_cutoff() -> f64 { 5.0 }

const MAX_STEPS: u64 = 100_000_000;
const MAX_ION_PATH_POINTS: usize = 1500;
const MAX_RECOIL_PATH_POINTS: usize = 200;
const MAX_RECOIL_PATHS: usize = 400;
const SE_POINTS_PER_DECADE: f64 = 25.0;

struct Species {
    z: u32,
    mass: f64,
    surface_binding: f64,
    /// Recoils of this species stop below this energy (eV).
    cutoff: f64,
}

struct Component {
    species: usize,
    cumulative: f64,
    displacement: f64,
    /// Arc-dpa parameters of this element, if published.
    arc: Option<ArcParams>,
}

/// ln S(ln E) on a regular grid; S in eV/Å.
struct LogTable {
    ln_e0: f64,
    d: f64,
    ln_s: Vec<f64>,
}

impl LogTable {
    fn at(&self, e: f64) -> f64 {
        let f = (e.ln() - self.ln_e0) / self.d;
        if f <= 0.0 {
            // Velocity-proportional below the grid.
            return (self.ln_s[0] + 0.5 * (e.ln() - self.ln_e0)).exp();
        }
        let i = (f as usize).min(self.ln_s.len() - 2);
        let w = (f - i as f64).min(1.0);
        (self.ln_s[i] + w * (self.ln_s[i + 1] - self.ln_s[i])).exp()
    }
}

struct Layer {
    x1: f64,
    atoms_per_cm3: f64,
    step: f64,
    pmax: f64,
    components: Vec<Component>,
    /// Electronic stopping per species (eV/Å).
    se: Vec<LogTable>,
}

struct Pair {
    screening: f64,
    eps_per_ev: f64,
    gamma: f64,
    mass_ratio: f64,
}

struct Particle {
    /// Number of the incident ion this atom belongs to.
    ion: u64,
    species: usize,
    e: f64,
    pos: [f64; 3],
    dir: [f64; 3],
    /// Knocked off its site with more than the displacement energy (counts as a
    /// vacancy/interstitial pair). Sub-threshold recoils still move and can
    /// sputter, but leave no permanent defect.
    displaced: bool,
}

pub struct Simulation {
    cfg: SimConfig,
    /// 0 = the ion; 1.. = target elements.
    species: Vec<Species>,
    layers: Vec<Layer>,
    pairs: Vec<Vec<Pair>>,
    thickness: f64,
    bin_width: f64,
    e0: f64,
    ion_dir: [f64; 3],
}

fn err<T>(msg: impl Into<String>) -> Result<T, EngineError> {
    Err(EngineError(msg.into()))
}

impl Simulation {
    pub fn new(cfg: SimConfig) -> Result<Self, EngineError> {
        let Some(ion_el) = elements::by_z(cfg.ion_z) else { return err("Choose an ion from H (1) to U (92).") };
        let m1 = match cfg.ion_mass {
            Some(m) if m > 0.0 && m.is_finite() => m,
            Some(_) => return err("The ion mass must be a positive number."),
            None => crate::isotopes::default_ion_mass(cfg.ion_z).unwrap(),
        };
        if !(cfg.energy_kev > 0.0 && cfg.energy_kev.is_finite()) {
            return err("The ion energy must be above zero.");
        }
        if cfg.energy_kev / m1 > 2_000_000.0 {
            return err("The ion energy must be at most 2 GeV per atomic mass unit.");
        }
        if !(0.0..90.0).contains(&cfg.angle_deg) {
            return err("The angle of incidence must be from 0° (straight in) up to, but not including, 90°.");
        }
        if cfg.layers.is_empty() {
            return err("Add at least one target layer.");
        }
        if !(1..=10_000).contains(&cfg.depth_bins) {
            return err("Depth bins must be between 1 and 10,000.");
        }
        if !(cfg.ion_cutoff_ev > 0.0) || !(cfg.lattice_binding_ev >= 0.0) {
            return err("Cutoff energy must be positive and lattice binding zero or positive.");
        }

        let e0 = cfg.energy_kev * 1000.0;
        let mut species = vec![Species { z: cfg.ion_z, mass: m1, surface_binding: 0.0, cutoff: cfg.ion_cutoff_ev }];
        let mut materials = Vec::new();
        for (i, l) in cfg.layers.iter().enumerate() {
            if !(l.thickness_nm > 0.0 && l.thickness_nm.is_finite()) {
                return err(format!("Layer {} needs a thickness above zero.", i + 1));
            }
            let mat = Material::from_formula(&l.formula, l.density).map_err(|e| EngineError(format!("Layer {}: {}", i + 1, e.0)))?;
            for &(z, _) in &mat.components {
                if !species.iter().skip(1).any(|s| s.z == z) {
                    let el = elements::by_z(z).unwrap();
                    let override_es = cfg.layers.iter().flat_map(|l| &l.overrides).find(|o| o.z == z).and_then(|o| o.surface_binding_ev);
                    let es = override_es.unwrap_or(default_binding(z).unwrap().surface);
                    species.push(Species { z, mass: el.mass_amu, surface_binding: es, cutoff: es.max(0.5) });
                }
            }
            materials.push(mat);
        }

        // Electronic stopping tables on a log energy grid up to the ion energy.
        let ln_e0 = 0.1f64.ln();
        let d = std::f64::consts::LN_10 / SE_POINTS_PER_DECADE;
        let n_e = ((e0 * 1.001).ln() - ln_e0) / d;
        let n_e = n_e.ceil() as usize + 2;

        let mut layers = Vec::new();
        let mut x = 0.0;
        for (l, mat) in cfg.layers.iter().zip(&materials) {
            let n_cm3 = mat.atoms_per_cm3();
            let n = n_cm3 * 1e-24; // atoms/Å³
            let step = n.powf(-1.0 / 3.0);
            let pmax = 1.0 / (PI * n * step).sqrt();
            let mut cumulative = 0.0;
            let components = mat
                .components
                .iter()
                .map(|&(z, frac)| {
                    cumulative += frac;
                    let ed = l.overrides.iter().find(|o| o.z == z).and_then(|o| o.displacement_ev).unwrap_or(default_binding(z).unwrap().displacement);
                    Component { species: species.iter().skip(1).position(|s| s.z == z).unwrap() + 1, cumulative, displacement: ed, arc: arc_params(z) }
                })
                .collect();
            let se = species
                .iter()
                .map(|s| LogTable {
                    ln_e0,
                    d,
                    ln_s: (0..n_e)
                        .map(|i| {
                            let e_kev = (ln_e0 + i as f64 * d).exp() / 1000.0;
                            let s: f64 = mat.components.iter().map(|&(z2, f)| f * electronic_stopping(s.z, s.mass, z2, e_kev)).sum();
                            (s * n_cm3 * 1e-23).max(1e-30).ln()
                        })
                        .collect(),
                })
                .collect();
            x += l.thickness_nm * 10.0;
            layers.push(Layer { x1: x, atoms_per_cm3: n_cm3, step, pmax, components, se });
        }

        let pairs = species
            .iter()
            .map(|a| {
                species
                    .iter()
                    .map(|b| {
                        let (z1, z2) = (a.z as f64, b.z as f64);
                        let screening = screening_length(z1, z2);
                        Pair {
                            screening,
                            eps_per_ev: screening * b.mass / (a.mass + b.mass) / (z1 * z2 * E2_EV_ANGSTROM),
                            gamma: 4.0 * a.mass * b.mass / (a.mass + b.mass).powi(2),
                            mass_ratio: a.mass / b.mass,
                        }
                    })
                    .collect()
            })
            .collect();

        let angle = cfg.angle_deg.to_radians();
        let _ = ion_el;
        Ok(Simulation {
            thickness: x,
            bin_width: x / cfg.depth_bins as f64,
            e0,
            ion_dir: [angle.cos(), angle.sin(), 0.0],
            species,
            layers,
            pairs,
            cfg,
        })
    }

    pub fn config(&self) -> &SimConfig {
        &self.cfg
    }

    pub fn empty_tally(&self) -> Tally {
        let names = self.species[1..].iter().map(|s| elements::by_z(s.z).unwrap().symbol.clone()).collect();
        let mut t = Tally::new(names, self.cfg.depth_bins, self.bin_width / 10.0);
        t.atoms_per_cm3 = (0..self.cfg.depth_bins).map(|i| self.layer_at((i as f64 + 0.5) * self.bin_width).atoms_per_cm3).collect();
        t.arc_available = self.layers.iter().flat_map(|l| &l.components).all(|c| c.arc.is_some());
        t
    }

    /// Runs ions `start .. start + count` and returns their tally.
    pub fn run(&self, start: u64, count: u64) -> Tally {
        let mut tally = self.empty_tally();
        for i in start..start + count {
            self.run_ion(i, &mut tally);
        }
        tally
    }

    fn run_ion(&self, index: u64, t: &mut Tally) {
        let mut rng = Rng::for_ion(self.cfg.seed, index);
        t.ions += 1;
        t.energy_in += self.e0;
        t.begin_ion();
        let record = index < self.cfg.trajectories;
        let mut traj = record.then(|| Trajectory { ion_index: index, ion: vec![[0.0; 3]], recoils: Vec::new() });
        let mut stack = Vec::new();
        let ion = Particle { ion: index, species: 0, e: self.e0, pos: [0.0; 3], dir: self.ion_dir, displaced: false };
        self.transport(ion, true, &mut rng, t, &mut stack, traj.as_mut().map(|tr| &mut tr.ion));
        while let Some(p) = stack.pop() {
            let mut path = traj.as_ref().filter(|tr| tr.recoils.len() < MAX_RECOIL_PATHS).map(|_| vec![nm(p.pos)]);
            self.transport(p, false, &mut rng, t, &mut stack, path.as_mut());
            if let (Some(tr), Some(mut path)) = (traj.as_mut(), path) {
                if path.len() > 1 {
                    decimate(&mut path, MAX_RECOIL_PATH_POINTS);
                    tr.recoils.push(path);
                }
            }
        }
        t.end_ion();
        if let Some(mut tr) = traj {
            decimate(&mut tr.ion, MAX_ION_PATH_POINTS);
            t.trajectories.push(tr);
        }
    }

    fn layer_at(&self, x: f64) -> &Layer {
        self.layers.iter().find(|l| x < l.x1).unwrap_or_else(|| self.layers.last().unwrap())
    }

    fn bin(&self, x: f64) -> usize {
        ((x / self.bin_width).max(0.0) as usize).min(self.cfg.depth_bins - 1)
    }

    fn transport(&self, mut p: Particle, primary: bool, rng: &mut Rng, t: &mut Tally, stack: &mut Vec<Particle>, mut path: Option<&mut Vec<[f32; 3]>>) {
        let cutoff = self.species[p.species].cutoff;
        // The ion's first flight is a random fraction of the atomic spacing, so
        // its first collision can be with any atom of the top layer (as in TRIM).
        let mut first_flight = primary.then(|| rng.uniform());
        for _ in 0..MAX_STEPS {
            if p.e < cutoff {
                return self.come_to_rest(&p, primary, t);
            }
            if p.pos[0] < 0.0 {
                return self.leave_front(&p, primary, t);
            }
            if p.pos[0] >= self.thickness {
                return self.leave_back(&p, primary, t);
            }

            // Free flight with continuous electronic energy loss.
            let layer = self.layer_at(p.pos[0]);
            let step = layer.step * first_flight.take().unwrap_or(1.0);
            let de = layer.se[p.species].at(p.e) * step;
            let x_start = p.pos[0];
            if de >= p.e {
                advance(&mut p.pos, &p.dir, step * p.e / de);
                self.deposit_ionization(primary, t, 0.5 * (x_start + p.pos[0]), p.e);
                p.e = 0.0;
                if let Some(path) = path.as_mut() {
                    path.push(nm(p.pos));
                }
                return self.come_to_rest(&p, primary, t);
            }
            advance(&mut p.pos, &p.dir, step);
            self.deposit_ionization(primary, t, 0.5 * (x_start + p.pos[0]), de);
            p.e -= de;
            if let Some(path) = path.as_mut() {
                path.push(nm(p.pos));
            }
            if p.e < cutoff || p.pos[0] < 0.0 || p.pos[0] >= self.thickness {
                continue;
            }

            // Elastic collision with a randomly chosen target atom.
            t.collisions += 1;
            let layer = self.layer_at(p.pos[0]);
            let u = rng.uniform();
            let comp = layer.components.iter().find(|c| u < c.cumulative).unwrap_or_else(|| layer.components.last().unwrap());
            let pair = &self.pairs[p.species][comp.species];
            let b = layer.pmax * rng.uniform().sqrt() / pair.screening;
            let s2 = scatter_table().sin2_half(b, p.e * pair.eps_per_ev);
            // Angles from sin²(θ/2) by algebra instead of asin/sin/cos/atan2 (same
            // values, fewer slow functions): cos θ = 1 − 2s², sin θ = 2√(s²(1 − s²));
            // lab angle ψ has tan ψ = sin θ / (cos θ + m1/m2).
            let s2 = s2.clamp(0.0, 1.0);
            let cos_theta = 1.0 - 2.0 * s2;
            let sin_theta = 2.0 * (s2 * (1.0 - s2)).sqrt();
            let transfer = pair.gamma * p.e * s2;
            let (cos_psi, sin_psi) = {
                let c = cos_theta + pair.mass_ratio;
                let r = (sin_theta * sin_theta + c * c).sqrt();
                if r > 0.0 { (c / r, sin_theta / r) } else { (0.0, 1.0) }
            };
            let azimuth = 2.0 * PI * rng.uniform();
            let bin = self.bin(p.pos[0]);
            let e_after = p.e - transfer;
            let displaced = transfer > comp.displacement;
            t.recoil_received[comp.species - 1][bin] += transfer;
            if primary {
                t.recoil_from_ion[bin] += transfer;
            }

            // dpa bookkeeping: primary knock-on atoms (the ion's displacing
            // collisions), the standard basis for NRT- and arc-dpa.
            if primary && displaced {
                let target = &self.species[comp.species];
                let td = damage_energy(transfer, target.z as f64, target.mass);
                let nrt = nrt_displacements(td, comp.displacement);
                t.damage_energy[bin] += td;
                t.nrt_displacements[bin] += nrt;
                t.current[per_ion::DAMAGE_ENERGY] += td;
                t.current[per_ion::NRT] += nrt;
                if let Some(arc) = &comp.arc {
                    let a = arc_displacements(td, arc);
                    t.arc_displacements[bin] += a;
                    t.current[per_ion::ARC] += a;
                }
            }

            match self.cfg.mode {
                DamageMode::Quick => {
                    if displaced {
                        let target = &self.species[comp.species];
                        let td = damage_energy(transfer, target.z as f64, target.mass);
                        let v = nrt_displacements(td, comp.displacement);
                        t.vacancies[comp.species - 1][bin] += v;
                        t.current[per_ion::VACANCIES] += v;
                        t.ionization_recoil[bin] += transfer - td;
                        t.phonon_recoil[bin] += td;
                    } else {
                        self.deposit_phonon(primary, t, bin, transfer);
                    }
                }
                DamageMode::Full => {
                    let target = &self.species[comp.species];
                    if transfer > target.cutoff {
                        // The struck atom moves: it may displace others or sputter.
                        let lattice = if displaced { self.cfg.lattice_binding_ev.min(transfer) } else { 0.0 };
                        t.phonon_recoil[bin] += lattice;
                        stack.push(Particle {
                            ion: p.ion,
                            species: comp.species,
                            e: transfer - lattice,
                            pos: p.pos,
                            dir: rotate_cs(p.dir, s2.sqrt(), (1.0 - s2).sqrt(), azimuth + PI),
                            displaced,
                        });
                    } else {
                        self.deposit_phonon(primary, t, bin, transfer);
                    }
                    if displaced {
                        if e_after < comp.displacement {
                            // The moving atom can't leave the site it just emptied.
                            let same = self.species[p.species].z == self.species[comp.species].z;
                            if same {
                                t.replacements[bin] += 1.0;
                                t.current[per_ion::REPLACEMENTS] += 1.0;
                            } else {
                                t.vacancies[comp.species - 1][bin] += 1.0;
                                t.current[per_ion::VACANCIES] += 1.0;
                            }
                            self.deposit_phonon(primary, t, bin, e_after);
                            p.e = 0.0;
                            return self.record_stop(&p, primary, t, same);
                        }
                        t.vacancies[comp.species - 1][bin] += 1.0;
                        t.current[per_ion::VACANCIES] += 1.0;
                    }
                }
            }
            p.e = e_after;
            p.dir = rotate_cs(p.dir, cos_psi, sin_psi, azimuth);
        }
        // Safety net: should never be reached in practice.
        self.come_to_rest(&p, primary, t);
    }

    fn deposit_ionization(&self, primary: bool, t: &mut Tally, x: f64, e: f64) {
        let bin = self.bin(x);
        if primary { t.ionization_ion[bin] += e } else { t.ionization_recoil[bin] += e }
    }

    fn deposit_phonon(&self, primary: bool, t: &mut Tally, bin: usize, e: f64) {
        if primary { t.phonon_ion[bin] += e } else { t.phonon_recoil[bin] += e }
    }

    fn come_to_rest(&self, p: &Particle, primary: bool, t: &mut Tally) {
        let x = p.pos[0].clamp(0.0, self.thickness * (1.0 - 1e-12));
        self.deposit_phonon(primary, t, self.bin(x), p.e);
        self.record_stop(&Particle { pos: [x, p.pos[1], p.pos[2]], ..*p }, primary, t, false);
    }

    fn record_stop(&self, p: &Particle, primary: bool, t: &mut Tally, replacement: bool) {
        let bin = self.bin(p.pos[0]);
        if primary {
            let [x, y, z] = nm64(p.pos);
            t.stopped += 1;
            t.range_hist[bin] += 1.0;
            t.sum_depth += x;
            t.sum_depth2 += x * x;
            t.sum_depth3 += x * x * x;
            t.sum_depth4 += (x * x) * (x * x);
            t.sum_lateral += y;
            t.sum_lateral2 += y * y;
            let r = (y * y + z * z).sqrt();
            t.sum_radial += r;
            t.sum_radial2 += r * r;
            t.lateral_abs[bin] += y.abs();
            t.lateral_sq[bin] += y * y;
            t.radial[bin] += r;
        } else if p.displaced && !replacement {
            t.interstitials[bin] += 1.0;
            t.current[per_ion::INTERSTITIALS] += 1.0;
        }
    }

    fn leave_front(&self, p: &Particle, primary: bool, t: &mut Tally) {
        if primary {
            t.backscattered += 1;
            t.backscatter_energy += p.e;
            if t.backscatter_samples.len() < MAX_SAMPLES {
                t.backscatter_samples.push([p.e, (-p.dir[0]).clamp(-1.0, 1.0).acos().to_degrees()]);
            }
            if t.backscatter_exits.len() < MAX_EXITS {
                t.backscatter_exits.push(self.exit_record(p, 0.0, p.e, p.dir));
            }
            return;
        }
        let es = self.species[p.species].surface_binding;
        if p.e * p.dir[0] * p.dir[0] > es {
            t.sputtered[p.species - 1] += 1.0;
            t.current[per_ion::SPUTTERED] += 1.0;
            t.sputter_energy += p.e - es;
            t.surface_binding_loss += es;
            if t.sputter_exits.len() < MAX_EXITS {
                // The planar barrier takes Es from the normal motion only, which
                // bends the path away from the normal.
                let e_out = p.e - es;
                let normal = -((p.e * p.dir[0] * p.dir[0] - es) / e_out).max(0.0).sqrt();
                let side = (1.0 - normal * normal).max(0.0).sqrt();
                let along = (p.dir[1] * p.dir[1] + p.dir[2] * p.dir[2]).sqrt();
                let dir = if along > 0.0 { [normal, p.dir[1] / along * side, p.dir[2] / along * side] } else { [-1.0, 0.0, 0.0] };
                t.sputter_exits.push(self.exit_record(p, 0.0, e_out, dir));
            }
        } else {
            // Not enough energy to escape the surface: stops there.
            t.phonon_recoil[0] += p.e;
            if p.displaced {
                t.interstitials[0] += 1.0;
                t.current[per_ion::INTERSTITIALS] += 1.0;
            }
        }
    }

    fn leave_back(&self, p: &Particle, primary: bool, t: &mut Tally) {
        if primary {
            t.transmitted += 1;
            t.transmit_energy += p.e;
            if t.transmit_samples.len() < MAX_SAMPLES {
                t.transmit_samples.push([p.e, p.dir[0].clamp(-1.0, 1.0).acos().to_degrees()]);
            }
            if t.transmit_exits.len() < MAX_EXITS {
                t.transmit_exits.push(self.exit_record(p, self.thickness, p.e, p.dir));
            }
        } else {
            t.recoils_transmitted += 1;
            t.recoil_transmit_energy += p.e;
        }
    }

    /// Exit record at the point where the straight path crossed the plane x = `surface` (Å).
    fn exit_record(&self, p: &Particle, surface: f64, e: f64, dir: [f64; 3]) -> ExitRecord {
        let back = if p.dir[0] != 0.0 { (p.pos[0] - surface) / p.dir[0] } else { 0.0 };
        let at = [surface, p.pos[1] - p.dir[1] * back, p.pos[2] - p.dir[2] * back];
        let [x, y, z] = nm64(at);
        [p.ion as f64, self.species[p.species].z as f64, e, x, y, z, dir[0], dir[1], dir[2]]
    }
}

fn advance(pos: &mut [f64; 3], dir: &[f64; 3], s: f64) {
    for i in 0..3 {
        pos[i] += dir[i] * s;
    }
}

fn nm(p: [f64; 3]) -> [f32; 3] {
    [(p[0] / 10.0) as f32, (p[1] / 10.0) as f32, (p[2] / 10.0) as f32]
}

fn nm64(p: [f64; 3]) -> [f64; 3] {
    [p[0] / 10.0, p[1] / 10.0, p[2] / 10.0]
}

/// Turns direction `d` by a polar angle with cosine `cp` and sine `sp`, at azimuth `az` around it.
fn rotate_cs(d: [f64; 3], cp: f64, sp: f64, az: f64) -> [f64; 3] {
    let axis = if d[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = normalize(cross(d, axis));
    let v = cross(d, u);
    let (sa, ca) = az.sin_cos();
    normalize([
        d[0] * cp + (u[0] * ca + v[0] * sa) * sp,
        d[1] * cp + (u[1] * ca + v[1] * sa) * sp,
        d[2] * cp + (u[2] * ca + v[2] * sa) * sp,
    ])
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn normalize(v: [f64; 3]) -> [f64; 3] {
    let n = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    [v[0] / n, v[1] / n, v[2] / n]
}

/// Keeps at most `max` points, always including the last.
fn decimate(path: &mut Vec<[f32; 3]>, max: usize) {
    if path.len() <= max {
        return;
    }
    let step = path.len().div_ceil(max);
    let last = *path.last().unwrap();
    let mut kept: Vec<[f32; 3]> = path.iter().step_by(step).copied().collect();
    if kept.last() != Some(&last) {
        kept.push(last);
    }
    *path = kept;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(ion_z: u32, kev: f64, formula: &str, density: Option<f64>, nm: f64, mode: DamageMode) -> SimConfig {
        SimConfig {
            ion_z,
            ion_mass: None,
            energy_kev: kev,
            angle_deg: 0.0,
            layers: vec![LayerConfig { name: String::new(), thickness_nm: nm, formula: formula.into(), density, overrides: vec![] }],
            mode,
            seed: 7,
            depth_bins: 50,
            trajectories: 3,
            lattice_binding_ev: 0.0,
            ion_cutoff_ev: 5.0,
        }
    }

    #[test]
    fn energy_is_conserved() {
        for (cfg, label) in [
            (config(18, 2.0, "Cu", None, 50.0, DamageMode::Full), "Ar→Cu full"),
            (config(5, 30.0, "Si", None, 300.0, DamageMode::Quick), "B→Si quick"),
            (config(2, 500.0, "SiO2", Some(2.32), 500.0, DamageMode::Full), "He→SiO2 thin, transmits"),
        ] {
            let sim = Simulation::new(cfg).unwrap();
            let t = sim.run(0, 60);
            let s = t.summary();
            assert!(s.energy_balance_error.abs() < 1e-9, "{label}: balance error {}", s.energy_balance_error);
            assert_eq!(t.stopped + t.backscattered + t.transmitted, t.ions, "{label}: every ion accounted for");
        }
    }

    #[test]
    fn batches_merge_to_the_same_result() {
        let sim = Simulation::new(config(14, 20.0, "Si", None, 100.0, DamageMode::Full)).unwrap();
        let whole = sim.run(0, 40);
        let mut parts = sim.run(0, 13);
        parts.merge(&sim.run(13, 27));
        assert_eq!(whole.ions, parts.ions);
        assert_eq!(whole.collisions, parts.collisions);
        assert!((whole.sum_depth - parts.sum_depth).abs() < 1e-9 * whole.sum_depth.abs().max(1.0));
        assert_eq!(whole.vacancies, parts.vacancies);
    }

    /// The reported standard errors match the actual scatter of results
    /// between independent runs (different seeds).
    #[test]
    fn error_bars_match_run_to_run_scatter() {
        let runs = 40;
        let ions = 150;
        let mut values: Vec<[f64; 5]> = Vec::new();
        let mut errors: Vec<[f64; 5]> = Vec::new();
        for seed in 0..runs {
            let mut c = config(18, 3.0, "Cu", None, 30.0, DamageMode::Full);
            c.seed = 1000 + seed;
            c.trajectories = 0;
            let s = Simulation::new(c).unwrap().run(0, ions).summary();
            let e = &s.errors;
            values.push([s.mean_depth_nm, s.straggle_nm, s.vacancies_per_ion, s.sputter_yield, s.backscatter_fraction]);
            errors.push([e.mean_depth_nm, e.straggle_nm, e.vacancies_per_ion, e.sputter_yield, e.backscatter_fraction]);
        }
        let names = ["mean depth", "straggling", "vacancies", "sputter yield", "backscatter"];
        for k in 0..5 {
            let n = runs as f64;
            let mean = values.iter().map(|v| v[k]).sum::<f64>() / n;
            let scatter = (values.iter().map(|v| (v[k] - mean).powi(2)).sum::<f64>() / (n - 1.0)).sqrt();
            let reported = errors.iter().map(|e| e[k]).sum::<f64>() / n;
            let ratio = reported / scatter;
            eprintln!("{}: reported {reported:.4}, actual scatter {scatter:.4}, ratio {ratio:.2}", names[k]);
            // 40 runs pin the scatter to about ±11%; allow ±35%.
            assert!((0.65..1.35).contains(&ratio), "{}: reported error {reported:.4} vs scatter {scatter:.4} (ratio {ratio:.2})", names[k]);
        }
    }

    #[test]
    fn rejects_bad_configs() {
        let mut c = config(1, 10.0, "Si", None, 100.0, DamageMode::Quick);
        c.angle_deg = 90.0;
        assert!(Simulation::new(c).is_err());
        assert!(Simulation::new(config(1, 10.0, "SiO2", None, 100.0, DamageMode::Quick)).is_err());
        assert!(Simulation::new(config(1, 0.0, "Si", None, 100.0, DamageMode::Quick)).is_err());
        assert!(Simulation::new(config(1, 10.0, "Si", None, 0.0, DamageMode::Quick)).is_err());
    }

    #[test]
    fn sputter_yield_does_not_depend_on_displacement_energy() {
        // Surface atoms escape with the surface binding energy; the bulk
        // displacement threshold should only change the defect count.
        let mut a = config(18, 1.0, "Cu", None, 20.0, DamageMode::Full);
        let mut b = a.clone();
        a.layers[0].overrides = vec![ElementOverride { z: 29, displacement_ev: Some(30.0), surface_binding_ev: None }];
        b.layers[0].overrides = vec![ElementOverride { z: 29, displacement_ev: Some(15.0), surface_binding_ev: None }];
        let ya = Simulation::new(a).unwrap().run(0, 300).summary();
        let yb = Simulation::new(b).unwrap().run(0, 300).summary();
        assert!((ya.sputter_yield / yb.sputter_yield - 1.0).abs() < 0.15, "{} vs {}", ya.sputter_yield, yb.sputter_yield);
        assert!(yb.vacancies_per_ion > 1.5 * ya.vacancies_per_ion);
    }
}

#[cfg(test)]
mod dpa_tests {
    use super::*;

    fn cfg(formula: &str, mode: DamageMode) -> SimConfig {
        SimConfig {
            ion_z: 26,
            ion_mass: None,
            energy_kev: 100.0,
            angle_deg: 0.0,
            layers: vec![LayerConfig { name: String::new(), thickness_nm: 200.0, formula: formula.into(), density: None, overrides: vec![] }],
            mode,
            seed: 3,
            depth_bins: 40,
            trajectories: 0,
            lattice_binding_ev: 0.0,
            ion_cutoff_ev: 5.0,
        }
    }

    #[test]
    fn nrt_and_arc_tallies() {
        // Quick mode: NRT tally equals the vacancy tally.
        let t = Simulation::new(cfg("Fe", DamageMode::Quick)).unwrap().run(0, 50);
        let vac: f64 = t.vacancies[0].iter().sum();
        let nrt: f64 = t.nrt_displacements.iter().sum();
        assert!((vac - nrt).abs() < 1e-9 * vac.max(1.0));
        // Arc-dpa is available for Fe and is a fraction of NRT.
        assert!(t.arc_available);
        let s = t.summary();
        let arc = s.arc_displacements_per_ion.unwrap();
        assert!(arc > 0.2 * s.nrt_displacements_per_ion && arc < 0.7 * s.nrt_displacements_per_ion, "{arc} vs {}", s.nrt_displacements_per_ion);
        assert_eq!(t.atoms_per_cm3.len(), 40);
        // Full mode records the same primary-knock-on dpa quantities.
        let full = Simulation::new(cfg("Fe", DamageMode::Full)).unwrap().run(0, 20).summary();
        assert!(full.nrt_displacements_per_ion > 0.0 && full.damage_energy_per_ion > 0.0);
        // No published parameters for Si: arc-dpa not available.
        let si = Simulation::new(cfg("Si", DamageMode::Quick)).unwrap().run(0, 5).summary();
        assert!(si.arc_displacements_per_ion.is_none());
    }
}
