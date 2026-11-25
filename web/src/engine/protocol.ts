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
