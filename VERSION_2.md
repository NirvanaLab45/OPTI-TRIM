# OPTI-TRIM version 2: research upgrades

Version 2 is git tag `v2.0`, recorded 2026-12-06. It builds on [version 1](VERSION_1.md) (tag `v1.0`); everything version 1 did still works the same way. The upgrades came from using OPTI-TRIM and SRIM-2013 side by side on the research case, N implanted into a 200 nm Sm2Fe17 film. Every upgrade works for any ion and any target, not only that case.

## What changed

| # | Upgrade | Version 1 | Version 2 |
|---|---|---|---|
| 1 | **Auto-stop and error bars** | Fixed number of ions; results without uncertainties | Choose a precision (e.g. mean depth ±1%) and the run stops when it is reached. Every result shows its statistical uncertainty (±), checked against 40 independent runs |
| 2 | **Energy sweeps** | One energy per run | A list or range of energies (e.g. 10-90 by 10) in one go, with one table and charts of the results against energy, and a CSV |
| 3 | **Concentration at a dose** | Stopped-ion distribution per ion only | Implanted atoms/cm³ and atomic % against depth for a chosen dose; the dose needed to reach a chosen concentration; warning when sputtering removes a large part of the layer |
| 4 | **Measured-profile overlay** | Export and plot elsewhere | Load a measured depth profile (e.g. SIMS, CSV) and compare it with the simulation on one chart, with a table of mean depth, peak depth and retained dose |
| 5 | **Faster engine** | — | Collision angles from algebra instead of trigonometric functions: about 2× faster, results identical |
| 6 | **Never lose a run** | Results lost when the page closed; downloads only | Every run saved automatically while it runs and when it ends; a run that was stopped or cut short can be continued with more ions, with the same result as an uninterrupted run; Saved runs tab; project files; optional project folder where each run gets its own folder of files |
| 7 | **SRIM input parity** | Binding energies only through an imported TRIM.IN | Name of the calculation; displacement and surface binding energy for each target element; lattice binding energy; number of depth bins |
| 8 | **Interface tidy-up** | — | Saved runs tab, clearer save buttons, wider settings column, fixed layout on phones. Kept plain and close to version 1 on purpose |

## Saving, in detail (upgrade 6)

This answers a real problem with SRIM-2013: closing TRIM or forgetting to save meant running all the ions again, "Save" could silently overwrite the default save file, and runs could not be organized into folders.

- **Automatic:** a run is saved in the browser every 15 seconds while it runs, when it is paused, and when it ends. Closing the tab, a crash or a power cut loses at most 15 seconds.
- **Continue:** a stopped or interrupted run reopens with its results. Raise the number of ions and press *Continue run*; it carries on from the next ion. Tested: a run stopped at 18,901 ions and continued to 40,000 gave exactly the same results as an uninterrupted 40,000-ion run.
- **Saved runs tab:** every run with its name, setup, ion count, status and date; open, rename, delete, or save as a project file.
- **Project file** (`.optitrim.json`): settings and all results in one file, saved in any folder and opened on any computer.
- **Project folder** (Chrome and Edge): choose a folder once. Every run is then also written there as `<date time> <name>/`, containing `summary.txt` (plain-language results with uncertainties), `depth_profiles.csv`, `TRIM.IN`, `SRIM-format/` (RANGE.txt, VACANCY.txt, IONIZ.txt and the rest, in SRIM's layout) and the project file. Energy sweeps get one subfolder per energy plus `energy_sweep.csv`.
- **Settings are remembered:** the form comes back as it was after reopening the page.

## Speed (upgrade 5)

Research case, N 90 keV into 200 nm Sm2Fe17, one processor core, native engine:

| | Version 1 | Version 2 | SRIM-2013 |
|---|---|---|---|
| Quick, 10,000 ions | 3.0 s | 1.5 s | 16 min 43 s |
| Full cascade, 2,000 ions | 10.8 s | 4.8 s | — |

Results are identical between versions 1 and 2 to every printed digit. The browser uses up to 8 cores, so it is several times faster again.

## SRIM inputs not included, and why

| SRIM input | Why not |
|---|---|
| Gas-phase layers, compound correction | Would need a separate stopping model per phase or compound; OPTI-TRIM uses Bragg's rule for compounds (accurate to a few percent) |
| Lattice binding energy per element | OPTI-TRIM uses one value for all elements; an imported TRIM.IN with different values uses the largest, with a warning |
| Plotting window (depth range) | Profiles cover the whole target and charts trim empty depths automatically; use more depth bins for finer detail |
| Monolayer "surface sputtering" mode | The full-cascade mode already calculates sputtering |
| Stopping-power version, neutron/electron damage options | Not applicable: OPTI-TRIM has one validated stopping model |
| COLLISON.txt (every collision) | Very large files that are rarely used; trajectories are shown in the side and 3D views instead |

## Showing both versions

Version 1 is preserved exactly as tag `v1.0`, and version 2 as tag `v2.0`. Built copies of each (the `dist` folders) can be shown side by side; see the demo notes in the README.
