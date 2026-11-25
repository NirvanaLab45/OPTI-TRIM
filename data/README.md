# data/

Data compiled into the engine. Every value comes from a public source or from our own fits to public data. Nothing is copied from SRIM.

| File | Contents | Source |
|---|---|---|
| `elements.csv` | Z, symbol, name, Z/A, mean atomic mass (= Z ÷ Z/A), mean excitation energy I, density, for Z = 1–92 | NIST X-Ray Mass Attenuation Coefficients, Table 1 (J. H. Hubbell & S. M. Seltzer), https://physics.nist.gov/PhysRefData/XrayMassCoef/tab1.html. Densities for At (85) and Fr (87) are nominal (10 g/cm³). Gas densities are at ~1 atm. |
| `isotopes.csv` | Default ion mass per element: most abundant isotope (or, with no stable isotope, the one nearest the standard atomic weight) | NIST Atomic Weights and Isotopic Compositions (J. S. Coursey et al.), https://physics.nist.gov/Comp |
| `proton_electronic_fit.csv` | Fitted parameters a1, a5, a3, k of the proton electronic-stopping model, per element, with fit RMS and worst error (%) | Our fit to NIST PSTAR (`cargo run --release --example fit_electronic`) |
| `helium_electronic_fit.csv` | Same, for helium ions | Our fit to NIST ASTAR |

The model these parameters belong to is documented in `engine/src/electronic/light_ion.rs`.

To regenerate the fits after changing the model:

```powershell
cargo run --release --example fit_electronic
cargo run --release --example validate
```
