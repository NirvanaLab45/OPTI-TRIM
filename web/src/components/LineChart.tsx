/**
 * Line chart drawn with React Charts (TanStack, `react-charts` v3 beta), plus a thin
 * accessibility layer that React Charts does not provide:
 *
 *  - keyboard reading (arrow keys, Home/End) with a live-region readout,
 *  - a crosshair, dots and tooltip shared by mouse, touch and keyboard,
 *  - direct labels at each line's end, axis titles, and a data table.
 *
 * React Charts draws the axes, grid and lines, sizes the chart to its container,
 * and finds the hovered data point for the mouse. The layer reads its scales through
 * the chart context (see react-charts-context.d.ts), so both always agree.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Chart, type AxisOptions, type ChartOptions, type Datum } from 'react-charts';
import useChartContext from 'react-charts/es/utils/chartContext';
import { formatNumber, superscript } from '../units';
import { niceMax } from './ticks';
import ExportButtons from './ExportButtons';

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

interface Point {
  x: number;
  y: number | null;
}

/** Geometry the overlay reports back so pointer and tooltip code can map pixels to points. */
interface Geometry {
  left: number;
  top: number;
  width: number;
  px: (x: number) => number;
}

const LABEL_SPACE = 92; // right padding for direct labels on wide charts

/** Log-scale label values: decades, plus 2× and 5× when the span is under two decades. */
function logMajors(lo: number, hi: number): number[] {
  const major: number[] = [];
  const minor: number[] = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
    const d = 10 ** k;
    if (d >= lo * 0.999 && d <= hi * 1.001) major.push(d);
    for (const m of [2, 5]) if (m * d > lo && m * d < hi) minor.push(m * d);
  }
  return major.length < 2 ? [...major, ...minor].sort((a, b) => a - b) : major;
}

function decadeLabel(v: number): string {
  const k = Math.log10(v);
  if (Number.isInteger(k) && (k < -3 || k > 5)) return `10${superscript(k)}`;
  return formatNumber(v);
}

const near = (list: number[], v: number) => list.some((m) => Math.abs(m - v) <= Math.abs(m) * 1e-6);

export default function LineChart({ title, description, x, xLabel, formatX, yLabel, series, stale, xScale = 'log', yScale = 'log', dataTable = false }: Props) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const geomRef = useRef<Geometry | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [activePx, setActivePx] = useState<number | null>(null);
  const [width, setWidth] = useState(640);
  const dark = useDarkMode();
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setActive(null), [x]);

  const wide = width >= 560;

  // Domains: log y spans whole decades (at most 8, so one tiny series can't flatten
  // the rest); linear y starts at zero. Points outside a log domain become gaps.
  const domain = useMemo(() => {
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
      y0 = Math.max(y0, y1 / 1e8);
    } else {
      y0 = 0;
      y1 = niceMax(Math.max(...ys));
    }
    return { x0, x1, y0, y1, xMajors: xScale === 'log' ? logMajors(x0, x1) : null, yMajors: yScale === 'log' ? logMajors(y0, y1) : null };
  }, [x, series, xScale, yScale]);

  const visible = useCallback(
    (v: number) => Number.isFinite(v) && (yScale === 'log' ? domain !== null && v >= domain.y0 && v > 0 : true),
    [domain, yScale],
  );

  const data = useMemo(
    () =>
      series.map((s) => ({
        id: s.key,
        label: s.label,
        data: x.map((xv, i): Point => ({ x: xv, y: visible(s.values[i]) ? s.values[i] : null })),
      })),
    [series, x, visible],
  );

  // Labeled x values on a log axis: every decade, or every other one when space is tight
  // (labels like "100 keV" need about 70 px each).
  const xLabels = useMemo(() => {
    const majors = domain?.xMajors;
    if (!majors) return null;
    const room = Math.max(1, width - 80 - (wide ? LABEL_SPACE : 12));
    const step = Math.max(1, Math.ceil((majors.length * 70) / room));
    return majors.filter((_, i) => (majors.length - 1 - i) % step === 0);
  }, [domain, width, wide]);

  const primaryAxis = useMemo<AxisOptions<Point>>(
    () => ({
      getValue: (d) => d.x,
      scaleType: xScale,
      hardMin: domain?.x0,
      hardMax: domain?.x1,
      shouldNice: false,
      // React Charts decides to rotate labels from the gap between *all* ticks, including
      // the unlabeled log minor ticks; we thin the labels ourselves instead.
      minTickPaddingForRotation: xLabels ? -1e6 : undefined,
      formatters: {
        scale: (v: number) => (xLabels && !near(xLabels, v) ? '' : formatX(v)),
      },
    }),
    [xScale, domain, formatX, xLabels],
  );

  const secondaryAxes = useMemo<AxisOptions<Point>[]>(
    () => [
      {
        getValue: (d) => d.y,
        scaleType: yScale,
        elementType: 'line',
        showDatumElements: false,
        hardMin: domain?.y0,
        hardMax: domain?.y1,
        shouldNice: false,
        formatters: {
          scale: (v: number) => (domain?.yMajors ? (near(domain.yMajors, v) ? decadeLabel(v) : '') : formatNumber(v)),
        },
      },
    ],
    [yScale, domain],
  );

  const options = useMemo<ChartOptions<Point>>(
    () => ({
      data,
      primaryAxis,
      secondaryAxes,
      dark,
      interactionMode: 'primary',
      tooltip: false,
      primaryCursor: false,
      secondaryCursor: false,
      padding: { top: 8, right: wide ? LABEL_SPACE : 12, bottom: 4, left: 4 },
      getSeriesStyle: (s) => {
        const meta = series[s.index];
        return { color: `var(${meta?.colorVar ?? '--series-1'})`, line: { strokeWidth: 2, strokeDasharray: meta?.dash, strokeLinejoin: 'round', strokeLinecap: 'round' } };
      },
      onFocusDatum: (d: Datum<Point> | null) => {
        // React Charts reports the mouse; keyboard reading takes priority while focused.
        if (document.activeElement === bodyRef.current && d === null) return;
        setKeyboard(false);
        setActive(d ? d.index : null);
      },
      renderSVG: () => <Overlay series={series} x={x} active={active} wide={wide} visible={visible} setActivePx={setActivePx} geomRef={geomRef} />,
    }),
    [data, primaryAxis, secondaryAxes, dark, wide, series, x, active, visible],
  );

  if (!domain) return null;

  function indexAt(clientX: number): number | null {
    const g = geomRef.current;
    const el = bodyRef.current;
    if (!g || !el) return null;
    const px = clientX - el.getBoundingClientRect().left - g.left;
    let best = 0;
    let bestD = Infinity;
    x.forEach((v, i) => {
      const d = Math.abs(g.px(v) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  // Touch and pen: React Charts only listens to the mouse, so scrub with a finger here.
  function onPointer(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') return;
    const i = indexAt(e.clientX);
    if (i !== null) {
      setKeyboard(false);
      setActive(i);
    }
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
      : e.key === 'Escape' ? -1
      : null;
    if (next === null) return;
    e.preventDefault();
    setKeyboard(next >= 0);
    setActive(next >= 0 ? next : null);
  }

  const readout =
    active !== null ? `${formatX(x[active])}: ` + series.map((s) => `${s.label} ${formatNumber(s.values[active])}`).join(', ') : '';
  const tipOnLeft = activePx !== null && activePx > width / 2;

  return (
    <figure className={`chart${stale ? ' chart-stale' : ''}`}>
      <figcaption>
        <span id={titleId} className="chart-title">{title}</span>
        {series.length > 1 && (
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
        )}
      </figcaption>
      <p className="chart-axis-y" aria-hidden="true">{yLabel}</p>
      <div
        ref={bodyRef}
        className="chart-body"
        tabIndex={0}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={onKeyDown}
        onPointerDown={onPointer}
        onPointerMove={(e) => e.buttons && onPointer(e)}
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
        <div className="chart-plot" aria-hidden="true" ref={plotRef}>
          <Chart options={options} />
        </div>
        {active !== null && activePx !== null && (
          <div
            className="chart-tooltip"
            aria-hidden="true"
            style={tipOnLeft ? { right: width - activePx + 12 } : { left: activePx + 12 }}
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
      <p className="chart-axis-x" aria-hidden="true">{xLabel}</p>
      <ExportButtons container={plotRef} info={{ title, xLabel, yLabel, legend: series }} />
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

interface OverlayProps {
  series: ChartSeries[];
  x: number[];
  active: number | null;
  wide: boolean;
  visible: (v: number) => boolean;
  setActivePx: (px: number | null) => void;
}

/** Drawn inside React Charts' SVG: crosshair, dots on the lines, and direct labels. */
function Overlay({ series, x, active, wide, visible, setActivePx, geomRef }: OverlayProps & { geomRef: { current: Geometry | null } }) {
  const { primaryAxis, secondaryAxes, gridDimensions: g } = useChartContext<Point>();
  const yAxis = secondaryAxes[0];
  const px = (v: number) => primaryAxis.scale(v as never) as number;
  const py = (v: number) => yAxis.scale(v as never) as number;
  geomRef.current = { left: g.left, top: g.top, width: g.width, px };

  const ax = active !== null && x[active] !== undefined ? px(x[active]) : null;
  const tipPx = ax === null ? null : g.left + ax;
  useEffect(() => setActivePx(tipPx), [tipPx, setActivePx]);

  if (!(g.width > 0) || primaryAxis.isInvalid || yAxis.isInvalid) return null;

  // Direct labels at each line's right end (last nonzero point), nudged apart.
  const labels = wide
    ? series
        .map((s, i) => {
          const last = [...s.values.keys()].reverse().find((j) => visible(s.values[j]) && s.values[j] > 0);
          return last === undefined ? null : { i, x: px(x[last]), y: py(s.values[last]) };
        })
        .filter((l): l is { i: number; x: number; y: number } => l !== null)
        .sort((a, b) => a.y - b.y)
    : [];
  for (let k = 1; k < labels.length; k++) labels[k].y = Math.max(labels[k].y, labels[k - 1].y + 15);

  return (
    <g transform={`translate(${g.left} ${g.top})`} className="chart-overlay">
      {labels.map((l) => (
        <text key={series[l.i].key} className="direct-label" x={l.x + 8} y={l.y} dy="0.32em">
          {series[l.i].label}
        </text>
      ))}
      {ax !== null && active !== null && (
        <g>
          <line className="crosshair" x1={ax} x2={ax} y1={0} y2={g.height} />
          {series.map((s) =>
            visible(s.values[active]) ? (
              <circle key={s.key} className="crosshair-dot" cx={ax} cy={py(s.values[active])} r={4} style={{ fill: `var(${s.colorVar})` }} />
            ) : null,
          )}
        </g>
      )}
    </g>
  );
}

function useDarkMode(): boolean {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
}
