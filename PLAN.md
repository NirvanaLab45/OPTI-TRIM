# OPTI-TRIM — Build Plan

A modern, accessible, open replacement for SRIM-2013 (must not use the SRIM name, logo, code or data tables). MIT licensed. Developed locally for now.

## Approved scope: Core set (A)

1. Browser app, no install, works offline (PWA); physics engine in Rust compiled to WebAssembly
2. Stopping / range calculator with live tables + plots and unit switching
3. Target builder: drag-to-stack layers, materials library, formula parsing (`Al2O3`), auto densities/energies
4. Ion transport simulation (TRIM-equivalent BCA, amorphous targets): quick (Kinchin-Pease) and full-cascade modes
5. Multi-core runs, progress bar, pause/resume, live trajectory view
6. Interactive results: range, vacancy, ionization, phonon, sputter profiles; 2D/3D cascades; histograms
7. Damage in dpa (NRT and arc-dpa) with guidance on which mode to use
8. Export CSV/JSON/PNG/SVG; import/export TRIM.IN; SRIM-compatible output layout
9. Accessibility: keyboard, screen reader, colour-blind-safe palettes, dark mode, scalable text
10. In-app help: "?" on every input, guided presets, plain-language result explanations

Deferred: section B (Python API/CLI, shareable projects, comparison mode, experimental overlay, error bars, translations) and section C (dynamic targets, 3D geometry, channeling, rough surfaces, cloud/GPU).

## Architecture

```
engine/   Rust crate — physics, no UI. Builds to:
            - wasm (browser, run in Web Workers, one per core)
            - native (tests, benchmarks; later the Python package)
data/     Element table, materials library, stopping coefficients (from public sources, with citations)
web/      React + TypeScript + Vite UI, accessible plotting, PWA service worker
validation/  Reference cases + expected outputs (SRIM-2013 runs + experimental data), compared in CI
```

## Phases

### Phase 0 — Project setup
- Repo, license, Rust workspace, Vite/React app (CI deferred until the project moves to GitHub)
- Wasm build pipeline and a "hello engine" call from the UI
- **Done when:** the web app loads and calls a Rust function in a Web Worker

### Phase 1 — Physics data and stopping powers ✅ (2026-11-24)
- Element table (Z, mass, I, density) for Z = 1–92 from NIST
- Nuclear stopping: ZBL universal potential
- Electronic stopping: Biersack–Varelas interpolation between a velocity-proportional low-energy term and relativistic Bethe, with 4 parameters per element fitted separately for protons (PSTAR) and helium (ASTAR); interpolated in Z2 for other elements
- Heavy ions: proton stopping × Brandt–Kitagawa effective charge
- Compounds: Bragg additivity; formula parser
- Validation report + regression test against NIST (validation/REPORT.md)
- **Result:** fitted elements within ~1–3% RMS from 1 keV/u to 500 MeV/u. Above 1 MeV/u everything is within ~5%. Below 1 MeV/u, interpolated elements and compounds can be 10–30% off (worst 60%+); heavy ions are unvalidated.

### Phase 1b — Stopping-power accuracy (follow-up)
- ✅ Heavy-ion electronic stopping calibrated to 105,000 IAEA measurements (2026-11-24): global Fermi velocity 1.54 plus per-ion corrections at five velocities. Error vs SRIM-2013 tables (not used in the fit) fell from 32% to 15% RMS; As 100 keV in Si range now −2.6% vs SRIM (was −10%); Ar→Cu sputtering 3.05 atoms/ion (measured ~2.5–3.5)
- ✅ Sputtering checked against NPL reference yields (15 elements × 3 energies, Ar at normal incidence; validation/SPUTTER_REPORT.md). Fix: below 0.05 keV/u (slower than any stopping measurement), heavy-ion electronic stopping falls ∝ v² instead of ∝ v, with the exponent chosen on this benchmark. Average yield went from 0.59× to 1.05× measured (scatter 68% → 36%), and the SRIM sputtering cases now agree (Cu 4.01 vs 4.02, Si 0.67 vs 0.63, Au 3.72 vs 4.20). Rejected: continuous loss for glancing collisions (yields 3× worse)
- Open: light targets still sputter low (Be, C ×0.4–0.6; Al, Si ×0.75) and Fe–Ni–Cu ~×1.5 high; full-cascade vacancies 20–38% below SRIM's (SRIM is known to overcount there; NRT mode agrees within 1–8%)
- Per-element low-energy data for the ~67 elements NIST doesn't cover (IAEA stopping-power database), to replace Z2 interpolation
- Compound correction for chemical bonding / physical state (oxides, water, organics)
- Gas vs solid phase handling; density effect above ~500 MeV/u
- Displacement, lattice and surface binding energies (needed by Phase 3)

### Phase 2 — Stopping / range calculator (feature 2) ✅ (2026-11-24)
- Path length (CSDA) and projected range (first-order small-angle theory); both validated against NIST (median 2–3% error)
- Default ion mass = most abundant isotope (NIST isotopic compositions)
- Calculator UI: ion/target/energy inputs with live validation, common-materials presets, log–log charts with crosshair, tooltip and keyboard reading, full table, 7 stopping units and 8 range units, CSV export, accuracy notes per calculation
- Checked: keyboard-only use, labels, phone width, dark mode
- **Deferred:** range straggling (exact from the Monte Carlo engine, Phase 3)

### Phase 3a — Monte Carlo engine ✅ (2026-11-24)
- BCA transport through layered amorphous targets: continuous electronic loss, one collision per atomic spacing, random first flight
- Scattering from the exact ZBL scattering integral, precomputed into a universal table (within 1% of direct quadrature); the magic formula was tried and rejected
- Quick (NRT/Kinchin–Pease) and full-cascade damage; vacancies, replacements, interstitials; ionization/phonon energy by depth; backscatter, transmission, sputtering (planar surface barrier; recoils move above E_s, count as displaced above E_d)
- Per-ion random streams: results identical however the run is split
- Validation (validation/TRANSPORT_REPORT.md): light-ion ranges within 0.1–2% of NIST (7.6% for 10 keV H in Si); exact energy conservation; Ar→Cu sputtering 2.1 atoms/ion
- **Open:** electronic straggling (depth straggling of fast light ions too small); Si and Au sputter yields look low, so compare with SRIM-2013 runs; variable flight path for speed at high energy

### Phase 3b — Simulation interface ✅ (2026-11-24)
- "Ion simulation" tab: ion, energy, angle, multi-layer target, quick/full-cascade mode, ion count, seed; suggested thickness from the range estimate
- Runs on a pool of Web Workers (cores − 1, up to 8) with adaptive batches; Run, Pause, Resume, Stop (keeps partial results); progress, ions/s, time left
- Live results every second: headline tiles, side-view trajectories (with knocked-on atoms), depth profiles of stopped ions, vacancies per element and energy deposition, each with a data table; CSV and JSON downloads
- Checked in the browser: 8 cores at ~2,200 ions/s (Ar 5 keV → Cu, full cascade); pause/resume/stop; phone width; dark mode

### Phase 3 — Ion transport engine (features 4, 5) (original plan)
- Binary collision approximation: free-flight path, impact parameter, scattering angle (ZBL "magic formula" or quadrature), electronic losses between collisions
- Multi-layer planar targets; backscatter, transmission, sputtering (planar surface barrier)
- Quick (Kinchin-Pease) and full-cascade recoil modes
- Seeded RNG for reproducibility; parallel across Web Workers; pause/resume
- **Done when:** range, vacancy and sputter results agree with SRIM-2013 on the validation cases

### Phase 4 — Target builder (feature 3)
- Layer stack editor, formula parser, materials library search, auto-filled properties with overrides
- **Done when:** any SRIM-expressible target can be built without typing numbers by hand

### Phase 5 — Results, damage and export (features 6, 7, 8)
- Depth profiles, 2D/3D cascade view, energy/angle histograms
- NRT-dpa and arc-dpa, with in-context warnings on mode choice
- CSV/JSON/PNG/SVG export; TRIM.IN import/export; SRIM-style output files
- **Done when:** every SRIM output file has an equivalent view and export

### Phase 5 — done (2026-11-24)
- ✅ dpa: NRT-dpa and arc-dpa (Nordlund et al. 2018; Fe, Ni, Cu, Pd, Pt, W) from primary knock-on atoms with the Lindhard damage energy, in either damage mode; fluence input, peak tiles, dpa-by-depth chart and CSV columns. N 50 keV → Fe at 1e15 ions/cm²: peak 0.32 NRT-dpa, 0.17 arc-dpa
- ✅ TRIM.IN import and export (SRIM layout, Windows-1252, CRLF), including per-element displacement/surface energies and lattice binding; unsupported options are reported as warnings. Checked on a real SRIM-2013 TRIM.IN (N 90 keV → Sm2Fe17)
- ✅ SRIM-format output files as one ZIP: TDATA, RANGE, VACANCY, IONIZ, PHONON and (full cascade) NOVAC, in SRIM's per-Å-per-ion units; unit test checks them against the tally
- ✅ Ions leaving the target: energy and exit-angle spectra of backscattered and transmitted ions (% of incident ions per keV / per degree), with counts and means
- ✅ More SRIM files: E2RECOIL (energy to recoils by depth, from the ion and received per element), LATERAL (lateral spread of stopped ions by depth), and per-atom BACKSCAT, TRANSMIT and SPUTTER lists with surface-crossing position, energy and direction cosines (sputtered directions refracted by the surface barrier). Lists keep the 1,000 lowest-numbered ions, so they don't depend on how the run is split (unit-tested)
- ✅ 3D view of ion paths and cascades: drag or arrow keys to turn, zoom, preset viewpoints, step through single ions
- ✅ Save any chart as PNG or SVG (colors resolved for use outside the page; title, legend and axis labels included); ion-path views save as PNG
- Not planned: COLLISON.txt (every collision of every ion; too large to keep in the browser) and RANGE_3D.txt (could be added from stop positions if wanted)

### Phase 6 progress (2026-11-25)
- ✅ Automated audit (axe-core, both tabs, light and dark, dialog and all help panels open): 0 violations
- ✅ Colors: `npm run check:colors` checks text/UI contrast (WCAG AA), chart colors ≥ 3:1, and series pairs under simulated color blindness; light colors 3–6 and dark 6–7 changed to pass; form-control borders raised to ≥ 3:1
- ✅ Reflow at 320 px (fixed a hidden file input that forced sideways scrolling), 200% text, WCAG text spacing, keyboard walk (logical order, visible focus, no traps)
- ✅ "?" help on every setting and result, plain-language result summaries on both tabs, five worked examples
- ✅ Offline: installable web app (manifest, icons) with a service worker that caches the whole build; tested by stopping the server and running a simulation
- Open: manual screen-reader pass (NVDA/VoiceOver); help buttons are disabled while a run is in progress; public beta needs hosting (local-only for now)

### Phase 6 — Accessibility, help, release (features 1, 9, 10)
- Accessibility audit (keyboard, screen reader, contrast, colour-blind palettes, text scaling)
- "?" help everywhere, guided presets, plain-language summaries
- Offline PWA, public beta
- **Done when:** passes an automated + manual accessibility audit and the full validation suite

## Version 2 — research upgrades (approved 2026-12-06)

Phases 0–6 are version 1, recorded in [VERSION_1.md](VERSION_1.md) (git tag `v1.0`). Version 2 upgrades version 1's functions for the user's research (N implantation into Sm2Fe17). In order:

1. ✅ (2026-12-06) **Auto-stop and error bars:** choose a target precision; the run stops when reached; every result shows its statistical uncertainty. On the research case (N 90 keV → 200 nm Sm2Fe17) a ±1% mean-depth target stops at 1,900 ions in 1.5 s (113.1 ± 1.1 nm); ±0.5% stops at 7,500 ions in 1.2 s. Error bars checked against the scatter of 40 independent runs (ratio 0.86–1.09); engine speed unchanged within noise
   - Design: the tally adds per-ion sums of squares for per-ion results (vacancies, replacements, NRT/arc displacements, damage energy, sputtered atoms) and third/fourth depth moments; standard errors from these (mean depth σ/√n, straggling from the 4th moment, fractions binomial √(p(1−p)/n), depth-profile bins from counts)
   - Auto-stop is checked only at fixed checkpoints (1,000 ions, then each ~25% more, or jumping to the predicted count n·(SE/target)²). At a checkpoint the runner finishes exactly ions 0…K−1 before testing, so the stopping point and results are identical on any number of cores
   - The user picks the quantity (mean depth by default) and the target (±1% default), with a maximum ion count as a safety cap
2. ✅ (2026-12-06) **Energy sweeps:** several energies in one run; one table and chart of depth, straggling, damage and sputtering against energy. Research case 10–90 keV (9 energies, ±1% each) in 10.6 s. Compared with the user's SRIM-2013 runs at 10–50 and 90 keV: OPTI-TRIM ranges 2–6% deeper (REPORT_NOTES.md §7)
3. ✅ (2026-12-06) **Concentration at a dose (any ion, any target):** implanted atoms/cm³ and at.% against depth for a fluence; dose needed to reach a chosen concentration at a chosen depth (e.g. 13 at.% N for Sm2Fe17N3, as one example); sputtering-limited retention warning
4. ✅ (2026-12-06) **Measured-profile overlay:** load a measured depth profile (CSV, e.g. SIMS) and plot it with the simulation
5. ✅ (2026-12-06) **Engine speed-up:** the collision step now gets the scattering angles from algebra instead of trigonometric functions (asin, sin, cos, atan2). Results unchanged to every printed digit; research case 2× faster (Quick, 10,000 ions: 3.0 → 1.5 s; full cascade, 2,000 ions: 10.8 → 4.8 s, native, one core)
6. ✅ (2026-12-06) **Never lose work:** every run auto-saved in the browser (every 15 s and at the end); stopped or interrupted runs continued with identical results; Saved runs tab; project files; project folder (Chrome/Edge) with summary, CSV, TRIM.IN and SRIM-format files per run
7. ✅ (2026-12-06) **SRIM input parity:** name of calculation, per-element displacement and surface binding energies, lattice binding energy, depth bins. Not included, with reasons: VERSION_2.md
8. ✅ (2026-12-06) **Interface tidy-up:** Saved runs tab, primary save button, wider settings column, phone layout fixed; kept plain and close to version 1. Version 2 recorded in VERSION_2.md, tag `v2.0`

**Done when:** each upgrade works in the browser, is validated, and the final report compares version 1 and version 2 (including SRIM-2013 timing of the research case).

## Validation strategy
- Reference cases cover light/heavy ions, low/high energy, elements/compounds, single/multi-layer
- Expected values come from SRIM-2013 runs (the user has a local install) and published experimental data
- CI fails if results drift outside tolerance

## Decisions
- Name: OPTI-TRIM
- License: MIT
- Hosting: local only for now; GitHub (CI + free static hosting) later
