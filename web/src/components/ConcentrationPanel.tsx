import { useId, useMemo, useState } from 'react';
import type { SimConfig, Summary, Tally } from '../engine/protocol';
import { formatNumber } from '../units';
import { LabelRow } from './Help';
import LineChart, { type ChartSeries } from './LineChart';

/**
 * Implanted concentration at a chosen dose (fluence), the dose needed for a
 * chosen concentration, and comparison with a measured depth profile.
 * Works for any ion and target: concentrations are of the implanted ion's
 * element, added to the target (as-implanted: no diffusion, sputter loss or swelling).
 */

interface Props {
  tally: Tally;
  summary: Summary;
  config: SimConfig;
  ionSymbol: string;
  /** Bin centers (nm), the number of bins shown in charts, and the chart's depth formatting. */
  x: number[];
  shown: number;
  formatX: (nm: number) => string;
  depthUnit: string;
  running: boolean;
  onDownload: (name: string, text: string, type: string) => void;
}

type DepthUnit = 'nm' | 'Å' | 'µm';
type ValueUnit = 'at%' | 'cm3' | 'arb';

const DEPTH_TO_NM: Record<DepthUnit, number> = { nm: 1, 'Å': 0.1, 'µm': 1000 };

export interface MeasuredProfile {
  name: string;
  depthNm: number[];
  value: number[];
  unit: ValueUnit;
}

/** Reads two numeric columns (depth, value) from CSV/TSV/space-separated text; other lines are skipped. */
export function parseProfile(text: string, depthUnit: DepthUnit): { depthNm: number[]; value: number[] } | string {
  const rows: [number, number][] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.trim().split(/[,;\t ]+/).filter(Boolean);
    if (cells.length < 2) continue;
    const [d, v] = [Number(cells[0]), Number(cells[1])];
    if (Number.isFinite(d) && Number.isFinite(v)) rows.push([d * DEPTH_TO_NM[depthUnit], v]);
  }
  if (rows.length < 3) return 'Found fewer than 3 rows of two numbers (depth, value). Save the data as CSV or text with depth in the first column.';
  rows.sort((a, b) => a[0] - b[0]);
  return { depthNm: rows.map((r) => r[0]), value: rows.map((r) => r[1]) };
}

/** Linear interpolation of (xs, ys) at x; NaN outside the data. */
function interp(xs: number[], ys: number[], x: number): number {
  if (x < xs[0] || x > xs[xs.length - 1]) return NaN;
  let i = 1;
  while (i < xs.length - 1 && xs[i] < x) i++;
  const t = xs[i] === xs[i - 1] ? 0 : (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[i - 1] + t * (ys[i] - ys[i - 1]);
}

/** Trapezoid integrals of y and x·y. */
function moments(xs: number[], ys: number[]): { area: number; first: number } {
  let area = 0;
  let first = 0;
  for (let i = 1; i < xs.length; i++) {
    const dx = xs[i] - xs[i - 1];
    area += 0.5 * (ys[i] + ys[i - 1]) * dx;
    first += 0.5 * (xs[i] * ys[i] + xs[i - 1] * ys[i - 1]) * dx;
  }
  return { area, first };
}

const sci = (v: number) => {
  if (!Number.isFinite(v)) return '–';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  return `${m.toFixed(2)}×10${String(e).replace(/-/g, '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])}`;
};

/** "(1.47 ± 0.08)×10¹⁷": value and error sharing one power of ten. */
const sciPM = (v: number, e: number) => {
  if (!Number.isFinite(v) || !(e > 0)) return sci(v);
  const p = Math.floor(Math.log10(Math.abs(v)));
  const [m, me] = [v / 10 ** p, e / 10 ** p];
  const d = Math.min(4, Math.max(0, 1 - Math.floor(Math.log10(me))));
  return `(${m.toFixed(d)} ± ${me.toFixed(d)})×10${String(p).replace(/-/g, '⁻').replace(/[0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])}`;
};

/** "9.2 ± 0.5": the error to two significant figures at most, the value to the same decimals. */
const pm = (v: number, e: number) => {
  if (!(e > 0) || !Number.isFinite(e)) return formatNumber(v);
  const d = Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(e))));
  return `${v.toFixed(d)} ± ${e.toFixed(d)}`;
};

const r2 = (v: number) => formatNumber(Number(v.toPrecision(2)));

function parsePositive(s: string): number | null {
  const v = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(v) && v > 0 ? v : null;
}

export default function ConcentrationPanel({ tally, summary, config, ionSymbol, x, shown, formatX, depthUnit, running, onDownload }: Props) {
  const ids = { heading: useId(), dose: useId(), target: useId(), at: useId(), depth: useId(), unit: useId(), file: useId(), fDepth: useId(), fValue: useId() };
  const [dose, setDose] = useState('1e17');
  const [targetPct, setTargetPct] = useState('');
  const [where, setWhere] = useState<'peak' | 'depth'>('peak');
  const [atDepth, setAtDepth] = useState('');
  const [showUnit, setShowUnit] = useState<'at%' | 'cm3'>('at%');
  const [measured, setMeasured] = useState<MeasuredProfile | null>(null);
  const [fileDepthUnit, setFileDepthUnit] = useState<DepthUnit>('nm');
  const [fileValueUnit, setFileValueUnit] = useState<ValueUnit>('at%');
  const [fileText, setFileText] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const fluence = parsePositive(dose);
  const n = Math.max(1, tally.ions);
  const binCm = tally.binWidthNm * 1e-7;
  // Implanted atoms/cm³ per ion/cm² in each bin, and its statistical error (counts are ~Poisson).
  // Thin depth bins hold few ions each, so the profile is averaged over a window of about
  // half the straggling: that lowers the noise several-fold while changing the peak of a
  // Gaussian-like profile by only about 1%.
  const win = useMemo(() => {
    const w = Math.max(1, Math.round((0.5 * summary.straggleNm) / tally.binWidthNm));
    return w % 2 === 1 ? w : w + 1;
  }, [summary.straggleNm, tally.binWidthNm]);
  const { perFluence, perFluenceErr } = useMemo(() => {
    const h = Math.floor(win / 2);
    const k: number[] = [];
    const e: number[] = [];
    for (let i = 0; i < tally.rangeHist.length; i++) {
      const lo = Math.max(0, i - h);
      const hi = Math.min(tally.rangeHist.length - 1, i + h);
      let sum = 0;
      for (let j = lo; j <= hi; j++) sum += tally.rangeHist[j];
      const m = hi - lo + 1;
      k.push(sum / m / n / binCm);
      e.push(Math.sqrt(sum) / m / n / binCm);
    }
    return { perFluence: k, perFluenceErr: e };
  }, [tally, n, binCm, win]);
  const host = tally.atomsPerCm3;
  const peakBin = perFluence.reduce((best, v, i) => (v > perFluence[best] ? i : best), 0);

  const atPct = (k: number, i: number, phi: number) => {
    const c = phi * k;
    return (100 * c) / ((host[i] || Infinity) + c);
  };

  const profile = useMemo(() => {
    if (!fluence) return null;
    const conc = perFluence.map((k) => fluence * k);
    const pct = perFluence.map((k, i) => atPct(k, i, fluence));
    return { conc, pct };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perFluence, fluence, host]);

  // Dose needed for a target at.% at the peak or at a given depth: f = Φk/(n+Φk) → Φ = f·n / (k(1−f)).
  const target = parsePositive(targetPct);
  const depthNm = parsePositive(atDepth);
  const needBin = where === 'peak' ? peakBin : depthNm !== null ? Math.min(tally.depthBins - 1, Math.floor(depthNm / tally.binWidthNm)) : null;
  const needed = useMemo(() => {
    if (target === null || target >= 100 || needBin === null) return null;
    const k = perFluence[needBin];
    const f = target / 100;
    if (!(k > 0)) return { bin: needBin, dose: Infinity, err: 0 };
    const phi = (f * host[needBin]) / (k * (1 - f));
    return { bin: needBin, dose: phi, err: phi * (perFluenceErr[needBin] / k) };
  }, [target, needBin, perFluence, perFluenceErr, host]);

  // Sputtering: surface recession Y·Φ/n (full cascade only).
  const sputter = useMemo(() => {
    if (config.mode !== 'full' || !fluence) return null;
    const y = summary.sputterYield;
    const recessionNm = ((y * fluence) / (host[0] || Infinity)) * 1e7;
    return { y, recessionNm, fractionOfRange: summary.meanDepthNm > 0 ? recessionNm / summary.meanDepthNm : 0 };
  }, [config.mode, fluence, summary, host]);

  // Measured profile, converted to the chart's unit and compared.
  function loadMeasured(name: string, text: string, du: DepthUnit, vu: ValueUnit) {
    const p = parseProfile(text, du);
    if (typeof p === 'string') {
      setFileError(`${name}: ${p}`);
      setMeasured(null);
      return;
    }
    setFileError(null);
    setMeasured({ name, ...p, unit: vu });
  }

  const comparison = useMemo(() => {
    if (!measured || !profile) return null;
    const hostAt = (d: number) => host[Math.min(host.length - 1, Math.max(0, Math.floor(d / tally.binWidthNm)))] || host[0];
    // Measured values as atoms/cm³ (for areas) and in the chart's unit.
    const asCm3 = measured.value.map((v, i) => {
      if (measured.unit === 'cm3') return v;
      if (measured.unit === 'at%') {
        const f = Math.min(v, 99.9) / 100;
        return (f / (1 - f)) * hostAt(measured.depthNm[i]);
      }
      return v; // arbitrary units: scaled below
    });
    const simPeakConc = profile.conc[peakBin];
    const measPeak = Math.max(...asCm3);
    const scale = measured.unit === 'arb' && measPeak > 0 ? simPeakConc / measPeak : 1;
    const cm3 = asCm3.map((v) => v * scale);
    const inChart = showUnit === 'cm3' ? cm3 : cm3.map((c, i) => (100 * c) / (hostAt(measured.depthNm[i]) + c));
    const series = x.slice(0, shown).map((d) => interp(measured.depthNm, inChart, d));
    const m = moments(measured.depthNm, cm3);
    const measMean = m.area > 0 ? m.first / m.area : NaN;
    const measPeakDepth = measured.depthNm[cm3.indexOf(Math.max(...cm3))];
    const retained = measured.unit === 'arb' ? null : (m.area * 1e-7) / fluence!;
    return { series, measMean, measPeakDepth, retained, scaled: measured.unit === 'arb' };
  }, [measured, profile, peakBin, host, tally.binWidthNm, showUnit, x, shown, fluence]);

  const series: ChartSeries[] = [];
  if (profile) {
    series.push({
      key: 'sim',
      label: 'Simulated',
      colorVar: '--series-1',
      values: (showUnit === 'cm3' ? profile.conc : profile.pct).slice(0, shown),
    });
    if (comparison) series.push({ key: 'meas', label: `Measured${comparison.scaled ? ' (scaled to peak)' : ''}`, colorVar: '--series-2', dash: '6 4', values: comparison.series });
    if (target !== null && showUnit === 'at%') series.push({ key: 'target', label: `Target ${formatNumber(target)}%`, colorVar: '--series-3', dash: '2 3', values: x.slice(0, shown).map(() => target) });
  }

  function downloadCsv() {
    if (!profile || !fluence) return;
    const lines = [
      `# OPTI-TRIM implanted ${ionSymbol} concentration at ${fluence} ions/cm2 (as-implanted: no diffusion, sputter loss or swelling); ${tally.ions} ions; averaged over ${win} depth bins (${Number((win * tally.binWidthNm).toPrecision(4))} nm)`,
      'depth_nm,atoms_per_cm3,atoms_per_cm3_err,at_percent,host_atoms_per_cm3' + (comparison ? ',measured_in_chart_unit' : ''),
      ...x.map((d, i) =>
        [
          Number(d.toPrecision(6)),
          Number(profile.conc[i].toPrecision(6)),
          Number((fluence * perFluenceErr[i]).toPrecision(3)),
          Number(profile.pct[i].toPrecision(6)),
          Number(host[i].toPrecision(6)),
          ...(comparison ? [i < shown && Number.isFinite(comparison.series[i]) ? Number(comparison.series[i].toPrecision(6)) : ''] : []),
        ].join(','),
      ),
    ];
    onDownload(`opti-trim_${ionSymbol}_concentration.csv`, lines.join('\n') + '\n', 'text/csv;charset=utf-8');
  }

  const peakPct = profile ? profile.pct[peakBin] : 0;
  const peakErrPct = profile && fluence ? (peakPct * perFluenceErr[peakBin]) / (perFluence[peakBin] || Infinity) : 0;

  return (
    <section className="card conc-panel" aria-labelledby={ids.heading}>
      <div className="results-header">
        <LabelRow topic="concentration">
          <h3 id={ids.heading}>Implanted {ionSymbol} concentration at a dose</h3>
        </LabelRow>
        <button type="button" className="button-secondary" onClick={downloadCsv} disabled={!profile}>
          Concentration (CSV)
        </button>
      </div>

      <div className="conc-inputs">
        <div>
          <label htmlFor={ids.dose}>Dose (ions/cm²)</label>
          <input id={ids.dose} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} value={dose} onChange={(e) => setDose(e.target.value)} aria-invalid={!fluence} aria-describedby={`${ids.dose}-h`} />
          <p id={`${ids.dose}-h`} className={`hint${fluence ? '' : ' hint-error'}`}>{fluence ? 'Also called fluence. For example 1e17.' : 'Enter a positive number, such as 1e16 or 5e17.'}</p>
        </div>
        <div>
          <label htmlFor={ids.unit}>Show as</label>
          <select id={ids.unit} value={showUnit} onChange={(e) => setShowUnit(e.target.value as 'at%' | 'cm3')}>
            <option value="at%">Atomic percent (at.%)</option>
            <option value="cm3">Atoms per cm³</option>
          </select>
        </div>
      </div>

      {profile && (
        <dl className="tiles">
          <div className="tile">
            <dt>Peak concentration</dt>
            <dd>{pm(peakPct, peakErrPct)} at.%</dd>
            <dd className="tile-sub">{sci(profile.conc[peakBin])} atoms/cm³ at {formatNumber(x[peakBin])} nm</dd>
          </div>
          <div className="tile">
            <dt>Ions that stay in the target</dt>
            <dd>{formatNumber(summary.stoppedFraction * 100)}%</dd>
            <dd className="tile-sub">{sci(summary.stoppedFraction * fluence!)} ions/cm² implanted; the rest bounce back or pass through</dd>
          </div>
          {sputter && (
            <div className="tile">
              <dt>Surface worn away by sputtering</dt>
              <dd>{r2(sputter.recessionNm)} nm</dd>
              <dd className="tile-sub">{r2(sputter.y)} atoms per ion × dose; {r2(sputter.fractionOfRange * 100)}% of the mean depth</dd>
            </div>
          )}
        </dl>
      )}
      {sputter && sputter.fractionOfRange > 0.1 && (
        <p className="hint hint-warning" role="note">
          ⚠ At this dose sputtering removes about {r2(sputter.recessionNm)} nm of surface, {r2(sputter.fractionOfRange * 100)}% of the mean depth. Some of
          the implanted ions are sputtered away again, so the real profile will be shallower and lower than shown, and the concentration levels off instead of
          growing with dose.
        </p>
      )}
      {!sputter && profile && config.mode !== 'full' && <p className="hint">Sputtering isn’t simulated in Quick mode. For high doses, run Full cascade to see how much surface is worn away.</p>}

      {profile && (
        <LineChart
          title={`${ionSymbol} concentration at ${sci(fluence!)} ions/cm²`}
          description={`Implanted ${ionSymbol} concentration against depth at the chosen dose${comparison ? ', with the measured profile' : ''}${target !== null ? ' and the target concentration' : ''}.`}
          x={x.slice(0, shown)}
          xLabel={`Depth (${depthUnit})`}
          formatX={formatX}
          yLabel={showUnit === 'cm3' ? 'Atoms per cm³' : 'at.%'}
          series={series}
          xScale="linear"
          yScale="linear"
          dataTable
          stale={running}
        />
      )}

      <fieldset className="conc-target">
        <legend>Dose needed for a concentration</legend>
        <div className="conc-inputs">
          <div>
            <label htmlFor={ids.target}>Target concentration (at.% {ionSymbol})</label>
            <input id={ids.target} type="text" inputMode="decimal" autoComplete="off" placeholder="e.g. 13" value={targetPct} onChange={(e) => setTargetPct(e.target.value)} />
          </div>
          <div>
            <label htmlFor={ids.at}>Where</label>
            <select id={ids.at} value={where} onChange={(e) => setWhere(e.target.value as 'peak' | 'depth')}>
              <option value="peak">At the peak</option>
              <option value="depth">At a depth</option>
            </select>
          </div>
          {where === 'depth' && (
            <div>
              <label htmlFor={ids.depth}>Depth (nm)</label>
              <input id={ids.depth} type="text" inputMode="decimal" autoComplete="off" value={atDepth} onChange={(e) => setAtDepth(e.target.value)} />
            </div>
          )}
        </div>
        <p className="hint" aria-live="polite">
          {needed === null
            ? 'Enter a concentration below 100% to see the dose that reaches it.'
            : !Number.isFinite(needed.dose)
              ? `No ions stop at ${formatNumber(x[needed.bin])} nm in this simulation, so no dose reaches it there.`
              : `About ${sciPM(needed.dose, needed.err)} ions/cm² gives ${formatNumber(target!)} at.% ${ionSymbol} at ${formatNumber(x[needed.bin])} nm (as-implanted).`}
        </p>
      </fieldset>

      <fieldset className="conc-measured">
        <legend>Compare with a measured profile</legend>
        <p className="hint">
          A text or CSV file with depth in the first column and concentration in the second (for example exported from SIMS, XPS or RBS analysis). Other lines,
          such as headers, are skipped.
        </p>
        <div className="conc-inputs">
          <div>
            <label htmlFor={ids.fDepth}>Depth column unit</label>
            <select
              id={ids.fDepth}
              value={fileDepthUnit}
              onChange={(e) => {
                const u = e.target.value as DepthUnit;
                setFileDepthUnit(u);
                if (fileText) loadMeasured(fileText.name, fileText.text, u, fileValueUnit);
              }}
            >
              <option value="nm">nm</option>
              <option value="Å">Å</option>
              <option value="µm">µm</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.fValue}>Concentration column unit</label>
            <select
              id={ids.fValue}
              value={fileValueUnit}
              onChange={(e) => {
                const u = e.target.value as ValueUnit;
                setFileValueUnit(u);
                if (fileText) loadMeasured(fileText.name, fileText.text, fileDepthUnit, u);
              }}
            >
              <option value="at%">at.%</option>
              <option value="cm3">atoms/cm³</option>
              <option value="arb">Counts or other (scale to the peak)</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.file}>File</label>
            <input
              id={ids.file}
              type="file"
              accept=".csv,.txt,.tsv,.dat,text/plain,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const text = await f.text();
                setFileText({ name: f.name, text });
                loadMeasured(f.name, text, fileDepthUnit, fileValueUnit);
              }}
            />
          </div>
        </div>
        {fileError && (
          <p className="error" role="alert">
            <span aria-hidden="true">⚠ </span>
            {fileError}
          </p>
        )}
        {measured && comparison && (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Simulated and measured profiles compared">
            <table className="conc-compare">
              <caption>
                {measured.name}: {measured.depthNm.length} points, {formatNumber(measured.depthNm[0])}–{formatNumber(measured.depthNm[measured.depthNm.length - 1])} nm
              </caption>
              <thead>
                <tr>
                  <th scope="col">Quantity</th>
                  <th scope="col">Simulated</th>
                  <th scope="col">Measured</th>
                  <th scope="col">Difference</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Mean depth (nm)</th>
                  <td>{formatNumber(summary.meanDepthNm)} ± {formatNumber(Number(summary.errors.meanDepthNm.toPrecision(2)))}</td>
                  <td>{formatNumber(comparison.measMean)}</td>
                  <td>{r2(((comparison.measMean - summary.meanDepthNm) / summary.meanDepthNm) * 100)}%</td>
                </tr>
                <tr>
                  <th scope="row">Peak depth (nm)</th>
                  <td>{formatNumber(x[peakBin])}</td>
                  <td>{formatNumber(comparison.measPeakDepth)}</td>
                  <td>{formatNumber(comparison.measPeakDepth - x[peakBin])} nm</td>
                </tr>
                {comparison.retained !== null && (
                  <tr>
                    <th scope="row">Dose found in the measurement</th>
                    <td>{formatNumber(summary.stoppedFraction * 100)}% of the dose</td>
                    <td>{formatNumber(comparison.retained * 100)}% of the dose</td>
                    <td>{r2((comparison.retained - summary.stoppedFraction) * 100)} points</td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
            <p className="hint">
              The measured mean depth only covers the measured depth range. A deeper or broader measured profile usually means the implanted atoms moved after
              stopping (diffusion, for example during annealing); less dose found than implanted can mean loss by sputtering or out-diffusion. Measurement depth
              scales also have their own uncertainty.
              {comparison.scaled && ' The measured values were scaled so their peak matches the simulated peak, so only the shape can be compared.'}
            </p>
            <button type="button" className="button-link" onClick={() => { setMeasured(null); setFileText(null); }}>
              Remove measured profile
            </button>
          </>
        )}
      </fieldset>
      <p className="hint">
        {win > 1 && `The simulated profile is averaged over ${formatNumber(win * tally.binWidthNm)} nm (about half the straggling) to reduce noise; run more ions for a finer profile. `}
        As-implanted estimate: every ion stays where it stopped. It doesn’t include diffusion, chemical reactions, sputter loss (see above) or the target
        swelling as atoms are added. The ± values are statistical; the stopping powers behind the depth add a few percent.
      </p>
    </section>
  );
}
