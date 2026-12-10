# Notes for the final report

Things found along the way, to include in the final report.

## 1. Layer width in earlier SRIM runs did not match the real film (found 2026-12-06)

**What happened:** The real Sm2Fe17 film is 200 nm thick (per the graduate student who worked on the project before). In SRIM, the layer **Width** is the thickness of the simulated material, but earlier runs used a thicker layer:

| Runs | Width used | Should be |
|---|---|---|
| N into Sm2Fe17, 10, 20, 30, 40, 50 keV (Oct 2026) | 5000 Å (500 nm) | 2000 Å |
| N into Sm2Fe17, 80 and 90 keV (Nov 2026, incl. `C:\SRIM\TRIM.IN`) | 3000 Å (300 nm) | 2000 Å |
| N into Fe, 50 keV | 2000 Å | correct |

The misunderstanding: the 200 nm in the calculation's name was taken as the real thickness and the Width as a separate simulation setting. They are the same thing; only "Plotting Window Depths" is display-only.

**Effect (checked with OPTI-TRIM, 10,000 ions, Quick mode):**

| Case | 200 nm film | Thicker layer | Difference |
|---|---|---|---|
| 50 keV (vs 500 nm) | mean depth 67.3 nm, 0% transmitted | identical | none |
| 90 keV (vs 300 nm) | mean depth 113.2 nm, straggle 45.3 nm, **4.3% transmitted**, 447 vacancies/ion | 117.5 nm, 48.6 nm, 0% transmitted, 450 vacancies/ion | ~4% of ions should leave the film; mean depth of stopped ions 4% lower; damage <1% |

**Conclusion:** No effect on the 10–50 keV results. Small effect at 80–90 keV: a few percent of ions pass through a real 200 nm film into whatever is underneath (OPTI-TRIM 4.4%, SRIM 1.2%; see section 7). Those runs should be repeated at 2000 Å.

**Open question:** What is the film deposited on (substrate)? It should be added as a second layer so ions that pass through the film are tracked.

## 2. Ions that leave the 200 nm film (for "Observations")

**Question raised (2026-12-06):** Should the plotting window go deeper than 200 nm, so the ions that leave the film are recorded?

**Answer:** The plotting window only sets how much depth the graphs show. Ions that exit the back of the film are always counted, as "transmitted". To keep them, tick "Transmitted Ions/Recoils", which writes TRANSMIT.txt with each ion's exit energy and direction. To know where they finally stop, the substrate must be simulated as a second layer. At 90 keV this is about 4% of the ions (see 1), so it may matter for nitrogen that ends up in the substrate or at the film–substrate interface.

## 3. Speed: SRIM-2013 vs OPTI-TRIM (2026-12-06)

Same input on the same laptop: N 90 keV, 7°, 200 nm Sm2Fe17, Quick damage, 10,000 ions.

| Program | Time | How measured |
|---|---|---|
| SRIM-2013 (plots on, as normally used) | **16 min 43 s (1,003 s)** | Stopwatch |
| OPTI-TRIM version 1, one core | **2.7 s** (three runs after SRIM finished: 2.67, 1.88, 2.67 s; 2.85–2.89 s while SRIM was running) | Native engine |

SRIM stopwatch log (total time at each 1,000 ions):

| Ions | Total time | Time for these 1,000 |
|---|---|---|
| 1,000 | 1:30 | 90 s |
| 2,000 | 3:30 | 120 s |
| 3,000 | 5:12 | 102 s |
| 4,000 | 7:14 | 122 s |
| 5,000 | 8:57 | 103 s |
| 6,000 | 10:30 | 93 s |
| 7,000 | 12:06 | 96 s |
| 8,000 | 13:39 | 93 s |
| 9,000 | 15:11 | 92 s |
| 10,000 | 16:43 | 92 s |

Average 100 s per 1,000 ions. The rate was uneven for the first 4,000 ions (90–122 s), then steady at 92–96 s. The slower stretch overlapped with OneDrive syncing the moved project folder and with OPTI-TRIM timing runs on the same computer, so the steady ~93 s is probably SRIM's true rate (~15.5 min per 10,000 ions).

Observation: visible pauses in the ion counter during the SRIM run (by eye, not measured). Possible causes, not yet checked: SRIM redrawing its plots, or other programs (e.g. OneDrive syncing) taking processor time.

About **370× faster on one core** (1,003 s vs 2.7 s), before using more cores (the browser app uses up to 8).

## 4. Possibly lost SRIM save files (found 2026-12-06)

**What happened:** SRIM's "Store in SRIM directory (default)" keeps only one saved run in `C:\SRIM` (the *.SAV files that let SRIM reopen or continue a calculation). Each default save overwrites the previous one. Some earlier runs may have been saved this way.

**What is known:**
- The saved run in `C:\SRIM` is from **Oct 20, 2026** (N 18 keV, "N (18) into Layer 1", 99,999 ions). Any default saves before that were overwritten. No default saves were made after it.
- This 18 keV run has no folder in `A. SRIM project`; its save files exist only in `C:\SRIM` and in the backup `SRIM-backup-2026-11-24`.
- **Results files were not affected:** RANGE.txt, VACANCY.txt and the other text outputs copied into the 10–50 keV folders are separate files.
- Any overwritten run can be recreated by running the same settings again. The cost is the time to rerun it (~15–17 min per 10,000 ions in SRIM at 90 keV, seconds in OPTI-TRIM).

**Exactly which runs were lost is unknown**, since overwritten saves leave no trace.

**Change made:** each run is now saved to its own folder, e.g. `A. SRIM project\90keV_200nm`.

## 5. Version 2, upgrade 1: auto-stop and error bars (done 2026-12-06)

**What it does:** Every result now shows its statistical uncertainty (± one standard error). Optionally ("Stop when precise enough", on by default), the user picks a result and a precision, and the run stops as soon as it is reached, instead of running a fixed number of ions.

**How it works:** After 1,000 ions the program measures the current uncertainty and predicts how many ions are needed (uncertainty falls as 1/√ions), then checks again there. Checks happen at fixed ion counts, so the same settings always stop at the same point with the same result, on any computer.

**Is the ± correct?** Tested by running the same case 40 times with different random seeds and comparing the reported ± with how much the results actually varied:

| Result | Reported ± | Actual run-to-run scatter | Ratio |
|---|---|---|---|
| Mean depth | 0.135 nm | 0.133 nm | 1.01 |
| Straggling | 0.104 nm | 0.095 nm | 1.09 |
| Vacancies per ion | 0.279 | 0.325 | 0.86 |
| Sputter yield | 0.434 | 0.440 | 0.99 |
| Backscattered fraction | 0.0197 | 0.0183 | 1.07 |

(Ar 3 keV → 30 nm Cu, full cascade, 150 ions per run. With 40 runs the scatter itself is known only to about ±11%, so ratios of 0.86–1.09 mean agreement.)

**Research case** (N 90 keV, 7°, 200 nm Sm2Fe17, Quick, in the browser on 8 cores):

| Target | Ions used | Time | Mean depth |
|---|---|---|---|
| ±1% | 1,900 | 1.5 s | 113.1 ± 1.1 nm |
| ±0.5% | 7,500 | 1.2 s | 112.95 ± 0.55 nm |
| SRIM, fixed 10,000 ions | 10,000 | 16 min 43 s | no uncertainty given |

(The ±0.5% run was faster than the ±1% one because the computer was busier during the first.)

**Point for the report:** 10,000 ions isn't a magic number. For this case 1,900 ions already give the mean depth to ±1%, smaller than the few-percent uncertainty of the stopping powers themselves.

## 6. Version 2, upgrade 2: energy sweeps (done 2026-12-06)

**What it does:** Tick "Sweep several energies", type a list ("10, 20, 50") or a range ("10-90 by 10"), and the program runs every energy one after another with the same settings (and the same precision target). The results come out as one table with ± uncertainties, three charts against energy (depth/straggling/lateral spread; damage; stopped/backscattered/through), and one CSV file. "Show" on any row opens that energy's full results.

**Research case:** N into 200 nm Sm2Fe17, 7°, Quick, 10–90 keV in steps of 10, each to ±1% on the mean depth: **all 9 energies in 10.6 s** in the browser. The equivalent SRIM work is 9 separate runs, set up by hand (~15 min each at 10,000 ions).

## 7. OPTI-TRIM vs SRIM-2013: the same cases compared (2026-12-06)

SRIM values come from the user's own runs: 10–50 keV from the TDATA.txt files in `A. SRIM project` (2,000 ions each, 500 nm layer, 7.9 g/cm³), and 90 keV from the saved run in `90keV_200nm` (10,000 ions, 200 nm). SRIM gives no uncertainty; the ± shown for SRIM is computed here as straggling/√ions. OPTI-TRIM: 7.89 g/cm³, 200 nm, 7°, Quick, run to ±1% (±0.5% at 90 keV). The layer thickness and the 0.1% density difference don't matter at 10–50 keV (see section 1).

| Energy | SRIM mean depth (nm) | OPTI-TRIM mean depth (nm) | Difference | SRIM straggling (nm) | OPTI-TRIM straggling (nm) |
|---|---|---|---|---|---|
| 10 keV | 15.40 ± 0.19 | 16.11 ± 0.15 | +4.6% | 8.28 | 8.73 ± 0.11 |
| 20 keV | 28.21 ± 0.33 | 28.71 ± 0.27 | +1.8% | 14.61 | 14.99 ± 0.17 |
| 30 keV | 40.01 ± 0.44 | 41.02 ± 0.38 | +2.5% | 19.84 | 20.50 ± 0.23 |
| 40 keV | 51.94 ± 0.56 | 53.60 ± 0.50 | +3.2% | 25.02 | 26.19 ± 0.31 |
| 50 keV | 64.58 ± 0.67 | 67.41 ± 0.64 | +4.4% | 29.76 | 30.93 ± 0.38 |
| 90 keV (200 nm film) | 106.5 ± 0.4 | 112.95 ± 0.55 | +6.1% | 42.8 | 45.28 ± 0.31 |

Other 90 keV results (SRIM vs OPTI-TRIM): vacancies per ion 424.6 vs 446.5 ± 1.2 (+5%); backscattered 3.59 ± 0.19% vs 3.85 ± 0.22% (agree); **passed through the film 1.22 ± 0.11% vs 4.44 ± 0.24%**.

**What this shows:**
- The two programs agree to within 2–6%. OPTI-TRIM puts nitrogen consistently slightly deeper. The gap is larger than the statistical uncertainty at most energies, so it is a real difference between the programs' physics (mainly their electronic stopping powers for N in Sm and Fe), not noise.
- A few percent is typical of how uncertain stopping powers are for heavy ions at these energies, so the data can't yet say which program is closer to reality. A measured nitrogen depth profile (upgrade 5) would settle it.
- The fraction passing through the 200 nm film is very sensitive to the range (it depends on the tail of the distribution): a 6% deeper range gives 4.4% instead of 1.2% transmitted. The earlier "about 4%" in section 1 is OPTI-TRIM's figure; SRIM's is 1.2%.
- SRIM's earlier 10–50 keV runs used only **2,000 ions** each, giving ±1.0–1.2% on the mean depth. That is about the same precision as OPTI-TRIM's ±1% auto-stop, so 2,000 ions was a reasonable choice for averages.

## 8. Version 2, upgrades 3 and 4: concentration at a dose, and measured profiles (done 2026-12-06)

**What they do (any ion, any target):** A results panel turns "where ions stop" into the implanted concentration at a chosen dose (atoms/cm³ or at.%), with:
- peak concentration ± its uncertainty, and the fraction of the dose that stays in the target;
- the dose needed for a chosen concentration at the peak or at a chosen depth;
- in Full-cascade mode, how much surface sputtering wears away at that dose, with a warning when it is over 10% of the mean depth;
- an optional measured profile (CSV/text: depth, concentration in at.%, atoms/cm³ or counts), drawn on the same chart and compared on mean depth, peak depth and how much of the dose is found.

It is the standard "as-implanted" estimate: atoms stay where they stop (no diffusion, reactions, sputter loss or swelling). To reduce noise, the profile is averaged over about half the straggling, which changes a Gaussian-like peak by only about 1%.

**Research case** (N 90 keV, 7°, 200 nm Sm2Fe17, Full cascade, 1,900 ions, 5 s):

| Result | Value |
|---|---|
| Peak N concentration at 1×10¹⁷ ions/cm² | 9.2 ± 0.5 at.% at about 125 nm |
| Ions that stay in the film | 91% |
| Dose for 13 at.% N (Sm2Fe17N3) at the peak | (1.47 ± 0.08)×10¹⁷ ions/cm² |
| Surface sputtered away at 1×10¹⁷ ions/cm² | 9.7 nm (sputter yield 0.70 atoms/ion), 8.6% of the mean depth |

**Caveats for the report:**
- At 13 at.% the material is a different compound (Sm2Fe17N3), whose density and stopping differ a little from Sm2Fe17. The simulation uses the starting material throughout, as SRIM does; this is a standard limitation of static (non-dynamic) codes.
- Nitrogen in Sm2Fe17 is known to move when the sample is heated, so measured profiles after annealing are expected to be broader and deeper than the as-implanted one.
- A single 90 keV implant gives a peaked profile, not a uniform 13% layer. A flat profile needs several energies and doses; the energy sweep (upgrade 2) gives the profile for each energy.

**Testing:** the measured-profile comparison was checked with a made-up Gaussian profile (peak 125 nm, in Å, at.%). It was read back correctly: depth converted to nm, peak at 125 nm, mean 125.8 nm. No real measured data has been loaded yet.

## 9. Version 2, upgrade 5: engine speed-up (done 2026-12-06)

Each collision needs the angle the ion turns through. Version 1 worked it out with trigonometric functions (arcsine, sine, cosine, arctangent), which are slow. Version 2 gets the same cosines and sines from plain algebra (cos θ = 1 − 2 sin²(θ/2), and so on), which is mathematically identical.

| Research case (N 90 keV → 200 nm Sm2Fe17, one core) | Version 1 | Version 2 |
|---|---|---|
| Quick, 10,000 ions | 3.0 s | 1.5 s |
| Full cascade, 2,000 ions | 10.8 s | 4.8 s |

Results (mean depth, straggling, vacancies, sputtering, backscatter, transmission) are the same to every printed digit, so the speed-up changes no physics. With this, SRIM-2013 (16 min 43 s for 10,000 ions, §3) is about 670× slower than OPTI-TRIM on one core.

## 10. Version 2, upgrades 6–8: saving, SRIM inputs, interface (done 2026-12-06)

Motivation (from this project): SRIM lost work when TRIM was closed before saving, "Save" could overwrite the default save file (see §4), and it was hard to keep runs organized in folders.

- Every run is saved automatically while it runs and when it ends; at most 15 s of work can be lost.
- A stopped or interrupted run can be continued. Test: stopped at 18,901 ions and continued to 40,000 gave exactly the same results as an uninterrupted 40,000-ion run; a run cut off by reloading the page at 349,260 ions was reopened and continued to 400,000.
- With a project folder chosen (Chrome/Edge), each run is written to its own dated folder with a plain-text summary, CSV, TRIM.IN and SRIM-format files.
- SRIM's per-element displacement and surface binding energies, lattice binding energy and run name are now on the form. Check: doubling Si's displacement energy (15 → 30 eV) halved the NRT vacancies (306.7 → 150.6 per ion), as the NRT formula predicts.
- The interface was kept deliberately plain and close to version 1.

Versions 1 and 2 are both kept (tags `v1.0` and `v2.0`), with built copies in the `OPTI-TRIM demo` folder for side-by-side comparison.

## 11. Nitrogen recipe for the 200 nm Sm2Fe17 film (week 12 deliverable, done 2026-12-06)

**Goal:** a few energies and doses that give a uniform N profile, within 20% of Sm2Fe17N3 (3 N per formula unit: 1.14×10²² N/cm³, 13.6 at.%), through the 200 nm film.

**Method (OPTI-TRIM, Quick mode, 7°, 7.89 g/cm³, 200 nm film with nothing behind it):** simulated 23 energies from 3 to 200 keV (100,000 ions each, 5 nm depth bins), then found the non-negative doses that minimize the largest deviation from 13.6 at.% between 5 and 195 nm, for every combination of 3 to 6 energies. Concentrations add (static, "as-implanted" model): at.% = C/(n + C). Energies were limited to 120 keV; allowing up to 200 keV gives no better recipe (17.9% vs 18.2%) and wastes more N into the substrate. Tool: `engine/examples/depth_profile.rs`.

| Energy | Dose (N/cm²) |
|---|---|
| 10 keV | 2.0×10¹⁶ |
| 40 keV | 5.9×10¹⁶ |
| 120 keV | 2.26×10¹⁷ |
| **Total** | **3.05×10¹⁷** |

**Check (independent runs, different random seed, 200,000 ions per energy):** 11.2–16.2 at.% from 5 to 195 nm (largest deviation 18.7%, within the 20% goal); film average 13.7 at.%. The first 5 nm (7.3 at.%) and last 5 nm (6.4 at.%) are low: the surface because ions don't stop right at the surface, the back because nothing behind the film scatters ions back into it. Of the N implanted, 75% stays in the film, 20% passes into the substrate (mostly from 120 keV) and 5% backscatters.

**Caveats:**
- Sputtering is not included. At these doses it removes roughly 10 nm or more of the surface (about 10 nm per 10¹⁷ N/cm² at 90 keV, §8), which shifts the profile toward the surface; a dynamic code (e.g. SDTrimSP or TRI3DYN) or a sputter correction would be needed for a final recipe.
- No diffusion (the sample must not be heated much: Sm2Fe17N3 decomposes above about 720 K), and no swelling as N is added.
- OPTI-TRIM ranges are 2–6% deeper than SRIM's (§7), so the same recipe in SRIM would sit slightly shallower; spot-check the three energies in SRIM.
- The substrate is still unknown; with a substrate behind the film, the last few nm would fill in a little.

## 12. Carbon implant plan for the 200 nm Sm2Fe17 film (week 13 deliverable, done 2026-12-10)

**Target carbon content.** Carbon does not fill the lattice as easily as nitrogen, so two targets were used:
- **Sm2Fe17C2, 9.52 at.% C (7.60×10²¹ C/cm³):** realistic. Gas-phase carbonation in acetylene reaches x ≈ 2 (Kuhrt et al., *Appl. Phys. Lett.* 60, 2029 (1992), doi:10.1063/1.107108).
- **Sm2Fe17C3, 13.6 at.% C (1.14×10²² C/cm³):** the same 3 interstitial sites as Sm2Fe17N3, for a direct comparison with nitrogen. Above an equilibrium carbon content Sm2Fe17Cx breaks down into Sm2Fe14C and α-Fe (Mao, Altounian, Ström-Olsen and Yang, *J. Mater. Res.*, 1999), so x = 3 is likely metastable; implantation is a non-equilibrium process, so whether C3 would survive is a question for the group.

**Method:** the same as §11 (Quick mode, 7°, 7.89 g/cm³, 200 nm film with nothing behind it, 5 nm bins, minimax fit between 5 and 195 nm, energies up to 120 keV), with carbon (Z = 6). 23 energies at 100,000 ions (seed 1), plus a second set at 200,000 ions (seed 2) for every energy up to 120 keV; the fit used both sets together (300,000 ions per energy). The result was then checked against a third, independent set (seed 3, 200,000 ions).

Three energies were not quite enough for carbon: 10, 40 and 110 keV fit to 18.4% but reached 20.0% (C3) and 20.9% (C2) in the independent check, always in the 190–195 nm slice, where the profile falls steeply. Adding 120 keV fixes it. Both targets use the same four energies; the C2 doses are 2/3 of the C3 doses.

| Energy | Dose for C3 (C/cm²) | Dose for C2 (C/cm²) |
|---|---|---|
| 10 keV | 2.60×10¹⁶ | 1.73×10¹⁶ |
| 40 keV | 5.45×10¹⁶ | 3.63×10¹⁶ |
| 110 keV | 1.35×10¹⁷ | 8.99×10¹⁶ |
| 120 keV | 1.16×10¹⁷ | 7.75×10¹⁶ |
| **Total** | **3.32×10¹⁷** | **2.21×10¹⁷** |

**Independent check (seed 3):**
- **C3:** 11.1–15.9 at.% from 5 to 195 nm, largest deviation 18.5% (goal 20%), film average 13.4 at.%.
- **C2:** 7.7–11.2 at.% from 5 to 195 nm, largest deviation 19.2%, film average 9.4 at.%.
- **Edges:** first 5 nm 6.8 at.% (C3) / 4.6 at.% (C2); last 5 nm 6.3 / 4.3 at.%.
- **Where the carbon goes:** 68% stays in the film, 28% passes into the substrate (mostly from 110 and 120 keV, which send 32% and 42% of their ions through the film), 5% backscatters.

**Carbon compared with nitrogen (same film, C3 vs N3):**

| | Nitrogen | Carbon |
|---|---|---|
| Mean depth at 10 keV | 15.8 nm | 18.1 nm |
| Mean depth at 40 keV | 54.4 nm | 62.4 nm |
| Backscattered at 10 keV | 13.6% | 14.3% |
| Vacancies per ion at 40 keV | 172 | 150 |
| Energies needed | 3 (10, 40, 120 keV) | 4 (10, 40, 110, 120 keV) |
| Total dose for 13.6 at.% | 3.05×10¹⁷ | 3.32×10¹⁷ |
| Largest deviation (independent check) | 18.7% | 18.5% |
| Stays in the film | 75% | 68% |
| Passes into the substrate | 20% | 28% |

Carbon is lighter (12.0 u vs 14.0 u), so at the same energy it goes about 15% deeper, does a little less damage per ion, and more of it passes through the film. Because more of the deep implant is lost to the substrate, carbon needs slightly more total dose for the same concentration.

**Caveats:** the same as §11 (no sputtering, no diffusion or swelling, static model, OPTI-TRIM 2–6% deeper than SRIM, unknown substrate). Spot-check 10, 40 and 110 keV carbon in SRIM along with the nitrogen energies.

## Questions for the graduate student

1. What substrate is the 200 nm Sm2Fe17 film deposited on, and how thick is it?
2. What nitrogen doses (ions/cm²) were or will be used, and is the sample heated during or after implantation?
3. Is there any measured nitrogen depth profile (SIMS, XPS depth profile, RBS, NRA) for these samples? It could be loaded into OPTI-TRIM to check which program's depth is closer to reality.
