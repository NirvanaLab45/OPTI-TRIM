# data/

Data compiled into the engine. Every value comes from a public source or from our own fits to public data. Nothing is copied from SRIM.

| File | Contents | Source |
|---|---|---|
| `elements.csv` | Z, symbol, name, Z/A, mean atomic mass (= Z ÷ Z/A), mean excitation energy I, density, for Z = 1–92 | NIST X-Ray Mass Attenuation Coefficients, Table 1 (J. H. Hubbell & S. M. Seltzer), https://physics.nist.gov/PhysRefData/XrayMassCoef/tab1.html. Densities for At (85) and Fr (87) are nominal (10 g/cm³). Gas densities are at ~1 atm. |
| `isotopes.csv` | Default ion mass per element: most abundant isotope (or, with no stable isotope, the one nearest the standard atomic weight) | NIST Atomic Weights and Isotopic Compositions (J. S. Coursey et al.), https://physics.nist.gov/Comp |
| `binding_energies.csv` | Default displacement energy E_d and surface binding energy E_s per element, with the source of each value | E_d: ASTM E521 recommended values where they exist, otherwise common SRIM-era defaults (H 10, C/N/O 28, Si/Ge 15) or a generic 25 eV. E_s: cohesive energies from C. Kittel, *Introduction to Solid State Physics*, Table 3.1 (entered from the book; spot-check before relying on them); 2 eV for gases and molecular solids; a few marked estimates. All can be overridden per run. |
| `scatter_table.bin` | ln sin²(θ/2) of the ZBL universal potential on a (ln ε, ln b) grid, 301 × 386 | Computed from the exact scattering integral by `cargo run --release --example build_scatter_table` |
| `proton_electronic_fit.csv` | Fitted parameters a1, a5, a3, k of the proton electronic-stopping model, per element, with fit RMS and worst error (%) | Our fit to NIST PSTAR (`cargo run --release --example fit_electronic`) |
| `helium_electronic_fit.csv` | Same, for helium ions | Our fit to NIST ASTAR |
| `heavy_ion_corrections.csv` | Per-ion correction to heavy-ion (Z1 ≥ 3) electronic stopping: ln(factor) at 1.5, 11, 50, 224 and 2000 keV/u, fading to none at 20 MeV/u; number of measurements used. Ions without enough data in a band are interpolated from neighbors. The global Fermi velocity (1.54) is in `engine/src/electronic/heavy_ion.rs`. | Our fit to measurements in the IAEA stopping-power database (`cargo run --release --example fit_heavy_ion`; see `validation/iaea/README.md`) |

The model these parameters belong to is documented in `engine/src/electronic/light_ion.rs`.

To regenerate the fits after changing the model:

```powershell
cargo run --release --example fit_electronic
cargo run --release --example validate
```
