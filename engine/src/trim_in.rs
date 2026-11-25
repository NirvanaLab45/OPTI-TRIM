//! Reading and writing SRIM-2013's `TRIM.IN` input file.
//!
//! The file is line-oriented: fixed header lines, each followed by a data line,
//! with the target elements and layers as tables. Sections are found by their
//! header text, so extra spaces and Windows line endings are fine.

use crate::damage::default_binding;
use crate::elements;
use crate::simulation::{DamageMode, ElementOverride, LayerConfig, SimConfig};
use crate::target::{parse_formula, EngineError};
use serde::Serialize;

/// A `TRIM.IN` turned into OPTI-TRIM settings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimInput {
    pub config: SimConfig,
    /// Number of ions requested in the file.
    pub ions: u64,
    /// Plain-language notes on anything that could not be carried over exactly.
    pub warnings: Vec<String>,
}

fn err<T>(msg: impl Into<String>) -> Result<T, EngineError> {
    Err(EngineError(msg.into()))
}

fn numbers(line: &str) -> Vec<f64> {
    line.split_whitespace().filter_map(|t| t.parse::<f64>().ok()).collect()
}

/// Index of the first line containing `needle` (case-insensitive), from `from`.
fn find(lines: &[&str], needle: &str, from: usize) -> Result<usize, EngineError> {
    let n = needle.to_lowercase();
    lines
        .iter()
        .enumerate()
        .skip(from)
        .find(|(_, l)| l.to_lowercase().contains(&n))
        .map(|(i, _)| i)
        .ok_or_else(|| EngineError(format!("This doesn't look like a TRIM.IN file: no \"{needle}\" line.")))
}

fn data_after<'a>(lines: &[&'a str], header: usize, what: &str) -> Result<&'a str, EngineError> {
    lines.get(header + 1).copied().ok_or_else(|| EngineError(format!("TRIM.IN ends before the {what} line.")))
}

/// Formats a stoichiometry number compactly (no trailing zeros).
fn stoich(x: f64) -> String {
    let s = format!("{x:.6}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "1" { String::new() } else { s.to_string() }
}

pub fn parse(text: &str) -> Result<TrimInput, EngineError> {
    let lines: Vec<&str> = text.lines().map(|l| l.trim_end_matches('\r')).collect();
    let mut warnings = Vec::new();

    // Ion: Z1, M1, Energy (keV), Angle, Number, Bragg Corr, AutoSave Number.
    let h = find(&lines, "Ion: Z1", 0)?;
    let ion = numbers(data_after(&lines, h, "ion")?);
    if ion.len() < 5 {
        return err("The ion line of TRIM.IN should have Z1, mass, energy, angle and number of ions.");
    }
    let (ion_z, ion_mass, energy_kev, angle_deg) = (ion[0] as u32, ion[1], ion[2], ion[3]);
    let ions = ion[4].max(1.0) as u64;

    // Cascades, random number seed, reminders.
    let h = find(&lines, "Cascades", h)?;
    let casc = numbers(data_after(&lines, h, "damage type")?);
    let mode = match casc.first().copied().unwrap_or(1.0) as i64 {
        1 => DamageMode::Quick,
        2 | 3 => DamageMode::Full,
        other => {
            return err(format!(
                "TRIM.IN damage type {other} (ion or neutron distributions) isn't supported yet. Use 1 (quick), 2 or 3 (full cascade)."
            ))
        }
    };
    let seed = casc.get(1).copied().unwrap_or(0.0);
    let seed = if seed > 0.0 { seed as u64 } else { 1 };

    // "Name" number-of-elements number-of-layers.
    let h = find(&lines, "Target material", h)?;
    let target_line = data_after(&lines, h, "target")?;
    let after_name = target_line.rsplit_once('"').map_or(target_line, |(_, rest)| rest);
    let counts = numbers(after_name);
    if counts.len() < 2 {
        return err("The target line of TRIM.IN should give the number of elements and layers.");
    }
    let (n_el, n_layers) = (counts[0] as usize, counts[1] as usize);

    // Target elements: "Atom 1 = Sm =       62  150.36".
    let h = find(&lines, "Target Elements", h)?;
    let mut els = Vec::new();
    for i in 0..n_el {
        let line = lines.get(h + 1 + i).ok_or_else(|| EngineError("TRIM.IN ends inside the element list.".into()))?;
        let nums = numbers(line.rsplit('=').next().unwrap_or(""));
        let z = *nums.first().ok_or_else(|| EngineError(format!("Can't read target element {} in TRIM.IN.", i + 1)))? as u32;
        if elements::by_z(z).is_none() {
            return err(format!("Target element Z = {z} in TRIM.IN is outside 1–92."));
        }
        els.push(z);
    }

    // Layers: index, "name", width (Å), density (g/cm³), one stoichiometry per element.
    let h = find(&lines, "Numb.", h)?;
    let mut layers = Vec::new();
    for i in 0..n_layers {
        let line = lines.get(h + 1 + i).ok_or_else(|| EngineError("TRIM.IN ends inside the layer list.".into()))?;
        let mut parts = line.splitn(3, '"');
        let _index = parts.next();
        let name = parts.next().unwrap_or("").trim().to_string();
        let nums = numbers(parts.next().unwrap_or(""));
        if nums.len() < 2 + n_el {
            return err(format!("Layer {} in TRIM.IN should have width, density and {n_el} stoichiometry values.", i + 1));
        }
        let formula: String = els
            .iter()
            .zip(&nums[2..2 + n_el])
            .filter(|(_, x)| **x > 0.0)
            .map(|(z, x)| format!("{}{}", elements::by_z(*z).unwrap().symbol, stoich(*x)))
            .collect();
        if formula.is_empty() {
            return err(format!("Layer {} in TRIM.IN has no elements with a stoichiometry above zero.", i + 1));
        }
        layers.push((name, nums[0] / 10.0, nums[1], formula));
    }

    // Phases (0 solid, 1 gas): OPTI-TRIM treats every layer as a solid of the given density.
    if let Ok(hp) = find(&lines, "Target layer phases", h) {
        if numbers(data_after(&lines, hp, "phase")?).iter().any(|&p| p > 0.0) {
            warnings.push("Gas-phase layers are simulated as amorphous solids of the given density (OPTI-TRIM has no gas-phase stopping yet).".into());
        }
    }

    let per_element = |needle: &str| -> Result<Option<Vec<f64>>, EngineError> {
        match find(&lines, needle, h) {
            Ok(i) => Ok(Some(numbers(data_after(&lines, i, needle)?))),
            Err(_) => Ok(None),
        }
    };
    let ed = per_element("displacement energies")?;
    let el = per_element("lattice binding energies")?;
    let es = per_element("surface binding energies")?;

    let overrides: Vec<ElementOverride> = els
        .iter()
        .enumerate()
        .map(|(i, &z)| ElementOverride {
            z,
            displacement_ev: ed.as_ref().and_then(|v| v.get(i).copied()),
            surface_binding_ev: es.as_ref().and_then(|v| v.get(i).copied()),
        })
        .collect();

    // OPTI-TRIM has one lattice binding energy for all elements.
    let lattice_binding_ev = match &el {
        Some(v) if !v.is_empty() => {
            let lb = v.iter().take(n_el).copied().fold(f64::NAN, f64::max);
            if v.iter().take(n_el).any(|&x| (x - lb).abs() > 1e-9) {
                warnings.push(format!("TRIM.IN gives different lattice binding energies per element; OPTI-TRIM uses one value for all ({lb} eV, the largest)."));
            }
            lb
        }
        _ => 0.0,
    };

    let config = SimConfig {
        ion_z,
        ion_mass: Some(ion_mass),
        energy_kev,
        angle_deg,
        layers: layers
            .into_iter()
            .map(|(name, thickness_nm, density, formula)| {
                let present: Vec<u32> = parse_formula(&formula).map(|c| c.into_iter().map(|(z, _)| z).collect()).unwrap_or_default();
                LayerConfig {
                    name,
                    thickness_nm,
                    formula,
                    density: Some(density),
                    overrides: overrides.iter().filter(|o| present.contains(&o.z)).cloned().collect(),
                }
            })
            .collect(),
        mode,
        seed,
        depth_bins: 100,
        trajectories: 60,
        lattice_binding_ev,
        ion_cutoff_ev: 5.0,
    };
    if casc.first().copied() == Some(2.0) {
        warnings.push("SRIM's \"full damage cascades\" (2) is run with OPTI-TRIM's full cascade, which always uses one collision per atomic layer (like SRIM's option 3).".into());
    }
    Ok(TrimInput { config, ions, warnings })
}

/// Writes settings as a SRIM-2013 `TRIM.IN`.
pub fn write(cfg: &SimConfig, ions: u64) -> Result<String, EngineError> {
    // Elements in order of first appearance across layers, with atom fractions per layer.
    let mut els: Vec<u32> = Vec::new();
    let mut fractions: Vec<Vec<(u32, f64)>> = Vec::new();
    for l in &cfg.layers {
        let counts = parse_formula(&l.formula)?;
        let total: f64 = counts.iter().map(|(_, n)| n).sum();
        for &(z, _) in &counts {
            if !els.contains(&z) {
                els.push(z);
            }
        }
        fractions.push(counts.iter().map(|&(z, n)| (z, n / total)).collect());
    }
    let ion = elements::by_z(cfg.ion_z).ok_or_else(|| EngineError("Ion Z must be 1–92.".into()))?;
    let ion_mass = cfg.ion_mass.or_else(|| crate::isotopes::default_ion_mass(cfg.ion_z)).unwrap();
    let override_for = |z: u32| cfg.layers.iter().flat_map(|l| &l.overrides).find(|o| o.z == z);
    let sym = |z: u32| elements::by_z(z).unwrap().symbol.clone();

    let mut out = String::new();
    let mut line = |s: String| {
        out.push_str(&s);
        out.push_str("\r\n");
    };
    line("==> SRIM-2013.00 This file controls TRIM Calculations.".into());
    line("Ion: Z1 ,  M1,  Energy (keV), Angle,Number,Bragg Corr,AutoSave Number.".into());
    line(format!("     {}  {:.3}         {}       {}   {}        1    {}", cfg.ion_z, ion_mass, cfg.energy_kev, cfg.angle_deg, ions, ions));
    line("Cascades(1=No;2=Full;3=Sputt;4-5=Ions;6-7=Neutrons), Random Number Seed, Reminders".into());
    let casc = match cfg.mode {
        DamageMode::Quick => 1,
        DamageMode::Full => 3,
    };
    line(format!("                      {casc}                                   {}       0", cfg.seed));
    line("Diskfiles (0=no,1=yes): Ranges, Backscatt, Transmit, Sputtered, Collisions(1=Ion;2=Ion+Recoils), Special EXYZ.txt file".into());
    line("                          0       0           0       0               0                               0".into());
    line("Target material : Number of Elements & Layers".into());
    let layer_label = |l: &LayerConfig| if l.name.is_empty() { l.formula.clone() } else { l.name.clone() };
    let title: String = format!("{} ({}) into {}", ion.symbol, cfg.energy_kev, cfg.layers.iter().map(layer_label).collect::<Vec<_>>().join("/"));
    line(format!("\"{:<40}\"       {}               {}", title.chars().take(40).collect::<String>(), els.len(), cfg.layers.len()));
    line("PlotType (0-5); Plot Depths: Xmin, Xmax(Ang.) [=0 0 for Viewing Full Target]".into());
    line("       5                         0            0".into());
    line("Target Elements:    Z   Mass(amu)".into());
    for (i, &z) in els.iter().enumerate() {
        line(format!("Atom {} = {} =       {}  {:.3}", i + 1, sym(z), z, elements::by_z(z).unwrap().mass_amu));
    }
    line(format!("Layer   Layer Name /               Width Density    {}", els.iter().map(|&z| format!("{}({z})", sym(z))).collect::<Vec<_>>().join("  ")));
    line(format!("Numb.   Description                (Ang) (g/cm3)    {}", els.iter().map(|_| "Stoich").collect::<Vec<_>>().join("  ")));
    for (i, (l, fr)) in cfg.layers.iter().zip(&fractions).enumerate() {
        let density = match l.density {
            Some(d) => d,
            None => crate::target::Material::from_formula(&l.formula, None)?.density_g_cm3,
        };
        let name = if l.name.is_empty() { l.formula.clone() } else { l.name.clone() };
        let st: Vec<String> = els.iter().map(|z| format!("{:.6}", fr.iter().find(|(zz, _)| zz == z).map_or(0.0, |(_, x)| *x))).collect();
        line(format!(" {}      \"{}\"           {}  {} {}", i + 1, name, l.thickness_nm * 10.0, density, st.join(" ")));
    }
    line("0  Target layer phases (0=Solid, 1=Gas)".into());
    line(cfg.layers.iter().map(|_| "0").collect::<Vec<_>>().join(" ") + " ");
    line("Target Compound Corrections (Bragg)".into());
    line(cfg.layers.iter().map(|_| " 1").collect::<Vec<_>>().join("  ") + "  ");
    let per_el = |f: &dyn Fn(u32) -> f64| els.iter().map(|&z| format!("{}", f(z))).collect::<Vec<_>>().join("      ");
    line("Individual target atom displacement energies (eV)".into());
    line(format!("      {}", per_el(&|z| override_for(z).and_then(|o| o.displacement_ev).unwrap_or(default_binding(z).unwrap().displacement))));
    line("Individual target atom lattice binding energies (eV)".into());
    line(format!("       {}", per_el(&|_| cfg.lattice_binding_ev)));
    line("Individual target atom surface binding energies (eV)".into());
    line(format!("    {}", per_el(&|z| override_for(z).and_then(|o| o.surface_binding_ev).unwrap_or(default_binding(z).unwrap().surface))));
    line("Stopping Power Version (1=2011, 0=2011)".into());
    line(" 0 ".into());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "==> SRIM-2013.00 This file controls TRIM Calculations.\r
Ion: Z1 ,  M1,  Energy (keV), Angle,Number,Bragg Corr,AutoSave Number.\r
     7  14.003         20       7   2000        1    2000\r
Cascades(1=No;2=Full;3=Sputt;4-5=Ions;6-7=Neutrons), Random Number Seed, Reminders\r
                      1                                   0       0\r
Diskfiles (0=no,1=yes): Ranges, Backscatt, Transmit, Sputtered, Collisions(1=Ion;2=Ion+Recoils), Special EXYZ.txt file\r
                          1       0           0       0               0                               0\r
Target material : Number of Elements & Layers\r
\"N (20) into Sm2Fe17 on Fe                \"       2               2\r
PlotType (0-5); Plot Depths: Xmin, Xmax(Ang.) [=0 0 for Viewing Full Target]\r
       0                         0            3000\r
Target Elements:    Z   Mass(amu)\r
Atom 1 = Sm =       62  150.36\r
Atom 2 = Fe =       26  55.847\r
Layer   Layer Name /               Width Density    Sm(62)  Fe(26)\r
Numb.   Description                (Ang) (g/cm3)    Stoich  Stoich\r
 1      \"Sm2Fe17 film\"           500  7.9 .105263 .894737\r
 2      \"Iron\"           2000  7.865 0 1\r
0  Target layer phases (0=Solid, 1=Gas)\r
0 0 \r
Target Compound Corrections (Bragg)\r
 1  1  \r
Individual target atom displacement energies (eV)\r
      25      25\r
Individual target atom lattice binding energies (eV)\r
       3       3\r
Individual target atom surface binding energies (eV)\r
    2.16    4.34\r
Stopping Power Version (1=2011, 0=2011)\r
 0 \r
";

    #[test]
    fn parses_a_srim_file() {
        let t = parse(SAMPLE).unwrap();
        let c = &t.config;
        assert_eq!((c.ion_z, c.energy_kev, c.angle_deg, t.ions), (7, 20.0, 7.0, 2000));
        assert_eq!(c.ion_mass, Some(14.003));
        assert_eq!(c.mode, DamageMode::Quick);
        assert_eq!(c.layers.len(), 2);
        assert_eq!(c.layers[0].name, "Sm2Fe17 film");
        assert_eq!(c.layers[0].formula, "Sm0.105263Fe0.894737");
        assert_eq!((c.layers[0].thickness_nm, c.layers[0].density), (50.0, Some(7.9)));
        assert_eq!(c.layers[1].formula, "Fe");
        assert_eq!(c.lattice_binding_ev, 3.0);
        let sm = c.layers[0].overrides.iter().find(|o| o.z == 62).unwrap();
        assert_eq!((sm.displacement_ev, sm.surface_binding_ev), (Some(25.0), Some(2.16)));
        // The iron layer only carries iron's binding energies.
        assert!(c.layers[1].overrides.iter().all(|o| o.z == 26));
        assert!(t.warnings.is_empty(), "{:?}", t.warnings);
        // The parsed settings run.
        crate::simulation::Simulation::new(c.clone()).unwrap();
    }

    #[test]
    fn round_trips() {
        let first = parse(SAMPLE).unwrap();
        let text = write(&first.config, first.ions).unwrap();
        let again = parse(&text).unwrap();
        let (a, b) = (&first.config, &again.config);
        assert_eq!((a.ion_z, a.energy_kev, a.angle_deg, a.mode), (b.ion_z, b.energy_kev, b.angle_deg, b.mode));
        assert_eq!(first.ions, again.ions);
        for (la, lb) in a.layers.iter().zip(&b.layers) {
            assert_eq!((la.thickness_nm, la.density), (lb.thickness_nm, lb.density));
            let fa = parse_formula(&la.formula).unwrap();
            let fb = parse_formula(&lb.formula).unwrap();
            let (ta, tb): (f64, f64) = (fa.iter().map(|x| x.1).sum(), fb.iter().map(|x| x.1).sum());
            for ((za, xa), (zb, xb)) in fa.iter().zip(&fb) {
                assert_eq!(za, zb);
                assert!((xa / ta - xb / tb).abs() < 1e-5);
            }
        }
        assert_eq!(a.lattice_binding_ev, b.lattice_binding_ev);
    }

    #[test]
    fn rejects_unsupported_and_garbage() {
        assert!(parse("hello").is_err());
        let neutron = SAMPLE.replace("                      1                                   0       0", "                      6                                   0       0");
        assert!(parse(&neutron).unwrap_err().0.contains("isn't supported"));
    }
}
