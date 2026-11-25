//! Target materials: chemical formula parsing and composition.

use crate::elements;
use crate::units::atom_density_per_cm3;
use std::collections::BTreeMap;
use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub struct EngineError(pub String);

impl fmt::Display for EngineError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for EngineError {}

fn err<T>(msg: impl Into<String>) -> Result<T, EngineError> {
    Err(EngineError(msg.into()))
}

/// A homogeneous material: element atom fractions (summing to 1) and density.
#[derive(Debug, Clone)]
pub struct Material {
    /// (Z, atom fraction), sorted by Z.
    pub components: Vec<(u32, f64)>,
    pub density_g_cm3: f64,
}

impl Material {
    /// Material from a formula such as `Si`, `Al2O3`, `Ca(OH)2` or `Si0.5Ge0.5`.
    /// `density` of `None` uses the element table's density for single elements
    /// and is an error for compounds (Phase 4 adds a materials library).
    pub fn from_formula(formula: &str, density: Option<f64>) -> Result<Self, EngineError> {
        let counts = parse_formula(formula)?;
        let total: f64 = counts.iter().map(|(_, n)| n).sum();
        let components: Vec<(u32, f64)> = counts.iter().map(|&(z, n)| (z, n / total)).collect();
        let density_g_cm3 = match density {
            Some(d) if d > 0.0 && d.is_finite() => d,
            Some(_) => return err("Density must be a positive number."),
            None if components.len() == 1 => elements::by_z(components[0].0).unwrap().density_g_cm3,
            None => return err(format!("Please give a density for the compound {formula}.")),
        };
        Ok(Material { components, density_g_cm3 })
    }

    /// Mean atomic mass (u), atom-fraction weighted.
    pub fn mean_mass_amu(&self) -> f64 {
        self.components.iter().map(|&(z, x)| x * elements::by_z(z).unwrap().mass_amu).sum()
    }

    pub fn atoms_per_cm3(&self) -> f64 {
        atom_density_per_cm3(self.density_g_cm3, self.mean_mass_amu())
    }
}

/// Parses a chemical formula into (Z, count) pairs, merged and sorted by Z.
pub fn parse_formula(formula: &str) -> Result<Vec<(u32, f64)>, EngineError> {
    let chars: Vec<char> = formula.chars().filter(|c| !c.is_whitespace()).collect();
    if chars.is_empty() {
        return err("The formula is empty.");
    }
    let mut pos = 0;
    let group = parse_group(&chars, &mut pos, 0)?;
    if pos != chars.len() {
        return err(format!("Unexpected '{}' in formula {formula}.", chars[pos]));
    }
    let mut merged: BTreeMap<u32, f64> = BTreeMap::new();
    for (z, n) in group {
        *merged.entry(z).or_insert(0.0) += n;
    }
    if merged.values().any(|&n| n <= 0.0) {
        return err("Every element in a formula needs a positive amount.");
    }
    Ok(merged.into_iter().collect())
}

fn parse_group(c: &[char], pos: &mut usize, depth: usize) -> Result<Vec<(u32, f64)>, EngineError> {
    let mut out = Vec::new();
    while *pos < c.len() {
        match c[*pos] {
            '(' => {
                *pos += 1;
                let inner = parse_group(c, pos, depth + 1)?;
                if *pos >= c.len() || c[*pos] != ')' {
                    return err("A '(' in the formula has no matching ')'.");
                }
                *pos += 1;
                let mult = parse_number(c, pos)?.unwrap_or(1.0);
                out.extend(inner.into_iter().map(|(z, n)| (z, n * mult)));
            }
            ')' if depth > 0 => return Ok(out),
            ch if ch.is_ascii_uppercase() => {
                let mut sym = ch.to_string();
                *pos += 1;
                if *pos < c.len() && c[*pos].is_ascii_lowercase() {
                    sym.push(c[*pos]);
                    *pos += 1;
                }
                let Some(el) = elements::by_symbol(&sym) else {
                    return err(format!("Unknown element symbol '{sym}'."));
                };
                let n = parse_number(c, pos)?.unwrap_or(1.0);
                out.push((el.z, n));
            }
            ch => return err(format!("Unexpected '{ch}' in formula.")),
        }
    }
    if depth > 0 {
        return err("A '(' in the formula has no matching ')'.");
    }
    Ok(out)
}

fn parse_number(c: &[char], pos: &mut usize) -> Result<Option<f64>, EngineError> {
    let start = *pos;
    while *pos < c.len() && (c[*pos].is_ascii_digit() || c[*pos] == '.') {
        *pos += 1;
    }
    if start == *pos {
        return Ok(None);
    }
    let s: String = c[start..*pos].iter().collect();
    s.parse::<f64>().map(Some).map_err(|_| EngineError(format!("'{s}' is not a valid number.")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_formulas() {
        assert_eq!(parse_formula("Al2O3").unwrap(), vec![(8, 3.0), (13, 2.0)]);
        assert_eq!(parse_formula("Ca(OH)2").unwrap(), vec![(1, 2.0), (8, 2.0), (20, 1.0)]);
        assert_eq!(parse_formula("Si0.5Ge0.5").unwrap(), vec![(14, 0.5), (32, 0.5)]);
        assert_eq!(parse_formula("C22H10N2O5").unwrap(), vec![(1, 10.0), (6, 22.0), (7, 2.0), (8, 5.0)]);
        assert!(parse_formula("Xx2").is_err());
        assert!(parse_formula("Ca(OH2").is_err());
        assert!(parse_formula("H2)").is_err());
        assert!(parse_formula("").is_err());
    }

    #[test]
    fn material_properties() {
        let si = Material::from_formula("Si", None).unwrap();
        assert!((si.density_g_cm3 - 2.33).abs() < 1e-9);
        assert!(Material::from_formula("SiO2", None).is_err());
        let water = Material::from_formula("H2O", Some(1.0)).unwrap();
        assert!((water.mean_mass_amu() - 18.015 / 3.0).abs() < 0.01);
    }
}
