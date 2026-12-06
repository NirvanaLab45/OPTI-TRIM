import { useId } from 'react';
import type { MergedResult } from '../engine/protocol';
import { formatEnergy, formatNumber, toKeV, type EnergyUnitId } from '../units';
import { LabelRow } from './Help';
import LineChart from './LineChart';

/** One finished energy of an energy sweep. */
export interface SweepRow {
  energyKeV: number;
  seconds: number;
  /** True when auto-stop reached its target (false: hit the maximum, or auto-stop off). */
  reachedTarget: boolean;
  data: MergedResult;
}

export const MAX_SWEEP_ENERGIES = 40;

/**
 * Parses an energy list such as "10, 20, 30" or "10-90 by 10" (or a mix) in
 * the given unit. Returns energies in keV, sorted and without repeats, or an
 * error message.
 */
export function parseEnergyList(text: string, unit: EnergyUnitId): number[] | string {
  const out: number[] = [];
  for (const raw of text.split(/[,;\n]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d*\.?\d+(?:e[+-]?\d+)?)\s*(?:-|–|to)\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(?:by|step)\s*(\d*\.?\d+(?:e[+-]?\d+)?)$/i);
    if (range) {
      const [a, b, step] = [Number(range[1]), Number(range[2]), Number(range[3])];
      if (!(step > 0) || !(b >= a)) return `"${part}": write ranges as low-high by step, for example 10-90 by 10.`;
      const n = Math.floor((b - a) / step + 1e-9);
      if (n + 1 > MAX_SWEEP_ENERGIES) return `"${part}" gives more than ${MAX_SWEEP_ENERGIES} energies; use a bigger step.`;
      for (let i = 0; i <= n; i++) out.push(Number((a + i * step).toPrecision(12)));
      continue;
    }
    const v = Number(part);
    if (!Number.isFinite(v) || v <= 0) return `"${part}" isn't an energy. Use numbers separated by commas, such as 10, 20, 50, or a range such as 10-90 by 10.`;
    out.push(v);
  }
  const keV = [...new Set(out)].sort((a, b) => a - b).map((v) => toKeV(v, unit));
  if (keV.length < 2) return 'List at least two energies for a sweep.';
  if (keV.length > MAX_SWEEP_ENERGIES) return `At most ${MAX_SWEEP_ENERGIES} energies per sweep.`;
  return keV;
}

/** "113.1 ± 1.1" with the value rounded to the uncertainty's two significant figures. */
function pm(v: number, e: number, scale = 1): string {
  v *= scale;
  e *= scale;
  if (!(e > 0) || !Number.isFinite(e)) return formatNumber(v);
  const d = Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(e))));
  const f = (x: number) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  return `${f(v)} ± ${f(e)}`;
}

interface Props {
  rows: SweepRow[];
  /** Energies still to run (empty when done). */
  pending: number[];
  full: boolean;
  running: boolean;
  /** Which row's full results are shown below (index), if any. */
  shown: number | null;
  onShow: (index: number) => void;
  onDownload: () => void;
}

export default function SweepResults({ rows, pending, full, running, shown, onShow, onDownload }: Props) {
  const headingId = useId();
  const x = rows.map((r) => r.energyKeV);
  const s = rows.map((r) => r.data.summary);
  const leaves = s.some((v) => v.transmitFraction >= 0.01);
  return (
    <section className="card sweep-panel" aria-labelledby={headingId}>
      <div className="results-header">
        <LabelRow topic="sweep">
          <h3 id={headingId}>Energy sweep</h3>
        </LabelRow>
        <button type="button" className="button-secondary" onClick={onDownload} disabled={rows.length === 0}>
          Sweep table (CSV)
        </button>
      </div>
      <p className="hint">
        {rows.length} of {rows.length + pending.length} energies done
        {pending.length > 0 && `; next: ${pending.slice(0, 4).map((e) => formatEnergy(e)).join(', ')}${pending.length > 4 ? ', …' : ''}`}. Values are ± one standard error.
      </p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Energy sweep results table">
        <table className={running ? "sweep-table stale" : "sweep-table"}>
          <thead>
            <tr>
              <th scope="col">Energy</th>
              <th scope="col">Ions</th>
              <th scope="col">Mean depth (nm)</th>
              <th scope="col">Straggling (nm)</th>
              <th scope="col">Stopped (%)</th>
              <th scope="col">Back&shy;scattered (%)</th>
              <th scope="col">Through (%)</th>
              <th scope="col">Vacancies per ion</th>
              {full && <th scope="col">Sputtered per ion</th>}
              <th scope="col">Time</th>
              <th scope="col"><span className="visually-hidden">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const v = r.data.summary;
              const e = v.errors;
              return (
                <tr key={r.energyKeV} aria-current={shown === i ? 'true' : undefined}>
                  <th scope="row">{formatEnergy(r.energyKeV)}</th>
                  <td>{r.data.tally.ions.toLocaleString()}{!r.reachedTarget && <span title="Stopped at the maximum number of ions before reaching the precision target"> *</span>}</td>
                  <td>{v.stoppedFraction > 0 ? pm(v.meanDepthNm, e.meanDepthNm) : '–'}</td>
                  <td>{v.stoppedFraction > 0 ? pm(v.straggleNm, e.straggleNm) : '–'}</td>
                  <td>{pm(v.stoppedFraction, e.stoppedFraction, 100)}</td>
                  <td>{pm(v.backscatterFraction, e.backscatterFraction, 100)}</td>
                  <td>{pm(v.transmitFraction, e.transmitFraction, 100)}</td>
                  <td>{pm(v.vacanciesPerIon, e.vacanciesPerIon)}</td>
                  {full && <td>{pm(v.sputterYield, e.sputterYield)}</td>}
                  <td>{r.seconds.toFixed(1)} s</td>
                  <td>
                    <button type="button" className="button-link" onClick={() => onShow(i)} disabled={running} aria-label={`Show all results for ${formatEnergy(r.energyKeV)}`}>
                      {shown === i ? 'Shown below' : 'Show'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.some((r) => !r.reachedTarget) && <p className="hint">* Stopped at the maximum number of ions, before reaching the precision target.</p>}
      {leaves && (
        <p className="hint">
          At some energies over 1% of the ions pass right through the target. That is real if the target is a film of this thickness; to follow them
          further, add the material underneath as another layer.
        </p>
      )}
      {rows.length >= 2 && (
        <div className="sweep-charts">
          <LineChart
            title="Depth against energy"
            description="Mean depth of stopped ions and depth straggling against ion energy."
            x={x}
            xLabel="Energy (keV)"
            formatX={(v) => formatNumber(v)}
            yLabel="Depth (nm)"
            series={[
              { key: 'mean', label: 'Mean depth', colorVar: '--series-1', values: s.map((v) => v.meanDepthNm) },
              { key: 'straggle', label: 'Straggling', colorVar: '--series-2', dash: '6 4', values: s.map((v) => v.straggleNm) },
              { key: 'lateral', label: 'Lateral spread', colorVar: '--series-3', dash: '2 3', values: s.map((v) => v.lateralStraggleNm) },
            ]}
            xScale="linear"
            yScale="linear"
            dataTable
            stale={running}
          />
          <LineChart
            title={full ? 'Damage and sputtering against energy' : 'Damage against energy'}
            description="Vacancies per ion against ion energy."
            x={x}
            xLabel="Energy (keV)"
            formatX={(v) => formatNumber(v)}
            yLabel={full ? 'Atoms per ion' : 'Vacancies per ion'}
            series={[
              { key: 'vac', label: 'Vacancies per ion', colorVar: '--series-1', values: s.map((v) => v.vacanciesPerIon) },
              ...(full ? [{ key: 'sput', label: 'Sputtered per ion', colorVar: '--series-2', dash: '6 4', values: s.map((v) => v.sputterYield) }] : []),
            ]}
            xScale="linear"
            yScale="linear"
            dataTable
            stale={running}
          />
          <LineChart
            title="Where the ions end up against energy"
            description="Percent of ions stopped in the target, backscattered and transmitted, against ion energy."
            x={x}
            xLabel="Energy (keV)"
            formatX={(v) => formatNumber(v)}
            yLabel="Ions (%)"
            series={[
              { key: 'stopped', label: 'Stopped', colorVar: '--series-1', values: s.map((v) => v.stoppedFraction * 100) },
              { key: 'back', label: 'Backscattered', colorVar: '--series-2', dash: '6 4', values: s.map((v) => v.backscatterFraction * 100) },
              { key: 'through', label: 'Through', colorVar: '--series-3', dash: '2 3', values: s.map((v) => v.transmitFraction * 100) },
            ]}
            xScale="linear"
            yScale="linear"
            dataTable
            stale={running}
          />
        </div>
      )}
    </section>
  );
}

/** The sweep table as CSV, values with their standard errors in separate columns. */
export function sweepCsv(rows: SweepRow[], full: boolean, describe: string): string {
  const head = [
    `# OPTI-TRIM energy sweep: ${describe}`,
    '# Uncertainties are one standard error (statistical only).',
    [
      'energy_keV', 'ions', 'reached_precision_target', 'time_s',
      'mean_depth_nm', 'mean_depth_err_nm', 'straggling_nm', 'straggling_err_nm', 'lateral_spread_nm', 'lateral_spread_err_nm',
      'stopped_fraction', 'stopped_err', 'backscattered_fraction', 'backscattered_err', 'transmitted_fraction', 'transmitted_err',
      'vacancies_per_ion', 'vacancies_err', 'nrt_displacements_per_ion', 'nrt_err', 'damage_energy_per_ion_eV', 'damage_energy_err_eV',
      ...(full ? ['sputtered_per_ion', 'sputtered_err'] : []),
    ].join(','),
  ];
  const g = (v: number) => Number(v.toPrecision(6));
  const lines = rows.map((r) => {
    const v = r.data.summary;
    const e = v.errors;
    return [
      g(r.energyKeV), r.data.tally.ions, r.reachedTarget, g(r.seconds),
      g(v.meanDepthNm), g(e.meanDepthNm), g(v.straggleNm), g(e.straggleNm), g(v.lateralStraggleNm), g(e.lateralStraggleNm),
      g(v.stoppedFraction), g(e.stoppedFraction), g(v.backscatterFraction), g(e.backscatterFraction), g(v.transmitFraction), g(e.transmitFraction),
      g(v.vacanciesPerIon), g(e.vacanciesPerIon), g(v.nrtDisplacementsPerIon), g(e.nrtDisplacementsPerIon), g(v.damageEnergyPerIon), g(e.damageEnergyPerIon),
      ...(full ? [g(v.sputterYield), g(e.sputterYield)] : []),
    ].join(',');
  });
  return [...head, ...lines].join('\n') + '\n';
}
