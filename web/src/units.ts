/** Unit conversion and number formatting for the calculator. */

const AVOGADRO = 6.02214076e23;

/** Target properties needed to convert stopping and range units. */
export interface TargetContext {
  atomsPerCm3: number;
  /** Mean atomic mass (u). */
  meanMass: number;
  /** g/cm³ */
  density: number;
}

export interface StoppingUnit {
  id: string;
  label: string;
  /** Converts from the engine unit, eV/(1e15 atoms/cm²). */
  convert: (s: number, t: TargetContext) => number;
}

const evPerAngstrom = (s: number, t: TargetContext) => s * 1e-15 * t.atomsPerCm3 * 1e-8;
const mevCm2PerG = (s: number, t: TargetContext) => (s * 1e-15 * AVOGADRO) / t.meanMass * 1e-6;

export const STOPPING_UNITS: StoppingUnit[] = [
  { id: 'keV/µm', label: 'keV/µm', convert: (s, t) => evPerAngstrom(s, t) * 10 },
  { id: 'eV/Å', label: 'eV/Å', convert: evPerAngstrom },
  { id: 'keV/nm', label: 'keV/nm', convert: (s, t) => evPerAngstrom(s, t) * 0.01 },
  { id: 'MeV/mm', label: 'MeV/mm', convert: (s, t) => evPerAngstrom(s, t) * 10 },
  { id: 'MeV/(mg/cm²)', label: 'MeV/(mg/cm²)', convert: (s, t) => mevCm2PerG(s, t) * 1e-3 },
  { id: 'MeV cm²/g', label: 'MeV cm²/g', convert: mevCm2PerG },
  { id: 'eV/(1e15 atoms/cm²)', label: 'eV/(10¹⁵ atoms/cm²)', convert: (s) => s },
];

export interface RangeUnit {
  id: string;
  label: string;
  /** Converts a length in cm. */
  convert: (cm: number, t: TargetContext) => number;
}

export const RANGE_UNITS: RangeUnit[] = [
  { id: 'Å', label: 'Å', convert: (cm) => cm * 1e8 },
  { id: 'nm', label: 'nm', convert: (cm) => cm * 1e7 },
  { id: 'µm', label: 'µm', convert: (cm) => cm * 1e4 },
  { id: 'mm', label: 'mm', convert: (cm) => cm * 10 },
  { id: 'm', label: 'm', convert: (cm) => cm / 100 },
  { id: 'µg/cm²', label: 'µg/cm²', convert: (cm, t) => cm * t.density * 1e6 },
  { id: 'mg/cm²', label: 'mg/cm²', convert: (cm, t) => cm * t.density * 1e3 },
  { id: 'g/cm²', label: 'g/cm²', convert: (cm, t) => cm * t.density },
];

export const AUTO_RANGE = 'auto';

/** The length unit that keeps a value in cm between 1 and 1000 (nm to m). */
export function autoRangeUnit(cm: number): RangeUnit {
  const id = cm < 1e-4 ? 'nm' : cm < 0.1 ? 'µm' : cm < 100 ? 'mm' : 'm';
  return RANGE_UNITS.find((u) => u.id === id)!;
}

export function rangeUnitById(id: string): RangeUnit | undefined {
  return RANGE_UNITS.find((u) => u.id === id);
}

export function stoppingUnitById(id: string): StoppingUnit {
  return STOPPING_UNITS.find((u) => u.id === id) ?? STOPPING_UNITS[0];
}

export const ENERGY_UNITS = [
  { id: 'eV', factor: 1e-3 },
  { id: 'keV', factor: 1 },
  { id: 'MeV', factor: 1e3 },
  { id: 'GeV', factor: 1e6 },
] as const;

export type EnergyUnitId = (typeof ENERGY_UNITS)[number]['id'];

export function toKeV(value: number, unit: EnergyUnitId): number {
  return value * ENERGY_UNITS.find((u) => u.id === unit)!.factor;
}

const sigFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 });

/** Formats a number to 4 significant figures, switching to scientific notation for extremes. */
export function formatNumber(x: number): string {
  if (!Number.isFinite(x)) return '–';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a < 1e-3 || a >= 1e7) {
    const [m, e] = x.toExponential(3).split('e');
    return `${Number(m)}×10${superscript(Number(e))}`;
  }
  return sigFormat.format(x);
}

/** Plain-ASCII number for CSV files. */
export function csvNumber(x: number): string {
  return Number.isFinite(x) ? Number(x.toPrecision(6)).toString() : '';
}

const SUPERSCRIPTS: Record<string, string> = {
  '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
};

export function superscript(n: number): string {
  return String(n).split('').map((c) => SUPERSCRIPTS[c] ?? c).join('');
}

/** Energy in keV → "500 eV", "12.5 keV", "2 MeV", "1.2 GeV". */
export function formatEnergy(kev: number): string {
  if (kev < 1) return `${sigFormat.format(kev * 1000)} eV`;
  if (kev < 1000) return `${sigFormat.format(kev)} keV`;
  if (kev < 1e6) return `${sigFormat.format(kev / 1000)} MeV`;
  return `${sigFormat.format(kev / 1e6)} GeV`;
}

/** A range value with its (possibly automatic) unit. */
export function formatRange(cm: number, unitId: string, t: TargetContext): string {
  const unit = unitId === AUTO_RANGE ? autoRangeUnit(cm) : rangeUnitById(unitId)!;
  return `${formatNumber(unit.convert(cm, t))} ${unit.label}`;
}
