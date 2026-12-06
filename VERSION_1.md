# OPTI-TRIM version 1: baseline

This records what the first version of OPTI-TRIM does, so the final report can show what each version 2 upgrade changed. Version 1 is git tag `v1.0` (Phases 0–6 of [PLAN.md](PLAN.md)), recorded 2026-12-06.

## What version 1 does

| Function | Version 1 behavior | Version 2 upgrade |
|---|---|---|
| **Stopping & Range calculator** | Electronic and nuclear stopping, path length and projected range for any ion in any element or compound; charts, tables, 7 stopping units, 8 range units, CSV export. Validated against NIST and IAEA data ([validation/REPORT.md](validation/REPORT.md)) | — |
| **Ion simulation (Monte Carlo)** | TRIM-style binary-collision simulation through layered targets, quick (NRT) or full-cascade damage, on all CPU cores | — |
| **Ion count** | You choose a fixed number of ions; the run always goes to that number | **Auto-stop:** you choose a precision (e.g. ±1% on mean depth) and the run stops when it is reached |
| **Results** | Mean depth, straggling, lateral spread, backscatter, transmission, sputter yield, vacancies, replacements, energy deposition, NRT- and arc-dpa; depth profiles and spectra | **Error bars:** statistical uncertainty on every result |
| **Runs** | One ion, energy and target per run | **Energy sweeps:** a series of energies in one go, with one table and chart of results against energy |
| **Implanted ions** | Depth distribution of stopped ions, per ion (SRIM units: atoms/cm³ per ion/cm²) | **Concentration at a dose:** implanted atoms per cm³ and atomic % against depth for a chosen fluence; dose needed for a target composition (e.g. Sm2Fe17N3 ≈ 13 at.% N); warning when sputtering limits retention |
| **Comparison with experiment** | Not available: export CSV and plot elsewhere | **Measured-profile overlay:** load a measured depth profile (e.g. SIMS) and plot it on the simulated one |
| **SRIM compatibility** | Imports/exports TRIM.IN; writes SRIM-format output files | — |
| **Views and export** | Live side and 3D trajectory views; PNG/SVG/CSV/JSON export | — |
| **Accessibility and help** | Keyboard, screen-reader labels, color-blind-safe colors, dark mode, "?" help on every input, plain-language summaries, five examples | — |
| **Offline use** | Installable web app that works without a network | — |

## Version 1 benchmark: the research case

Input: `C:\SRIM\TRIM.IN`, N at 90 keV, 7° tilt, into 3000 Å Sm2Fe17 (7.89 g/cm³, Ed 25 eV), 10,000 ions. Native engine on one core (`cargo run --release --example trim_in`):

| Mode | Time (one core) | Results |
|---|---|---|
| Quick (as in the TRIM.IN) | 2.4 s | — |
| Full cascade | 35.8 s | Mean depth 117.5 nm, straggling 48.6 nm, 649 vacancies/ion, sputter yield 0.674 atoms/ion |

The browser runs on up to 8 cores, so it should take roughly an eighth of that time (not timed). SRIM-2013 time for the same file: **not yet measured** (to do on the user's machine).

Statistical precision of the mean depth (straggling ÷ √ions): ±1.5 nm at 1,000 ions, ±0.5 nm at 10,000.

## Known limitations of version 1

- No electronic straggling: depth spread of fast light ions is somewhat too small
- One collision per atomic spacing (no variable flight path), so MeV ions are slow to simulate
- Amorphous targets only (no channeling); target does not change with dose
- Full-cascade vacancy counts are 20–38% below SRIM's (SRIM is known to overcount; NRT mode agrees within 1–8%)
- Sputter yields of light targets low and of Fe–Ni–Cu ~1.5× high ([validation/SPUTTER_REPORT.md](validation/SPUTTER_REPORT.md))
