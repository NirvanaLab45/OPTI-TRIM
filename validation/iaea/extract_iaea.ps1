param([string]$InCsv, [string]$ElementsCsv, [string]$OutCsv)
# Extracts heavy-ion (Z1 >= 3) electronic stopping in pure-element targets from
# the IAEA stopping-power database CSV, converted to keV/u and eV/(1e15 atoms/cm2).
$ErrorActionPreference = 'Stop'
$z = @{}; Import-Csv $ElementsCsv | ForEach-Object { $z[$_.symbol] = [int]$_.z }
$alias = @{ 'Carbon' = 'C'; 'H2' = 'H'; 'N2' = 'N'; 'O2' = 'O'; 'F2' = 'F'; 'Cl2' = 'Cl'; 'Br2' = 'Br'; 'I2' = 'I'; 'D2' = 'H' }
$out = New-Object System.Collections.Generic.List[string]
$out.Add('ion_z,ion_a,target_z,phase,kev_per_u,electronic,error_pct,ref_id,year')
$skipped = @{}
foreach ($r in Import-Csv $InCsv) {
  $z1 = $z[$r.projectile_name]
  if (-not $z1 -or $z1 -lt 3) { continue }
  $tname = $r.target_name.Trim()
  if ($alias.ContainsKey($tname)) { $tname = $alias[$tname] }
  $z2 = $z[$tname]
  if (-not $z2) { continue }
  if ($r.stopping_unit_converted -ne 'MeV/(mg/cm2)') { $skipped['unit'] += 1; continue }
  $a1 = [double]$r.ion_isotope
  $e = [double]$r.energy
  switch ($r.energy_unit) {
    'MeV/u' { $t = $e * 1000 }
    'keV/u' { $t = $e }
    'MeV'   { $t = $e * 1000 / $a1 }
    'keV'   { $t = $e / $a1 }
    default { $skipped['energy unit'] += 1; continue }
  }
  $s = [double]$r.stopping_power_converted * 1.66053907 * [double]$r.target_mass_atom_ratio
  if (-not ($t -gt 0 -and $s -gt 0)) { $skipped['nonpositive'] += 1; continue }
  $err = if ($r.percentage_error -match '^[\d.]+$') { $r.percentage_error } else { '' }
  $out.Add(('{0},{1},{2},{3},{4},{5},{6},{7},{8}' -f $z1, $a1, $z2, $r.phase.Trim(), [Math]::Round($t, 6), [Math]::Round($s, 6), $err, $r.ref_id, $r.publication_year))
}
[IO.File]::WriteAllLines($OutCsv, $out)
"rows: $($out.Count - 1)"
$skipped.GetEnumerator() | ForEach-Object { "skipped $($_.Key): $($_.Value)" }
