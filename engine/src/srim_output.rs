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

/// All files as (file name, contents).
pub fn all(cfg: &SimConfig, t: &Tally) -> Vec<(String, String)> {
    let mut files = vec![
        ("TDATA.txt".to_string(), tdata(cfg, t)),
        ("RANGE.txt".to_string(), range(cfg, t)),
        ("VACANCY.txt".to_string(), vacancy(cfg, t)),
        ("IONIZ.txt".to_string(), ioniz(cfg, t)),
        ("PHONON.txt".to_string(), phonon(cfg, t)),
    ];
    if cfg.mode == DamageMode::Full {
        files.push(("NOVAC.txt".to_string(), novac(cfg, t)));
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
        assert_eq!(files.len(), 5);
        let range = &files[1].1;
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
        let ioniz = &files[3].1;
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
    }
}
