/**
 * Plain-text and CSV reports of a run, shared by the results page, downloads
 * and the project folder.
 */
import { callEngine } from './engine/client';
import type { ElementInfo, MergedResult, SimConfig, Summary, Tally } from './engine/protocol';
import { relativeError } from './engine/runner';
import { formatEnergy, formatNumber } from './units';
import { sweepCsv } from './components/SweepResults';
import { projectFile, safeName, type SavedRun } from './storage';

/** Length in nm → "850 nm", "16.2 µm", "1.2 mm". */
export function formatLength(nm: number): string {
  if (!Number.isFinite(nm)) return '–';
  if (Math.abs(nm) < 1000) return `${formatNumber(nm)} nm`;
  if (Math.abs(nm) < 1e6) return `${formatNumber(nm / 1000)} µm`;
  return `${formatNumber(nm / 1e6)} mm`;
}

export const percent = (x: number) => `${formatNumber(x * 100)}%`;

/** An uncertainty to two significant figures. */
export const err2 = (e: number) => formatNumber(Number(e.toPrecision(2)));

/** "113.1 ± 1.1": the uncertainty to two significant figures and the value to the same decimal place. */
export function pm(v: number, e: number): string {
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

export const numberPM = (v: number, e: number) => pm(v, e);
export const percentPM = (v: number, e: number) => (e > 0 ? `${pm(v * 100, e * 100)}%` : percent(v));


/** The headline result in a few plain sentences. */
export function plainSummary(cfg: SimConfig, s: Summary, t: Tally, ionName: string): string {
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


/** "N 90 keV into Sm2Fe17 200 nm, quick (NRT)". */
export function describeConfig(c: SimConfig, elements: ElementInfo[]): string {
  const ion = elements.find((e) => e.z === c.ionZ)?.symbol ?? `Z=${c.ionZ}`;
  const angle = c.angleDeg ? ` at ${formatNumber(c.angleDeg)}°` : '';
  return `${ion} ${formatEnergy(c.energyKeV)}${angle} into ${c.layers.map((l) => `${l.formula} ${formatLength(l.thicknessNm)}`).join(' / ')}, ${c.mode === 'full' ? 'full cascade' : 'quick (NRT)'}`;
}

/** Depth profiles per incident ion per nm, plus dpa at the given fluence (if valid). */
export function depthCsv(c: SimConfig, tally: Tally, fluence: number | null): string {
  const n = Math.max(1, tally.ions);
  const w = tally.binWidthNm;
  const binCm = w * 1e-7;
  const hasDpa = fluence !== null && fluence > 0;
  const toDpa = (v: number, i: number) => ((v / n / binCm) * fluence!) / (tally.atomsPerCm3[i] || Infinity);
  const header = [
    `# OPTI-TRIM simulation depth profiles, ${tally.ions} ions, ${c.mode === 'full' ? 'full cascade' : 'quick (NRT)'} mode, seed ${c.seed}`,
    `# Ion Z=${c.ionZ}, ${c.energyKeV} keV, ${c.angleDeg} degrees; layers: ${c.layers.map((l) => `${l.formula} ${l.thicknessNm} nm`).join(' / ')}`,
    `# Columns 2 onward up to damage_energy_eV: per incident ion per nm of depth.`,
    `# NRT/arc displacements and damage energy count primary knock-on atoms (the ion's displacing collisions).`,
    hasDpa ? `# dpa columns at fluence ${fluence} ions/cm2${tally.arcAvailable ? '' : '; arc-dpa not available for this target'}` : `# dpa columns omitted: no valid fluence entered`,
    [
      'depth_nm', 'ions_stopped', ...tally.species.map((s) => `vacancies_${s}`), 'replacements', 'interstitials', 'ionization_eV', 'phonons_eV',
      'nrt_displacements', 'arc_displacements', 'damage_energy_eV',
      ...(hasDpa ? ['nrt_dpa', 'arc_dpa'] : []),
    ].join(','),
  ];
  const rows = Array.from({ length: tally.depthBins }, (_, i) => {
    const d = (i + 0.5) * w;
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
    const dpaCols = hasDpa
      ? [Number(toDpa(tally.nrtDisplacements[i], i).toPrecision(6)), tally.arcAvailable ? Number(toDpa(tally.arcDisplacements[i], i).toPrecision(6)) : '']
      : [];
    return [Number(d.toPrecision(6)), ...perIonNm, ...dpaCols].join(',');
  });
  return [...header, ...rows].join('\n') + '\n';
}

/** A readable summary of one run, for summary.txt. */
export function summaryText(name: string, c: SimConfig, data: MergedResult, elements: ElementInfo[], status: string, seconds: number): string {
  const s: Summary = data.summary;
  const t = data.tally;
  const e = s.errors;
  const ionName = elements.find((x) => x.z === c.ionZ)?.name ?? 'ion';
  const lines = [
    `OPTI-TRIM run: ${name}`,
    `Saved ${new Date().toLocaleString()}`,
    ``,
    `Setup:   ${describeConfig(c, elements)}`,
    `Ion:     Z=${c.ionZ}${c.ionMass ? `, mass ${c.ionMass} u` : ''}, ${c.energyKeV} keV, ${c.angleDeg}° from the surface normal`,
    ...c.layers.map((l, i) => `Layer ${i + 1}: ${l.name && l.name !== l.formula ? `${l.name} (${l.formula})` : l.formula}, ${l.thicknessNm} nm, ${l.density ? `density ${l.density} g/cm³` : 'default density'}`),
    `Ions:    ${t.ions.toLocaleString()} (${status}), seed ${c.seed}, ${formatNumber(seconds)} s`,
    ``,
    plainSummary(c, s, t, ionName),
    ``,
    `Results (± = one statistical standard error):`,
    `  Mean depth (projected range)  ${lengthPM(s.meanDepthNm, e.meanDepthNm)}`,
    `  Straggling                    ${lengthPM(s.straggleNm, e.straggleNm)}`,
    `  Lateral spread                ${lengthPM(s.lateralStraggleNm, e.lateralStraggleNm)}`,
    `  Stopped in target             ${percentPM(s.stoppedFraction, e.stoppedFraction)}`,
    `  Backscattered                 ${percentPM(s.backscatterFraction, e.backscatterFraction)}`,
    `  Transmitted                   ${percentPM(s.transmitFraction, e.transmitFraction)}`,
    `  Vacancies per ion             ${numberPM(s.vacanciesPerIon, e.vacanciesPerIon)} (${c.mode === 'full' ? 'full cascade' : 'NRT estimate'})`,
    `  NRT displacements per ion     ${numberPM(s.nrtDisplacementsPerIon, e.nrtDisplacementsPerIon)}`,
    ...(c.mode === 'full' ? [`  Sputtered atoms per ion       ${numberPM(s.sputterYield, e.sputterYield)}`] : []),
    `  Energy to electrons           ${percent(s.energy.ionizationIon + s.energy.ionizationRecoil)}`,
    `  Energy to atomic motion       ${percent(s.energy.phononIon + s.energy.phononRecoil)}`,
    ``,
    `Files in this folder: project.optitrim.json (open it in OPTI-TRIM to see everything again or to continue the run),`,
    `depth_profiles.csv (for a spreadsheet), TRIM.IN (the settings, for SRIM), and SRIM-format/ (RANGE.txt, VACANCY.txt and the rest, in SRIM's layout).`,
  ];
  return lines.join('\n') + '\n';
}

/** Date and time for folder names: "2026-12-06 21.05". */
export function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

/** The files written to a run's folder: [relative path, contents]. */
export async function runFolderFiles(run: SavedRun, elements: ElementInfo[], appVersion: string): Promise<[string, string][]> {
  const fluence = Number(run.inputs.fluence);
  const fl = Number.isFinite(fluence) && fluence > 0 ? fluence : null;
  const files: [string, string][] = [['project.optitrim.json', projectFile(run, appVersion)]];
  const one = async (prefix: string, c: SimConfig, data: MergedResult, status: string, seconds: number) => {
    files.push([`${prefix}summary.txt`, summaryText(run.name, c, data, elements, status, seconds)]);
    files.push([`${prefix}depth_profiles.csv`, depthCsv(c, data.tally, fl)]);
    files.push([`${prefix}TRIM.IN`, await callEngine('writeTrimIn', c, data.tally.ions)]);
    for (const [name, text] of await callEngine('srimOutputs', c, data.tally)) files.push([`${prefix}SRIM-format/${name}`, text]);
  };
  if (run.kind === 'single' && run.config && run.result) {
    await one('', run.config, run.result, run.status, run.seconds);
  } else if (run.sweep) {
    const b = run.sweep.base;
    files.push(['energy_sweep.csv', sweepCsv(run.sweep.rows, b.mode === 'full', describeConfig(b, elements) + `, seed ${b.seed}`)]);
    for (const r of run.sweep.rows) {
      await one(`${safeName(formatEnergy(r.energyKeV))}/`, { ...b, energyKeV: r.energyKeV }, r.data, r.reachedTarget ? 'finished, precise enough' : 'finished', r.seconds);
    }
  }
  return files;
}
