import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { callEngine } from '../engine/client';
import type { ElementInfo, ElementOverride, MergedResult, SimConfig, Summary, Tally } from '../engine/protocol';
import { SimulationRunner, defaultWorkerCount, relativeError, type PrecisionQuantity, type RunProgress } from '../engine/runner';
import { ENERGY_UNITS, formatEnergy, formatNumber, toKeV, type EnergyUnitId } from '../units';
import { ElementInsertButton, ElementSelect } from './ElementPicker';
import LineChart, { type ChartSeries } from './LineChart';
import SettingsPanel, { NARROW_QUERY } from './SettingsPanel';
import TrajectoryView from './TrajectoryView';
import { LabelRow } from './Help';
import CascadeView3D from './CascadeView3D';
import ConcentrationPanel from './ConcentrationPanel';
import SweepResults, { parseEnergyList, sweepCsv, type SweepRow } from './SweepResults';
import { exportCanvas } from '../chartExport';
import { makeZip } from '../zip';

interface LayerInput {
  id: number;
  formula: string;
  density: string;
  thickness: string;
  unit: 'nm' | 'µm';
  /** Layer name from an imported TRIM.IN; dropped when the material is edited. */
  name?: string;
}

/** Worked examples: each loads a complete setup and says what it shows. */
interface Example {
  id: string;
  name: string;
  about: string;
  ionZ: number;
  energy: string;
  unit: EnergyUnitId;
  angle: string;
  layers: Omit<LayerInput, 'id'>[];
  mode: 'quick' | 'full';
  ions: string;
}

const EXAMPLES: Example[] = [
  {
    id: 'doping',
    name: 'Doping silicon with boron',
    about: 'How chips are made: boron ions are shot into silicon to change how it conducts. Look at how deep they stop (Where ions stop) and how wide the spread is.',
    ionZ: 5, energy: '50', unit: 'keV', angle: '7',
    layers: [{ formula: 'Si', density: '', thickness: '500', unit: 'nm' }],
    mode: 'quick', ions: '2000',
  },
  {
    id: 'oxide',
    name: 'Implanting through an oxide layer',
    about: 'Phosphorus through a 20 nm silicon dioxide film into silicon: a two-layer target. Compare where ions stop with the layer boundary marked on the charts.',
    ionZ: 15, energy: '30', unit: 'keV', angle: '0',
    layers: [
      { formula: 'SiO2', density: '2.2', thickness: '20', unit: 'nm' },
      { formula: 'Si', density: '', thickness: '200', unit: 'nm' },
    ],
    mode: 'quick', ions: '2000',
  },
  {
    id: 'sputter',
    name: 'Sputtering copper with argon',
    about: 'Argon ions knocking copper atoms off the surface, as in thin-film deposition and surface cleaning. Read the sputter yield and look at the cascades in the 3D view.',
    ionZ: 18, energy: '1', unit: 'keV', angle: '0',
    layers: [{ formula: 'Cu', density: '', thickness: '20', unit: 'nm' }],
    mode: 'full', ions: '2000',
  },
  {
    id: 'steel',
    name: 'Radiation damage in iron',
    about: 'Iron ions into iron, the standard way to mimic neutron damage in reactor steels. Set a fluence in the dpa panel to compare NRT-dpa with arc-dpa.',
    ionZ: 26, energy: '5', unit: 'MeV', angle: '0',
    layers: [{ formula: 'Fe', density: '', thickness: '3', unit: 'µm' }],
    mode: 'quick', ions: '1000',
  },
  {
    id: 'foil',
    name: 'Alpha particles through gold foil',
    about: 'Like the Geiger–Marsden experiment: 5 MeV helium ions through 1 µm of gold. Almost all pass through and lose part of their energy; see Ions leaving the target.',
    ionZ: 2, energy: '5', unit: 'MeV', angle: '0',
    layers: [{ formula: 'Au', density: '', thickness: '1', unit: 'µm' }],
    mode: 'quick', ions: '2000',
  },
];

const SPECIES_COLORS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6', '--series-7', '--series-8'];
const DASHES = [undefined, '6 4', '2 3', '10 3 2 3', '1 3', '8 2', '4 2 1 2', '12 4'];

let nextLayerId = 2;

function parseNumber(s: string): number | null {
  const v = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(v) ? v : null;
}

/** Length in nm → "850 nm", "16.2 µm", "1.2 mm". */
export function formatLength(nm: number): string {
  if (!Number.isFinite(nm)) return '–';
  if (Math.abs(nm) < 1000) return `${formatNumber(nm)} nm`;
  if (Math.abs(nm) < 1e6) return `${formatNumber(nm / 1000)} µm`;
  return `${formatNumber(nm / 1e6)} mm`;
}

const percent = (x: number) => `${formatNumber(x * 100)}%`;

/** An uncertainty to two significant figures. */
const err2 = (e: number) => formatNumber(Number(e.toPrecision(2)));

/** "113.1 ± 1.1": the uncertainty to two significant figures and the value to the same decimal place. */
function pm(v: number, e: number): string {
  if (!(e > 0) || !Number.isFinite(e)) return formatNumber(v);
  const decimals = Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(e))));
  return `${v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ± ${e.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

/** "113.1 ± 1.1 nm": value and its statistical uncertainty in the same unit. */
export function lengthPM(nm: number, e: number): string {
  if (!Number.isFinite(nm)) return '–';
  const [scale, unit] = Math.abs(nm) < 1000 ? [1, 'nm'] : Math.abs(nm) < 1e6 ? [1000, 'µm'] : [1e6, 'mm'];
  return `${pm(nm / scale, e / scale)} ${unit}`;
}

const numberPM = (v: number, e: number) => pm(v, e);
const percentPM = (v: number, e: number) => (e > 0 ? `${pm(v * 100, e * 100)}%` : percent(v));

export const PRECISION_QUANTITIES: { id: PrecisionQuantity; label: string; fullOnly?: boolean }[] = [
  { id: 'meanDepthNm', label: 'Mean depth' },
  { id: 'straggleNm', label: 'Straggling' },
  { id: 'vacanciesPerIon', label: 'Vacancies per ion' },
  { id: 'sputterYield', label: 'Sputtered atoms per ion', fullOnly: true },
];

/** The headline result in a few plain sentences. */
function plainSummary(cfg: SimConfig, s: Summary, t: Tally, ionName: string): string {
  const names = cfg.layers.map((l) => l.name || l.formula);
  const target = names.length > 1 ? `target (${names.join(' on ')})` : names[0];
  const parts: string[] = [];
  const name = ionName.toLowerCase();
  // Plain language: two significant figures is plenty.
  const r2 = (v: number) => Number(v.toPrecision(2));
  const pct = (x: number) => `${x < 0.1 ? r2(x * 100) : Math.round(x * 100)}%`;
  if (s.stoppedFraction > 0) {
    const lo = Math.max(0, s.meanDepthNm - s.straggleNm);
    parts.push(
      `${formatEnergy(cfg.energyKeV)} ${name} ions come to rest about ${formatLength(r2(s.meanDepthNm))} into the ${target}, about two thirds of them between ${formatLength(r2(lo))} and ${formatLength(r2(s.meanDepthNm + s.straggleNm))}.`,
    );
  } else {
    parts.push(`None of the ${formatEnergy(cfg.energyKeV)} ${name} ions come to rest in the ${target}.`);
  }
  const out: string[] = [];
  if (s.backscatterFraction >= 0.001) out.push(`${pct(s.backscatterFraction)} bounce back out of the surface`);
  if (s.transmitFraction >= 0.001) out.push(`${pct(s.transmitFraction)} pass right through`);
  if (out.length) parts.push(out.join(' and ').replace(/^./, (c) => c.toUpperCase()) + '.');
  if (t.transmitted > 0 && s.transmitFraction >= 0.01) {
    const meanOut = t.transmitEnergy / t.transmitted / 1000; // keV
    parts.push(`Those that get through leave with about ${formatEnergy(r2(meanOut))} on average, having lost ${pct(1 - meanOut / cfg.energyKeV)} of their energy.`);
  }
  parts.push(
    cfg.mode === 'full'
      ? `Each ion knocks about ${formatNumber(r2(s.vacanciesPerIon))} atoms out of place, counting the whole cascade, and sputters ${formatNumber(r2(s.sputterYield))} atoms from the surface.`
      : `Each ion displaces about ${formatNumber(r2(s.vacanciesPerIon))} atoms (NRT estimate).`,
  );
  parts.push(`${pct(s.energy.ionizationIon + s.energy.ionizationRecoil)} of the energy goes into exciting electrons, which mostly ends up as heat.`);
  const rel = relativeError(s, 'meanDepthNm');
  if (s.stoppedFraction > 0 && rel !== null) {
    parts.push(`With ${t.ions.toLocaleString()} ions, the mean depth is known to ±${formatNumber(Number((rel * 100).toPrecision(2)))}% (statistical uncertainty; more ions make it smaller).`);
  }
  return parts.join(' ');
}

export default function SimulationPage() {
  const [elements, setElements] = useState<ElementInfo[]>([]);
  const [ionZ, setIonZ] = useState(5);
  const [ionMass, setIonMass] = useState('');
  const [energy, setEnergy] = useState('50');
  const [energyUnit, setEnergyUnit] = useState<EnergyUnitId>('keV');
  const [angle, setAngle] = useState('0');
  const [layers, setLayers] = useState<LayerInput[]>([{ id: 1, formula: 'Si', density: '', thickness: '400', unit: 'nm' }]);
  const [mode, setMode] = useState<'quick' | 'full'>('quick');
  const [ions, setIons] = useState('2000');
  const [seed, setSeed] = useState('1');
  // Auto-stop: run until the chosen result reaches the chosen precision (ions = maximum).
  const [autoStop, setAutoStop] = useState(true);
  const [precisionQty, setPrecisionQty] = useState<PrecisionQuantity>('meanDepthNm');
  const [precisionPct, setPrecisionPct] = useState('1');
  // Energy sweep: run a list of energies one after another with the same settings.
  const [sweepOn, setSweepOn] = useState(false);
  const [sweepText, setSweepText] = useState('10-90 by 10');
  const [sweep, setSweep] = useState<{ base: SimConfig; rows: SweepRow[]; current: number | null; pending: number[] } | null>(null);
  const [shownRow, setShownRow] = useState<number | null>(null);
  const sweepCancel = useRef(false);
  // Ion fluence for converting displacements to dpa (ions/cm²); changes need no re-run.
  const [fluence, setFluence] = useState('1e15');
  // Binding energies imported from a TRIM.IN (null = OPTI-TRIM defaults).
  const [binding, setBinding] = useState<{ overrides: ElementOverride[]; latticeBindingEv: number } | null>(null);
  const [importNote, setImportNote] = useState<{ ok: boolean; text: string; warnings: string[] } | null>(null);
  const [exampleId, setExampleId] = useState('');

  function loadExample(id: string) {
    setExampleId(id);
    const x = EXAMPLES.find((e) => e.id === id);
    if (!x) return;
    setIonZ(x.ionZ);
    setIonMass('');
    setEnergy(x.energy);
    setEnergyUnit(x.unit);
    setAngle(x.angle);
    setLayers(x.layers.map((l) => ({ ...l, id: nextLayerId++ })));
    setMode(x.mode);
    setIons(x.ions);
    setBinding(null);
    setImportNote(null);
  }
  const fileRef = useRef<HTMLInputElement>(null);
  const [showRecoils, setShowRecoils] = useState(true);
  const [pathView, setPathView] = useState<'side' | '3d'>('side');
  const pathCanvas = useRef<HTMLCanvasElement>(null);
  const [rangeHint, setRangeHint] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [result, setResult] = useState<{ data: MergedResult; config: SimConfig } | null>(null);
  const runner = useRef<SimulationRunner | null>(null);
  const configRef = useRef<SimConfig | null>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const ids = { ion: useId(), mass: useId(), energy: useId(), angle: useId(), ions: useId(), seed: useId(), autoStop: useId(), precisionQty: useId(), precisionPct: useId(), sweepOn: useId(), sweepText: useId(), recoils: useId(), fluence: useId(), dpaHeading: useId(), leavingHeading: useId(), pathView: useId(), example: useId() };

  useEffect(() => {
    callEngine('elementTable').then(setElements).catch((e: Error) => setFormError(e.message));
    return () => runner.current?.dispose();
  }, []);

  const ion = elements.find((e) => e.z === ionZ);
  const energyKeV = toKeV(parseNumber(energy) ?? 0, energyUnit);
  const first = layers[0];

  // Estimated projected range in the first layer, to suggest a thickness.
  useEffect(() => {
    if (!ion || !(energyKeV > 0.01) || !first.formula.trim()) {
      setRangeHint(null);
      return;
    }
    const timer = setTimeout(() => {
      callEngine('stoppingTable', ionZ, parseNumber(ionMass) ?? 0, first.formula.trim(), parseNumber(first.density) ?? 0, Math.max(0.01, energyKeV / 10), energyKeV)
        .then((t) => setRangeHint(t.projectedRange[t.projectedRange.length - 1] * 1e7))
        .catch(() => setRangeHint(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [ion, ionZ, ionMass, energyKeV, first.formula, first.density]);

  const running = progress !== null && ['starting', 'running', 'pausing'].includes(progress.state);
  const paused = progress?.state === 'paused';

  function updateLayer(id: number, patch: Partial<LayerInput>) {
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch, ...(patch.formula !== undefined && patch.formula !== l.formula ? { name: undefined } : {}) } : l)));
  }

  async function importTrimIn(file: File) {
    try {
      // SRIM writes Windows-1252; every field we read is ASCII.
      const text = new TextDecoder('windows-1252').decode(await file.arrayBuffer());
      const { config: c, ions: n, warnings } = await callEngine('parseTrimIn', text);
      setIonZ(c.ionZ);
      setIonMass(c.ionMass !== undefined ? String(c.ionMass) : '');
      setEnergy(String(c.energyKeV));
      setEnergyUnit('keV');
      setAngle(String(c.angleDeg));
      setLayers(
        c.layers.map((l) => {
          const um = l.thicknessNm >= 10_000;
          return {
            id: nextLayerId++,
            formula: l.formula,
            name: l.name || undefined,
            density: l.density !== undefined ? String(l.density) : '',
            thickness: String(Number((um ? l.thicknessNm / 1000 : l.thicknessNm).toPrecision(6))),
            unit: um ? 'µm' : 'nm',
          };
        }),
      );
      setMode(c.mode);
      setIons(String(n));
      setSeed(String(c.seed));
      const overrides = c.layers.flatMap((l) => l.overrides ?? []).filter((o, i, all) => all.findIndex((x) => x.z === o.z) === i);
      setBinding({ overrides, latticeBindingEv: c.latticeBindingEv ?? 0 });
      setImportNote({ ok: true, text: `Loaded ${file.name}: ${n.toLocaleString()} ions, ${c.layers.length} ${c.layers.length === 1 ? 'layer' : 'layers'}.`, warnings });
      setFormError(null);
    } catch (e) {
      setImportNote({ ok: false, text: `Couldn't read ${file.name}: ${e instanceof Error ? e.message : String(e)}`, warnings: [] });
    }
  }

  async function exportTrimIn() {
    const config = buildConfig();
    if (typeof config === 'string') {
      setFormError(config);
      return;
    }
    try {
      download('TRIM.IN', await callEngine('writeTrimIn', config, Number(ions)), 'text/plain');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    }
  }

  function buildConfig(energyOverrideKeV?: number): SimConfig | string {
    const eKeV = energyOverrideKeV ?? energyKeV;
    if (!(eKeV > 0)) return 'Enter an ion energy above zero.';
    const mass = ionMass.trim() === '' ? undefined : parseNumber(ionMass);
    if (mass === null || (mass !== undefined && mass <= 0)) return 'The ion mass must be a positive number, or blank for the default.';
    const a = parseNumber(angle);
    if (a === null || a < 0 || a >= 90) return 'The angle must be from 0° up to (not including) 90°.';
    const n = parseNumber(ions);
    if (n === null || n < 1 || n > 1_000_000 || !Number.isInteger(n)) return 'Number of ions must be a whole number from 1 to 1,000,000.';
    const s = parseNumber(seed);
    if (s === null || s < 0 || !Number.isInteger(s)) return 'The random seed must be a whole number, 0 or more.';
    const out: SimConfig['layers'] = [];
    for (const [i, l] of layers.entries()) {
      const t = parseNumber(l.thickness);
      if (!l.formula.trim()) return `Layer ${i + 1} needs a material.`;
      if (t === null || t <= 0) return `Layer ${i + 1} needs a thickness above zero.`;
      const d = l.density.trim() === '' ? undefined : parseNumber(l.density);
      if (d === null || (d !== undefined && d <= 0)) return `Layer ${i + 1}: the density must be a positive number.`;
      out.push({
        name: l.name ?? l.formula.trim(),
        formula: l.formula.trim(),
        density: d,
        thicknessNm: t * (l.unit === 'µm' ? 1000 : 1),
        overrides: binding?.overrides,
      });
    }
    return {
      ionZ,
      ionMass: mass,
      energyKeV: eKeV,
      angleDeg: a,
      layers: out,
      mode,
      seed: s,
      depthBins: 100,
      trajectories: 60,
      latticeBindingEv: binding?.latticeBindingEv ?? 0,
    };
  }

  function run() {
    let energies: number[] | null = null;
    if (sweepOn) {
      const parsed = parseEnergyList(sweepText, energyUnit);
      if (typeof parsed === 'string') {
        setFormError(`Energy sweep: ${parsed}`);
        return;
      }
      energies = parsed;
    }
    const config = buildConfig(energies?.[0]);
    if (typeof config === 'string') {
      setFormError(config);
      return;
    }
    const qty = PRECISION_QUANTITIES.find((q) => q.id === precisionQty)!;
    if (autoStop && qty.fullOnly && config.mode !== 'full') {
      setFormError(`${qty.label} needs the full-cascade mode. Choose another result for "Stop when precise enough", or switch to full cascade.`);
      return;
    }
    setFormError(null);
    setResult(null);
    sweepCancel.current = false;
    if (energies) {
      setShownRow(null);
      runSweepStep(config, energies, 0, []);
    } else {
      setSweep(null);
      startRunner(config);
    }
    // On a phone, make room for the live results: fold the settings and show the results.
    if (matchMedia(NARROW_QUERY).matches) {
      setCollapsed(true);
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    }
  }

  /** Starts one simulation; onEnd runs once when it finishes, stops or fails. */
  function startRunner(config: SimConfig, onEnd?: (state: RunProgress['state'], last: MergedResult | null, seconds: number, reached: boolean) => void) {
    runner.current?.dispose();
    configRef.current = config;
    let last: MergedResult | null = null;
    let ended = false;
    const r = new SimulationRunner(
      config,
      Number(ions),
      (p) => {
        setProgress(p);
        if (!ended && (p.state === 'finished' || p.state === 'stopped' || p.state === 'error')) {
          ended = true;
          onEnd?.(p.state, last, p.elapsedMs / 1000, !!p.autoStop?.reached);
        }
      },
      (data) => {
        last = data;
        setResult({ data, config });
      },
      undefined,
      autoStop ? { quantity: precisionQty, relative: Number(precisionPct) / 100 } : null,
    );
    runner.current = r;
    r.start();
  }

  /** Runs energy i of a sweep, records it, then moves on to the next. */
  function runSweepStep(base: SimConfig, energies: number[], i: number, rows: SweepRow[]) {
    if (i >= energies.length || sweepCancel.current) {
      setSweep((sw) => sw && { ...sw, current: null, pending: [] });
      return;
    }
    const config = { ...base, energyKeV: energies[i] };
    setSweep({ base, rows, current: energies[i], pending: energies.slice(i + 1) });
    startRunner(config, (state, last, seconds, reached) => {
      const next = last ? [...rows, { energyKeV: energies[i], seconds, reachedTarget: reached, data: last }] : rows;
      if (state !== 'finished' || sweepCancel.current) {
        setSweep({ base, rows: next, current: null, pending: [] });
        return;
      }
      setSweep({ base, rows: next, current: null, pending: energies.slice(i + 1) });
      // Start the next energy after this runner has finished shutting down.
      setTimeout(() => runSweepStep(base, energies, i + 1, next), 0);
    });
  }

  function showSweepRow(i: number) {
    if (!sweep) return;
    const row = sweep.rows[i];
    setShownRow(i);
    setResult({ data: row.data, config: { ...sweep.base, energyKeV: row.energyKeV } });
  }

  function downloadSweep() {
    if (!sweep) return;
    const b = sweep.base;
    const name = elements.find((e) => e.z === b.ionZ)?.name ?? 'ion';
    const describe = `${name} at ${b.angleDeg}° into ${b.layers.map((l) => `${l.formula} ${formatLength(l.thicknessNm)}`).join(' / ')}, ${b.mode === 'full' ? 'full cascade' : 'quick (NRT)'}, seed ${b.seed}`;
    download(`opti-trim_energy_sweep_${b.layers.map((l) => l.formula).join('-')}.csv`, sweepCsv(sweep.rows, b.mode === 'full', describe), 'text/csv;charset=utf-8');
  }

  const view = useMemo(() => {
    if (!result) return null;
    const { tally, summary } = result.data;
    const n = Math.max(1, tally.ions);
    const w = tally.binWidthNm;
    const useUm = w * tally.depthBins > 5000;
    const x = Array.from({ length: tally.depthBins }, (_, i) => (i + 0.5) * w);
    const formatX = (nm: number) => (useUm ? `${formatNumber(nm / 1000)}` : `${formatNumber(nm)}`);
    const depthUnit = useUm ? 'µm' : 'nm';
    const perNm = (arr: number[]) => arr.map((v) => v / n / w);
    const sum = (a: number[], b: number[]) => a.map((v, i) => v + b[i]);
    let end = 0;
    const layerMarks = result.config.layers.map((l) => ({ endNm: (end += l.thicknessNm), name: l.name }));
    // Depth charts stop a little past the deepest bin with any data, so a thick
    // target doesn't squeeze the profiles against the left edge. (CSV keeps all bins.)
    const profiles = [tally.rangeHist, ...tally.vacancies, tally.nrtDisplacements, tally.ionizationIon, tally.ionizationRecoil, tally.phononIon, tally.phononRecoil];
    const lastPositive = (a: number[]) => {
      for (let i = a.length - 1; i >= 0; i--) if (a[i] > 0) return i;
      return -1;
    };
    const lastBin = Math.max(0, ...profiles.map(lastPositive));
    const shown = Math.min(tally.depthBins, Math.max(10, Math.ceil((lastBin + 1) * 1.15) + 1));
    const cut = (s: ChartSeries[]) => s.map((c) => ({ ...c, values: c.values.slice(0, shown) }));
    return {
      tally,
      summary,
      x,
      chartX: x.slice(0, shown),
      formatX,
      depthUnit,
      layerMarks,
      rangeSeries: cut([{ key: 'stopped', label: 'Ions stopped', colorVar: '--series-1', values: tally.rangeHist.map((v) => (v / n / w) * 100) }]),
      vacancySeries: cut(tally.species.map((sym, i) => ({ key: sym, label: sym, colorVar: SPECIES_COLORS[i % 8], dash: DASHES[i % 8], values: perNm(tally.vacancies[i]) }))),
      energySeries: cut([
        { key: 'ion', label: 'Ionization', colorVar: '--series-1', values: perNm(sum(tally.ionizationIon, tally.ionizationRecoil)) },
        { key: 'ph', label: 'Phonons', colorVar: '--series-2', dash: '6 4', values: perNm(sum(tally.phononIon, tally.phononRecoil)) },
      ]),
      shown,
    };
  }, [result]);

  // dpa = displacements per ion per cm of depth × fluence (ions/cm²) ÷ atom density (atoms/cm³).
  const fluenceValue = parseNumber(fluence);
  const fluenceOk = fluenceValue !== null && fluenceValue > 0;
  const dpa = useMemo(() => {
    if (!view || !fluenceOk) return null;
    const { tally } = view;
    const n = Math.max(1, tally.ions);
    const binCm = tally.binWidthNm * 1e-7;
    const toDpa = (arr: number[]) => arr.map((v, i) => (v / n / binCm) * fluenceValue! / (tally.atomsPerCm3[i] || Infinity));
    const nrt = toDpa(tally.nrtDisplacements);
    const arc = tally.arcAvailable ? toDpa(tally.arcDisplacements) : null;
    const peak = (v: number[]) => v.reduce((best, x, i) => (x > best.value ? { value: x, depth: view.x[i] } : best), { value: 0, depth: 0 });
    const series: ChartSeries[] = [{ key: 'nrt', label: 'NRT-dpa', colorVar: '--series-1', values: nrt.slice(0, view.shown) }];
    if (arc) series.push({ key: 'arc', label: 'arc-dpa', colorVar: '--series-2', dash: '6 4', values: arc.slice(0, view.shown) });
    return { nrt, arc, peakNrt: peak(nrt), peakArc: arc ? peak(arc) : null, series };
  }, [view, fluenceOk, fluenceValue]);

  // Energy and angle spectra of ions that leave the target. The engine keeps up to
  // 4,000 (energy, angle) samples per direction; each histogram is scaled by the full
  // count, so it reads as % of all incident ions per keV (or per degree).
  const leaving = useMemo(() => {
    if (!result) return null;
    const { tally } = result.data;
    const n = Math.max(1, tally.ions);
    const groups = [
      { key: 'back', label: 'Backscattered', colorVar: '--series-1', samples: tally.backscatterSamples, count: tally.backscattered },
      { key: 'trans', label: 'Transmitted', colorVar: '--series-2', dash: '6 4', samples: tally.transmitSamples, count: tally.transmitted },
    ].filter((g) => g.count > 0 && g.samples.length > 0);
    if (groups.length === 0) return null;
    const e0 = result.config.energyKeV;
    const useMeV = e0 >= 10000;
    const eBins = 40;
    const eWidth = e0 / eBins;
    const aBins = 45;
    const aWidth = 90 / aBins;
    const hist = (values: number[], bins: number, width: number, scale: number) => {
      const h = new Array<number>(bins).fill(0);
      for (const v of values) h[Math.min(bins - 1, Math.max(0, Math.floor(v / width)))] += 1;
      return h.map((c) => (c * scale) / width);
    };
    const energySeries: ChartSeries[] = [];
    const angleSeries: ChartSeries[] = [];
    const stats = groups.map((g) => {
      // % of all ions represented by one sample.
      const scale = (100 * g.count) / n / g.samples.length;
      const energies = g.samples.map((s) => s[0] / 1000); // samples are in eV
      const angles = g.samples.map((s) => s[1]);
      const { samples, count, ...series } = g;
      energySeries.push({ ...series, values: hist(energies, eBins, eWidth, scale).map((v) => (useMeV ? v * 1000 : v)) });
      angleSeries.push({ ...series, values: hist(angles, aBins, aWidth, scale) });
      const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
      return { label: g.label, meanEnergy: mean(energies), meanAngle: mean(angles), sampled: samples.length, count };
    });
    const eUnit = useMeV ? 'MeV' : 'keV';
    return {
      energyX: Array.from({ length: eBins }, (_, i) => ((i + 0.5) * eWidth) / (useMeV ? 1000 : 1)),
      angleX: Array.from({ length: aBins }, (_, i) => (i + 0.5) * aWidth),
      eUnit,
      energySeries,
      angleSeries,
      stats,
      capped: stats.some((s) => s.sampled < s.count),
    };
  }, [result]);

  function download(name: string, text: string, type: string) {
    const blob = new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadSrimFiles() {
    if (!result) return;
    try {
      const files = await callEngine('srimOutputs', result.config, result.data.tally);
      const url = URL.createObjectURL(makeZip(files));
      const a = document.createElement('a');
      a.href = url;
      a.download = `opti-trim_srim-format_${result.data.tally.ions}_ions.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    }
  }

  function downloadCsv() {
    if (!view || !result) return;
    const { tally } = view;
    const n = Math.max(1, tally.ions);
    const w = tally.binWidthNm;
    const c = result.config;
    const header = [
      `# OPTI-TRIM simulation depth profiles, ${tally.ions} ions, ${c.mode === 'full' ? 'full cascade' : 'quick (NRT)'} mode, seed ${c.seed}`,
      `# Ion Z=${c.ionZ}, ${c.energyKeV} keV, ${c.angleDeg} degrees; layers: ${c.layers.map((l) => `${l.formula} ${l.thicknessNm} nm`).join(' / ')}`,
      `# Columns 2 onward up to damage_energy_eV: per incident ion per nm of depth.`,
      `# NRT/arc displacements and damage energy count primary knock-on atoms (the ion's displacing collisions).`,
      dpa ? `# dpa columns at fluence ${fluenceValue} ions/cm2${tally.arcAvailable ? '' : '; arc-dpa not available for this target'}` : `# dpa columns omitted: no valid fluence entered`,
      [
        'depth_nm', 'ions_stopped', ...tally.species.map((s) => `vacancies_${s}`), 'replacements', 'interstitials', 'ionization_eV', 'phonons_eV',
        'nrt_displacements', 'arc_displacements', 'damage_energy_eV',
        ...(dpa ? ['nrt_dpa', 'arc_dpa'] : []),
      ].join(','),
    ];
    const rows = view.x.map((d, i) => {
      const perIonNm = [
        tally.rangeHist[i],
        ...tally.vacancies.map((v) => v[i]),
        tally.replacements[i],
        tally.interstitials[i],
        tally.ionizationIon[i] + tally.ionizationRecoil[i],
        tally.phononIon[i] + tally.phononRecoil[i],
        tally.nrtDisplacements[i],
        tally.arcAvailable ? tally.arcDisplacements[i] : NaN,
        tally.damageEnergy[i],
      ].map((v) => (Number.isNaN(v) ? '' : Number((v / n / w).toPrecision(6))));
      const dpaCols = dpa ? [Number(dpa.nrt[i].toPrecision(6)), dpa.arc ? Number(dpa.arc[i].toPrecision(6)) : ''] : [];
      return [Number(d.toPrecision(6)), ...perIonNm, ...dpaCols].join(',');
    });
    download(`opti-trim_simulation_${tally.ions}_ions.csv`, [...header, ...rows].join('\n') + '\n', 'text/csv;charset=utf-8');
  }

  const etaSeconds = progress && progress.ionsPerSecond > 0 ? (progress.total - progress.done) / progress.ionsPerSecond : null;

  return (
    <div className="calculator">
      <SettingsPanel
        title="Settings"
        summary={`${ion?.name ?? 'Ion'}, ${sweepOn ? `${sweepText} ${energyUnit} (sweep)` : `${energy} ${energyUnit}`}, ${angle}° into ${layers.map((l) => `${l.formula.trim() || '?'} ${l.thickness} ${l.unit}`).join(' / ')}; ${autoStop ? `until ${PRECISION_QUANTITIES.find((q) => q.id === precisionQty)!.label.toLowerCase()} ±${precisionPct}% (max ${Number(ions).toLocaleString()} ions)` : `${Number(ions).toLocaleString()} ions`}`}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        onSubmit={(e) => {
          e.preventDefault();
          if (!running && !paused) run();
        }}
        footer={
          <>
            {formError && (
              <p className="error" role="alert">
                <span aria-hidden="true">⚠ </span>
                {formError}
              </p>
            )}
            <div className="run-controls" role="group" aria-label="Simulation controls">
              {progress && (running || paused) && (
                <span className="run-bar-progress" aria-hidden="true">
                  {progress.done.toLocaleString()} / {progress.total.toLocaleString()}
                </span>
              )}
              {!running && !paused && <button type="submit">Run simulation</button>}
              {running && (
                <button type="button" onClick={() => runner.current?.pause()} disabled={progress?.state !== 'running'}>
                  Pause
                </button>
              )}
              {paused && (
                <button type="button" onClick={() => runner.current?.resume()}>
                  Resume
                </button>
              )}
              {(running || paused) && (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => {
                    sweepCancel.current = true;
                    void runner.current?.stop();
                  }}
                >
                  Stop
                </button>
              )}
            </div>
          </>
        }
      >
        <div className="examples">
          <label htmlFor={ids.example}>Start from an example</label>
          <select
            id={ids.example}
            value={exampleId}
            disabled={running || paused}
            onChange={(e) => loadExample(e.target.value)}
            aria-describedby={`${ids.example}-h`}
          >
            <option value="">Choose an example…</option>
            {EXAMPLES.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
          <p id={`${ids.example}-h`} className="hint" aria-live="polite">
            {EXAMPLES.find((x) => x.id === exampleId)?.about ?? 'Fills in every setting below; then press Run.'}
          </p>
        </div>

        <div className="trim-io" role="group" aria-label="SRIM input files">
          <input
            ref={fileRef}
            type="file"
            accept=".in,.IN,.txt,text/plain"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importTrimIn(f);
              e.target.value = '';
            }}
          />
          <button type="button" className="button-secondary" disabled={running || paused} onClick={() => fileRef.current?.click()}>
            Import TRIM.IN
          </button>
          <button type="button" className="button-secondary" disabled={running || paused} onClick={() => void exportTrimIn()}>
            Export TRIM.IN
          </button>
        </div>
        {importNote && (
          <div className={importNote.ok ? 'notes' : 'error'} role={importNote.ok ? 'status' : 'alert'}>
            <p className="notes-title">{importNote.text}</p>
            {importNote.warnings.length > 0 && (
              <ul>
                {importNote.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {binding && (
          <p className="hint binding-note">
            Using binding energies from the file:{' '}
            {binding.overrides
              .map((o) => `${elements.find((e) => e.z === o.z)?.symbol ?? o.z} E_d ${o.displacementEv ?? '–'} / E_s ${o.surfaceBindingEv ?? '–'} eV`)
              .join('; ')}
            ; lattice binding {binding.latticeBindingEv} eV.{' '}
            <button type="button" className="link-button" onClick={() => setBinding(null)}>
              Use OPTI-TRIM defaults
            </button>
          </p>
        )}

        <fieldset disabled={running || paused}>
          <legend>Ion beam</legend>
          <LabelRow topic="ion">
            <label htmlFor={ids.ion}>Element</label>
          </LabelRow>
          <ElementSelect
            id={ids.ion}
            label="Ion element"
            elements={elements}
            value={ionZ}
            disabled={running || paused}
            onChange={(z) => {
              setIonZ(z);
              setIonMass('');
            }}
          />
          <LabelRow topic="mass">
            <label htmlFor={ids.mass}>Mass (u)</label>
          </LabelRow>
          <input id={ids.mass} type="number" step="any" min="0" inputMode="decimal" value={ionMass} placeholder={ion ? formatNumber(ion.ionMass) : ''} onChange={(e) => setIonMass(e.target.value)} aria-describedby={`${ids.mass}-h`} />
          <p id={`${ids.mass}-h`} className="hint">Leave blank for the most common isotope.</p>
          <LabelRow topic="energy">
            <label htmlFor={ids.energy}>Energy</label>
          </LabelRow>
          <div className="input-with-unit">
            <input id={ids.energy} type="number" step="any" min="0" inputMode="decimal" value={energy} onChange={(e) => setEnergy(e.target.value)} disabled={sweepOn} />
            <select aria-label="Energy unit" value={energyUnit} onChange={(e) => setEnergyUnit(e.target.value as EnergyUnitId)}>
              {ENERGY_UNITS.map((u) => (
                <option key={u.id} value={u.id}>{u.id}</option>
              ))}
            </select>
          </div>
          <LabelRow topic="sweep">
            <label className="checkbox" htmlFor={ids.sweepOn}>
              <input id={ids.sweepOn} type="checkbox" checked={sweepOn} onChange={(e) => setSweepOn(e.target.checked)} />
              <span>Sweep several energies</span>
            </label>
          </LabelRow>
          {sweepOn && (
            <>
              <label htmlFor={ids.sweepText}>Energies ({energyUnit})</label>
              <input id={ids.sweepText} type="text" autoComplete="off" spellCheck={false} value={sweepText} onChange={(e) => setSweepText(e.target.value)} aria-describedby={`${ids.sweepText}-h`} />
              <p id={`${ids.sweepText}-h`} className="hint">
                {(() => {
                  const p = parseEnergyList(sweepText, energyUnit);
                  return typeof p === 'string'
                    ? `For example 10, 20, 50 or 10-90 by 10. ${sweepText.trim() ? p : ''}`
                    : `${p.length} energies, run one after another: ${p.map((e) => formatEnergy(e)).join(', ')}.`;
                })()}
              </p>
            </>
          )}
          <LabelRow topic="angle">
            <label htmlFor={ids.angle}>Angle of incidence (degrees)</label>
          </LabelRow>
          <input id={ids.angle} type="number" step="any" min="0" max="89.9" inputMode="decimal" value={angle} onChange={(e) => setAngle(e.target.value)} aria-describedby={`${ids.angle}-h`} />
          <p id={`${ids.angle}-h`} className="hint">0° is straight into the surface.</p>
        </fieldset>

        <fieldset disabled={running || paused}>
          <legend>Target layers</legend>
          <LabelRow topic="layers">
            <p className="hint">From the surface down. Use an element or a formula such as SiO2 (compounds need a density).</p>
          </LabelRow>
          <ol className="layer-list">
            {layers.map((l, i) => (
              <LayerRow
                key={l.id}
                layer={l}
                index={i}
                elements={elements}
                disabled={running || paused}
                onChange={(patch) => updateLayer(l.id, patch)}
                onRemove={layers.length > 1 ? () => setLayers((ls) => ls.filter((x) => x.id !== l.id)) : undefined}
              />
            ))}
          </ol>
          <button type="button" className="button-secondary" onClick={() => setLayers((ls) => [...ls, { id: nextLayerId++, formula: 'Si', density: '', thickness: '100', unit: 'nm' }])}>
            Add layer
          </button>
          {rangeHint !== null && (
            <p className="hint range-hint">
              These ions go about {formatLength(rangeHint)} deep into {first.formula.trim()} (estimate).{' '}
              {layers.length === 1 && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    const nm = Number((rangeHint * 3).toPrecision(2));
                    updateLayer(first.id, nm >= 10000 ? { thickness: String(nm / 1000), unit: 'µm' } : { thickness: String(nm), unit: 'nm' });
                  }}
                >
                  Make the target 3× that thick
                </button>
              )}
            </p>
          )}
        </fieldset>

        <fieldset disabled={running || paused}>
          <legend>Damage calculation</legend>
          <LabelRow topic="mode">
            <span className="hint">Not sure? Quick for dpa; full cascade for sputtering.</span>
          </LabelRow>
          <label className="radio">
            <input type="radio" name="mode" checked={mode === 'quick'} onChange={() => setMode('quick')} />
            <span>
              <strong>Quick (Kinchin–Pease / NRT)</strong>
              <span className="hint">Follows only the ions; estimates damage with the standard NRT formula. Recommended for displacements per atom (dpa) comparable with other studies.</span>
            </span>
          </label>
          <label className="radio">
            <input type="radio" name="mode" checked={mode === 'full'} onChange={() => setMode('full')} />
            <span>
              <strong>Full cascade</strong>
              <span className="hint">Also follows every knocked-on atom. Needed for sputtering and detailed cascades; slower.</span>
            </span>
          </label>
          <LabelRow topic="ions">
            <label htmlFor={ids.ions}>{autoStop ? 'Maximum number of ions' : 'Number of ions'}</label>
          </LabelRow>
          <input id={ids.ions} type="number" step="1" min="1" max="1000000" inputMode="numeric" value={ions} onChange={(e) => setIons(e.target.value)} />
          <LabelRow topic="autoStop">
            <label className="checkbox" htmlFor={ids.autoStop}>
              <input id={ids.autoStop} type="checkbox" checked={autoStop} onChange={(e) => setAutoStop(e.target.checked)} />
              <span>Stop when precise enough</span>
            </label>
          </LabelRow>
          {autoStop && (
            <div className="precision-row">
              <div>
                <label htmlFor={ids.precisionQty}>Result</label>
                <select id={ids.precisionQty} value={precisionQty} onChange={(e) => setPrecisionQty(e.target.value as PrecisionQuantity)}>
                  {PRECISION_QUANTITIES.map((q) => (
                    <option key={q.id} value={q.id} disabled={q.fullOnly && mode !== 'full'}>
                      {q.label}{q.fullOnly && mode !== 'full' ? ' (full cascade only)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={ids.precisionPct}>Precision</label>
                <select id={ids.precisionPct} value={precisionPct} onChange={(e) => setPrecisionPct(e.target.value)}>
                  {['0.5', '1', '2', '5'].map((p) => (
                    <option key={p} value={p}>±{p}%</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          <details className="advanced">
            <summary>Advanced</summary>
            <LabelRow topic="seed">
              <label htmlFor={ids.seed}>Random seed</label>
            </LabelRow>
            <input id={ids.seed} type="number" step="1" min="0" inputMode="numeric" value={seed} onChange={(e) => setSeed(e.target.value)} aria-describedby={`${ids.seed}-h`} />
            <p id={`${ids.seed}-h`} className="hint">The same seed and settings always give exactly the same result.</p>
          </details>
        </fieldset>

      </SettingsPanel>

      <section className="results" aria-labelledby="sim-results-heading" ref={resultsRef}>
        <div className="results-header">
          <h2 id="sim-results-heading">Simulation</h2>
          <div className="download-buttons">
            <button type="button" className="button-secondary" onClick={downloadCsv} disabled={!view}>Depth profiles (CSV)</button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => void downloadSrimFiles()}
              disabled={!view}
              title="TDATA, RANGE, VACANCY, IONIZ, PHONON, E2RECOIL, LATERAL, plus NOVAC and SPUTTER for full cascades and BACKSCAT/TRANSMIT when ions leave the target, in SRIM's layout"
            >
              SRIM-format files (ZIP)
            </button>
            <button type="button" className="button-secondary" onClick={() => result && download(`opti-trim_simulation_${result.data.tally.ions}_ions.json`, JSON.stringify({ config: result.config, ...result.data }), 'application/json')} disabled={!view}>
              All results (JSON)
            </button>
          </div>
        </div>

        {!progress && (
          <p className="status-line">
            Choose an ion and a target, then run. The simulation uses {defaultWorkerCount()} of your processor cores and shows results as it goes.
          </p>
        )}
        {progress && (
          <div className="progress-block">
            <label className="progress-label" htmlFor="sim-progress">
              {progress.state === 'error'
                ? 'Simulation failed'
                : progress.autoStop && !progress.autoStop.reached && progress.total < progress.autoStop.cap
                  ? `${progress.done.toLocaleString()} ions · next check at ${progress.total.toLocaleString()} (max ${progress.autoStop.cap.toLocaleString()})`
                  : `${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} ions`}
            </label>
            <progress id="sim-progress" max={progress.total} value={progress.done} />
            <p className="status-line" role="status">
              {stateText(progress.state)}
              {progress.ionsPerSecond > 0 && ` · ${formatNumber(progress.ionsPerSecond)} ions/s on ${progress.workers} cores`}
              {running && etaSeconds !== null && etaSeconds > 1 && ` · about ${formatDuration(etaSeconds)} ${progress.autoStop ? 'to the next check' : 'left'}`}
            </p>
            {progress.autoStop && (
              <p className="status-line">
                {(() => {
                  const a = progress.autoStop;
                  const label = PRECISION_QUANTITIES.find((q) => q.id === a.quantity)!.label;
                  const target = `±${formatNumber(a.relative * 100)}%`;
                  const now = a.current === null ? null : `±${err2(a.current * 100)}%`;
                  if (a.reached) return `✓ Precise enough: ${label.toLowerCase()} ${now} (target ${target}) after ${progress.done.toLocaleString()} ions.`;
                  if (progress.state === 'finished') return `Reached the maximum of ${a.cap.toLocaleString()} ions before ${label.toLowerCase()} got to ${target}${now ? ` (last check ${now})` : ''}. Raise the maximum for more precision.`;
                  return now ? `${label}: ${now} at the last check; target ${target}.` : `Target: ${label.toLowerCase()} ${target}. First check at 1,000 ions.`;
                })()}
              </p>
            )}
            {progress.error && (
              <p className="error" role="alert">
                <span aria-hidden="true">⚠ </span>
                {progress.error}
              </p>
            )}
          </div>
        )}

        {sweep && (
          <SweepResults
            rows={sweep.rows}
            pending={sweep.current !== null ? [sweep.current, ...sweep.pending] : sweep.pending}
            full={sweep.base.mode === 'full'}
            running={running || paused || sweep.current !== null}
            shown={sweep.current === null ? shownRow : null}
            onShow={showSweepRow}
            onDownload={downloadSweep}
          />
        )}
        {view && result && (
          <>
            {sweep && (
              <h3 className="sweep-showing">
                {sweep.current !== null ? `Now running: ${formatEnergy(result.config.energyKeV)}` : `All results for ${formatEnergy(result.config.energyKeV)}`}
              </h3>
            )}
            <p className="plain-summary">{plainSummary(result.config, view.summary, view.tally, elements.find((e) => e.z === result.config.ionZ)?.name ?? 'ion')}</p>
            <dl className="tiles">
              <div className="tile">
                <dt><LabelRow topic="depthResults">Mean depth</LabelRow></dt>
                <dd>{lengthPM(view.summary.meanDepthNm, view.summary.errors.meanDepthNm)}</dd>
                <dd className="tile-sub">straggling {lengthPM(view.summary.straggleNm, view.summary.errors.straggleNm)}</dd>
              </div>
              <div className="tile">
                <dt>Lateral spread</dt>
                <dd>{lengthPM(view.summary.lateralStraggleNm, view.summary.errors.lateralStraggleNm)}</dd>
                <dd className="tile-sub">standard deviation</dd>
              </div>
              <div className="tile">
                <dt>Where the ions end up</dt>
                <dd>{percentPM(view.summary.stoppedFraction, view.summary.errors.stoppedFraction)} stopped</dd>
                <dd className="tile-sub">
                  {percentPM(view.summary.backscatterFraction, view.summary.errors.backscatterFraction)} backscattered · {percentPM(view.summary.transmitFraction, view.summary.errors.transmitFraction)} through
                </dd>
              </div>
              <div className="tile">
                <dt><LabelRow topic="vacancies">Vacancies per ion</LabelRow></dt>
                <dd>{numberPM(view.summary.vacanciesPerIon, view.summary.errors.vacanciesPerIon)}</dd>
                <dd className="tile-sub">{result.config.mode === 'full' ? 'full cascade' : 'NRT estimate'}</dd>
              </div>
              <div className="tile">
                <dt><LabelRow topic="sputtering">Sputtered atoms per ion</LabelRow></dt>
                <dd>{result.config.mode === 'full' ? numberPM(view.summary.sputterYield, view.summary.errors.sputterYield) : '–'}</dd>
                <dd className="tile-sub">{result.config.mode === 'full' ? view.tally.species.map((s, i) => `${s} ${formatNumber(view.summary.sputterYieldBySpecies[i])}`).join(' · ') : 'needs full cascade'}</dd>
              </div>
              <div className="tile">
                <dt><LabelRow topic="energyPartition">Energy to electrons</LabelRow></dt>
                <dd>{percent(view.summary.energy.ionizationIon + view.summary.energy.ionizationRecoil)}</dd>
                <dd className="tile-sub">{percent(view.summary.energy.phononIon + view.summary.energy.phononRecoil)} to atomic motion</dd>
              </div>
            </dl>

            <section className="card dpa-panel" aria-labelledby={ids.dpaHeading}>
              <LabelRow topic="dpa">
                <h3 id={ids.dpaHeading}>Displacement damage (dpa)</h3>
              </LabelRow>
              <div className="dpa-fluence">
                <label htmlFor={ids.fluence}>Fluence (ions/cm²)</label>
                <input
                  id={ids.fluence}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  value={fluence}
                  onChange={(e) => setFluence(e.target.value)}
                  aria-invalid={!fluenceOk}
                  aria-describedby={`${ids.fluence}-h`}
                />
                <p id={`${ids.fluence}-h`} className={`hint${fluenceOk ? '' : ' hint-error'}`}>
                  {fluenceOk
                    ? 'For example 1e15. Changing it updates dpa without re-running.'
                    : 'Enter a positive number of ions per cm², such as 1e15 or 5e16.'}
                </p>
              </div>
              {dpa && (
                <dl className="tiles">
                  <div className="tile">
                    <dt>Peak NRT-dpa</dt>
                    <dd>{formatNumber(dpa.peakNrt.value)}</dd>
                    <dd className="tile-sub">at {formatLength(dpa.peakNrt.depth)} · {numberPM(view.summary.nrtDisplacementsPerIon, view.summary.errors.nrtDisplacementsPerIon)} displacements per ion</dd>
                  </div>
                  <div className="tile">
                    <dt>Peak arc-dpa</dt>
                    <dd>{dpa.peakArc ? formatNumber(dpa.peakArc.value) : '–'}</dd>
                    <dd className="tile-sub">
                      {dpa.peakArc
                        ? `at ${formatLength(dpa.peakArc.depth)} · ${numberPM(view.summary.arcDisplacementsPerIon ?? 0, view.summary.errors.arcDisplacementsPerIon ?? 0)} per ion`
                        : 'Needs published parameters for every target element (available for Fe, Ni, Cu, Pd, Pt, W)'}
                    </dd>
                  </div>
                  <div className="tile">
                    <dt>Damage energy per ion</dt>
                    <dd>{numberPM(view.summary.damageEnergyPerIon / 1000, view.summary.errors.damageEnergyPerIon / 1000)} keV</dd>
                    <dd className="tile-sub">Lindhard, from primary knock-ons</dd>
                  </div>
                </dl>
              )}
              {dpa && (
                <LineChart
                  title={`dpa by depth at ${formatNumber(fluenceValue!)} ions/cm²`}
                  description="Displacements per atom against depth for the chosen fluence: NRT-dpa, and arc-dpa where parameters exist."
                  x={view.chartX}
                  xLabel={`Depth (${view.depthUnit})`}
                  formatX={view.formatX}
                  yLabel="dpa"
                  series={dpa.series}
                  xScale="linear"
                  yScale="linear"
                  dataTable
                  stale={running}
                />
              )}
              <p className="hint">
                Counted from the ion's own displacing collisions (primary knock-on atoms) with the Lindhard damage energy, in either damage mode, as
                recommended for dpa (Stoller et al., 2013). NRT-dpa uses each element's displacement energy; arc-dpa uses the parameter sets of Nordlund
                et al. (Nat. Commun. 2018) with their own displacement energies.
              </p>
            </section>

            <ConcentrationPanel
              tally={view.tally}
              summary={view.summary}
              config={result.config}
              ionSymbol={elements.find((e) => e.z === result.config.ionZ)?.symbol ?? 'ion'}
              x={view.x}
              shown={view.shown}
              formatX={view.formatX}
              depthUnit={view.depthUnit}
              running={running}
              onDownload={download}
            />

            <figure className="chart">
              <figcaption>
                <LabelRow topic="paths">
                  <span className="chart-title">Ion paths (first {view.tally.trajectories.length})</span>
                </LabelRow>
                {result.config.mode === 'full' && (
                  <label className="inline-check" htmlFor={ids.recoils}>
                    <input id={ids.recoils} type="checkbox" checked={showRecoils} onChange={(e) => setShowRecoils(e.target.checked)} />
                    Show knocked-on atoms
                  </label>
                )}
              </figcaption>
              <ul className="chart-legend" aria-hidden="true">
                <li><svg width="24" height="10" className="legend-key"><line x1="1" x2="23" y1="5" y2="5" style={{ stroke: 'var(--series-1)' }} /></svg>Ions</li>
                {result.config.mode === 'full' && showRecoils && (
                  <li><svg width="24" height="10" className="legend-key"><line x1="1" x2="23" y1="5" y2="5" style={{ stroke: 'var(--series-2)' }} /></svg>Knocked-on atoms</li>
                )}
              </ul>
              <div className="segmented" role="radiogroup" aria-label="Ion path view">
                {(['side', '3d'] as const).map((v) => (
                  <label key={v} className={pathView === v ? 'segmented-on' : ''}>
                    <input type="radio" name={ids.pathView} value={v} checked={pathView === v} onChange={() => setPathView(v)} />
                    {v === 'side' ? 'Side view' : '3D view'}
                  </label>
                ))}
              </div>
              {pathView === 'side' ? (
                <TrajectoryView
                  trajectories={view.tally.trajectories}
                  layers={view.layerMarks}
                  showRecoils={result.config.mode === 'full' && showRecoils}
                  canvasRef={pathCanvas}
                  description={`Side view of the paths of the first ${view.tally.trajectories.length} ions, entering from the left. Mean depth ${formatLength(view.summary.meanDepthNm)}, lateral spread ${formatLength(view.summary.lateralStraggleNm)}.`}
                />
              ) : (
                <CascadeView3D
                  trajectories={view.tally.trajectories}
                  thicknessNm={view.layerMarks[view.layerMarks.length - 1]?.endNm ?? 0}
                  showRecoils={result.config.mode === 'full' && showRecoils}
                  canvasRef={pathCanvas}
                  description={`3D view of the paths of the first ${view.tally.trajectories.length} ions${result.config.mode === 'full' && showRecoils ? ' and their knocked-on atoms' : ''}, with the target surface outlined.`}
                />
              )}
              <div className="chart-export">
                <span className="chart-export-label">Save image:</span>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => pathCanvas.current && void exportCanvas(pathCanvas.current, `Ion paths ${pathView === 'side' ? 'side view' : '3D view'}`)}
                  aria-label="Save the ion paths as PNG"
                >
                  PNG
                </button>
              </div>
            </figure>

            <div className="charts">
              <LineChart
                title="Where ions stop (% per nm)"
                description="Percentage of ions that come to rest per nanometer of depth."
                x={view.chartX}
                xLabel={`Depth (${view.depthUnit})`}
                formatX={view.formatX}
                yLabel="% per nm"
                series={view.rangeSeries}
                xScale="linear"
                yScale="linear"
                dataTable
                stale={running}
              />
              <LineChart
                title={`Vacancies by depth (per ion per nm${result.config.mode === 'quick' ? ', NRT' : ''})`}
                description="Vacancies created per incident ion per nanometer of depth, for each target element."
                x={view.chartX}
                xLabel={`Depth (${view.depthUnit})`}
                formatX={view.formatX}
                yLabel="vacancies / (ion · nm)"
                series={view.vacancySeries}
                xScale="linear"
                yScale="linear"
                dataTable
                stale={running}
              />
              <LineChart
                title="Energy deposited by depth (eV per ion per nm)"
                description="Energy given to electrons (ionization) and to atomic motion (phonons) per incident ion per nanometer of depth."
                x={view.chartX}
                xLabel={`Depth (${view.depthUnit})`}
                formatX={view.formatX}
                yLabel="eV / (ion · nm)"
                series={view.energySeries}
                xScale="linear"
                yScale="linear"
                dataTable
                stale={running}
              />
            </div>

            {leaving && (
              <section className="card leaving-panel" aria-labelledby={ids.leavingHeading}>
                <LabelRow topic="leaving">
                  <h3 id={ids.leavingHeading}>Ions leaving the target</h3>
                </LabelRow>
                <dl className="tiles">
                  {leaving.stats.map((s) => (
                    <div className="tile" key={s.label}>
                      <dt>{s.label}</dt>
                      <dd>{s.count.toLocaleString()} ions</dd>
                      <dd className="tile-sub">
                        mean {formatEnergy(s.meanEnergy)} · mean angle {formatNumber(s.meanAngle)}° from the normal
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="charts">
                  <LineChart
                    title={`Energy on leaving (% of ions per ${leaving.eUnit})`}
                    description="Energy spectrum of ions that leave through the front surface (backscattered) or the back surface (transmitted), as a percentage of all incident ions."
                    x={leaving.energyX}
                    xLabel={`Energy (${leaving.eUnit})`}
                    formatX={formatNumber}
                    yLabel={`% per ${leaving.eUnit}`}
                    series={leaving.energySeries}
                    xScale="linear"
                    yScale="linear"
                    dataTable
                    stale={running}
                  />
                  <LineChart
                    title="Exit angle (% of ions per degree)"
                    description="Angle between each leaving ion's direction and the surface normal it leaves through, as a percentage of all incident ions per degree."
                    x={leaving.angleX}
                    xLabel="Angle from surface normal (°)"
                    formatX={formatNumber}
                    yLabel="% per degree"
                    series={leaving.angleSeries}
                    xScale="linear"
                    yScale="linear"
                    dataTable
                    stale={running}
                  />
                </div>
                <p className="hint">
                  Angles are measured from the normal of the surface the ion leaves through (0° = straight out).
                  {leaving.capped && ' Shapes come from the first 4,000 ions in each group; heights are scaled to the full count.'}
                </p>
              </section>
            )}

            <p className="hint">
              Statistics from {view.tally.ions.toLocaleString()} ions. Energy is conserved to within {formatNumber(Math.abs(view.summary.energyBalanceError) * 100)}%.
              Not yet modeled: electronic energy-loss straggling (depth straggling of fast light ions is underestimated) and crystal channeling.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function LayerRow({ layer: l, index: i, elements, disabled, onChange, onRemove }: {
  layer: LayerInput;
  index: number;
  elements: ElementInfo[];
  disabled: boolean;
  onChange: (patch: Partial<LayerInput>) => void;
  onRemove?: () => void;
}) {
  const formulaRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <li className="layer-row">
      <div className="layer-row-head">
        <h3 className="layer-index">Layer {i + 1}</h3>
        {onRemove && (
          <button type="button" className="button-secondary" onClick={onRemove} aria-label={`Remove layer ${i + 1}`}>
            Remove
          </button>
        )}
      </div>
      <div className="layer-fields">
        <label htmlFor={`${id}-f`}>Material</label>
        <div className="input-with-unit">
          <input
            ref={formulaRef}
            id={`${id}-f`}
            type="text"
            value={l.formula}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(e) => onChange({ formula: e.target.value })}
            aria-label={`Layer ${i + 1} material`}
          />
          <ElementInsertButton
            inputRef={formulaRef}
            elements={elements}
            value={l.formula}
            onValue={(v) => onChange({ formula: v })}
            disabled={disabled}
            label={`Insert an element into the layer ${i + 1} material from the periodic table`}
          />
        </div>
        <div className="layer-pair">
          <div>
            <label htmlFor={`${id}-d`}>Density (g/cm³)</label>
            <input
              id={`${id}-d`}
              type="number"
              step="any"
              min="0"
              inputMode="decimal"
              value={l.density}
              placeholder="Default"
              onChange={(e) => onChange({ density: e.target.value })}
              aria-label={`Layer ${i + 1} density in grams per cubic centimeter`}
            />
          </div>
          <div>
            <label htmlFor={`${id}-t`}>Thickness</label>
            <div className="input-with-unit">
              <input
                id={`${id}-t`}
                type="number"
                step="any"
                min="0"
                inputMode="decimal"
                value={l.thickness}
                onChange={(e) => onChange({ thickness: e.target.value })}
                aria-label={`Layer ${i + 1} thickness`}
              />
              <select value={l.unit} onChange={(e) => onChange({ unit: e.target.value as LayerInput['unit'] })} aria-label={`Layer ${i + 1} thickness unit`}>
                <option value="nm">nm</option>
                <option value="µm">µm</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function stateText(state: RunProgress['state']): string {
  switch (state) {
    case 'starting': return 'Starting the simulation cores…';
    case 'running': return 'Running';
    case 'pausing': return 'Pausing after the current batch…';
    case 'paused': return 'Paused';
    case 'finished': return 'Finished';
    case 'stopped': return 'Stopped early; results cover the ions run so far';
    case 'error': return 'Something went wrong';
  }
}

function formatDuration(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${formatNumber(s / 3600)} h`;
}
