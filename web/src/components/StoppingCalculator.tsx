import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { callEngine } from '../engine/client';
import type { ElementInfo, StoppingTableData } from '../engine/protocol';
import {
  AUTO_RANGE,
  ENERGY_UNITS,
  RANGE_UNITS,
  STOPPING_UNITS,
  autoRangeUnit,
  csvNumber,
  formatEnergy,
  formatNumber,
  formatRange,
  rangeUnitById,
  stoppingUnitById,
  toKeV,
  type EnergyUnitId,
  type TargetContext,
} from '../units';
import { ElementInsertButton, ElementSelect } from './ElementPicker';
import { LabelRow } from './Help';
import LineChart from './LineChart';
import SettingsPanel from './SettingsPanel';

/** A few common compounds until the materials library arrives (Phase 4). Densities in g/cm³. */
const PRESETS: { name: string; formula: string; density: string }[] = [
  { name: 'Water', formula: 'H2O', density: '1.0' },
  { name: 'Silicon dioxide (glass)', formula: 'SiO2', density: '2.32' },
  { name: 'Aluminum oxide (sapphire)', formula: 'Al2O3', density: '3.97' },
  { name: 'Silicon carbide', formula: 'SiC', density: '3.21' },
  { name: 'Silicon nitride', formula: 'Si3N4', density: '3.17' },
  { name: 'Gallium arsenide', formula: 'GaAs', density: '5.32' },
  { name: 'Titanium dioxide (rutile)', formula: 'TiO2', density: '4.23' },
  { name: 'Uranium dioxide', formula: 'UO2', density: '10.97' },
  { name: 'Lithium fluoride', formula: 'LiF', density: '2.635' },
  { name: 'Polyethylene', formula: 'CH2', density: '0.94' },
  { name: 'Mylar (PET)', formula: 'C10H8O4', density: '1.40' },
  { name: 'Kapton (polyimide)', formula: 'C22H10N2O5', density: '1.42' },
];

interface Inputs {
  ionZ: number;
  ionMass: string;
  formula: string;
  density: string;
  eMin: string;
  eMinUnit: EnergyUnitId;
  eMax: string;
  eMaxUnit: EnergyUnitId;
}

const DEFAULTS: Inputs = {
  ionZ: 1,
  ionMass: '',
  formula: 'Si',
  density: '',
  eMin: '1',
  eMinUnit: 'keV',
  eMax: '10',
  eMaxUnit: 'MeV',
};

type Composition = { ok: true; parts: { symbol: string; fraction: number }[] } | { ok: false; error: string } | null;

function parseNumber(s: string): number | null {
  const v = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(v) ? v : null;
}

export default function StoppingCalculator() {
  const [elements, setElements] = useState<ElementInfo[]>([]);
  const [inputs, setInputs] = useState<Inputs>(DEFAULTS);
  const [composition, setComposition] = useState<Composition>(null);
  const [result, setResult] = useState<{ data: StoppingTableData; inputs: Inputs } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stoppingUnit, setStoppingUnit] = useState('keV/µm');
  const [rangeUnit, setRangeUnit] = useState(AUTO_RANGE);
  const requestId = useRef(0);
  const formulaRef = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const ids = { ion: useId(), mass: useId(), formula: useId(), density: useId(), preset: useId(), eMin: useId(), eMax: useId(), su: useId(), ru: useId() };

  const set = <K extends keyof Inputs>(key: K, value: Inputs[K]) => setInputs((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    callEngine('elementTable').then(setElements).catch((e: Error) => setError(e.message));
  }, []);

  const ion = elements.find((e) => e.z === inputs.ionZ);
  const singleElement = composition?.ok && composition.parts.length === 1 ? elements.find((e) => e.symbol === composition.parts[0].symbol) : undefined;

  // Live formula check.
  useEffect(() => {
    if (elements.length === 0) return;
    const f = inputs.formula.trim();
    if (!f) {
      setComposition({ ok: false, error: 'Enter a target, such as Si or Al2O3.' });
      return;
    }
    let cancelled = false;
    callEngine('parseFormula', f)
      .then((flat) => {
        if (cancelled) return;
        const parts = [];
        for (let i = 0; i < flat.length; i += 2) {
          parts.push({ symbol: elements[flat[i] - 1].symbol, fraction: flat[i + 1] });
        }
        setComposition({ ok: true, parts });
      })
      .catch((e: Error) => !cancelled && setComposition({ ok: false, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [inputs.formula, elements]);

  // Recalculate (debounced) whenever the inputs change.
  useEffect(() => {
    if (elements.length === 0 || !composition) return;
    const timer = setTimeout(() => {
      const problem = validate(inputs, composition);
      if (problem) {
        setError(problem);
        return;
      }
      const id = ++requestId.current;
      setBusy(true);
      callEngine(
        'stoppingTable',
        inputs.ionZ,
        parseNumber(inputs.ionMass) ?? 0,
        inputs.formula.trim(),
        parseNumber(inputs.density) ?? 0,
        toKeV(parseNumber(inputs.eMin)!, inputs.eMinUnit),
        toKeV(parseNumber(inputs.eMax)!, inputs.eMaxUnit),
      )
        .then((data) => {
          if (id !== requestId.current) return;
          setResult({ data, inputs });
          setError(null);
        })
        .catch((e: Error) => id === requestId.current && setError(e.message))
        .finally(() => id === requestId.current && setBusy(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [inputs, composition, elements.length]);

  const data = result?.data;
  const ctx: TargetContext | null = data ? { atomsPerCm3: data.atomsPerCm3, meanMass: data.meanMass, density: data.density } : null;
  const su = stoppingUnitById(stoppingUnit);

  const chartData = useMemo(() => {
    if (!data) return null;
    const ctx: TargetContext = { atomsPerCm3: data.atomsPerCm3, meanMass: data.meanMass, density: data.density };
    const conv = (arr: number[]) => arr.map((s) => su.convert(s, ctx));
    const total = data.electronic.map((e, i) => e + data.nuclear[i]);
    const maxRange = Math.max(...data.pathLength);
    const ru = rangeUnit === AUTO_RANGE ? autoRangeUnit(maxRange) : rangeUnitById(rangeUnit)!;
    return {
      stopping: [
        { key: 'electronic', label: 'Electronic', colorVar: '--series-1', values: conv(data.electronic) },
        { key: 'nuclear', label: 'Nuclear', colorVar: '--series-2', dash: '6 4', values: conv(data.nuclear) },
        { key: 'total', label: 'Total', colorVar: '--series-3', dash: '2 3', values: conv(total) },
      ],
      rangeUnit: ru,
      range: [
        { key: 'path', label: 'Path length', colorVar: '--series-1', values: data.pathLength.map((c) => ru.convert(c, ctx)) },
        { key: 'projected', label: 'Projected', colorVar: '--series-2', dash: '6 4', values: data.projectedRange.map((c) => ru.convert(c, ctx)) },
      ],
    };
  }, [data, su, rangeUnit]);

  const resultIon = result ? elements.find((e) => e.z === result.inputs.ionZ) : undefined;
  const summary =
    data && resultIon
      ? `${resultIon.name} ions (${formatNumber(data.ionMass)} u) in ${result!.inputs.formula.trim()}, ${formatNumber(data.density)} g/cm³ (${formatNumber(data.atomsPerCm3)} atoms/cm³)`
      : '';

  // One or two sentences in plain words: how deep at the top energy, and where stopping peaks.
  const plain = useMemo(() => {
    if (!data || !resultIon || !ctx || data.energies.length === 0) return '';
    const last = data.energies.length - 1;
    const eTop = data.energies[last];
    const total = data.electronic.map((e, i) => e + data.nuclear[i]);
    const peak = total.reduce((best, v, i) => (v > total[best] ? i : best), 0);
    const elecShare = data.electronic[last] / total[last];
    const name = resultIon.name.toLowerCase();
    const where = result!.inputs.formula.trim();
    const share = (x: number) => (x > 0.99 ? 'over 99%' : `${Math.round(x * 100)}%`);
    const dominant =
      elecShare >= 0.5
        ? `mostly by pushing electrons around (${share(elecShare)} of its energy loss)`
        : `mostly by colliding with whole atoms (${share(1 - elecShare)} of its energy loss)`;
    let text = `At ${formatEnergy(eTop)}, each ${name} ion slows down in ${where} ${dominant}. It ends up about ${formatRange(data.projectedRange[last], AUTO_RANGE, ctx)} deep, after travelling ${formatRange(data.pathLength[last], AUTO_RANGE, ctx)} along its path.`;
    if (peak > 0 && peak < last) text += ` It loses energy fastest at about ${formatEnergy(data.energies[peak])}.`;
    return text;
  }, [data, resultIon, ctx, result]);

  function downloadCsv() {
    if (!data || !ctx || !resultIon || !chartData) return;
    const ru = chartData.rangeUnit;
    const lines = [
      `# OPTI-TRIM stopping and range table`,
      `# Ion: ${resultIon.name} (Z=${resultIon.z}), mass ${csvNumber(data.ionMass)} u`,
      `# Target: ${result!.inputs.formula.trim()}, density ${csvNumber(data.density)} g/cm3, ${csvNumber(data.atomsPerCm3)} atoms/cm3`,
      ...data.notes.map((n) => `# Note: ${n}`),
      `energy_keV,electronic_${su.id},nuclear_${su.id},total_${su.id},path_length_${ru.id},projected_range_${ru.id}`,
      ...data.energies.map((e, i) =>
        [
          e,
          su.convert(data.electronic[i], ctx),
          su.convert(data.nuclear[i], ctx),
          su.convert(data.electronic[i] + data.nuclear[i], ctx),
          ru.convert(data.pathLength[i], ctx),
          ru.convert(data.projectedRange[i], ctx),
        ]
          .map(csvNumber)
          .join(','),
      ),
    ];
    // The byte-order mark makes Excel read the file as UTF-8 (units like µm and Å).
    const blob = new Blob(['﻿' + lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `opti-trim_${resultIon.symbol}_in_${result!.inputs.formula.trim()}.csv`.replace(/[^\w.()-]/g, '_');
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="calculator">
      <SettingsPanel
        title="Settings"
        summary={`${ion?.name ?? 'Ion'} in ${inputs.formula.trim() || '?'}, ${inputs.eMin} ${inputs.eMinUnit} to ${inputs.eMax} ${inputs.eMaxUnit}`}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        onSubmit={(e) => e.preventDefault()}
      >
        <fieldset>
          <legend>Ion</legend>
          <LabelRow topic="ion">
            <label htmlFor={ids.ion}>Element</label>
          </LabelRow>
          <ElementSelect
            id={ids.ion}
            label="Ion element"
            elements={elements}
            value={inputs.ionZ}
            onChange={(z) => setInputs((p) => ({ ...p, ionZ: z, ionMass: '' }))}
          />
          <LabelRow topic="mass">
            <label htmlFor={ids.mass}>Mass (u)</label>
          </LabelRow>
          <input
            id={ids.mass}
            type="number"
            step="any"
            min="0"
            inputMode="decimal"
            value={inputs.ionMass}
            placeholder={ion ? formatNumber(ion.ionMass) : ''}
            aria-describedby={`${ids.mass}-hint`}
            onChange={(e) => set('ionMass', e.target.value)}
          />
          <p id={`${ids.mass}-hint`} className="hint">
            Leave blank for the most common isotope{ion ? ` (${formatNumber(ion.ionMass)} u)` : ''}.
          </p>
        </fieldset>

        <fieldset>
          <legend>Target</legend>
          <label htmlFor={ids.preset}>Common materials</label>
          <select
            id={ids.preset}
            value=""
            onChange={(e) => {
              const p = PRESETS.find((x) => x.formula === e.target.value);
              if (p) setInputs((prev) => ({ ...prev, formula: p.formula, density: p.density }));
            }}
          >
            <option value="">Choose to fill in…</option>
            {PRESETS.map((p) => (
              <option key={p.formula} value={p.formula}>
                {p.name}: {p.formula}
              </option>
            ))}
          </select>
          <LabelRow topic="target">
            <label htmlFor={ids.formula}>Element or chemical formula</label>
          </LabelRow>
          <div className="input-with-unit">
            <input
              ref={formulaRef}
              id={ids.formula}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={inputs.formula}
              aria-describedby={`${ids.formula}-hint`}
              aria-invalid={composition?.ok === false}
              onChange={(e) => set('formula', e.target.value)}
            />
            <ElementInsertButton
              inputRef={formulaRef}
              elements={elements}
              value={inputs.formula}
              onValue={(v) => set('formula', v)}
              label="Insert an element into the target formula from the periodic table"
            />
          </div>
          <p id={`${ids.formula}-hint`} className={`hint${composition?.ok === false ? ' hint-error' : ''}`} aria-live="polite">
            {composition === null
              ? 'For example Si, Al2O3 or Ca(OH)2.'
              : composition.ok
                ? `Atom fractions: ${composition.parts.map((p) => `${p.symbol} ${formatNumber(p.fraction * 100)}%`).join(', ')}`
                : composition.error}
          </p>
          <LabelRow topic="density">
            <label htmlFor={ids.density}>Density (g/cm³)</label>
          </LabelRow>
          <input
            id={ids.density}
            type="number"
            step="any"
            min="0"
            inputMode="decimal"
            value={inputs.density}
            placeholder={singleElement ? formatNumber(singleElement.density) : 'Required'}
            aria-describedby={`${ids.density}-hint`}
            onChange={(e) => set('density', e.target.value)}
          />
          <p id={`${ids.density}-hint`} className="hint">
            {singleElement
              ? `Leave blank for ${singleElement.name}'s usual density (${formatNumber(singleElement.density)} g/cm³).`
              : 'Required for compounds.'}
          </p>
        </fieldset>

        <fieldset>
          <legend>Energy range</legend>
          <LabelRow topic="energyRange">
            <span className="hint">Tabulated on a logarithmic scale.</span>
          </LabelRow>
          <EnergyField id={ids.eMin} label="From" value={inputs.eMin} unit={inputs.eMinUnit} onValue={(v) => set('eMin', v)} onUnit={(u) => set('eMinUnit', u)} />
          <EnergyField id={ids.eMax} label="To" value={inputs.eMax} unit={inputs.eMaxUnit} onValue={(v) => set('eMax', v)} onUnit={(u) => set('eMaxUnit', u)} />
        </fieldset>

        <fieldset>
          <legend>Display units</legend>
          <LabelRow topic="stoppingPower">
            <label htmlFor={ids.su}>Stopping power</label>
          </LabelRow>
          <select id={ids.su} value={stoppingUnit} onChange={(e) => setStoppingUnit(e.target.value)}>
            {STOPPING_UNITS.map((u) => (
              <option key={u.id} value={u.id}>{u.label}</option>
            ))}
          </select>
          <LabelRow topic="range">
            <label htmlFor={ids.ru}>Range</label>
          </LabelRow>
          <select id={ids.ru} value={rangeUnit} onChange={(e) => setRangeUnit(e.target.value)}>
            <option value={AUTO_RANGE}>Automatic (nm, µm, mm)</option>
            {RANGE_UNITS.map((u) => (
              <option key={u.id} value={u.id}>{u.label}</option>
            ))}
          </select>
        </fieldset>
      </SettingsPanel>

      <section className="results" aria-labelledby="results-heading" id="results">
        <div className="results-header">
          <h2 id="results-heading">Results</h2>
          <button type="button" onClick={downloadCsv} disabled={!data}>
            Download CSV
          </button>
        </div>
        <p className="status-line" role="status" aria-live="polite">
          {error ? '' : busy ? 'Calculating…' : summary}
        </p>
        {error && (
          <p className="error" role="alert">
            <span aria-hidden="true">⚠ </span>
            {error}
          </p>
        )}

        {plain && !error && (
          <p className="plain-summary">{plain}</p>
        )}

        {data && data.notes.length > 0 && (
          <div className="notes" role="note" aria-label="Accuracy notes">
            <p className="notes-title">
              <span aria-hidden="true">ⓘ </span>About the accuracy of this table
            </p>
            <ul>
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {data && chartData && ctx && (
          <>
            <div className="charts">
              <LineChart
                title={`Stopping power (${su.label})`}
                description={`Log–log chart of electronic, nuclear and total stopping power from ${formatEnergy(data.energies[0])} to ${formatEnergy(data.energies[data.energies.length - 1])}.`}
                x={data.energies}
                xLabel="Ion energy"
                formatX={formatEnergy}
                yLabel={su.label}
                series={chartData.stopping}
                stale={busy}
              />
              <LineChart
                title={`Range (${chartData.rangeUnit.label})`}
                description="Log–log chart of path length and projected range against ion energy."
                x={data.energies}
                xLabel="Ion energy"
                formatX={formatEnergy}
                yLabel={chartData.rangeUnit.label}
                series={chartData.range}
                stale={busy}
              />
            </div>

            <div className="table-wrap" role="region" aria-labelledby="table-caption" tabIndex={0}>
              <table className={busy ? 'stale' : undefined}>
                <caption id="table-caption">
                  Stopping and range table. Path length is the distance travelled along the ion's path; projected range is the mean depth along the
                  entry direction. For the spread of depths (straggling), damage and sputtering, use Ion simulation.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Energy</th>
                    <th scope="col">Electronic ({su.label})</th>
                    <th scope="col">Nuclear ({su.label})</th>
                    <th scope="col">Total ({su.label})</th>
                    <th scope="col">Path length</th>
                    <th scope="col">Projected range</th>
                  </tr>
                </thead>
                <tbody>
                  {data.energies.map((e, i) => (
                    <tr key={e}>
                      <th scope="row">{formatEnergy(e)}</th>
                      <td>{formatNumber(su.convert(data.electronic[i], ctx))}</td>
                      <td>{formatNumber(su.convert(data.nuclear[i], ctx))}</td>
                      <td>{formatNumber(su.convert(data.electronic[i] + data.nuclear[i], ctx))}</td>
                      <td>{formatRange(data.pathLength[i], rangeUnit, ctx)}</td>
                      <td>{formatRange(data.projectedRange[i], rangeUnit, ctx)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function EnergyField(props: {
  id: string;
  label: string;
  value: string;
  unit: EnergyUnitId;
  onValue: (v: string) => void;
  onUnit: (u: EnergyUnitId) => void;
}) {
  return (
    <div className="energy-field">
      <label htmlFor={props.id}>{props.label}</label>
      <div className="input-with-unit">
        <input id={props.id} type="number" step="any" min="0" inputMode="decimal" value={props.value} onChange={(e) => props.onValue(e.target.value)} />
        <select aria-label={`${props.label} energy unit`} value={props.unit} onChange={(e) => props.onUnit(e.target.value as EnergyUnitId)}>
          {ENERGY_UNITS.map((u) => (
            <option key={u.id} value={u.id}>{u.id}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Returns a plain-language problem with the inputs, or null if they are usable. */
function validate(inputs: Inputs, composition: Composition): string | null {
  if (!composition?.ok) return composition?.error ?? 'Enter a target.';
  const mass = inputs.ionMass.trim() === '' ? 1 : parseNumber(inputs.ionMass);
  if (mass === null || mass <= 0) return 'The ion mass must be a positive number, or blank for the default.';
  if (composition.parts.length > 1 && inputs.density.trim() === '') return 'Enter a density for this compound (g/cm³).';
  const density = inputs.density.trim() === '' ? 1 : parseNumber(inputs.density);
  if (density === null || density <= 0) return 'The density must be a positive number.';
  const lo = parseNumber(inputs.eMin);
  const hi = parseNumber(inputs.eMax);
  if (lo === null || lo <= 0) return 'Enter a lowest energy above zero.';
  if (hi === null || hi <= 0) return 'Enter a highest energy above zero.';
  if (toKeV(hi, inputs.eMaxUnit) <= toKeV(lo, inputs.eMinUnit)) return 'The highest energy must be above the lowest energy.';
  return null;
}
