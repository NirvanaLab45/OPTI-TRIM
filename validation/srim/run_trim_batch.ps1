param([string]$OutDir)
# Runs TRIM (SRIM-2013) in batch mode for each case and saves its output files.
$ErrorActionPreference = 'Stop'
$srim = 'C:\SRIM'
$enc = New-Object System.Text.UTF8Encoding($false)

# name, Z1, M1, keV, cascades (1 = quick K-P, 3 = monolayer/surface sputtering), ions,
# element symbol, Z2, M2, density, thickness (A), Ed, EL, Es
$cases = @(
  @('Ar1keV_Cu', 18, 39.962, 1,   3, 2000, 'Cu', 29, 63.546, 8.96,  200,   30, 0, 3.49),
  @('Ar1keV_Si', 18, 39.962, 1,   3, 2000, 'Si', 14, 28.086, 2.33,  200,   15, 0, 4.63),
  @('Ar1keV_Au', 18, 39.962, 1,   3, 2000, 'Au', 79, 196.967, 19.32, 200,  25, 0, 3.81),
  @('H100keV_Si', 1, 1.008, 100,  1, 2000, 'Si', 14, 28.086, 2.33,  20000, 15, 0, 4.63),
  @('B10keV_Si',  5, 11.009, 10,  1, 2000, 'Si', 14, 28.086, 2.33,  2000,  15, 0, 4.63),
  @('As100keV_Si', 33, 74.922, 100, 1, 2000, 'Si', 14, 28.086, 2.33, 2000, 15, 0, 4.63)
)

New-Item -ItemType Directory -Force $OutDir | Out-Null
foreach ($c in $cases) {
  $name, $z1, $m1, $e, $casc, $n, $sym, $z2, $m2, $rho, $thick, $ed, $el, $es = $c
  $sput = if ($casc -eq 3) { 1 } else { 0 }
  $trimIn = @"
==> SRIM-2013.00 This file controls TRIM Calculations.
Ion: Z1 ,  M1,  Energy (keV), Angle,Number,Bragg Corr,AutoSave Number.
     $z1  $m1         $e       0   $n        1    $n
Cascades(1=No;2=Full;3=Sputt;4-5=Ions;6-7=Neutrons), Random Number Seed, Reminders
                      $casc                                   0       0
Diskfiles (0=no,1=yes): Ranges, Backscatt, Transmit, Sputtered, Collisions(1=Ion;2=Ion+Recoils), Special EXYZ.txt file
                          0       0           0       $sput               0                               0
Target material : Number of Elements & Layers
"$name                                  "       1               1
PlotType (0-5); Plot Depths: Xmin, Xmax(Ang.) [=0 0 for Viewing Full Target]
       5                         0            0
Target Elements:    Z   Mass(amu)
Atom 1 = $sym =       $z2  $m2
Layer   Layer Name /               Width Density    $sym($z2)
Numb.   Description                (Ang) (g/cm3)    Stoich
 1      "$sym"           $thick  $rho 1
0  Target layer phases (0=Solid, 1=Gas)
0
Target Compound Corrections (Bragg)
 1
Individual target atom displacement energies (eV)
      $ed
Individual target atom lattice binding energies (eV)
       $el
Individual target atom surface binding energies (eV)
    $es
Stopping Power Version (1=2011, 0=2011)
 0
"@
  [IO.File]::WriteAllText("$srim\TRIM.IN", ($trimIn -replace "`r?`n", "`r`n"), $enc)
  [IO.File]::WriteAllText("$srim\TRIMAUTO", "1`r`n`r`n", $enc)
  $start = Get-Date
  $p = Start-Process -FilePath "$srim\TRIM.exe" -WorkingDirectory $srim -PassThru
  if (-not $p.WaitForExit(900000)) { $p.Kill(); Write-Output "$name : TIMED OUT"; continue }
  $dest = Join-Path $OutDir $name
  New-Item -ItemType Directory -Force $dest | Out-Null
  # Batch mode writes the summary tables (TDATA.txt, RANGE.txt, ...) to the SRIM
  # folder itself and the per-atom lists (TRIMOUT.txt, SPUTTER.txt) to SRIM Outputs.
  Get-ChildItem $srim -File -Filter *.txt | Where-Object { $_.LastWriteTime -ge $start.AddSeconds(-2) } | Copy-Item -Destination $dest
  Get-ChildItem "$srim\SRIM Outputs" -File | Where-Object { $_.LastWriteTime -ge $start.AddSeconds(-2) } | Copy-Item -Destination $dest
  $files = (Get-ChildItem $dest -File | Select-Object -ExpandProperty Name) -join ', '
  Write-Output ("{0} : exit {1}, {2:N0} s, files: {3}" -f $name, $p.ExitCode, ((Get-Date) - $start).TotalSeconds, $files)
}
