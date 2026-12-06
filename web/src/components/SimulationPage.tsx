import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { callEngine } from '../engine/client';
import type { ElementInfo, ElementOverride, MergedResult, SimConfig } from '../engine/protocol';
import { SimulationRunner, defaultWorkerCount, type PrecisionQuantity, type ResumeFrom, type RunProgress } from '../engine/runner';
import { describeConfig, depthCsv, err2, formatLength, lengthPM, numberPM, percent, percentPM, plainSummary, runFolderFiles, stamp } from '../report';
import {
  OPEN_RUN, RUNS_CHANGED, listRuns, loadFormInputs, loadRun, newRunId, projectFile, safeName, saveFormInputs, saveRun, savedFolder, writeToFolder,
  type FormInputs, type RunStatus, type SavedRun,
} from '../storage';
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

export const PRECISION_QUANTITIES: { id: PrecisionQuantity; label: string; fullOnly?: boolean }[] = [
  { id: 'meanDepthNm', label: 'Mean depth' },
  { id: 'straggleNm', label: 'Straggling' },
  { id: 'vacanciesPerIon', label: 'Vacancies per ion' },
  { id: 'sputterYield', label: 'Sputtered atoms per ion', fullOnly: true },
];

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
  // Per-element energies (eV, as typed; blank = the element's default), keyed by Z, as in SRIM's target table.
  const [elementEnergies, setElementEnergies] = useState<FormInputs['elementEnergies']>({});
  const [latticeBinding, setLatticeBinding] = useState('');
  const [depthBins, setDepthBins] = useState('100');
  const [title, setTitle] = useState('');
  const [targetZs, setTargetZs] = useState<number[]>([]);
  const [importNote, setImportNote] = useState<{ ok: boolean; text: string; warnings: string[] } | null>(null);
  const [exampleId, setExampleId] = useState('');
  // Saving: the run being shown, where it was saved, and what happened.
  const runRec = useRef<{ id: string; name: string; kind: 'single' | 'sweep'; inputs: FormInputs; folder?: string; status: RunStatus; seconds: number } | null>(null);
  const lastAutosave = useRef(0);
  const [saveNote, setSaveNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [interrupted, setInterrupted] = useState(0);
  const [engineVersion, setEngineVersion] = useState('');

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
    setElementEnergies({});
    setLatticeBinding('');
    setTitle(x.name);
    setImportNote(null);
  }

  /** The whole settings form, for saving and restoring. */
  function formInputs(): FormInputs {
    return {
      ionZ, ionMass, energy, energyUnit, angle, mode, ions, seed, autoStop, precisionQty, precisionPct, sweepOn, sweepText, fluence,
      layers: layers.map(({ id: _id, ...l }) => l),
      elementEnergies, latticeBinding, depthBins, title,
    };
  }

  function applyInputs(f: FormInputs) {
    setIonZ(f.ionZ);
    setIonMass(f.ionMass ?? '');
    setEnergy(f.energy);
    setEnergyUnit(f.energyUnit as EnergyUnitId);
    setAngle(f.angle);
    setLayers(f.layers.map((l) => ({ ...l, id: nextLayerId++ })));
    setMode(f.mode);
    setIons(f.ions);
    setSeed(f.seed);
    setAutoStop(f.autoStop);
    setPrecisionQty(f.precisionQty as PrecisionQuantity);
    setPrecisionPct(f.precisionPct);
    setSweepOn(f.sweepOn);
    setSweepText(f.sweepText);
    setFluence(f.fluence);
    setElementEnergies(f.elementEnergies ?? {});
    setLatticeBinding(f.latticeBinding ?? '');
    setDepthBins(f.depthBins ?? '100');
    setTitle(f.title ?? '');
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
  const ids = { ion: useId(), mass: useId(), energy: useId(), angle: useId(), ions: useId(), seed: useId(), autoStop: useId(), precisionQty: useId(), precisionPct: useId(), sweepOn: useId(), sweepText: useId(), recoils: useId(), fluence: useId(), dpaHeading: useId(), leavingHeading: useId(), pathView: useId(), example: useId(), title: useId(), lattice: useId(), bins: useId() };

  useEffect(() => {
    callEngine('elementTable').then(setElements).catch((e: Error) => setFormError(e.message));
    callEngine('version').then(setEngineVersion).catch(() => undefined);
    // Bring back the settings from last time.
    const saved = loadFormInputs();
    if (saved) {
      try {
        applyInputs(saved);
      } catch {
        /* an old or damaged copy: keep the defaults */
      }
    }
    const countInterrupted = () => void listRuns().then((r) => setInterrupted(r.filter((m) => m.status === 'interrupted').length)).catch(() => undefined);
    countInterrupted();
    addEventListener(RUNS_CHANGED, countInterrupted);
    const onOpen = (e: Event) => void openSaved((e as CustomEvent<string>).detail);
    addEventListener(OPEN_RUN, onOpen);
    return () => {
      runner.current?.dispose();
      removeEventListener(RUNS_CHANGED, countInterrupted);
      removeEventListener(OPEN_RUN, onOpen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remember the settings as they are typed, so closing the page loses nothing.
  const formSnapshot = JSON.stringify(formInputs());
  const restored = useRef(false);
  useEffect(() => {
    // Skip the first render (defaults), so the restored copy isn't overwritten.
    if (!restored.current) {
      restored.current = true;
      return;
    }
    const t = setTimeout(() => saveFormInputs(JSON.parse(formSnapshot) as FormInputs), 400);
    return () => clearTimeout(t);
  }, [formSnapshot]);

  // The elements in the target, for the per-element energy table.
  const formulas = layers.map((l) => l.formula.trim()).join('|');
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      void Promise.all(
        formulas.split('|').filter(Boolean).map((f) => callEngine('parseFormula', f).then((a) => a.filter((_, i) => i % 2 === 0)).catch(() => [] as number[])),
      ).then((lists) => {
        if (!cancelled) setTargetZs([...new Set(lists.flat())]);
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [formulas]);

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
      setElementEnergies(
        Object.fromEntries(overrides.map((o) => [o.z, { displacement: o.displacementEv != null ? String(o.displacementEv) : '', surface: o.surfaceBindingEv != null ? String(o.surfaceBindingEv) : '' }])),
      );
      setLatticeBinding(c.latticeBindingEv ? String(c.latticeBindingEv) : '');
      setDepthBins(String(c.depthBins || 100));
      setTitle(file.name.replace(/\.in$/i, ''));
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
    const bins = parseNumber(depthBins);
    if (bins === null || !Number.isInteger(bins) || bins < 10 || bins > 1000) return 'Depth bins must be a whole number from 10 to 1,000.';
    const lattice = latticeBinding.trim() === '' ? 0 : parseNumber(latticeBinding);
    if (lattice === null || lattice < 0) return 'The lattice binding energy must be 0 or more (eV), or blank for 0.';
    const overrides: ElementOverride[] = [];
    for (const z of targetZs) {
      const ee = elementEnergies[z];
      if (!ee) continue;
      const sym = elements.find((e) => e.z === z)?.symbol ?? `Z=${z}`;
      const ed = ee.displacement.trim() === '' ? undefined : parseNumber(ee.displacement);
      const es = ee.surface.trim() === '' ? undefined : parseNumber(ee.surface);
      if (ed === null || (ed !== undefined && ed <= 0)) return `${sym}: the displacement energy must be a positive number of eV, or blank for the default.`;
      if (es === null || (es !== undefined && es < 0)) return `${sym}: the surface binding energy must be 0 or more (eV), or blank for the default.`;
      if (ed !== undefined || es !== undefined) overrides.push({ z, displacementEv: ed, surfaceBindingEv: es });
    }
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
        overrides: overrides.length ? overrides : undefined,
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
      depthBins: bins,
      trajectories: 60,
      latticeBindingEv: lattice,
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
    setSaveNote(null);
    sweepCancel.current = false;
    const inputs = formInputs();
    runRec.current = {
      id: newRunId(),
      name: title.trim() || (energies ? `${describeConfig(config, elements).replace(/ [\d.,]+ [kMG]?eV/, '')}, energy sweep` : describeConfig(config, elements)),
      kind: energies ? 'sweep' : 'single',
      inputs,
      status: 'running',
      seconds: 0,
    };
    lastAutosave.current = Date.now();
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

  /**
   * Starts one simulation; onEnd runs once when it finishes, stops or fails.
   * A single run (not a sweep) is saved every 15 s while it runs and again when it ends.
   */
  function startRunner(
    config: SimConfig,
    onEnd?: (state: RunProgress['state'], last: MergedResult | null, seconds: number, reached: boolean) => void,
    resumeFrom: ResumeFrom | null = null,
  ) {
    runner.current?.dispose();
    configRef.current = config;
    let last: MergedResult | null = null;
    let seconds = (resumeFrom?.priorMs ?? 0) / 1000;
    let ended = false;
    const single = runRec.current?.kind === 'single';
    const r = new SimulationRunner(
      config,
      Number(ions),
      (p) => {
        setProgress(p);
        seconds = p.elapsedMs / 1000;
        if (!ended && (p.state === 'finished' || p.state === 'stopped' || p.state === 'error')) {
          ended = true;
          if (single && last && p.state !== 'error') void persistSingle(p.state === 'finished' ? 'finished' : 'stopped', config, last, seconds, true);
          onEnd?.(p.state, last, seconds, !!p.autoStop?.reached);
        } else if (single && last && p.state === 'paused') {
          void persistSingle('stopped', config, last, seconds, false);
        }
      },
      (data) => {
        last = data;
        setResult({ data, config });
        if (single && Date.now() - lastAutosave.current > 15_000) {
          lastAutosave.current = Date.now();
          void persistSingle('running', config, data, seconds, false);
        }
      },
      undefined,
      autoStop ? { quantity: precisionQty, relative: Number(precisionPct) / 100 } : null,
      resumeFrom,
    );
    runner.current = r;
    r.start();
  }

  /** Saves the current single run in the browser and, when it has ended, to the project folder. */
  async function persistSingle(status: RunStatus, config: SimConfig, data: MergedResult, seconds: number, toFolder: boolean) {
    const rec = runRec.current;
    if (!rec || rec.kind !== 'single') return;
    rec.status = status;
    rec.seconds = seconds;
    const run: SavedRun = {
      id: rec.id, name: rec.name, savedAt: Date.now(), kind: 'single', status, description: describeConfig(config, elements),
      ions: data.tally.ions, seconds, inputs: rec.inputs, config, result: data, folder: rec.folder,
    };
    await store(run, toFolder);
  }

  /** Saves a sweep (all finished energies so far). */
  async function persistSweep(base: SimConfig, rows: SweepRow[], status: RunStatus) {
    const rec = runRec.current;
    if (!rec || rec.kind !== 'sweep') return;
    rec.status = status;
    const run: SavedRun = {
      id: rec.id, name: rec.name, savedAt: Date.now(), kind: 'sweep', status,
      description: `${describeConfig(base, elements).replace(/ [\d.,]+ [kMG]?eV/, '')}, ${rows.map((r) => formatEnergy(r.energyKeV)).join(', ')}`,
      ions: rows.reduce((s, r) => s + r.data.tally.ions, 0), seconds: rows.reduce((s, r) => s + r.seconds, 0),
      inputs: rec.inputs, sweep: { base, rows }, folder: rec.folder,
    };
    await store(run, status !== 'running');
  }

  async function store(run: SavedRun, toFolder: boolean) {
    const rec = runRec.current;
    try {
      await saveRun(run);
    } catch (e) {
      setSaveNote({ ok: false, text: `Couldn't save this run in the browser: ${e instanceof Error ? e.message : String(e)}. Use "Save project file" to keep it.` });
      return;
    }
    if (!toFolder) {
      setSaveNote({ ok: true, text: `Saved so far as "${run.name}" (${run.ions.toLocaleString()} ions) in Saved runs.` });
      return;
    }
    let folderText = '';
    const root = await savedFolder().catch(() => null);
    if (root) {
      try {
        const sub = run.folder ?? `${stamp(run.savedAt)} ${run.name}`;
        const ok = await writeToFolder(sub, await runFolderFiles({ ...run, folder: sub }, elements, engineVersion));
        if (ok) {
          if (rec && rec.id === run.id) rec.folder = sub;
          if (!run.folder) await saveRun({ ...run, folder: sub });
          folderText = ` and in the folder ${root.name}/${sub}`;
        } else {
          folderText = `. Not written to the project folder ${root.name}: open Saved runs and press "Allow access"`;
        }
      } catch (e) {
        folderText = `. Writing to the project folder failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    setSaveNote({ ok: true, text: `Saved "${run.name}" (${run.ions.toLocaleString()} ions) in Saved runs${folderText}.` });
  }

  /** Carries on the run being shown, from where it stopped, up to the maximum number of ions. */
  function continueRun() {
    if (!result || sweep) return;
    const done = result.data.tally.ions;
    const max = parseNumber(ions);
    if (max === null || !Number.isInteger(max) || max > 1_000_000) {
      setFormError('Number of ions must be a whole number up to 1,000,000.');
      return;
    }
    if (max <= done) {
      setFormError(`This run already has ${done.toLocaleString()} ions. Set the ${autoStop ? 'maximum ' : ''}number of ions higher, then press Continue.`);
      return;
    }
    setFormError(null);
    setSaveNote(null);
    if (!runRec.current || runRec.current.kind !== 'single') {
      runRec.current = { id: newRunId(), name: title.trim() || describeConfig(result.config, elements), kind: 'single', inputs: formInputs(), status: 'running', seconds: 0 };
    }
    runRec.current.inputs = { ...runRec.current.inputs, ions: String(max), autoStop, precisionQty, precisionPct };
    lastAutosave.current = Date.now();
    startRunner(result.config, undefined, {
      startIndex: done,
      priorTally: JSON.stringify(result.data.tally),
      priorMs: (runRec.current.seconds || (progress ? progress.elapsedMs / 1000 : 0)) * 1000,
    });
  }

  /** Opens a saved run: settings, results, and (if it was cut short) the option to continue it. */
  async function openSaved(id: string) {
    const run = await loadRun(id).catch(() => undefined);
    if (!run) return;
    runner.current?.dispose();
    applyInputs(run.inputs);
    runRec.current = { id: run.id, name: run.name, kind: run.kind, inputs: run.inputs, folder: run.folder, status: run.status, seconds: run.seconds };
    setFormError(null);
    setImportNote(null);
    setShownRow(null);
    const fake = (done: number): RunProgress => ({
      state: run.status === 'finished' ? 'finished' : 'stopped', done, total: done, workers: defaultWorkerCount(), elapsedMs: run.seconds * 1000, ionsPerSecond: run.seconds > 0 ? done / run.seconds : 0,
    });
    if (run.kind === 'single' && run.config && run.result) {
      setSweep(null);
      setResult({ data: run.result, config: run.config });
      setProgress(fake(run.result.tally.ions));
    } else if (run.sweep) {
      const rows = run.sweep.rows;
      setSweep({ base: run.sweep.base, rows, current: null, pending: [] });
      if (rows.length) {
        setShownRow(rows.length - 1);
        setResult({ data: rows[rows.length - 1].data, config: { ...run.sweep.base, energyKeV: rows[rows.length - 1].energyKeV } });
      } else setResult(null);
      setProgress(fake(rows.reduce((s, r) => s + r.data.tally.ions, 0)));
    }
    setSaveNote({
      ok: true,
      text: `Opened "${run.name}", saved ${new Date(run.savedAt).toLocaleString()}.${run.kind === 'single' && run.status !== 'finished' ? ' It was cut short: raise the number of ions if needed and press Continue run to add more ions.' : ''}`,
    });
    location.hash = '#/simulation';
    resultsRef.current?.scrollIntoView({ block: 'start' });
  }

  /** Runs energy i of a sweep, records it, then moves on to the next. */
  function runSweepStep(base: SimConfig, energies: number[], i: number, rows: SweepRow[]) {
    if (i >= energies.length || sweepCancel.current) {
      setSweep((sw) => sw && { ...sw, current: null, pending: [] });
      void persistSweep(base, rows, sweepCancel.current ? 'stopped' : 'finished');
      return;
    }
    const config = { ...base, energyKeV: energies[i] };
    setSweep({ base, rows, current: energies[i], pending: energies.slice(i + 1) });
    startRunner(config, (state, last, seconds, reached) => {
      const next = last ? [...rows, { energyKeV: energies[i], seconds, reachedTarget: reached, data: last }] : rows;
      if (state !== 'finished' || sweepCancel.current) {
        setSweep({ base, rows: next, current: null, pending: [] });
        void persistSweep(base, next, 'stopped');
        return;
      }
      setSweep({ base, rows: next, current: null, pending: energies.slice(i + 1) });
      if (i + 1 < energies.length) void persistSweep(base, next, 'running');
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
    if (!result) return;
    download(`opti-trim_simulation_${result.data.tally.ions}_ions.csv`, depthCsv(result.config, result.data.tally, fluenceOk ? fluenceValue : null), 'text/csv;charset=utf-8');
  }

  /** The run on screen as a project record (for a project file), or null. */
  function currentRun(): SavedRun | null {
    const rec = runRec.current;
    const name = rec?.name ?? (title.trim() || (result ? describeConfig(result.config, elements) : 'OPTI-TRIM project'));
    const base = { id: rec?.id ?? newRunId(), name, savedAt: Date.now(), inputs: { ...(rec?.inputs ?? formInputs()), fluence }, folder: rec?.folder };
    const status: RunStatus = running || paused ? 'stopped' : rec?.status === 'running' ? 'stopped' : rec?.status ?? (progress?.state === 'finished' ? 'finished' : 'stopped');
    if (sweep && sweep.rows.length) {
      return { ...base, kind: 'sweep', status, description: describeConfig(sweep.base, elements), ions: sweep.rows.reduce((t, r) => t + r.data.tally.ions, 0), seconds: sweep.rows.reduce((t, r) => t + r.seconds, 0), sweep: { base: sweep.base, rows: sweep.rows } };
    }
    if (result) {
      return { ...base, kind: 'single', status, description: describeConfig(result.config, elements), ions: result.data.tally.ions, seconds: rec?.seconds || (progress ? progress.elapsedMs / 1000 : 0), config: result.config, result: result.data };
    }
    return null;
  }

  function saveProjectFile() {
    const run = currentRun();
    if (!run) return;
    download(`${safeName(run.name)}.optitrim.json`, projectFile(run, engineVersion), 'application/json');
  }

  // A single run on screen (not a sweep) can be carried on with more ions.
  const canContinue = !!result && !sweep && progress !== null && progress.state !== 'error';

  // Warn before closing the page mid-run (the run so far is saved, but work in progress stops).
  useEffect(() => {
    if (!running && !paused) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [running, paused]);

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
              {!running && !paused && canContinue && (
                <button type="button" className="button-secondary" onClick={continueRun} title="Add more ions to the run shown, from where it stopped, up to the number of ions above">
                  Continue run
                </button>
              )}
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
        {Object.values(elementEnergies).some((v) => v.displacement.trim() || v.surface.trim()) || latticeBinding.trim() ? (
          <p className="hint binding-note">
            Using your own displacement, surface or lattice binding energies (see Advanced, below).{' '}
            <button
              type="button"
              className="link-button"
              disabled={running || paused}
              onClick={() => {
                setElementEnergies({});
                setLatticeBinding('');
              }}
            >
              Use OPTI-TRIM defaults
            </button>
          </p>
        ) : null}

        <div className="run-title">
          <LabelRow topic="runName">
            <label htmlFor={ids.title}>Name of this calculation (optional)</label>
          </LabelRow>
          <input id={ids.title} type="text" autoComplete="off" value={title} placeholder="For example: N into Sm2Fe17, 90 keV" onChange={(e) => setTitle(e.target.value)} disabled={running || paused} aria-describedby={`${ids.title}-h`} />
          <p id={`${ids.title}-h`} className="hint">Used for the saved run and its folder. Left blank, the ion, energy and target are used.</p>
        </div>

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
            <LabelRow topic="bins">
              <label htmlFor={ids.bins}>Depth bins</label>
            </LabelRow>
            <input id={ids.bins} type="number" step="1" min="10" max="1000" inputMode="numeric" value={depthBins} onChange={(e) => setDepthBins(e.target.value)} aria-describedby={`${ids.bins}-h`} />
            <p id={`${ids.bins}-h`} className="hint">How many slices the target is divided into for depth profiles (SRIM uses 100). More bins show finer detail but need more ions.</p>
            <LabelRow topic="elementEnergies">
              <span className="field-label">Target element energies (eV)</span>
            </LabelRow>
            {targetZs.length > 0 ? (
              <div className="table-wrap">
                <table className="element-energies">
                  <caption className="visually-hidden">Displacement and surface binding energy for each target element; blank uses the default shown</caption>
                  <thead>
                    <tr>
                      <th scope="col">Element</th>
                      <th scope="col">Displacement</th>
                      <th scope="col">Surface binding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targetZs.map((z) => {
                      const el = elements.find((e) => e.z === z);
                      const v = elementEnergies[z] ?? { displacement: '', surface: '' };
                      const set = (patch: Partial<typeof v>) => setElementEnergies((m) => ({ ...m, [z]: { ...v, ...patch } }));
                      return (
                        <tr key={z}>
                          <th scope="row">{el?.symbol ?? z}</th>
                          <td>
                            <input type="number" step="any" min="0" inputMode="decimal" value={v.displacement} placeholder={el ? formatNumber(el.displacement) : ''} onChange={(e) => set({ displacement: e.target.value })} aria-label={`${el?.name ?? z} displacement energy in eV`} />
                          </td>
                          <td>
                            <input type="number" step="any" min="0" inputMode="decimal" value={v.surface} placeholder={el ? formatNumber(el.surfaceBinding) : ''} onChange={(e) => set({ surface: e.target.value })} aria-label={`${el?.name ?? z} surface binding energy in eV`} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="hint">Enter a target material to set its elements' energies.</p>
            )}
            <p className="hint">Blank boxes use the default shown in grey. The same values apply to an element in every layer.</p>
            <label htmlFor={ids.lattice}>Lattice binding energy (eV)</label>
            <input id={ids.lattice} type="number" step="any" min="0" inputMode="decimal" value={latticeBinding} placeholder="0" onChange={(e) => setLatticeBinding(e.target.value)} aria-describedby={`${ids.lattice}-h`} />
            <p id={`${ids.lattice}-h`} className="hint">Energy a knocked-out atom loses to leave its site. OPTI-TRIM uses 0 by default, as recommended for damage calculations; SRIM's default is usually 3 eV.</p>
          </details>
        </fieldset>

      </SettingsPanel>

      <section className="results" aria-labelledby="sim-results-heading" ref={resultsRef}>
        <div className="results-header">
          <h2 id="sim-results-heading">Simulation</h2>
          <div className="download-buttons">
            <button type="button" className="button-secondary" onClick={saveProjectFile} disabled={!view && !sweep?.rows.length} title="One file with the settings and all results; open it later from Saved runs, in any folder you like">
              Save project file
            </button>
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

        {saveNote && (
          <p className={saveNote.ok ? 'save-note' : 'error'} role={saveNote.ok ? 'status' : 'alert'}>
            {saveNote.ok && <span aria-hidden="true">✓ </span>}
            {saveNote.text}
          </p>
        )}
        {!progress && interrupted > 0 && (
          <p className="notes">
            {interrupted === 1 ? 'A run was cut short' : `${interrupted} runs were cut short`} when the page closed. Nothing is lost: open{' '}
            <a href="#/saved">Saved runs</a> to see {interrupted === 1 ? 'it' : 'them'} and continue.
          </p>
        )}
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
