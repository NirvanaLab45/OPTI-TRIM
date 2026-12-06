/**
 * Plain-language help shown by the "?" buttons. One place for all of it, so the
 * wording stays consistent and can later feed a help page.
 */

export interface HelpTopic {
  title: string;
  body: string[];
}

export const HELP = {
  ion: {
    title: 'Ion',
    body: [
      'The kind of atom you are firing into the target, chosen by element. You don’t set its charge: the program works out its effective charge as it slows down.',
      'Press "Change" (or "Table") to pick from the periodic table, or type a symbol, name or atomic number.',
    ],
  },
  mass: {
    title: 'Ion mass',
    body: [
      'Mass of the ion in atomic mass units (u). Leave it blank to use the most common isotope, for example 11.009 u for boron-11.',
      'Set it for a specific isotope, such as 10 for boron-10 or 2.014 for deuterium.',
    ],
  },
  target: {
    title: 'Target material',
    body: [
      'An element symbol (Si) or a chemical formula (SiO2, Al2O3, H2O). Counts can be decimals, e.g. Fe0.7Ni0.3.',
      'Compounds are treated by adding up the stopping of each element in proportion (Bragg’s rule). Chemical bonding changes stopping by a few percent at low energy; that is not included.',
    ],
  },
  density: {
    title: 'Density',
    body: [
      'Mass density in g/cm³. Elements default to their usual solid density; compounds need one because it can’t be worked out from the formula.',
      'Density sets how many atoms are packed into each cm, so it scales every depth and range: double the density, half the depth.',
    ],
  },
  energyRange: {
    title: 'Energy range',
    body: [
      'The lowest and highest ion energies to tabulate. The table and charts cover this range on a logarithmic scale.',
      'Below about 1 keV per nucleon the numbers are less certain (see the accuracy notes with each result).',
    ],
  },
  stoppingPower: {
    title: 'Stopping power',
    body: [
      'How much energy the ion loses per unit of distance. It has two parts: electronic (the ion pushes electrons around – dominant at high energy) and nuclear (the ion collides with whole atoms – dominant at low energy for heavy ions).',
      'Electronic stopping is fitted to NIST and IAEA measurements; nuclear stopping uses the ZBL universal potential, the same as SRIM.',
    ],
  },
  range: {
    title: 'Range',
    body: [
      'Path length: the total distance the ion travels before it stops, following all its zig-zags.',
      'Projected range: how deep it ends up, measured straight in from the surface. It is always shorter than the path length; the difference is largest for heavy ions in light targets. For the full spread of depths, run the Ion simulation.',
    ],
  },
  energy: {
    title: 'Ion energy',
    body: [
      'The kinetic energy of each ion as it arrives at the surface. Higher energy means deeper penetration.',
      'Ion implanters typically use 1–500 keV; accelerators for materials testing use MeV.',
    ],
  },
  angle: {
    title: 'Angle of incidence',
    body: [
      'Tilt of the beam away from straight-in. 0° hits the surface head-on; 89° nearly skims it.',
      'Tilting makes ions stop shallower, raises sputtering and backscattering, and is used in implanters (often 7°) to avoid channeling in crystals. This program treats targets as amorphous, so there is no channeling either way.',
    ],
  },
  layers: {
    title: 'Target layers',
    body: [
      'The target is a stack of flat layers, listed from the surface down. Each has a material, a density and a thickness.',
      'Ions that get through the last layer count as transmitted. Make the stack thicker than the expected range (the suggestion button does this) unless you want to study transmission.',
    ],
  },
  mode: {
    title: 'Which damage calculation?',
    body: [
      'Quick (NRT): follows only the ions and estimates the atoms they displace with the standard Norgett–Robinson–Torrens formula. It is fast and is the recommended basis for dpa that can be compared with other studies and with SRIM’s "Quick" option (Stoller et al., 2013).',
      'Full cascade: also follows every atom knocked out of place, and the atoms they knock on. Choose it for sputtering, for where recoils end up, and for cascade pictures. It reports more vacancies than NRT; that is expected and is not the number to quote as dpa.',
    ],
  },
  ions: {
    title: 'Number of ions',
    body: [
      'More ions give more precise results. Statistical noise falls as one over the square root of the number: four times the ions halves the noise.',
      'Depth profiles need more ions than averages, because each depth bin gets only a share of them. You can stop a run early and keep what has been computed.',
      'With "Stop when precise enough" on, this is the most ions the run will use.',
    ],
  },
  concentration: {
    title: 'Concentration at a dose',
    body: [
      'The dose (or fluence) is how many ions hit each square centimetre. Multiplying it by where the simulated ions stop gives the implanted concentration at each depth, in atoms per cm³ or as atomic percent of all atoms there.',
      'Enter a target concentration to get the dose that reaches it at the peak or at a chosen depth, for example 13 at.% N for Sm2Fe17N3 or 1 at.% for a dopant.',
      'This is the "as-implanted" estimate: atoms stay where they stop. Real samples can differ through diffusion (especially when heated), sputtering of the surface at high doses, and swelling as atoms are added.',
      'Load a measured depth profile (two columns: depth, concentration) to draw it on the same chart and compare mean depth, peak depth and how much of the dose is found.',
    ],
  },
  sweep: {
    title: 'Energy sweep',
    body: [
      'Runs the same ion and target at several energies, one after another, and collects the results in one table and set of charts: depth, spread, damage and where the ions end up, each with its uncertainty.',
      'Type energies separated by commas (10, 20, 50) or a range (10-90 by 10), in the unit chosen next to Energy. With "Stop when precise enough" on, each energy runs until it reaches the same precision.',
      'Press Show on any row to see all of that energy’s results and charts. Sweep table (CSV) saves the table, with uncertainties in their own columns, for a spreadsheet.',
    ],
  },
  autoStop: {
    title: 'Stop when precise enough',
    body: [
      'Instead of a fixed number of ions, choose a result and how precise it must be, for example the mean depth to ±1%. The run checks after 1,000 ions, estimates how many more it needs, and stops as soon as the target is met (or at the maximum number of ions).',
      'The ± values are statistical uncertainties (one standard error): if you repeated the run with a different random seed, the result would usually land within that range. They don’t include uncertainty in the physics, such as stopping powers (a few percent), so going much below ±1% rarely helps.',
      'The stopping point is checked at fixed ion counts, so the same settings and seed always stop at the same place with the same result.',
    ],
  },
  runName: {
    title: 'Name of this calculation',
    body: [
      'A name of your choice, like the title in SRIM’s TRIM setup. The run is saved under this name, and its folder is named after it.',
      'Every run is saved automatically, so you never need to run it again. Find it under Saved runs.',
    ],
  },
  bins: {
    title: 'Depth bins',
    body: [
      'Depth profiles (where ions stop, vacancies, energy) are counted in slices of equal thickness across the whole target. SRIM always uses 100.',
      'More bins give finer detail but fewer ions in each, so the profile gets noisier; run more ions to compensate. Averages such as mean depth do not depend on the bins.',
    ],
  },
  elementEnergies: {
    title: 'Target element energies',
    body: [
      'Displacement energy: the least energy that knocks an atom permanently out of its site, creating a vacancy. Typical values are 15–90 eV; the defaults follow SRIM.',
      'Surface binding energy: the energy an atom needs to escape through the surface; it controls sputtering. The default is about the heat of sublimation.',
      'Lattice binding energy: what a knocked-out atom loses as it leaves its site. These are the same three energies SRIM asks for, and importing a TRIM.IN fills them in.',
    ],
  },
  seed: {
    title: 'Random seed',
    body: [
      'The simulation is random, like real ion paths. The seed fixes the sequence of random numbers, so the same seed and settings always give exactly the same result, however many processor cores are used.',
      'Change it to get an independent run with the same settings.',
    ],
  },
  depthResults: {
    title: 'Range and straggling',
    body: [
      'Mean depth is the average depth where ions come to rest. Straggling is the spread around it (one standard deviation), so about two thirds of ions stop within mean ± straggling.',
      'Lateral spread is how far ions drift sideways from the point where they entered.',
      'Don’t confuse the two kinds of ±. Straggling is a real spread: individual ions stop at different depths. The small ± after each result is the statistical uncertainty of that result, which shrinks as you run more ions.',
    ],
  },
  vacancies: {
    title: 'Vacancies',
    body: [
      'Atoms knocked out of their place in the target, leaving a hole. A vacancy is counted when an atom receives more than its displacement energy (typically 15–90 eV).',
      'In reality many vacancies heal straight away when nearby displaced atoms fall back in. The arc-dpa model accounts for that; NRT and the simulation counts do not.',
    ],
  },
  sputtering: {
    title: 'Sputtering',
    body: [
      'Target atoms knocked out through the surface. The sputter yield is the average number per incoming ion.',
      'An atom escapes when the part of its energy aimed outward exceeds the surface binding energy (about the heat of sublimation). Needs the full-cascade calculation.',
    ],
  },
  dpa: {
    title: 'Displacements per atom (dpa)',
    body: [
      'dpa is the standard measure of radiation damage: on average, how many times each target atom has been knocked from its site. 1 dpa means every atom has been displaced once.',
      'It grows in proportion to the fluence (ions per cm² delivered), so you can change the fluence without re-running.',
      'NRT-dpa is the long-standing standard. arc-dpa (Nordlund et al., 2018) corrects for atoms that fall back into place in dense cascades, and gives lower, more realistic numbers; it needs published parameters, available for Fe, Ni, Cu, Pd, Pt and W.',
    ],
  },
  leaving: {
    title: 'Ions leaving the target',
    body: [
      'Backscattered ions bounce back out through the surface; transmitted ions go out through the back of the last layer.',
      'The charts show how their energies and directions are spread. Angles are measured from the surface normal: 0° is straight out.',
    ],
  },
  energyPartition: {
    title: 'Where the energy goes',
    body: [
      'Every eV the ion brings in ends up somewhere: in electrons (ionization, which mostly becomes heat or light), in atomic motion (phonons, i.e. heat and damage), or carried away by atoms leaving the target.',
      'The program checks that these add up to the incoming energy.',
    ],
  },
  paths: {
    title: 'Ion paths',
    body: [
      'The actual simulated paths of the first ions, drawn to scale. Ions travel nearly straight at first, then zig-zag as they slow down and collide more.',
      'In full-cascade mode, the paths of knocked-on atoms are drawn too. The 3D view can be turned to look along the beam or from above; step through ions one at a time to see a single cascade.',
    ],
  },
} satisfies Record<string, HelpTopic>;

export type HelpId = keyof typeof HELP;
