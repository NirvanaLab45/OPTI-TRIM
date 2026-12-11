# Implant runs: nitrogen and carbon into a 200 nm Sm2Fe17 film

The raw data behind the nitrogen and carbon implant plans. The write-ups are in [REPORT_NOTES.md](../REPORT_NOTES.md), section 11 (nitrogen) and section 12 (carbon).

All runs: OPTI-TRIM engine, Quick (NRT) mode, 7° tilt, 200 nm Sm2Fe17 at 7.89 g/cm³ with nothing behind it, 40 depth slices of 5 nm. Made with `engine/examples/depth_profile.rs`:

    cargo run --release --example depth_profile -- runs/nitrogen/N40.json 100000 [seed]

## Results

| | Energies | Doses (ions/cm²) | Across 5–195 nm | Stays in film | Into substrate |
|---|---|---|---|---|---|
| Nitrogen, Sm2Fe17N3 (13.6 at.%) | 10, 40, 120 keV | 2.0×10¹⁶, 5.9×10¹⁶, 2.26×10¹⁷ | 11.2–16.2 at.% | 75% | 20% |
| Carbon, Sm2Fe17C3 (13.6 at.%) | 10, 40, 110, 120 keV | 2.60×10¹⁶, 5.45×10¹⁶, 1.35×10¹⁷, 1.16×10¹⁷ | 11.1–15.9 at.% | 68% | 28% |
| Carbon, Sm2Fe17C2 (9.5 at.%) | 10, 40, 110, 120 keV | 1.73×10¹⁶, 3.63×10¹⁶, 8.99×10¹⁶, 7.75×10¹⁶ | 7.7–11.2 at.% | 68% | 28% |

The ranges are from independent check runs, not the runs used for fitting.

## Charts

How the implants add up by depth (colored lines: each energy; gray: the total; dashed: the target; shaded: within 20%):

![Nitrogen depth profile](figures/nitrogen_profile.png)

![Carbon C3 depth profile](figures/carbon_C3_profile.png)

The `.svg` versions in `figures/` scale to any size. Made with `plot.cjs` from the check runs:

    node plot.cjs nitrogen out.svg "Title" Nitrogen check .out 3 10:2.0e16 40:5.9e16 120:2.26e17

## Files

**`nitrogen/`**
- `N3.json` … `N200.json`: settings for each of the 23 energies (3 to 200 keV). `"ionZ":7` is nitrogen.
- `N3.json.out` … `N200.json.out`: results, 100,000 ions each, seed 1.
- `check10.out`, `check40.out`, `check120.out`: the independent check of the three chosen energies (200,000 ions, seed 2).
- `fit_3energies_upto120keV.json` etc.: the fitted plans. `es` = energies (keV), `x` = doses in units of 10¹⁷ ions/cm², `md` = worst deviation from the target (0.182 = 18.2%), `dev` = deviation in each slice from 5 to 195 nm.

**`carbon/`**
- `C3.json` … `C200.json`: settings for each of the 23 energies. `"ionZ":6` is carbon.
- `C3.json.out` … `C200.json.out`: results, 100,000 ions each, seed 1.
- `check3.out` … `check120.out`: a second set, 200,000 ions each, seed 2, for every energy up to 120 keV. Combined with the first set for the fit (`merge.cjs` writes the combined `M*.json.out` files).
- `third7.out`, `third10.out`, `third40.out`, `third110.out`, `third120.out`: the independent check (200,000 ions, seed 3).
- `fit_C3_4energies_upto120keV.json` etc.: the fitted plans, as for nitrogen. For C2 the fit's own best four energies use 7 keV instead of 10 keV; the plan uses the C3 energies at 2/3 of the C3 doses instead, which passes the check equally well (19.2%) and keeps one set of energies for both targets.

## What each result file holds

- `stoppedPerBin`: fraction of ions that stop in each 5 nm slice, from the surface down (the depth profile).
- `summary.meanDepthNm`, `summary.straggleNm`: average stopping depth and its spread.
- `summary.backscatterFraction`: share of ions that bounce back out of the surface.
- `summary.transmitFraction`: share that go all the way through the film (into the substrate).
- `summary.vacanciesPerIon`: atoms knocked out of place per ion (and `vacanciesPerIonBySpecies`: Fe, then Sm).
- `summary.errors`: the ± uncertainty of each number.

## Reproducing the results

From this folder (needs Node.js):

    node fit.cjs nitrogen 120 N 3
    node evaluate.cjs nitrogen check .out 3 10:2.0e16 40:5.9e16 120:2.26e17

    cd carbon && node merge.cjs && cd ..
    node fit.cjs carbon 120 M 3
    node evaluate.cjs carbon third .out 3 10:2.60e16 40:5.45e16 110:1.349e17 120:1.163e17

Concentration in each slice = dose × fraction stopped ÷ slice thickness, added over the implants; at.% = C / (n + C), with n = 7.22×10²² metal atoms/cm³.
