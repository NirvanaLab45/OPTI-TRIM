// React Charts (TanStack) only exports <Chart>. Its chart context gives components
// drawn inside the chart (through the `renderSVG` option) the live scales and plot
// size, which the accessibility layer in LineChart.tsx needs. The version is pinned
// in package.json, so this internal path is stable.
declare module 'react-charts/es/utils/chartContext' {
  import type { ChartContextValue } from 'react-charts';
  export default function useChartContext<TDatum>(): ChartContextValue<TDatum>;
}
