# validation/srim/

Reference results from SRIM-2013, used to **check** OPTI-TRIM.

| File | Contents |
|---|---|
| `cases.json` | Headline TRIM results (range, straggling, backscatter, vacancies, sputter yield) for 12 cases, with the exact settings used. Read by `cargo run --release --example compare_srim`. |
| `sr_module_heavy_ions.csv` | Electronic and nuclear stopping from SRIM's SR Module for 17 ions (Li–U) × 14 solid targets × 16 velocities (0.05–5000 keV/u), in eV/(10¹⁵ atoms/cm²). Read by `cargo run --release --example heavy_ion_check -- validation/srim/sr_module_heavy_ions.csv`. |
| `run_trim_batch.ps1` | Script that ran the TRIM cases in SRIM's batch mode (TRIMAUTO = 1). |
| `run_sr_module.ps1` | Script that generated `sr_module_heavy_ions.csv` with SR Module's list-of-energies mode. |

Both scripts rewrite SRIM's own input files (`C:\SRIM\TRIM.IN`, `C:\SRIM\TRIMAUTO`, `C:\SRIM\SR Module\SR.IN`), and TRIM also overwrites `C:\SRIM\SRIM Restore`. Back up the whole SRIM folder first and restore afterwards.

## Terms

These numbers are output of SRIM-2013 (J. F. Ziegler, www.srim.org) and are **not** covered by this project's MIT license. SRIM and SR Module "may be freely copied and used for any non-commercial application"; see SRIM's legal notice. They are kept here only as reference values for testing.
