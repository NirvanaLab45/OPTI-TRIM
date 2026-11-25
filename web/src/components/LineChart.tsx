import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatNumber, superscript } from '../units';
import { linearTicks, niceMax } from './ticks';

export interface ChartSeries {
  key: string;
  label: string;
  /** CSS custom property holding the series color, e.g. "--series-1". */
  colorVar: string;
  /** SVG stroke-dasharray; secondary encoding so color never carries identity alone. */
  dash?: string;
  values: number[];
}

interface Props {
  title: string;
  /** One-sentence summary for screen readers. */
  description: string;
  x: number[];
  xLabel: string;
  formatX: (v: number) => string;
  yLabel: string;
  series: ChartSeries[];
  /** Dim the chart while new data is being computed. */
  stale?: boolean;
  /** Axis scales; log by default. Linear y starts at zero. */
  xScale?: 'log' | 'linear';
  yScale?: 'log' | 'linear';
  /** Adds a collapsible data table under the chart (for charts without a table elsewhere). */
  dataTable?: boolean;
}

type Scale = 'log' | 'linear';

const HEIGHT = 300;
const MARGIN = { top: 12, bottom: 44, left: 64 };
const LABEL_SPACE = 92; // right margin for direct labels on wide charts

/** Log-scale ticks: decades, plus 2× and 5× when the span is under two decades. */
function logTicks(lo: number, hi: number): { major: number[]; minor: number[] } {
  const major: number[] = [];
  const minor: number[] = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
    const d = 10 ** k;
    if (d >= lo * 0.999 && d <= hi * 1.001) major.push(d);
    for (const m of [2, 3, 4, 5, 6, 7, 8, 9]) {
      const v = m * d;
      if (v > lo && v < hi) minor.push(v);
    }
  }
  if (major.length < 2) {
    for (const v of minor.filter((v) => [2, 5].includes(Math.round(v / 10 ** Math.floor(Math.log10(v)))))) major.push(v);
    major.sort((a, b) => a - b);
  }
  return { major, minor: minor.filter((v) => !major.includes(v)) };
}

function decadeLabel(v: number): string {
  const k = Math.log10(v);
  if (Number.isInteger(k) && (k < -3 || k > 5)) return `10${superscript(k)}`;
  return formatNumber(v);
}

export default function LineChart({ title, description, x, xLabel, formatX, yLabel, series, stale, xScale = 'log', yScale = 'log', dataTable = false }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setActive(null), [x]);

  const wide = width >= 560;
  const right = wide ? LABEL_SPACE : 16;
  const plotW = width - MARGIN.left - right;
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;

  const geom = useMemo(() => {
    const xs = x.filter((v) => (xScale === 'log' ? v > 0 : Number.isFinite(v)));
    const ys = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v) && (yScale === 'log' ? v > 0 : v >= 0));
    if (xs.length < 2 || ys.length === 0) return null;
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    let y0: number;
    let y1: number;
    if (yScale === 'log') {
      y0 = 10 ** Math.floor(Math.log10(Math.min(...ys)));
      y1 = 10 ** Math.ceil(Math.log10(Math.max(...ys)));
      if (y1 / y0 < 10) y0 = y1 / 10;
      // Keep the chart readable when one series is many decades below the others.
      y0 = Math.max(y0, y1 / 1e8);
    } else {
      y0 = 0;
      y1 = niceMax(Math.max(...ys));
    }
    const t = (v: number, s: Scale) => (s === 'log' ? Math.log10(v) : v);
    const sx = (v: number) => MARGIN.left + ((t(v, xScale) - t(x0, xScale)) / (t(x1, xScale) - t(x0, xScale))) * plotW;
    const sy = (v: number) => MARGIN.top + plotH - ((t(v, yScale) - t(y0, yScale)) / (t(y1, yScale) - t(y0, yScale))) * plotH;
    const visible = (v: number) => Number.isFinite(v) && (yScale === 'log' ? v >= y0 : true);
    const paths = series.map((s) => {
      let d = '';
      let pen = false;
      s.values.forEach((v, i) => {
        if (visible(v)) {
          d += `${pen ? 'L' : 'M'}${sx(x[i]).toFixed(1)},${sy(v).toFixed(1)}`;
          pen = true;
        } else {
          pen = false;
        }
      });
      return d;
    });
    // Direct labels at each line's right end, nudged apart vertically.
    const labels = series
      .map((s, i) => {
        // Log: the line's right end. Linear profiles: the last nonzero point.
        const last = [...s.values.keys()].reverse().find((j) => visible(s.values[j]) && (yScale === 'log' || s.values[j] > 0));
        return last === undefined ? null : { i, y: sy(s.values[last]), x: sx(x[last]) };
      })
      .filter((l): l is { i: number; y: number; x: number } => l !== null)
      .sort((a, b) => a.y - b.y);
    for (let k = 1; k < labels.length; k++) labels[k].y = Math.max(labels[k].y, labels[k - 1].y + 15);
    const ticks = (lo: number, hi: number, s: Scale) => (s === 'log' ? logTicks(lo, hi) : { major: linearTicks(lo, hi), minor: [] });
    return { sx, sy, paths, labels, visible, xt: ticks(x0, x1, xScale), yt: ticks(y0, y1, yScale) };
  }, [x, series, plotW, plotH, xScale, yScale]);

  if (!geom) return null;
  const { sx, sy, paths, labels, xt, yt, visible } = geom;
  const yTickLabel = (v: number) => (yScale === 'log' ? decadeLabel(v) : formatNumber(v));

  function nearestIndex(px: number): number {
    let best = 0;
    let bestD = Infinity;
    x.forEach((v, i) => {
      const d = Math.abs(sx(v) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  function onPointerMove(e: PointerEvent<SVGRectElement>) {
    const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    setKeyboard(false);
    setActive(nearestIndex(e.clientX - rect.left));
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const last = x.length - 1;
    const cur = active ?? 0;
    const step = e.shiftKey ? 10 : 1;
    const next =
      e.key === 'ArrowRight' ? Math.min(last, cur + step)
      : e.key === 'ArrowLeft' ? Math.max(0, cur - step)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    setKeyboard(true);
    setActive(next);
  }

  const activeX = active !== null ? sx(x[active]) : 0;
  const readout =
    active !== null
      ? `${formatX(x[active])}: ` + series.map((s) => `${s.label} ${formatNumber(s.values[active])}`).join(', ')
      : '';

  return (
    <figure className={`chart${stale ? ' chart-stale' : ''}`}>
      <figcaption>
        <span id={titleId} className="chart-title">{title}</span>
        <ul className="chart-legend" aria-hidden="true">
          {series.map((s) => (
            <li key={s.key}>
              <svg width="24" height="10" className="legend-key">
                <line x1="1" x2="23" y1="5" y2="5" style={{ stroke: `var(${s.colorVar})` }} strokeDasharray={s.dash} />
              </svg>
              {s.label}
            </li>
          ))}
        </ul>
      </figcaption>
      <div
        ref={wrapRef}
        className="chart-body"
        tabIndex={0}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={onKeyDown}
        onFocus={() => {
          setKeyboard(true);
          setActive((a) => a ?? 0);
        }}
        onBlur={() => {
          setKeyboard(false);
          setActive(null);
        }}
      >
        <p id={descId} className="visually-hidden">
          {description} Use the left and right arrow keys to read values; hold Shift to move faster.
          {dataTable ? ' The values are also in the data table after the chart.' : ' The same values are in the table below.'}
        </p>
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {/* Grid */}
          {yt.minor.map((v) => (
            <line key={`ym${v}`} className="grid-minor" x1={MARGIN.left} x2={width - right} y1={sy(v)} y2={sy(v)} />
          ))}
          {yt.major.map((v) => (
            <line key={`y${v}`} className="grid" x1={MARGIN.left} x2={width - right} y1={sy(v)} y2={sy(v)} />
          ))}
          {xt.major.map((v) => (
            <line key={`x${v}`} className="grid" x1={sx(v)} x2={sx(v)} y1={MARGIN.top} y2={MARGIN.top + plotH} />
          ))}
          <line className="axis" x1={MARGIN.left} x2={width - right} y1={MARGIN.top + plotH} y2={MARGIN.top + plotH} />
          {/* Tick labels */}
          {yt.major.map((v) => (
            <text key={`yl${v}`} className="tick" x={MARGIN.left - 8} y={sy(v)} dy="0.32em" textAnchor="end">
              {yTickLabel(v)}
            </text>
          ))}
          {xt.major.map((v) => (
            <text key={`xl${v}`} className="tick" x={sx(v)} y={MARGIN.top + plotH + 18} textAnchor="middle">
              {formatX(v)}
            </text>
          ))}
          <text className="axis-label" x={MARGIN.left + plotW / 2} y={HEIGHT - 6} textAnchor="middle">
            {xLabel}
          </text>
          <text className="axis-label" transform={`translate(14 ${MARGIN.top + plotH / 2}) rotate(-90)`} textAnchor="middle">
            {yLabel}
          </text>
          {/* Lines, drawn last-to-first so the first series stays on top where lines overlap */}
          {paths
            .map((d, i) => (
              <path key={series[i].key} d={d} className="series-line" style={{ stroke: `var(${series[i].colorVar})` }} strokeDasharray={series[i].dash} />
            ))
            .reverse()}
          {/* Direct labels */}
          {wide &&
            labels.map((l) => (
              <text key={series[l.i].key} className="direct-label" x={l.x + 8} y={l.y} dy="0.32em">
                {series[l.i].label}
              </text>
            ))}
          {/* Crosshair */}
          {active !== null && (
            <g>
              <line className="crosshair" x1={activeX} x2={activeX} y1={MARGIN.top} y2={MARGIN.top + plotH} />
              {series.map((s) =>
                visible(s.values[active]) ? (
                  <circle key={s.key} className="crosshair-dot" cx={activeX} cy={sy(s.values[active])} r={4} style={{ fill: `var(${s.colorVar})` }} />
                ) : null,
              )}
            </g>
          )}
          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={onPointerMove}
            onPointerLeave={() => !keyboard && setActive(null)}
          />
        </svg>
        {active !== null && (
          <div
            className="chart-tooltip"
            aria-hidden="true"
            style={{
              left: activeX + 12 + 190 > width ? undefined : activeX + 12,
              right: activeX + 12 + 190 > width ? width - activeX + 12 : undefined,
            }}
          >
            <div className="tooltip-x">{formatX(x[active])}</div>
            {series.map((s) => (
              <div key={s.key} className="tooltip-row">
                <svg width="14" height="8" className="legend-key">
                  <line x1="1" x2="13" y1="4" y2="4" style={{ stroke: `var(${s.colorVar})` }} strokeDasharray={s.dash} />
                </svg>
                <strong>{formatNumber(s.values[active])}</strong>
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        )}
        <p className="visually-hidden" aria-live="polite">
          {keyboard ? readout : ''}
        </p>
      </div>
      {dataTable && (
        <details className="chart-data">
          <summary>Data table</summary>
          <div className="table-wrap chart-data-table" role="region" aria-label={`${title} data`} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{xLabel}</th>
                  {series.map((s) => (
                    <th key={s.key} scope="col">{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {x.map((xv, i) => (
                  <tr key={i}>
                    <th scope="row">{formatX(xv)}</th>
                    {series.map((s) => (
                      <td key={s.key}>{formatNumber(s.values[i])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}
