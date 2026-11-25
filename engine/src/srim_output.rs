//! SRIM-style output files (TDATA, RANGE, VACANCY, IONIZ, PHONON, NOVAC) from a
//! simulation tally, for workflows and scripts built around SRIM's files.
//!
//! The layout follows SRIM-2013's text files: a header describing the run, then
//! a depth table. Numbers are in standard scientific notation, and the files
//! are labeled as OPTI-TRIM output; they are not byte-identical to SRIM's.

use crate::elements;
use crate::simulation::{DamageMode, SimConfig};
use crate::tally::Tally;

const CRLF: &str = "\r\n";

fn e(x: f64) -> String {
    format!("{x:.4E}")
}

/// Header shared by all files: title, version, ion, target layers.
fn header(cfg: &SimConfig, file_title: &str) -> String {
    let ion = elements::by_z(cfg.ion_z).map_or("?".to_string(), |e| e.symbol.clone());
    let target = cfg.layers.iter().map(|l| if l.name.is_empty() { l.formula.clone() } else { l.name.clone() }).collect::<Vec<_>>().join(" / ");
    let mut s = String::new();
    s += &format!("====== {ion} ({} keV) into {target} ======{CRLF}", cfg.energy_kev);
    s += &format!("        OPTI-TRIM {} (SRIM-style output){CRLF}", crate::VERSION);
    s += &format!("=================================================={CRLF}");
    s += &format!("      {file_title}{CRLF}");
    s += &format!("=================================================={CRLF}");
    s += &format!("--------------------------------------------------------------------{CRLF}");
    s += match cfg.mode {
        DamageMode::Quick => "    Recoil/Damage Calculations made with Kinchin-Pease Estimates    ",
        DamageMode::Full => "    Recoil/Damage Calculations made with Full Cascades              ",
    };
    s += CRLF;
    s += &format!("--------------------------------------------------------------------{CRLF}");
    s
}

fn target_block(cfg: &SimConfig) -> String {
    let mut s = format!("============= TARGET MATERIAL ======================================{CRLF}");
    for (i, l) in cfg.layers.iter().enumerate() {
        s += &format!("  Layer # {} - {}{CRLF}", i + 1, if l.name.is_empty() { &l.formula } else { &l.name });
        s += &format!("  Layer # {} - Width = {} A, formula {}", i + 1, l.thickness_nm * 10.0, l.formula);
        if let Some(d) = l.density {
            s += &format!(", density {d} g/cm3");
        }
        s += CRLF;
    }
    s += &format!("===================================================================={CRLF}");
    s
}

/// Depth (Å) at the end of each bin, as SRIM lists it.
fn depths(t: &Tally) -> Vec<f64> {
    (1..=t.depth_bins).map(|i| i as f64 * t.bin_width_nm * 10.0).collect()
}

pub fn tdata(cfg: &SimConfig, t: &Tally) -> String {
    let s = t.summary();
    let ion = elements::by_z(cfg.ion_z).map_or("?".to_string(), |e| e.symbol.clone());
    let mut o = header(cfg, "Data  of  TRIM  Calculation");
    o += &format!("Ion =  {ion} ({})   Ion Mass= {:.4}{CRLF}", cfg.ion_z, cfg.ion_mass.or_else(|| crate::isotopes::default_ion_mass(cfg.ion_z)).unwrap_or(0.0));
    o += &format!("Energy  = {} keV{CRLF}", cfg.energy_kev);
    o += &format!("Ion Angle to Surface = {} degrees{CRLF}", cfg.angle_deg);
    o += &target_block(cfg);
    o += &format!("Total Ions calculated =  {}{CRLF}", t.ions);
    o += &format!("Average Range         =   {} Angstroms{CRLF}", e(s.mean_depth_nm * 10.0));
    o += &format!("Average Straggling    =   {} Angstroms{CRLF}", e(s.straggle_nm * 10.0));
    o += &format!("Average Vacancy/Ion   =   {}{CRLF}", e(s.vacancies_per_ion));
    o += &format!("NRT Displacements/Ion =   {}{CRLF}", e(s.nrt_displacements_per_ion));
    if let Some(arc) = s.arc_displacements_per_ion {
        o += &format!("arc-dpa Displacements/Ion = {}{CRLF}", e(arc));
    }
    o += &format!("===================================================================={CRLF}");
    o += &format!("Total Backscattered Ions=  {} {CRLF}", t.backscattered);
    o += &format!("Total Transmitted Ions  =  {} {CRLF}", t.transmitted);
    if cfg.mode == DamageMode::Full {
        o += &format!("Total Sputtered Atoms   =  {} ({} per ion){CRLF}", t.sputtered.iter().sum::<f64>(), e(s.sputter_yield));
    }
    o += &format!("===================================================================={CRLF}");
    o
}

pub fn range(cfg: &SimConfig, t: &Tally) -> String {
    let s = t.summary();
    let n = t.ions.max(1) as f64;
    let bin_cm = t.bin_width_nm * 1e-7;
    let mut o = header(cfg, "ION and final RECOIL ATOM Distributions");
    o += &target_block(cfg);
    o += &format!(" Total Ions calculated ={}{CRLF}", t.ions);
    o += &format!(" Ion Average Range =   {} A   Straggling =   {} A{CRLF}", e(s.mean_depth_nm * 10.0), e(s.straggle_nm * 10.0));
    o += &format!(" Ion Lateral Straggling =   {} A{CRLF}", e(s.lateral_straggle_nm * 10.0));
    o += &format!(" Ion Radial  Range =   {} A{CRLF}", e(s.mean_radial_nm * 10.0));
    o += &format!(" Transmitted Ions = {};  Backscattered Ions = {}{CRLF}", t.transmitted, t.backscattered);
    o += &format!("================================================================={CRLF}");
    o += &format!("  Table Distribution Units are >>>  (Atoms/cm3) / (Atoms/cm2)  <<<  {CRLF}");
    o += &format!("================================================================={CRLF}");
    o += &format!("   DEPTH          {}       Recoil     {CRLF}", elements::by_z(cfg.ion_z).map_or("Ion".into(), |e| e.symbol.clone()));
    o += &format!("   (Ang.)       Ions     Distribution{CRLF}");
    o += &format!("-----------  ----------  ------------{CRLF}");
    for (i, d) in depths(t).iter().enumerate() {
        let recoils = if cfg.mode == DamageMode::Full { t.interstitials[i] } else { 0.0 };
        o += &format!("{}  {}  {}{CRLF}", e(*d), e(t.range_hist[i] / n / bin_cm), e(recoils / n / bin_cm));
    }
    o
}

pub fn vacancy(cfg: &SimConfig, t: &Tally) -> String {
    let n = t.ions.max(1) as f64;
    let bin_a = t.bin_width_nm * 10.0;
    let mut o = header(cfg, "Distribution of Vacancies");
    o += &target_block(cfg);
    o += &format!(" Total Target Vacancies     = {} /Ion{CRLF}", e(t.summary().vacancies_per_ion));
    o += &format!("==========================================================={CRLF}");
    o += &format!("  Table Distribution Units are >>>  Number / (Angstrom-Ion)  <<<{CRLF}");
    o += &format!("==========================================================={CRLF}");
    o += &format!("   TARGET     {}  NRT-Knock-Ons{CRLF}", t.species.iter().map(|s| format!("  {s:<9}")).collect::<String>());
    o += &format!("   DEPTH     {}  (Ions){CRLF}", t.species.iter().map(|_| "  Vacancies").collect::<String>());
    o += &format!("   (Ang.)    {}{CRLF}", t.species.iter().map(|_| "  ---------").collect::<String>());
    for (i, d) in depths(t).iter().enumerate() {
        let per: String = t.vacancies.iter().map(|v| format!("  {}", e(v[i] / n / bin_a))).collect();
        o += &format!("{}{per}  {}{CRLF}", e(*d), e(t.nrt_displacements[i] / n / bin_a));
    }
    o
}

fn energy_table(cfg: &SimConfig, t: &Tally, title: &str, ions: &[f64], recoils: &[f64]) -> String {
    let n = t.ions.max(1) as f64;
    let bin_a = t.bin_width_nm * 10.0;
    let mut o = header(cfg, title);
    o += &target_block(cfg);
    o += &format!("==========================================================={CRLF}");
    o += &format!("  Table Distribution Units are >>>  eV / (Angstrom-Ion)  <<<{CRLF}");
    o += &format!("==========================================================={CRLF}");
    o += &format!("  DEPTH         by           by     {CRLF}");
    o += &format!("  (Ang)        IONS         RECOILS {CRLF}");
    o += &format!("-----------  -----------  -----------{CRLF}");
    for (i, d) in depths(t).iter().enumerate() {
        o += &format!("{}  {}  {}{CRLF}", e(*d), e(ions[i] / n / bin_a), e(recoils[i] / n / bin_a));
    }
    o
}

pub fn ioniz(cfg: &SimConfig, t: &Tally) -> String {
    energy_table(cfg, t, "Ionization", &t.ionization_ion, &t.ionization_recoil)
}

pub fn phonon(cfg: &SimConfig, t: &Tally) -> String {
    energy_table(cfg, t, "Distribution of Phonons", &t.phonon_ion, &t.phonon_recoil)
}

pub fn novac(cfg: &SimConfig, t: &Tally) -> String {
    let n = t.ions.max(1) as f64;
    let bin_a = t.bin_width_nm * 10.0;
    let mut o = header(cfg, "Replacement Collisions");
    o += &target_block(cfg);
    o += &format!(" Total Replacement Collisions = {} /Ion{CRLF}", e(t.summary().replacements_per_ion));
    o += &format!("  Table Distribution Units are >>>  Number / (Angstrom-Ion)  <<<{CRLF}");
    o += &format!("  DEPTH       Number of{CRLF}");
    o += &format!("  (Ang.)     Replacement{CRLF}");
    o += &format!("-----------  -----------{CRLF}");
    for (i, d) in depths(t).iter().enumerate() {
        o += &format!("{}  {}{CRLF}", e(*d), e(t.replacements[i] / n / bin_a));
    }
    o
}

/// Energy given to target atoms in collisions, by depth: from the ion, and
/// received by each element (from the ion and from recoils).
pub fn e2recoil(cfg: &SimConfig, t: &Tally) -> String {
    let n = t.ions.max(1) as f64;
    let bin_a = t.bin_width_nm * 10.0;
    let mut o = header(cfg, "Energy Transferred to Recoil Atoms");
    o += &target_block(cfg);
    o += &format!("==========================================================={CRLF}");
    o += &format!("  Table Distribution Units are >>>  eV / (Angstrom-Ion)  <<<{CRLF}");
    o += &format!("==========================================================={CRLF}");
    o += &format!("   DEPTH       Energy    {}{CRLF}", t.species.iter().map(|s| format!("  {s:<11}")).collect::<String>());
    o += &format!("   (Ang.)     from Ions  {}{CRLF}", t.species.iter().map(|_| "  Received   ").collect::<String>());
    o += &format!("-----------  -----------{}{CRLF}", t.species.iter().map(|_| "  -----------").collect::<String>());
    for (i, d) in depths(t).iter().enumerate() {
        let per: String = t.recoil_received.iter().map(|v| format!("  {}", e(v.get(i).copied().unwrap_or(0.0) / n / bin_a))).collect();
        o += &format!("{}  {}{per}{CRLF}", e(*d), e(t.recoil_from_ion.get(i).copied().unwrap_or(0.0) / n / bin_a));
    }
    o
}

/// Lateral spread of stopped ions by depth.
pub fn lateral(cfg: &SimConfig, t: &Tally) -> String {
    let mut o = header(cfg, "Lateral Spread of Ions");
    o += &target_block(cfg);
    o += &format!(" Ions stopped in each depth bin; Y is one lateral direction, radial is from the beam axis.{CRLF}");
    o += &format!("==========================================================================={CRLF}");
    o += &format!("   DEPTH        Ions      Mean |Y|     RMS Y     Mean Radial{CRLF}");
    o += &format!("   (Ang.)      Stopped     (Ang.)      (Ang.)      (Ang.)   {CRLF}");
    o += &format!("-----------  ----------  ----------  ----------  ----------{CRLF}");
    for (i, d) in depths(t).iter().enumerate() {
        let c = t.range_hist[i];
        let mean = |v: &Vec<f64>| if c > 0.0 { v.get(i).copied().unwrap_or(0.0) / c } else { 0.0 };
        o += &format!(
            "{}  {}  {}  {}  {}{CRLF}",
            e(*d),
            e(c),
            e(mean(&t.lateral_abs) * 10.0),
            e(mean(&t.lateral_sq).sqrt() * 10.0),
            e(mean(&t.radial) * 10.0)
        );
    }
    o
}

/// Per-atom list of atoms leaving the target (SRIM's BACKSCAT/TRANSMIT/SPUTTER).
fn exit_list(cfg: &SimConfig, title: &str, tag: char, total: u64, rows: &[crate::tally::ExitRecord]) -> String {
    let mut o = header(cfg, title);
    o += &format!(" Total in this run = {total}; listed below = {}", rows.len());
    if (rows.len() as u64) < total {
        o += " (the lowest-numbered ions; OPTI-TRIM keeps up to 1000)";
    }
    o += CRLF;
    o += &format!(" Positions are where the atom crosses the surface. Energy is after leaving.{CRLF}");
    o += &format!("=================================================================================================={CRLF}");
    o += &format!(" Ion   Atom    Energy       Depth X      Lateral Y    Lateral Z     Atom Direction{CRLF}");
    o += &format!(" Numb  Numb     (eV)         (Ang)        (Ang)        (Ang)     Cos(X)  Cos(Y)  Cos(Z){CRLF}");
    o += &format!("--------------------------------------------------------------------------------------------------{CRLF}");
    for r in rows {
        o += &format!(
            "{tag}{:>6} {:>4}  {}  {}  {}  {}  {:7.4} {:7.4} {:7.4}{CRLF}",
            r[0] as u64 + 1,
            r[1] as u32,
            e(r[2]),
            e(r[3] * 10.0),
            e(r[4] * 10.0),
            e(r[5] * 10.0),
            r[6],
            r[7],
            r[8]
        );
    }
    o
}

pub fn backscat(cfg: &SimConfig, t: &Tally) -> String {
    exit_list(cfg, "Backscattered Ions", 'B', t.backscattered, &t.backscatter_exits)
}

pub fn transmit(cfg: &SimConfig, t: &Tally) -> String {
    exit_list(cfg, "Transmitted Ions", 'T', t.transmitted, &t.transmit_exits)
}

pub fn sputter(cfg: &SimConfig, t: &Tally) -> String {
    exit_list(cfg, "Sputtered Atoms", 'S', t.sputtered.iter().sum::<f64>() as u64, &t.sputter_exits)
}

/// All files as (file name, contents).
pub fn all(cfg: &SimConfig, t: &Tally) -> Vec<(String, String)> {
    let mut files = vec![
        ("TDATA.txt".to_string(), tdata(cfg, t)),
        ("RANGE.txt".to_string(), range(cfg, t)),
        ("VACANCY.txt".to_string(), vacancy(cfg, t)),
        ("IONIZ.txt".to_string(), ioniz(cfg, t)),
        ("PHONON.txt".to_string(), phonon(cfg, t)),
        ("E2RECOIL.txt".to_string(), e2recoil(cfg, t)),
        ("LATERAL.txt".to_string(), lateral(cfg, t)),
    ];
    if cfg.mode == DamageMode::Full {
        files.push(("NOVAC.txt".to_string(), novac(cfg, t)));
    }
    if t.backscattered > 0 {
        files.push(("BACKSCAT.txt".to_string(), backscat(cfg, t)));
    }
    if t.transmitted > 0 {
        files.push(("TRANSMIT.txt".to_string(), transmit(cfg, t)));
    }
    if cfg.mode == DamageMode::Full && !t.sputter_exits.is_empty() {
        files.push(("SPUTTER.txt".to_string(), sputter(cfg, t)));
    }
    files
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::simulation::{LayerConfig, Simulation};

    #[test]
    fn files_are_consistent_with_the_tally() {
        let cfg = SimConfig {
            ion_z: 5,
            ion_mass: None,
            energy_kev: 20.0,
            angle_deg: 0.0,
            layers: vec![LayerConfig { name: "Si".into(), thickness_nm: 200.0, formula: "Si".into(), density: None, overrides: vec![] }],
            mode: DamageMode::Quick,
            seed: 1,
            depth_bins: 50,
            trajectories: 0,
            lattice_binding_ev: 0.0,
            ion_cutoff_ev: 5.0,
        };
        let t = Simulation::new(cfg.clone()).unwrap().run(0, 200);
        let files = all(&cfg, &t);
        let file = |name: &str| &files.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name} missing")).1;
        assert!(files.len() >= 7);
        let range = file("RANGE.txt");
        // Integrating the RANGE.txt table over depth gives the stopped fraction.
        let bin_cm = t.bin_width_nm * 1e-7;
        let integral: f64 = range
            .lines()
            .filter_map(|l| {
                let v: Vec<f64> = l.split_whitespace().filter_map(|x| x.parse().ok()).collect();
                (v.len() == 3).then(|| v[1] * bin_cm)
            })
            .sum();
        let stopped = t.stopped as f64 / t.ions as f64;
        assert!((integral - stopped).abs() < 1e-3, "{integral} vs {stopped}");
        // IONIZ table × bin width × ions sums to the deposited ionization energy.
        let ioniz = file("IONIZ.txt");
        let total: f64 = ioniz
            .lines()
            .filter_map(|l| {
                let v: Vec<f64> = l.split_whitespace().filter_map(|x| x.parse().ok()).collect();
                (v.len() == 3).then(|| (v[1] + v[2]) * t.bin_width_nm * 10.0 * t.ions as f64)
            })
            .sum();
        let expected: f64 = t.ionization_ion.iter().chain(&t.ionization_recoil).sum();
        assert!((total / expected - 1.0).abs() < 1e-3, "{total} vs {expected}");
        assert!(files.iter().all(|(_, text)| text.contains("OPTI-TRIM")));
        // LATERAL lists every stopped ion once.
        let listed: f64 = file("LATERAL.txt")
            .lines()
            .filter_map(|l| {
                let v: Vec<f64> = l.split_whitespace().filter_map(|x| x.parse().ok()).collect();
                (v.len() == 5).then(|| v[1])
            })
            .sum();
        assert_eq!(listed, t.stopped as f64);
    }

    #[test]
    fn exit_records_are_on_the_surface_and_split_independent() {
        let cfg = SimConfig {
            ion_z: 18,
            ion_mass: None,
            energy_kev: 2.0,
            angle_deg: 0.0,
            layers: vec![LayerConfig { name: "Cu".into(), thickness_nm: 20.0, formula: "Cu".into(), density: None, overrides: vec![] }],
            mode: DamageMode::Full,
            seed: 3,
            depth_bins: 20,
            trajectories: 0,
            lattice_binding_ev: 0.0,
            ion_cutoff_ev: 5.0,
        };
        let sim = Simulation::new(cfg.clone()).unwrap();
        let whole = sim.run(0, 400);
        let mut split = sim.run(200, 200);
        split.merge(&sim.run(0, 200));
        assert!(!whole.sputter_exits.is_empty() && !whole.backscatter_exits.is_empty());
        assert_eq!(whole.sputter_exits, split.sputter_exits);
        assert_eq!(whole.backscatter_exits, split.backscatter_exits);
        assert_eq!(whole.sputter_exits.len() as f64, whole.sputtered.iter().sum::<f64>().min(1000.0));
        for r in whole.sputter_exits.iter().chain(&whole.backscatter_exits) {
            assert!(r[3].abs() < 1e-9, "x at the front surface: {r:?}");
            assert!(r[6] < 0.0, "moving outward: {r:?}");
            let norm = r[6] * r[6] + r[7] * r[7] + r[8] * r[8];
            assert!((norm - 1.0).abs() < 1e-9, "unit direction: {r:?}");
        }
        let text = sputter(&cfg, &whole);
        assert_eq!(text.lines().filter(|l| l.starts_with('S')).count(), whole.sputter_exits.len());
        // Energy given to recoils is shared out among the target elements.
        let from_ion: f64 = whole.recoil_from_ion.iter().sum();
        let received: f64 = whole.recoil_received.iter().flatten().sum();
        assert!(from_ion > 0.0 && received >= from_ion);
    }
}
