param([string]$OutCsv, [int[]]$Ions, [int[]]$Targets, [string]$ElementsCsv, [string]$IsotopesCsv)
# Runs SRIM's SR Module for each ion/target pair at fixed velocities (keV/u)
# and appends "ion_z,target_z,energy_kev,kev_per_u,electronic,nuclear" rows
# (stopping in eV/(1e15 atoms/cm2)) to $OutCsv.
$ErrorActionPreference = 'Stop'
$sr = 'C:\SRIM\SR Module'
$el = @{}; Import-Csv $ElementsCsv | ForEach-Object { $el[[int]$_.z] = $_ }
$iso = @{}; Import-Csv $IsotopesCsv | ForEach-Object { $iso[[int]$_.z] = [double]$_.isotope_mass_amu }
$perU = @(0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000)
if (-not (Test-Path $OutCsv)) { 'ion_z,target_z,energy_kev,kev_per_u,electronic,nuclear' | Set-Content $OutCsv -Encoding ascii }
foreach ($z1 in $Ions) {
  foreach ($z2 in $Targets) {
    $m1 = $iso[$z1]; $t = $el[$z2]
    $energies = $perU | ForEach-Object { [Math]::Round($_ * $m1, 4) }
    $name = "OT_${z1}_in_${z2}"
    $lines = @(
      '---Stopping/Range Input Data (Number-format: Period = Decimal Point)',
      '---Output File Name',
      "`"$name`"",
      '---Ion(Z), Ion Mass(u)',
      "$z1   $m1",
      '---Target Data: (Solid=0,Gas=1), Density(g/cm3), Compound Corr.',
      "0    $($t.density_g_cm3)    1",
      '---Number of Target Elements',
      ' 1 ',
      '---Target Elements: (Z), Target name, Stoich, Target Mass(u)',
      "$z2   `"$($t.name)`"   1   $($t.mass_amu)",
      '---Output Stopping Units (1-8)',
      ' 7',
      '---Ion Energy : E-Min(keV), E-Max(keV)',
      ' 0    0'
    ) + ($energies | ForEach-Object { " $_" }) + @(' 0')
    [IO.File]::WriteAllText("$sr\SR.IN", (($lines -join "`r`n") + "`r`n"), [Text.Encoding]::ASCII)
    $out = Join-Path $sr $name
    if (Test-Path $out) { Remove-Item $out }
    $p = Start-Process -FilePath "$sr\SRModule.exe" -WorkingDirectory $sr -PassThru -WindowStyle Hidden
    if (-not $p.WaitForExit(60000)) { $p.Kill(); Write-Output "$name TIMEOUT"; continue }
    if (-not (Test-Path $out)) { Write-Output "$name NO OUTPUT"; continue }
    $rows = Get-Content $out | Where-Object { $_ -match '^\s*[\d.]+E[+-]\d+\s+[\d.]+E[+-]\d+\s+[\d.]+E[+-]\d+' } | ForEach-Object {
      $f = [regex]::Split($_.Trim(), '\s+'); $e = [double]$f[0]
      "$z1,$z2,$e,$([Math]::Round($e / $m1, 6)),$([double]$f[1]),$([double]$f[2])"
    }
    $rows | Add-Content $OutCsv -Encoding ascii
    Remove-Item $out
    Write-Output "$name : $($rows.Count) rows"
  }
}
