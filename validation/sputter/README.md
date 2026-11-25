# validation/sputter/

`npl_ar_normal.csv`: sputter yields (atoms per ion) for Ar ions at normal incidence on 15 elements at 0.5, 1, 2, 5 and 10 keV, transcribed from the NPL "Ar Sputtering Yields at 0°" table (National Physical Laboratory, UK, © Crown Copyright 2005, revision 27/5/05), https://www.npl.co.uk/research/mass-spectrometry/secondary-ion/sputter-yield-values

NPL's values come from the semi-empirical equation of M. P. Seah, C. A. Clifford, F. M. Green and I. S. Gilmore (Surf. Interface Anal. 37, 444 (2005)) and M. P. Seah (Nucl. Instrum. Methods Phys. Res. B 229, 348 (2005)), which NPL reports reproduces measured yields for 34 elements to about 10%. They are used here only as reference values for testing; check NPL's terms before redistributing them separately.

Read by `cargo run --release --example compare_sputter`, which writes `validation/SPUTTER_REPORT.md`.
