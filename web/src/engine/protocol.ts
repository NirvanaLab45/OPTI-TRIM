/**
 * Messages between the UI thread and the engine Web Worker.
 *
 * To expose a new engine function: add it to EngineMethods here, then add a
 * handler in worker.ts. TypeScript checks both sides against this map.
 */

export interface ElementInfo {
  z: number;
  symbol: string;
  name: string;
  /** Mean atomic mass of the natural element (u). */
  mass: number;
  /** Density at room conditions (g/cm³). */
  density: number;
  /** Default ion mass: most abundant isotope (u). */
  ionMass: number;
  /** Default displacement energy (eV). */
  displacement: number;
  /** Default surface binding energy (eV). */
  surfaceBinding: number;
}

/** Stopping in eV/(1e15 atoms/cm²); lengths in cm; energies in keV. */
export interface StoppingTableData {
  ionMass: number;
  density: number;
  atomsPerCm3: number;
  meanMass: number;
  energies: number[];
  electronic: number[];
  nuclear: number[];
  pathLength: number[];
  projectedRange: number[];
  notes: string[];
}

/** Monte Carlo settings; mirrors engine/src/simulation.rs SimConfig. */
/** Per-element binding energies (eV); mirrors engine ElementOverride. */
export interface ElementOverride {
  z: number;
  displacementEv?: number | null;
  surfaceBindingEv?: number | null;
}

/** A parsed SRIM TRIM.IN. */
export interface TrimInput {
  config: SimConfig;
  ions: number;
  warnings: string[];
}

export interface SimConfig {
  ionZ: number;
  ionMass?: number;
  energyKeV: number;
  angleDeg: number;
  layers: { name: string; thicknessNm: number; formula: string; density?: number; overrides?: ElementOverride[] }[];
  mode: 'quick' | 'full';
  seed: number;
  depthBins: number;
  trajectories: number;
  /** Energy a displaced atom loses to its site (eV); default 0. */
  latticeBindingEv?: number;
}

type Point = [number, number, number];

/** Mirrors engine/src/tally.rs Tally (all per-bin arrays have depthBins entries). */
export interface Tally {
  ions: number;
  depthBins: number;
  binWidthNm: number;
  species: string[];
  energyIn: number;
  /** Total energy carried out by backscattered / transmitted ions (eV). */
  backscatterEnergy: number;
  transmitEnergy: number;
  stopped: number;
  backscattered: number;
  transmitted: number;
  rangeHist: number[];
  /** (energy in eV, angle from the exit surface normal in degrees), up to 4,000 each. */
  backscatterSamples: [number, number][];
  transmitSamples: [number, number][];
  /** Per-atom exit records [ion number, Z, energy eV, x, y, z (nm), cos x, cos y, cos z], up to 1,000 each. */
  backscatterExits: number[][];
  transmitExits: number[][];
  sputterExits: number[][];
  /** Stopped ions per bin: sums of |y| (nm), y² (nm²) and radial distance (nm). */
  lateralAbs: number[];
  lateralSq: number[];
  radial: number[];
  /** Energy the ion gives to target atoms per bin (eV), and energy received per element [species][bin]. */
  recoilFromIon: number[];
  recoilReceived: number[][];
  vacancies: number[][];
  replacements: number[];
  interstitials: number[];
  /** Displacements from primary knock-on atoms, per bin (NRT and arc-dpa). */
  nrtDisplacements: number[];
  arcDisplacements: number[];
  /** Lindhard damage energy of primary knock-ons per bin (eV). */
  damageEnergy: number[];
  /** Target atom density at each bin center (atoms/cm³). */
  atomsPerCm3: number[];
  /** True when every target element has arc-dpa parameters. */
  arcAvailable: boolean;
  ionizationIon: number[];
  ionizationRecoil: number[];
  phononIon: number[];
  phononRecoil: number[];
  sputtered: number[];
  trajectories: { ionIndex: number; ion: Point[]; recoils: Point[][] }[];
}

export interface Summary {
  ions: number;
  meanDepthNm: number;
  straggleNm: number;
  lateralStraggleNm: number;
  meanRadialNm: number;
  stoppedFraction: number;
  backscatterFraction: number;
  transmitFraction: number;
  sputterYield: number;
  sputterYieldBySpecies: number[];
  vacanciesPerIon: number;
  vacanciesPerIonBySpecies: number[];
  replacementsPerIon: number;
  interstitialsPerIon: number;
  nrtDisplacementsPerIon: number;
  /** Null when some target element has no arc-dpa parameters. */
  arcDisplacementsPerIon: number | null;
  damageEnergyPerIon: number;
  energy: {
    ionizationIon: number;
    ionizationRecoil: number;
    phononIon: number;
    phononRecoil: number;
    backscattered: number;
    transmitted: number;
    sputtered: number;
  };
  energyBalanceError: number;
  collisionsPerIon: number;
  /** Statistical uncertainty (1σ standard error) of each result, same units. */
  errors: SummaryErrors;
}

/** Mirrors engine/src/tally.rs Errors. */
export interface SummaryErrors {
  meanDepthNm: number;
  straggleNm: number;
  lateralStraggleNm: number;
  meanRadialNm: number;
  stoppedFraction: number;
  backscatterFraction: number;
  transmitFraction: number;
  sputterYield: number;
  vacanciesPerIon: number;
  replacementsPerIon: number;
  interstitialsPerIon: number;
  nrtDisplacementsPerIon: number;
  arcDisplacementsPerIon: number | null;
  damageEnergyPerIon: number;
}

export interface MergedResult {
  tally: Tally;
  summary: Summary;
}

export interface EngineMethods {
  version: { args: []; result: string };
  add: { args: [number, number]; result: number };
  elementTable: { args: []; result: ElementInfo[] };
  /** Atom fractions as [Z, fraction, Z, fraction, ...]; throws on an invalid formula. */
  parseFormula: { args: [formula: string]; result: number[] };
  /**
   * [electronic, nuclear] stopping in eV/(1e15 atoms/cm²).
   * Ion mass 0 = default isotope; density 0 = element default.
   */
  stoppingPower: {
    args: [ionZ: number, ionMass: number, formula: string, density: number, energyKeV: number];
    result: [electronic: number, nuclear: number];
  };
  /** Ion mass 0 = default isotope; density 0 = element default (required for compounds). */
  stoppingTable: {
    args: [ionZ: number, ionMass: number, formula: string, density: number, eMinKeV: number, eMaxKeV: number];
    result: StoppingTableData;
  };
  /** Merges per-worker tally JSON strings. */
  mergeTallies: { args: [tallies: string[]]; result: MergedResult };
  /** Parses a SRIM TRIM.IN; throws a readable error for an invalid file. */
  parseTrimIn: { args: [text: string]; result: TrimInput };
  /** Writes settings as a SRIM TRIM.IN. */
  writeTrimIn: { args: [config: SimConfig, ions: number]; result: string };
  /** SRIM-style output files for a merged tally, as [file name, text] pairs. */
  srimOutputs: { args: [config: SimConfig, tally: Tally]; result: [string, string][] };
}

export type Method = keyof EngineMethods;

export interface EngineRequest<M extends Method = Method> {
  id: number;
  method: M;
  args: EngineMethods[M]['args'];
}

export type EngineResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };
