# validation/iaea/

Measured electronic stopping powers from the IAEA **Electronic Stopping Power of Matter for Ions** database (originally compiled by H. Paul, now maintained by the IAEA Nuclear Data Section with C. Montanari): https://www-nds.iaea.org/stopping/

OPTI-TRIM's heavy-ion corrections (`data/heavy_ion_corrections.csv`) and its global Fermi velocity are fitted to these measurements.

## Reproducing the fit

The raw data is **not** stored in this repository. The IAEA terms of use page could not be checked automatically, so the data is downloaded locally instead of being redistributed.

```powershell
Invoke-WebRequest https://www-nds.iaea.org/stopping/download/tuples -OutFile validation/iaea/tuples.zip
Expand-Archive validation/iaea/tuples.zip -DestinationPath validation/iaea
./validation/iaea/extract_iaea.ps1 -InCsv validation/iaea/StoppingPower.csv -ElementsCsv data/elements.csv -OutCsv validation/iaea/heavy_ions_elements.csv
cargo run --release --example fit_heavy_ion -- validation/iaea/heavy_ions_elements.csv --write
```

`extract_iaea.ps1` keeps ions from lithium up in pure-element targets ("Carbon" and diatomic gases such as N2 map to their element), converts energies to keV/u and stopping to eV/(10¹⁵ atoms/cm²). The download used on 2026-11-24 had 280,908 measurements; 126,385 passed this filter (55 ions, 62 targets, 242 publications), of which 105,231 at or below 50 MeV/u were used in the fit.

## Citation

Cite the database as listed on its home page, including:
- C. C. Montanari et al., Nucl. Instrum. Methods Phys. Res. B (2024), https://doi.org/10.1016/j.nimb.2024.165336
- ICRU, https://doi.org/10.1093/jicru_ndi001

Each measurement also carries its original publication (the `ref_id` and `citation_reference` columns of the IAEA file).
