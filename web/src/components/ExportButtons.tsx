import { useState, type RefObject } from 'react';
import { exportChart, type ExportInfo } from '../chartExport';

/** "Save image: PNG · SVG" buttons for the SVG chart inside `container`. */
export default function ExportButtons({ container, info }: { container: RefObject<HTMLElement | null>; info: ExportInfo }) {
  const [error, setError] = useState<string | null>(null);
  async function save(format: 'png' | 'svg') {
    const svg = container.current?.querySelector('svg');
    if (!svg) return;
    setError(null);
    try {
      await exportChart(svg, info, format);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div className="chart-export">
      <span className="chart-export-label">Save image:</span>
      <button type="button" className="link-button" onClick={() => void save('png')} aria-label={`Save “${info.title}” as PNG`}>
        PNG
      </button>
      <button type="button" className="link-button" onClick={() => void save('svg')} aria-label={`Save “${info.title}” as SVG`}>
        SVG
      </button>
      {error && <span role="alert" className="hint-error">{error}</span>}
    </div>
  );
}
